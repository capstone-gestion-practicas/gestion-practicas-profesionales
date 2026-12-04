"""Observacion de locks sobre datos sinteticos; no estima tiempos del destino."""
from concurrent.futures import ThreadPoolExecutor
import json
import selectors
import subprocess
import time
from uuid import uuid4
import run_inicio_practica as lab


def aplicar_observando(pg, source):
    command = [lab.DOCKER_BINARY,'--host',lab.docker_endpoint,'exec','-i',pg.container_id,
               'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','eai_qa_aplicador','-d',pg.database]
    process = subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    started = time.monotonic()
    try:
        process.stdin.write("BEGIN; SET LOCAL createrole_self_grant='inherit,set';\n"+source+"\n\\echo READY\n")
        process.stdin.flush()
        with selectors.DefaultSelector() as selector:
            selector.register(process.stdout,selectors.EVENT_READ)
            if not selector.select(20) or process.stdout.readline().strip()!='READY':
                if process.poll() is not None: raise RuntimeError(process.stderr.read())
                raise RuntimeError('DDL no alcanzo READY')
        applied_ms = (time.monotonic()-started)*1000
        locks = json.loads(pg.sql("SELECT jsonb_agg(DISTINCT mode) FROM pg_locks WHERE relation='public.notificacion'::regclass AND granted").stdout)
        assert 'AccessExclusiveLock' in locks
        paused = time.monotonic()
        for role, query in [('authenticated','SELECT count(*) FROM public.notificacion'),
                            ('eai_qa_aplicador',"INSERT INTO public.notificacion(id_usuario,id_practica,tipo,titulo,mensaje) VALUES(9500,9500,'MENSAJE_GESTOR','Sintetico','Prueba bloqueo')")]:
            tag = 'eai-pg17-lock-'+uuid4().hex
            with ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(pg.sql, "\\set VERBOSITY sqlstate\nSET application_name='"+tag+"'; SET statement_timeout='700ms'; SET ROLE "+role+'; '+query+';', False)
                deadline = time.monotonic()+5
                observed = False
                while time.monotonic()<deadline and not future.done():
                    if pg.sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='"+tag+"' AND wait_event_type='Lock'").stdout.strip()=='1':
                        observed=True; break
                    time.sleep(.02)
                result = future.result(timeout=10)
                assert observed and result.returncode and '57014' in result.stderr, 'No se observo bloqueo/timeout '+role
        observed_ms = (time.monotonic()-paused)*1000
        process.stdin.write('COMMIT;\n'); process.stdin.close(); process.wait(timeout=20)
        if process.returncode: raise RuntimeError(process.stderr.read())
        assert pg.sql('SET ROLE authenticated; SELECT count(*) FROM public.notificacion;').returncode==0
        metrics = {'motor':17,'filas_legacy':10000,'ddl_cliente_ms':round(applied_ms,2),
                   'pausa_instrumentada_ms':round(observed_ms,2),'locks_notificacion':locks,
                   'lectura_y_escritura_bloqueadas':True}
        print('MEDICION_SINTETICA '+json.dumps(metrics),flush=True)
        return metrics
    finally:
        if process.poll() is None: process.kill(); process.wait()
        for stream in (process.stdout,process.stderr): stream.close()
