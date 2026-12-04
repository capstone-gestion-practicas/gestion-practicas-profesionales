"""Archivos EAI REALES + PostgreSQL exclusivo + Storage privado sustituto en disco.
No mocks de parsers. DOCX debe pasar Bubblewrap original; su fallo NO se oculta.
"""
import argparse
from contextlib import ExitStack
import hashlib
import io
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
from threading import RLock, local
import unittest
from unittest.mock import patch
from uuid import UUID, uuid4

import run_inicio_practica as lab


class PrivateStorage:
    """Solo laboratorio: raiz 0700, sin upsert, integridad y operaciones idempotentes."""
    def __init__(self, root, trace):
        self.root=Path(root); self.lock=RLock(); self.trace=trace
        self.fail_after_put=False; self.fail_read=False; self.corrupt_read=False; self.fail_delete=False
    def path(self,key):
        return self.root/hashlib.sha256(key.encode()).hexdigest()
    def verify(self,mime=None):
        if (self.root.stat().st_mode & 0o777)!=0o700:
            raise AssertionError('Raiz de Storage no privada')
        if mime and mime not in ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document'):
            raise AssertionError('MIME Storage inesperado')
    def put(self,key,data,digest,mime):
        from fastapi import HTTPException
        self.verify(mime)
        if hashlib.sha256(data).hexdigest()!=digest: raise HTTPException(409,'Hash incompatible')
        if not 0<len(data)<=10485760: raise HTTPException(413,'Limite Storage excedido')
        with self.lock:
            target=self.path(key)
            fd,temporary=tempfile.mkstemp(prefix='.upload-',dir=self.root)
            temporary=Path(temporary)
            try:
                with os.fdopen(fd,'wb') as stream:
                    stream.write(data); stream.flush(); os.fsync(stream.fileno())
                try:
                    # Publicacion atomica sin reemplazar: no hay objeto parcial visible.
                    os.link(temporary,target,follow_symlinks=False)
                except FileExistsError:
                    if target.read_bytes()!=data: raise HTTPException(409,'Objeto inmutable incompatible')
            finally:
                temporary.unlink(missing_ok=True)
            self.trace.append('put')
        if self.fail_after_put: raise ConnectionError('Perdida sintetica tras almacenar')
    def read(self,key):
        self.trace.append('read')
        if self.fail_read: raise ConnectionError('Lectura sintetica fallida')
        with self.lock: data=self.path(key).read_bytes()
        return b'corrupto' if self.corrupt_read else data
    def delete(self,key):
        if self.fail_delete: raise ConnectionError('Borrado sintetico fallido')
        self.trace.append('delete')
        with self.lock: self.path(key).unlink(missing_ok=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--docker-local',action='store_true',required=True)
    parser.parse_args()
    pg=lab.LocalPostgres('postgres:18.6')
    try:
        pg.start()
        for path in sorted((lab.ROOT/'PracticaLink/supabase/migrations').glob('*.sql')):
            if '20261103130000'<path.name[:14]<='20261203110000': pg.sql('BEGIN;\n'+path.read_text()+'\nCOMMIT;')
        pg.sql((Path(__file__).parent/'entregas_academicas_individuales.sql').read_text())
        return exercise(pg)
    finally:
        pg.close()


def exercise(pg, *, perfil='legacy14', notificaciones=False):
    sys.path.insert(0,str(lab.ROOT/'PracticaLink/backend'))
    from sqlalchemy import event, text
    from sqlalchemy.engine import URL
    from pydantic_settings import DotEnvSettingsSource
    from fastapi import HTTPException
    from fastapi.testclient import TestClient
    assert perfil in ('legacy14', 'v2')
    rol_eai = 'pl_eai_executor_v2' if perfil == 'v2' else 'pl_eai_executor'
    eai_password,final_password=secrets.token_hex(32),secrets.token_hex(32)
    pg.sql(f"CREATE ROLE eai_files_login LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '{eai_password}'; GRANT {rol_eai} TO eai_files_login; CREATE ROLE final_files_login LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '{final_password}'; GRANT pl_s42_executor TO final_files_login;")
    def url(user,password):
        return URL.create('postgresql+psycopg',username=user,password=password,host=pg.host,port=5432,database=pg.database).render_as_string(hide_password=False)
    with ExitStack() as stack:
        stack.enter_context(patch.object(DotEnvSettingsSource,'_read_env_files',return_value={}))
        stack.enter_context(patch.dict(os.environ,{
            'SUPABASE_DATABASE_URL':url('postgres',pg.admin_password),
            'ENTREGAS_ACADEMICAS_DATABASE_URL':url('eai_files_login',eai_password),
            'ENTREGAS_ACADEMICAS_SQL_PROFILE':perfil,
            'INFORME_DATABASE_URL':url('final_files_login',final_password),
            'JWT_SECRET_KEY':secrets.token_hex(64),
        },clear=True))
        from app.main import app
        from app.core.database import engine,SessionLocal
        from app.core.security import create_access_token
        from app.entregas_academicas import database,routes
        from app.entregas_academicas.service import EntregasAcademicas
        from app.informes import database as final_db, routes as final_routes
        from app.informes.formats import validate as real_validate
        from tests.test_informes import pdf
        from tests.test_docx import fixture
        from tests.test_eai_archivos_reales import pdf_exact_size
        stack.callback(engine.dispose)
        def dispose():
            for module in (database,final_db):
                if module._factory is not None: module._factory.kw['bind'].dispose()
        stack.callback(dispose)
        old=dict(app.dependency_overrides)
        def restore(): app.dependency_overrides.clear(); app.dependency_overrides.update(old)
        stack.callback(restore)
        stack.enter_context(patch('app.services.estado_practica_service.enviar_push_notificacion',return_value=0))
        state={'trace':[], 'kill_confirm':False, 'number':0}
        worker_state=local()
        def traced_validate(data,fmt):
            state['trace'].append('validate')
            key=UUID(str(worker_state.last_key))
            visible=pg.sql(f"SELECT estado FROM public.entrega_academica WHERE id_entrega='{key}'").stdout.strip()
            if visible!='RESERVADA': raise AssertionError('Reserva no persistida antes del parser')
            return real_validate(data,fmt)
        # Instrumentacion, no simulacion: ejecuta los parsers originales y sus subprocess.
        stack.enter_context(patch('app.entregas_academicas.service.validate',side_effect=traced_validate))
        def before_cursor(conn,cursor,statement,params,context,many):
            for name in ('reservar','confirmar'):
                if 'SELECT entregas_academicas_privadas.'+name+'(' in statement:
                    state['trace'].append(name)
                    if name=='reservar': worker_state.last_key=params['k']
                    if name=='confirmar' and state['kill_confirm']:
                        state['kill_confirm']=False
                        pid=conn.connection.driver_connection.info.backend_pid
                        pg.sql(f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid={pid} AND usename='eai_files_login' AND datname='{pg.database}';")
        client=stack.enter_context(TestClient(app))
        def headers(actor=9100,key=None):
            h={'Authorization':'Bearer '+create_access_token(actor)}
            if key: h['Idempotency-Key']=str(key)
            return h
        class FilesTests(unittest.TestCase):
            def setUp(self):
                state['number']+=1; self.p=9600+state['number']; state['trace']=[]; state['kill_confirm']=False
                pg.sql(f"INSERT INTO public.practica(id_practica,id_estudiante,id_centro,id_gestor,id_docente,id_estado_actual,fecha_termino) SELECT {self.p},9100,9100,9101,9102,id_estado,(clock_timestamp() AT TIME ZONE 'America/Santiago')::date-1 FROM public.estado_practica WHERE nombre='EN_CURSO';")
                self.temp=tempfile.TemporaryDirectory(prefix='practicalink-eai-private-'); self.addCleanup(self.temp.cleanup)
                self.storage=PrivateStorage(self.temp.name,state['trace'])
                app.dependency_overrides[routes.get_storage]=lambda:self.storage
                app.dependency_overrides[final_routes.get_storage]=lambda:self.storage
                self.base=f'/practicas/{self.p}/entregas-academicas'
                self.i=self.new_activity()
                self.data=pdf(); self.key=uuid4()
                # Crear factory/preflight reales antes de instalar listener de fallo.
                with SessionLocal() as db: self.assertTrue(db.execute(database.PREFLIGHT).scalar_one() is False)
                if database._factory is None:
                    dependency=database.get_entregas_db(); next(dependency); dependency.close()
                self.eai_engine=database._factory.kw['bind']
                event.listen(self.eai_engine,'before_cursor_execute',before_cursor)
                self.addCleanup(lambda:event.remove(self.eai_engine,'before_cursor_execute',before_cursor))
                state['trace'].clear()
            def new_activity(self):
                created=client.post(self.base,json={'titulo':'Archivo sintetico','instrucciones':'Sinteticas','apertura':'2026-01-01T00:00:00Z','plazo':'2099-01-01T00:00:00Z'},headers=headers(9102,uuid4()))
                self.assertEqual(created.status_code,201); i=created.json()['id_actividad']
                self.assertEqual(client.post(self.base+f'/{i}/publicacion',json={'revision_esperada':1},headers=headers(9102,uuid4())).status_code,200)
                return i
            def upload(self,data=None,key=None,fmt='PDF',version=0,config=2,mime=None,name=None):
                mime=mime or ('application/pdf' if fmt=='PDF' else 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
                name=name or ('archivo.pdf' if fmt=='PDF' else 'archivo.docx')
                return client.post(self.base+f'/{self.i}/entregas',content=self.data if data is None else data,headers={**headers(key=key or self.key),
                    'Content-Type':mime,'Nombre-Archivo':name,'Version-Esperada':str(version),'Revision-Configuracion':str(config)})
            def attempt(self,key=None):
                r=client.get(self.base+f'/{self.i}/entregas/{key or self.key}',headers=headers())
                self.assertEqual(r.status_code,200); return r.json()
            def object_key(self,key=None): return f'practicas/{self.p}/academicas/{self.i}/{key or self.key}.pdf'
            def expire(self,key=None):
                # SOLO fixture local: adelanta vencimiento de reserva, nunca el reloj/reglas.
                pg.sql(f"UPDATE public.entrega_academica SET vence=clock_timestamp()-interval '1 second' WHERE id_entrega='{key or self.key}';")
            def cleanup(self):
                raw=pg.sql('SET ROLE pl_eai_cleanup; SELECT entregas_academicas_privadas.limpiar();').stdout.strip()
                entries=json.loads(raw)['objetos']
                for item in entries: self.storage.delete(item['objeto'])
                return entries
            def test_pdf_real_orden_hash_descarga_y_replay(self):
                r=self.upload(); self.assertEqual(r.status_code,200)
                self.assertEqual(state['trace'][:5],['reservar','validate','put','read','confirmar'])
                self.assertEqual(self.storage.read(self.object_key()),self.data)
                response=client.get(self.base+f'/{self.i}/versiones/1/archivo',headers=headers(9101))
                self.assertEqual(response.status_code,200); self.assertEqual(response.content,self.data)
                state['trace'].clear(); self.assertEqual(self.upload().status_code,200)
                self.assertEqual(state['trace'],['reservar']); self.assertEqual(self.attempt()['estado'],'CONFIRMADA')
            def test_pdf_reenvio_observado_preserva_ambas_versiones(self):
                r=self.upload(); self.assertEqual(r.status_code,200); ent=r.json()
                rv=client.post(self.base+f'/{self.i}/revisiones/inicio',json={'id_entrega':ent['id_entrega'],'id_documento':ent['id_documento'],'version':1},headers=headers(9102,uuid4())).json()['id_revision']
                self.assertEqual(client.post(self.base+f'/{self.i}/revisiones/{rv}/resolucion',json={'resultado':'CON_OBSERVACIONES','observaciones':'Corregir'},headers=headers(9102,uuid4())).status_code,200)
                from pypdf import PdfWriter
                writer=PdfWriter(); writer.add_blank_page(width=120,height=120)
                buffer=io.BytesIO(); writer.write(buffer); corrected=buffer.getvalue()
                self.assertNotEqual(hashlib.sha256(corrected).hexdigest(),hashlib.sha256(self.data).hexdigest())
                self.assertEqual(self.upload(data=corrected,key=uuid4(),version=1).status_code,200)
                for version,data in [(1,self.data),(2,corrected)]:
                    r=client.get(self.base+f'/{self.i}/versiones/{version}/archivo',headers=headers(9101))
                    self.assertEqual(r.status_code,200); self.assertEqual(r.content,data)
                self.assertEqual(self.upload(key=uuid4(),version=2).status_code,409)
            def test_doble_post_con_pdf_real_es_idempotente_y_version_unica(self):
                with ThreadPoolExecutor(max_workers=2) as pool:
                    responses=list(pool.map(lambda _:self.upload(),range(2)))
                self.assertEqual([r.status_code for r in responses],[200,200])
                self.assertEqual(responses[0].json(),responses[1].json())
                self.assertEqual(len(list(self.storage.root.iterdir())),1)
                self.i=self.new_activity()
                keys=[uuid4(),uuid4()]
                with ThreadPoolExecutor(max_workers=2) as pool:
                    statuses=sorted(r.status_code for r in pool.map(lambda key:self.upload(key=key),keys))
                self.assertEqual(statuses,[200,409])
                self.assertEqual(pg.sql(f"SELECT count(*) FROM public.entrega_academica WHERE id_actividad={self.i} AND estado='CONFIRMADA'").stdout.strip(),'1')
            def test_pdf_exactamente_10mib_y_un_byte_extra(self):
                data=pdf_exact_size(); self.assertEqual(self.upload(data=data).status_code,200)
                self.assertEqual(self.upload(data=data+b'x',key=uuid4()).status_code,413)
            def test_pdf_corrupto_cifrado_activo_cancelan_reserva(self):
                for data in [b'%PDF-1.7\ncorrupto',pdf(encrypted=True),pdf(active=True)]:
                    k=uuid4(); self.assertEqual(self.upload(data=data,key=k).status_code,422)
                    self.assertEqual(self.attempt(k)['estado'],'CANCELADA')
                self.assertFalse(list(self.storage.root.iterdir()))
            def test_falsificacion_extension_y_mime_rechazada(self):
                for mime,name,status in [('application/msword','archivo.doc',415),('application/pdf','archivo.docx',422),
                    ('application/vnd.openxmlformats-officedocument.wordprocessingml.document','archivo.pdf',422)]:
                    self.assertEqual(self.upload(mime=mime,name=name).status_code,status)
                self.assertEqual(self.upload(data=fixture(),mime='application/pdf',name='archivo.pdf').status_code,422)
                self.assertFalse(list(self.storage.root.iterdir()))
            def test_docx_real_valido_debe_confirmar_sin_fallback(self):
                response=self.upload(data=fixture(),fmt='DOCX')
                if response.status_code==503:
                    self.assertEqual(self.attempt()['estado'],'RESERVADA')
                    self.assertFalse(list(self.storage.root.iterdir()))
                self.assertEqual(response.status_code,200)
            def test_docx_contenido_falso_debe_rechazarse_como_invalido(self):
                self.assertEqual(self.upload(data=self.data,fmt='DOCX').status_code,422)
            def test_storage_inmutable_hash_no_upsert(self):
                self.assertEqual(self.upload().status_code,200)
                with self.assertRaises(HTTPException): self.storage.put(self.object_key(),b'otro',hashlib.sha256(b'otro').hexdigest(),'application/pdf')
                self.assertEqual(self.storage.read(self.object_key()),self.data)
            def test_caida_storage_tras_put_deja_reserva_y_recupera_mismo_intento(self):
                self.storage.fail_after_put=True; self.assertEqual(self.upload().status_code,503)
                self.assertEqual(self.attempt()['estado'],'RESERVADA'); self.assertTrue(self.storage.path(self.object_key()).exists())
                self.storage.fail_after_put=False; self.assertEqual(self.upload().status_code,200)
                self.assertEqual(self.attempt()['estado'],'CONFIRMADA')
            def test_perdida_real_conexion_pg_antes_de_confirmar_no_duplica(self):
                state['kill_confirm']=True; self.assertEqual(self.upload().status_code,503)
                self.assertEqual(self.attempt()['estado'],'RESERVADA')
                self.assertTrue(self.storage.path(self.object_key()).exists())
                self.assertEqual(self.upload().status_code,200); self.assertEqual(self.attempt()['estado'],'CONFIRMADA')
            def test_http_incierto_y_get_fallido_preservan_confirmacion(self):
                original=EntregasAcademicas.entregar
                def lost(service,*args,**kwargs):
                    original(service,*args,**kwargs); raise HTTPException(503,'Respuesta perdida sintetica')
                with patch.object(EntregasAcademicas,'entregar',lost): self.assertEqual(self.upload().status_code,503)
                with patch.object(EntregasAcademicas,'intento',side_effect=HTTPException(503,'Lectura temporal')):
                    self.assertEqual(client.get(self.base+f'/{self.i}/entregas/{self.key}',headers=headers()).status_code,503)
                self.assertEqual(self.attempt()['estado'],'CONFIRMADA')
                state['trace'].clear(); self.assertEqual(self.upload().status_code,200); self.assertEqual(state['trace'],['reservar'])
            def test_hash_storage_corrupto_no_confirma_y_descarga_no_libera(self):
                self.storage.corrupt_read=True; self.assertEqual(self.upload().status_code,503)
                self.assertEqual(self.attempt()['estado'],'RESERVADA')
                self.storage.corrupt_read=False; self.assertEqual(self.upload().status_code,200)
                self.storage.corrupt_read=True
                self.assertEqual(client.get(self.base+f'/{self.i}/versiones/1/archivo',headers=headers()).status_code,503)
            def test_huerfano_limpieza_reintenta_y_no_borra_confirmados(self):
                self.storage.fail_after_put=True; self.assertEqual(self.upload().status_code,503)
                orphan=self.object_key(); self.expire(); self.storage.fail_delete=True
                with self.assertRaises(ConnectionError): self.cleanup()
                self.assertTrue(self.storage.path(orphan).exists()); self.assertEqual(self.attempt()['estado'],'CANCELADA')
                self.storage.fail_delete=False; self.expire(); self.cleanup(); self.assertFalse(self.storage.path(orphan).exists())
                # Subida tardia tras limpieza: tombstone permite volver a borrar.
                self.storage.fail_after_put=False; self.storage.put(orphan,self.data,hashlib.sha256(self.data).hexdigest(),'application/pdf')
                self.expire(); self.cleanup(); self.assertFalse(self.storage.path(orphan).exists())
                key=uuid4(); self.assertEqual(self.upload(key=key).status_code,200)
                self.assertEqual(self.cleanup(),[]); self.assertTrue(self.storage.path(self.object_key(key)).exists())
            def test_descarga_reasignada_entre_io_y_comprobacion(self):
                self.assertEqual(self.upload().status_code,200)
                original=self.storage.read
                def changed(key):
                    data=original(key); pg.sql(f"SET ROLE pl_s41_docente_executor; SELECT docente_privado.fn_gestionar_asignacion({self.p},9101,9103,'Reasignacion sintetica');"); return data
                with patch.object(self.storage,'read',side_effect=changed):
                    self.assertEqual(client.get(self.base+f'/{self.i}/versiones/1/archivo',headers=headers(9102)).status_code,403)
                self.assertEqual(client.get(self.base+f'/{self.i}/versiones/1/archivo',headers=headers(9103)).status_code,200)
            def test_preflight_9_y_14_compatibilidad_exacta_sin_relajar_acl(self):
                all_required=database._REQUIRED
                required9=','.join("('entregas_academicas_privadas."+v+"')" for v in database.SIGNATURES[:9])
                old=str(database.PREFLIGHT).replace(all_required,required9)
                with SessionLocal() as db:
                    db.execute(text('SET LOCAL ROLE pl_eai_executor'))
                    self.assertFalse(db.execute(text(old)).scalar_one()); self.assertTrue(db.execute(database.PREFLIGHT).scalar_one())
                with SessionLocal() as db:
                    for sig in database.SIGNATURES[9:]: db.execute(text('REVOKE EXECUTE ON FUNCTION entregas_academicas_privadas.'+sig+' FROM pl_eai_executor'))
                    db.execute(text('SET LOCAL ROLE pl_eai_executor'))
                    self.assertTrue(db.execute(text(old)).scalar_one()); self.assertFalse(db.execute(database.PREFLIGHT).scalar_one())
                    db.rollback()  # Cambios SOLO locales revertidos, ni siquiera persisten en el lab.
                with SessionLocal() as db:
                    db.execute(text('SET LOCAL ROLE pl_eai_executor')); self.assertTrue(db.execute(database.PREFLIGHT).scalar_one())
            def test_informe_final_pdf_real_evaluacion_y_cierre_no_dependen_de_eai(self):
                # Seguimiento observado sigue pendiente, sin bloquear el cierre.
                r=self.upload(); self.assertEqual(r.status_code,200); ent=r.json()
                rv=client.post(self.base+f'/{self.i}/revisiones/inicio',json={'id_entrega':ent['id_entrega'],'id_documento':ent['id_documento'],'version':1},headers=headers(9102,uuid4())).json()['id_revision']
                self.assertEqual(client.post(self.base+f'/{self.i}/revisiones/{rv}/resolucion',json={'resultado':'CON_OBSERVACIONES','observaciones':'Corregir'},headers=headers(9102,uuid4())).status_code,200)
                root=f'/practicas/{self.p}'
                self.assertEqual(client.post(root+'/cierre',json={},headers=headers(9101)).status_code,409)
                response=client.post(root+'/informe-final',content=self.data,headers={**headers(key=uuid4()),'Content-Type':'application/pdf','Nombre-Archivo':'final.pdf','Version-Esperada':'0'})
                self.assertEqual(response.status_code,200); final=response.json()
                ev=client.post(root+'/evaluaciones/inicio',json={'id_documento':final['id_documento'],'version':1},headers=headers(9102,uuid4()))
                self.assertEqual(ev.status_code,200)
                self.assertEqual(client.post(root+'/evaluaciones/'+ev.json()['id_evaluacion']+'/resolucion',json={'resultado':'APROBADO'},headers=headers(9102,uuid4())).status_code,200)
                self.assertEqual(client.post(root+'/cierre',json={},headers=headers(9101)).status_code,200)
                self.assertEqual(client.get(self.base+f'/{self.i}/versiones/1/archivo',headers=headers()).status_code,200)
            if notificaciones:
                def avisos(self):
                    # Observador administrativo SOLO para aserciones del laboratorio.
                    return json.loads(pg.sql(f"SELECT coalesce(jsonb_agg(jsonb_build_array(id_usuario,tipo,id_actividad_academica,id_evento_academico) ORDER BY id_notificacion),'[]') FROM public.notificacion WHERE id_practica={self.p} AND id_evento_academico IS NOT NULL").stdout)

                def test_ciclo_completo_pdf_docx_avisos_y_recuperacion(self):
                    for fmt in ('PDF','DOCX'):
                        if fmt == 'DOCX': self.i = self.new_activity()
                        data = self.data if fmt == 'PDF' else fixture()
                        before = len(self.avisos())
                        self.assertEqual(self.avisos()[-1][:3],[9100,'ENTREGA_ACADEMICA_PUBLICADA',self.i])
                        key = uuid4()
                        r = self.upload(data=data,key=key,fmt=fmt)
                        self.assertEqual(r.status_code,200); ent = r.json()
                        self.assertEqual(self.avisos()[-1][:3],[9102,'ENTREGA_ACADEMICA_ENTREGADA',self.i])
                        self.assertEqual(self.upload(data=data,key=key,fmt=fmt).status_code,200)
                        self.assertEqual(len(self.avisos()),before+1)
                        for version,result in ((1,'CON_OBSERVACIONES'),(2,'APROBADO')):
                            body = {'id_entrega':ent['id_entrega'],'id_documento':ent['id_documento'],'version':version}
                            start = client.post(self.base+f'/{self.i}/revisiones/inicio',json=body,headers=headers(9102,uuid4()))
                            self.assertEqual(start.status_code,200); rv = start.json()['id_revision']
                            resolved = self.base+f'/{self.i}/revisiones/{rv}/resolucion'
                            decision = {'resultado':result}
                            if result == 'CON_OBSERVACIONES': decision['observaciones']='Corregir contenido sintetico'
                            self.assertEqual(client.post(resolved,json=decision,headers=headers(9101,uuid4())).status_code,403)
                            resolve_key = uuid4()
                            response = client.post(resolved,json=decision,headers=headers(9102,resolve_key))
                            self.assertEqual(response.status_code,200)
                            self.assertEqual(self.avisos()[-1][:3],[9100,'ENTREGA_ACADEMICA_REVISADA',self.i])
                            count = len(self.avisos())
                            self.assertEqual(client.post(resolved,json=decision,headers=headers(9102,resolve_key)).json(),response.json())
                            self.assertEqual(len(self.avisos()),count)
                            if version == 1:
                                again = self.upload(data=data,key=uuid4(),fmt=fmt,version=1)
                                self.assertEqual(again.status_code,200); ent = again.json()
                        self.assertEqual(len(self.avisos()),before+4)
                        self.assertEqual(self.upload(data=data,key=uuid4(),fmt=fmt,version=2).status_code,409)
                        detail = client.get(self.base+f'/{self.i}',headers=headers(9101))
                        self.assertEqual(detail.status_code,200)
                        self.assertEqual(detail.json()['resultado_vigente']['resultado'],'APROBADO')
                        for version in (1,2):
                            download = client.get(self.base+f'/{self.i}/versiones/{version}/archivo',headers=headers(9101))
                            self.assertEqual(download.status_code,200); self.assertEqual(download.content,data)
                        self.assertEqual(client.get(self.base+f'/{self.i}',headers=headers(9104)).status_code,403)
                        for actor in (9100,9102):
                            inbox = client.get('/notificaciones',headers=headers(actor))
                            self.assertEqual(inbox.status_code,200)
                            actual = [n for n in inbox.json()['notificaciones'] if n.get('id_actividad_academica') == self.i]
                            expected = [a for a in self.avisos() if a[0] == actor and a[2] == self.i]
                            self.assertEqual({n['id_evento_academico'] for n in actual},{a[3] for a in expected})
                            self.assertTrue(all(n['id_practica'] == self.p for n in actual))
                        # Solo EAI aprobado: nunca permite cerrar sin InformeFinal vigente.
                        self.assertEqual(client.post(f'/practicas/{self.p}/cierre',json={},headers=headers(9101)).status_code,409)
                    self.assertEqual(len({(a[0],a[3]) for a in self.avisos()}),len(self.avisos()))

                def test_aviso_entrega_usa_docente_vigente_y_reautoriza_historial(self):
                    self.assertEqual(self.upload().status_code,200)
                    self.assertEqual(self.avisos()[-1][0],9102)
                    pg.sql(f"SET ROLE pl_s41_docente_executor; SELECT docente_privado.fn_gestionar_asignacion({self.p},9101,9103,'Cambio sintetico de docente');")
                    self.assertEqual(client.get(self.base+f'/{self.i}',headers=headers(9102)).status_code,403)
                    created = client.post(self.base,json={'titulo':'Nueva actividad','instrucciones':'Sinteticas','apertura':'2026-01-01T00:00:00Z','plazo':'2099-01-01T00:00:00Z'},headers=headers(9103,uuid4()))
                    self.assertEqual(created.status_code,201); self.i = created.json()['id_actividad']
                    self.assertEqual(client.post(self.base+f'/{self.i}/publicacion',json={'revision_esperada':1},headers=headers(9103,uuid4())).status_code,200)
                    r = self.upload(key=uuid4()); self.assertEqual(r.status_code,200)
                    self.assertEqual(self.avisos()[-1][:3],[9103,'ENTREGA_ACADEMICA_ENTREGADA',self.i])
                    ent = r.json()
                    body = {'id_entrega':ent['id_entrega'],'id_documento':ent['id_documento'],'version':1}
                    self.assertEqual(client.post(self.base+f'/{self.i}/revisiones/inicio',json=body,headers=headers(9102,uuid4())).status_code,403)
                    self.assertEqual(client.post(self.base+f'/{self.i}/revisiones/inicio',json=body,headers=headers(9103,uuid4())).status_code,200)
                    # El aviso anterior permanece historico; no se duplica ni se reasigna.
                    self.assertEqual([a[0] for a in self.avisos() if a[1]=='ENTREGA_ACADEMICA_ENTREGADA'],[9102,9103])

                def test_fallo_emisor_revierte_confirmacion_evento_y_aviso(self):
                    before = self.avisos()
                    # Fallo inyectado en PostgreSQL, no simulacion de commit/Storage.
                    pg.sql(f"""CREATE FUNCTION public.eai_lab_fallo_aviso() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
                      IF NEW.id_practica={self.p} AND NEW.tipo='ENTREGA_ACADEMICA_ENTREGADA' THEN
                        RAISE EXCEPTION 'fallo sintetico emisor'; END IF; RETURN NEW; END $$;
                      CREATE TRIGGER eai_lab_fallo_aviso BEFORE INSERT ON public.notificacion
                        FOR EACH ROW EXECUTE FUNCTION public.eai_lab_fallo_aviso();""")
                    try:
                        self.assertEqual(self.upload().status_code,503)
                        self.assertEqual(self.attempt()['estado'],'RESERVADA')
                        self.assertEqual(self.avisos(),before)
                        self.assertEqual(pg.sql(f"SELECT count(*) FROM public.evento_academico WHERE id_actividad={self.i} AND tipo='ENTREGA_CONFIRMADA'").stdout.strip(),'0')
                    finally:
                        pg.sql('DROP TRIGGER eai_lab_fallo_aviso ON public.notificacion; DROP FUNCTION public.eai_lab_fallo_aviso();')
                    self.assertEqual(self.upload().status_code,200)
                    self.assertEqual(len(self.avisos()),len(before)+1)
                    self.assertEqual(self.upload().status_code,200)
                    self.assertEqual(len(self.avisos()),len(before)+1)
        result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(FilesTests))
        print('REAL: parsers originales, FastAPI y PostgreSQL aislado. SUSTITUTO: Storage privado en disco; sin Supabase.',flush=True)
        return 0 if result.wasSuccessful() else 1


if __name__=='__main__': raise SystemExit(main())
