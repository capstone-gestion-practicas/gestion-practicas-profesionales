"""Avisos EAI: solo Docker PostgreSQL local desechable; sin Supabase."""
import argparse
import ast
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
import json
import time
from pathlib import Path
import run_inicio_practica as lab

HERE = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--docker-local', action='store_true', required=True)
    parser.parse_args()
    pg = lab.LocalPostgres('postgres:18.6')
    try:
        pg.start()
        migrations = lab.ROOT/'PracticaLink/supabase/migrations'
        for path in sorted(migrations.glob('*.sql')):
            if '20261103130000' < path.name[:14] <= '20261203110000':
                pg.sql('BEGIN;\n'+path.read_text()+'\nCOMMIT;')
        fingerprint = """SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_functiondef(p.oid),p.proacl::text) ORDER BY p.oid)
          FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='informes_privados' OR (n.nspname='public' AND p.proname='fn_cerrar_practica')"""
        before = pg.sql(fingerprint).stdout
        print(pg.sql((HERE/'entregas_academicas_individuales.sql').read_text()).stdout.splitlines()[-1], flush=True)
        pg.sql('BEGIN;\n'+(migrations/'20261203120000_entregas_academicas_notificaciones.sql').read_text()+'\nCOMMIT;')
        assert before == pg.sql(fingerprint).stdout, 'InformeFinal/cierre o ACL modificados'
        for domain, role in [('informes','pl_s42_executor'),('entregas_academicas','pl_eai_executor')]:
            tree = ast.parse((lab.ROOT/f'PracticaLink/backend/app/{domain}/database.py').read_text())
            argument = next(n.args[0] for n in ast.walk(tree) if isinstance(n,ast.Call) and isinstance(n.func,ast.Name)
                            and n.func.id=='text' and n.args)
            names = {}
            if domain == 'entregas_academicas':
                signatures = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign)
                                  and any(isinstance(t,ast.Name) and t.id=='SIGNATURES' for t in n.targets))
                names['_REQUIRED'] = ','.join("('entregas_academicas_privadas."+v+"')" for v in signatures)
            query = eval(compile(ast.Expression(argument), '<preflight>', 'eval'), {'__builtins__': {}}, names)
            assert pg.sql(f'SET ROLE {role}; '+query).stdout.strip()=='t', domain+' preflight'
            print('PASS preflight unchanged: '+domain, flush=True)
        print(pg.sql((HERE/'entregas_academicas_notificaciones.sql').read_text()).stdout.strip(), flush=True)
        # Repeticion concurrente con misma clave: bloqueo de practica, unico evento/aviso.
        domain = 'entregas_academicas_privadas'
        data = pg.sql("SELECT jsonb_build_object('titulo','Concurrencia avisos','instrucciones','Sinteticas','apertura',clock_timestamp()-interval '1 day','plazo',clock_timestamp()+interval '1 day')").stdout.strip()
        result = pg.sql(f"SET ROLE pl_eai_executor; SELECT {domain}.gestionar(9204,9102,'{uuid4()}','CREAR',NULL,0,'{data}');").stdout.strip()
        activity = json.loads(result)['id_actividad']
        key = uuid4()
        operation = f"SET LOCAL ROLE pl_eai_executor; SELECT {domain}.gestionar(9204,9102,'{key}','PUBLICAR',{activity},1,'{{}}');"
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(pg.sql, "BEGIN; SET LOCAL statement_timeout='10s'; "+operation+" SELECT pg_sleep(.5); COMMIT;") for _ in range(2)]
            for future in futures:
                future.result(timeout=20)
        assert pg.sql(f"SELECT count(*) FROM public.notificacion WHERE id_actividad_academica={activity}").stdout.strip()=='1'
        # Commit y lectura desde otra conexion; rollback explicito no deja evento/aviso.
        count = pg.sql("SELECT count(*) FROM public.notificacion WHERE id_evento_academico IS NOT NULL").stdout
        draft = json.loads(pg.sql(f"SET ROLE pl_eai_executor; SELECT {domain}.gestionar(9204,9102,'{uuid4()}','CREAR',NULL,0,'{data}');").stdout.strip())['id_actividad']
        pg.sql(f"BEGIN; SET LOCAL ROLE pl_eai_executor; SELECT {domain}.gestionar(9204,9102,'{uuid4()}','PUBLICAR',{draft},1,'{{}}'); ROLLBACK;")
        assert pg.sql(f"SELECT estado FROM public.actividad_academica WHERE id_actividad={draft}").stdout.strip()=='BORRADOR'
        assert count == pg.sql("SELECT count(*) FROM public.notificacion WHERE id_evento_academico IS NOT NULL").stdout
        print('PASS concurrent replay and persistence across connections', flush=True)
        # Confirmacion primero, reasignacion concurrente despues: notifica la asignacion
        # serializada por el bloqueo academico; no reenvia al nuevo docente.
        upload = uuid4()
        pg.sql(f"SET ROLE pl_eai_executor; SELECT {domain}.reservar(9204,9100,{activity},'{upload}',0,2,repeat('a',64),'sintetico.pdf',10,'PDF');")
        tag = 'eai-confirmacion-'+uuid4().hex
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(pg.sql, f"BEGIN; SET application_name='{tag}'; SET LOCAL statement_timeout='10s'; SET LOCAL ROLE pl_eai_executor; SELECT {domain}.confirmar(9204,9100,{activity},'{upload}'); SELECT pg_sleep(2); COMMIT;")
            deadline = time.monotonic()+5
            while time.monotonic()<deadline:
                if pg.sql(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{tag}' AND wait_event='PgSleep'").stdout.strip()=='1':
                    break
                if first.done():
                    first.result()
                    raise AssertionError('No se observo la transaccion de confirmacion retenida')
                time.sleep(.02)
            else:
                raise AssertionError('Confirmacion no preparada')
            second = pool.submit(pg.sql, f"SET application_name='{tag}-asignacion'; SET statement_timeout='10s'; SET ROLE pl_s41_docente_executor; SELECT docente_privado.fn_gestionar_asignacion(9204,9101,9103,'Reasignacion sintetica concurrente');")
            locked = False
            while not first.done():
                if pg.sql(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{tag}-asignacion' AND wait_event_type='Lock'").stdout.strip()=='1':
                    locked = True
                    break
                time.sleep(.02)
            first.result(timeout=20)
            assignment = json.loads(second.result(timeout=20).stdout.strip())
            assert locked and 'error' not in assignment, 'Reasignacion sin bloqueo academico o fallida'
        assert pg.sql(f"SELECT count(*) FROM public.notificacion WHERE id_actividad_academica={activity} AND tipo='ENTREGA_ACADEMICA_ENTREGADA' AND id_usuario=9102").stdout.strip()=='1'
        assert pg.sql(f"SELECT count(*) FROM public.notificacion WHERE id_actividad_academica={activity} AND tipo='ENTREGA_ACADEMICA_ENTREGADA' AND id_usuario=9103").stdout.strip()=='0'
        print('PASS concurrent reassignment waits; one notice to serialized active teacher', flush=True)
        pg.sql("UPDATE public.centro_practica SET nombre='Centro base laboratorio EAI avisos' WHERE id_centro=100")
        for regression in ('s43_evaluacion_academica.sql','s44_docente_listado.sql'):
            pg.sql((HERE/regression).read_text())
            print('PASS existing SQL regression: '+regression, flush=True)
        print('PASS InformeFinal/cierre definitions and ACL unchanged', flush=True)
    finally:
        pg.close()


    # Segunda base nueva: ejecutar las regresiones completas EAI DESPUES de instalar
    # el emisor. La primera base comprobo ademas la ausencia de backfill.
    pg = lab.LocalPostgres('postgres:18.6')
    try:
        pg.start()
        for path in sorted(migrations.glob('*.sql')):
            if '20261103130000' < path.name[:14] <= '20261203120000':
                pg.sql('BEGIN;\n'+path.read_text()+'\nCOMMIT;')
        for regression in ('entregas_academicas_individuales.sql','entregas_academicas_consultas.sql'):
            output = pg.sql((HERE/regression).read_text()).stdout.strip().splitlines()[-1]
            print('PASS post-migration '+regression+': '+output, flush=True)
    finally:
        pg.close()


if __name__=='__main__':
    main()
