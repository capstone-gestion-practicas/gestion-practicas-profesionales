"""EAI SQL: Docker local exclusivo, sin .env, URLs externas, HTTP ni Storage.
Requiere --docker-local; no descarga imagenes. Nunca reutiliza bases existentes.
"""
import argparse
import ast
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import selectors
import subprocess
import time
from uuid import uuid4

import run_inicio_practica as lab

HERE = Path(__file__).resolve().parent
MIGRATION = '20261203100000_entregas_academicas_individuales.sql'
DOMAIN = 'entregas_academicas_privadas'


def call(name, *args):
    def literal(value):
        if value is None:
            return 'NULL'
        if isinstance(value, int):
            return str(value)
        if isinstance(value, dict):
            value = json.dumps(value)
        return "'" + str(value).replace("'", "''") + "'"
    return f"{DOMAIN}.{name}(" + ','.join(map(literal, args)) + ')'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--docker-local', action='store_true', required=True)
    parser.parse_args()
    pg = lab.LocalPostgres('postgres:18.6')
    checks = 0

    def sql(source):
        result = pg.sql(source, check=False)
        if result.returncode:
            # Solo SQL/fixtures sinteticos en el contenedor creado por este proceso.
            raise RuntimeError(result.stderr.strip())
        return result.stdout.strip()

    def run(expression, actor_role='pl_eai_executor'):
        raw = sql(f'SET ROLE {actor_role}; SELECT {expression};')
        return json.loads(raw) if raw.startswith(('{', '[')) else raw

    def expect(expression, code, role='pl_eai_executor'):
        nonlocal checks
        result = pg.sql(f'\\set VERBOSITY sqlstate\nSET ROLE {role}; SELECT {expression};', check=False)
        if result.returncode == 0 or code not in result.stderr:
            raise AssertionError(f'Expected {code}: {result.stderr.strip()}')
        checks += 1

    def check(condition, message):
        nonlocal checks
        if not condition:
            raise AssertionError(message)
        checks += 1

    def race(first, second, loser=None, second_role='pl_eai_executor', wait_for_lock=True):
        """Primera transaccion detenida tras mutar; comprobar espera real de la segunda."""
        nonlocal checks
        command = [lab.DOCKER_BINARY, '--host', lab.docker_endpoint, 'exec', '-i', pg.container_id,
                   'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'ep04_integration']
        process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, text=True)
        tag = 'eai-' + uuid4().hex
        try:
            process.stdin.write('\\o /dev/null\nBEGIN; SET LOCAL statement_timeout=\'15s\'; SET LOCAL ROLE pl_eai_executor; SELECT '
                                + first + ';\n\\o\n\\echo READY\n')
            process.stdin.flush()
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                if not selector.select(20) or process.stdout.readline().strip() != 'READY':
                    raise AssertionError('First transaction did not become ready')
            with ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(pg.sql,
                    '\\set VERBOSITY sqlstate\nSET application_name=\'' + tag + "'; SET statement_timeout='15s'; SET ROLE "
                    + second_role + '; SELECT ' + second + ';', False)
                if wait_for_lock:
                    deadline = time.monotonic() + 10
                    while time.monotonic() < deadline:
                        if sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='" + tag + "' AND wait_event_type='Lock'") == '1':
                            break
                        if future.done():
                            raise AssertionError('Second transaction did not wait: ' + future.result().stderr)
                        time.sleep(.05)
                    else:
                        raise AssertionError('No observable PostgreSQL lock wait')
                else:
                    check(future.result(timeout=5).returncode == 0, 'SKIP LOCKED cleanup waited or failed')
                process.stdin.write('COMMIT;\n')
                process.stdin.close()
                process.wait(timeout=20)
                if process.returncode:
                    raise AssertionError(process.stderr.read())
                result = future.result(timeout=20)
                check((result.returncode != 0 and loser in result.stderr) if loser else result.returncode == 0,
                      'Unexpected concurrent result: ' + result.stderr)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
            for stream in (process.stdout, process.stderr):
                stream.close()

    try:
        pg.start()  # Confirma socket Unix, imagen presente, ownership y red interna sin puertos.
        migrations = lab.ROOT / 'PracticaLink/supabase/migrations'
        for path in sorted(migrations.glob('*.sql')):
            if '20261103130000' < path.name[:14] < '20261203100000':
                sql('BEGIN;\n' + path.read_text() + '\nCOMMIT;')
        fingerprint_sql = """SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_functiondef(p.oid),p.proacl::text) ORDER BY p.oid)
          FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE (n.nspname='informes_privados') OR (n.nspname='public' AND p.proname='fn_cerrar_practica')"""
        before = sql(fingerprint_sql)
        sql('BEGIN;\n' + (migrations / MIGRATION).read_text() + '\nCOMMIT;')
        sql('BEGIN;\n' + (migrations/'20261203110000_entregas_academicas_consultas.sql').read_text() + '\nCOMMIT;')
        check(sql(fingerprint_sql) == before, 'Existing report/closure functions or ACL changed')
        tree = ast.parse((lab.ROOT/'PracticaLink/backend/app/informes/database.py').read_text())
        preflight = next(node.args[0].value for node in ast.walk(tree) if isinstance(node, ast.Call)
                         and isinstance(node.func, ast.Name) and node.func.id == 'text' and node.args
                         and isinstance(node.args[0], ast.Constant))
        check(sql('SET ROLE pl_s42_executor; ' + preflight) == 't', 'Existing InformeFinal preflight changed')
        # El bootstrap existente crea un centro con el nombre que S4.4 supone unico.
        # Aislar ese nombre SOLO en la fixture local, sin alterar el test original.
        sql("UPDATE public.centro_practica SET nombre='Centro base laboratorio EAI' WHERE id_centro=100")
        for regression in ('s43_evaluacion_academica.sql', 's44_docente_listado.sql'):
            sql((HERE/regression).read_text())
            print('PASS existing SQL regression: ' + regression, flush=True)
        print(sql((HERE/'entregas_academicas_individuales.sql').read_text()).splitlines()[-1], flush=True)
        print(sql((HERE/'entregas_academicas_consultas.sql').read_text()).splitlines()[-1], flush=True)
        ids = json.loads(sql("SELECT jsonb_object_agg(titulo,id_actividad) FROM public.actividad_academica"))

        def short_activity(p, title):
            data = json.loads(sql("SELECT jsonb_build_object('titulo','" + title + "','instrucciones','Sinteticas','apertura',clock_timestamp()-interval '1 day','plazo',clock_timestamp()+interval '3 seconds')"))
            result = run(call('gestionar', p, 9102, uuid4(), 'CREAR', None, 0, data))
            i = result['id_actividad']
            run(call('gestionar', p, 9102, uuid4(), 'PUBLICAR', i, 1, {}))
            return i

        def wait_deadline(i):
            sql(f"SELECT pg_sleep(greatest(0,extract(epoch FROM plazo-clock_timestamp()))+.05) FROM public.actividad_academica WHERE id_actividad={i}")

        def reserve(p, i, version=0, config=2):
            key = uuid4()
            run(call('reservar', p, 9100, i, key, version, config, 'a'*64, 'sintetico.pdf', 10, 'PDF'))
            return key

        def delivered(p, i):
            key = reserve(p, i)
            return key, run(call('confirmar', p, 9100, i, key))

        def start(p, i, key, data):
            rev = uuid4()
            run(call('iniciar_revision', p, 9102, i, rev, key, data['id_documento'], data['version']))
            return rev

        # Aprobar seguimiento nunca satisface el requisito documental final.
        expect('public.fn_cerrar_practica(9100,9101,NULL)', 'P0409', role='pl_s42_executor')
        i = ids['race-delivery']
        a, b = reserve(9103, i), reserve(9103, i)
        race(call('confirmar', 9103, 9100, i, a), call('confirmar', 9103, 9100, i, b), 'P0409')
        check(sql(f"SELECT count(*) FROM public.entrega_academica WHERE id_actividad={i} AND estado='CONFIRMADA'") == '1', 'Duplicate version')
        race(call('confirmar', 9103, 9100, i, a), call('confirmar', 9103, 9100, i, a))
        i = ids['race-resolution']
        key, data = delivered(9104, i)
        rev = start(9104, i, key, data)
        resolution = uuid4()
        race(call('resolver_revision', 9104, 9102, i, resolution, rev, 'APROBADO', None),
             call('resolver_revision', 9104, 9102, i, uuid4(), rev, 'CON_OBSERVACIONES', 'Corregir'), 'P0409')
        run(call('resolver_revision', 9104, 9102, i, resolution, rev, 'APROBADO', None))
        check(sql(f"SELECT count(*) FROM public.evento_academico WHERE id_actividad={i} AND tipo='REVISION_RESUELTA'") == '1', 'Duplicate resolution event')

        i = ids['race-assignment']
        key, data = delivered(9105, i)
        rev = start(9105, i, key, data)
        # Una lectura paginada conserva el mismo gate frente a cambios concurrentes.
        race(call('listar_actividades', 9105, 9102, 20, 0, None),
             call('gestionar', 9105, 9102, uuid4(), 'CONFIGURAR', i, 2, {'titulo': 'Consulta concurrente'}))
        # Gestionar asignacion solo cambia relacion; el trigger interrumpe la revision nueva.
        assignment = "docente_privado.fn_gestionar_asignacion(9105,9101,9103,'Reasignacion sintetica')"
        race(call('consultar', 9105, 9102, i), assignment, second_role='pl_s41_docente_executor')
        expect(call('resolver_revision', 9105, 9102, i, uuid4(), rev, 'APROBADO', None), '42501')
        check(sql(f"SELECT estado FROM public.revision_academica WHERE id_revision='{rev}'") == 'INTERRUMPIDA', 'Reassignment did not interrupt')
        run(call('iniciar_revision', 9105, 9103, i, uuid4(), key, data['id_documento'], 1))

        i = short_activity(9107, 'expired-resubmit-timed')
        key, data = delivered(9107, i)
        rev = start(9107, i, key, data)
        run(call('resolver_revision', 9107, 9102, i, uuid4(), rev, 'CON_OBSERVACIONES', 'Corregir'))
        wait_deadline(i)
        expect(call('reservar', 9107, 9100, i, uuid4(), 1, 2, 'a'*64, 'a.pdf', 10, 'PDF'), 'P0409')
        deadline = sql("SELECT to_jsonb(clock_timestamp()+interval '2 days') #>> '{}'")
        run(call('gestionar', 9107, 9102, uuid4(), 'PRORROGAR', i, 2, {'plazo': deadline, 'motivo': 'Prorroga sintetica'}))
        key = reserve(9107, i, 1, 3)
        run(call('confirmar', 9107, 9100, i, key))
        # Confirmacion sin gracia: una reserva aceptada pierde permiso al cumplirse plazo.
        i = short_activity(9108, 'no-grace-timed')
        key = reserve(9108, i)
        wait_deadline(i)
        expect(call('confirmar', 9108, 9100, i, key), 'P0409')
        sql(f"UPDATE public.entrega_academica SET vence=clock_timestamp()-interval '1 second' WHERE id_entrega='{key}'")
        run(call('limpiar'), 'pl_eai_cleanup')
        check(run(call('intento', 9108, 9100, i, key))['estado'] == 'CANCELADA', 'Cleanup did not cancel')
        expect(call('confirmar', 9108, 9100, i, key), 'P0409')

        # Futuro: ni reservar antes de apertura ni zona del navegador alteran el instante.
        future_data = json.loads(sql("SELECT jsonb_build_object('titulo','Futura','instrucciones','Sinteticas','apertura',clock_timestamp()+interval '1 hour','plazo',clock_timestamp()+interval '2 hours')"))
        created = run(call('gestionar', 9109, 9102, uuid4(), 'CREAR', None, 0, future_data))
        i = created['id_actividad']
        run(call('gestionar', 9109, 9102, uuid4(), 'PUBLICAR', i, 1, {}))
        expect(call('reservar', 9109, 9100, i, uuid4(), 0, 2, 'a'*64, 'a.pdf', 10, 'PDF'), 'P0409')
        # Un nuevo intento invalido puede cancelarse explicitamente sin borrar su clave.
        i = ids['cleanup']
        key = reserve(9108, i)
        first = run(call('cancelar_reserva', 9108, 9100, i, key))
        check(first == run(call('cancelar_reserva', 9108, 9100, i, key)), 'Cancellation replay changed')
        expect(call('reservar', 9108, 9100, i, key, 0, 2, 'a'*64, 'sintetico.pdf', 10, 'PDF'), 'P0409')
        key = reserve(9108, i)
        expired = reserve(9108, i)
        sql(f"UPDATE public.entrega_academica SET vence=clock_timestamp()-interval '1 second' WHERE id_entrega='{expired}'")
        race(call('confirmar', 9108, 9100, i, key), call('limpiar'), second_role='pl_eai_cleanup', wait_for_lock=False)
        check(run(call('intento', 9108, 9100, i, expired))['estado'] == 'RESERVADA', 'Cleanup failed to skip practice gate')
        run(call('limpiar'), 'pl_eai_cleanup')
        check(run(call('intento', 9108, 9100, i, expired))['estado'] == 'CANCELADA', 'Cleanup did not retry skipped reservation')
        check(run(call('intento', 9108, 9100, i, key))['estado'] == 'CONFIRMADA', 'Cleanup touched confirmed delivery')

        # Cierre REAL existente: preparar aprobacion final SQL, sin fingir Storage real.
        i = ids['race-close']
        key, data = delivered(9106, i)
        rev = start(9106, i, key, data)
        final_key, final_rev = uuid4(), uuid4()
        sql(f"SET ROLE pl_s42_executor; SELECT informes_privados.reservar(9106,9100,'{final_key}',0,repeat('b',64),'final.pdf',10,'PDF'); SELECT informes_privados.confirmar(9106,9100,'{final_key}');")
        doc = int(sql('SELECT id_documento FROM public.informe_final WHERE id_practica=9106'))
        sql(f"SET ROLE pl_s42_executor; SELECT informes_privados.iniciar_evaluacion(9106,9102,'{final_rev}',{doc},1); SELECT informes_privados.resolver_evaluacion(9106,9102,'{uuid4()}','{final_rev}','APROBADO',NULL);")
        race(call('consultar', 9106, 9102, i), "public.fn_cerrar_practica(9106,9101,NULL)", second_role='pl_s42_executor')
        check(sql(f"SELECT estado FROM public.revision_academica WHERE id_revision='{rev}'") == 'INTERRUMPIDA', 'Closure did not interrupt')
        run(call('consultar', 9106, 9101, i))
        check(sql(f"SELECT count(*) FROM public.evento_academico WHERE id_revision='{rev}' AND tipo='REVISION_INTERRUMPIDA' AND motivo='PRACTICA_FINALIZADA' AND id_actor=9101") == '1', 'Closure interruption audit missing')
        check(sql(f"SELECT count(*) FROM public.evento_academico WHERE id_revision='{rev}' AND tipo='REVISION_INICIADA'") == '1', 'Closure lost history')
        expect(call('resolver_revision', 9106, 9102, i, uuid4(), rev, 'APROBADO', None), 'P0409')
        expect(call('gestionar', 9106, 9102, uuid4(), 'CREAR', None, 0,
                    {'titulo':'no','instrucciones':'no','apertura':'2026-01-01T00:00:00Z','plazo':'2099-01-01T00:00:00Z'}), 'P0409')
        check(sql(fingerprint_sql) == before, 'Closure/report changed after exercise')
        print(f'PASS {checks} additional checks including real PostgreSQL lock waits, closure and unchanged InformeFinal preflight.', flush=True)
        print('SQL only; no PDF/DOCX parsing, Storage, HTTP or Supabase tested.', flush=True)
        return 0
    finally:
        pg.close()


if __name__ == '__main__':
    raise SystemExit(main())
