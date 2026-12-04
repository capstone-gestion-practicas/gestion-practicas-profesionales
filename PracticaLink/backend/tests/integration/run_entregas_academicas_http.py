"""EAI HTTP + PostgreSQL 18.6 desechable. Storage y parsers SIMULADOS.
No servidor de red, .env, Supabase, proveedores ni credenciales externas.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import hashlib
import os
from pathlib import Path
import secrets
import sys
from threading import Lock
from unittest.mock import patch
from uuid import uuid4

import run_inicio_practica as lab


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--docker-local',action='store_true',required=True)
    parser.parse_args()
    pg=lab.LocalPostgres('postgres:18.6')
    try:
        pg.start()
        for path in sorted((lab.ROOT/'PracticaLink/supabase/migrations').glob('*.sql')):
            if '20261103130000' < path.name[:14] <= '20261203110000':
                pg.sql('BEGIN;\n'+path.read_text()+'\nCOMMIT;')
        pg.sql((Path(__file__).parent/'entregas_academicas_individuales.sql').read_text())
        return http_cases(pg)
    finally:
        pg.close()


def http_cases(pg):
    sys.path.insert(0,str(lab.ROOT/'PracticaLink/backend'))
    from sqlalchemy.engine import URL
    from pydantic_settings import DotEnvSettingsSource
    from fastapi import HTTPException
    from fastapi.testclient import TestClient
    password=secrets.token_hex(32)
    pg.sql(f"CREATE ROLE eai_http_login LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '{password}'; GRANT pl_eai_executor TO eai_http_login;")
    def url(user,secret):
        return URL.create('postgresql+psycopg',username=user,password=secret,host=pg.host,
                          database='ep04_integration',port=5432).render_as_string(hide_password=False)

    class MemoryStorage:
        def __init__(self): self.objects={}; self.lock=Lock()
        def verify(self,mime=None): pass
        def put(self,key,data,digest,mime):
            if hashlib.sha256(data).hexdigest()!=digest: raise HTTPException(409,'Hash incorrecto')
            with self.lock:
                if key in self.objects and self.objects[key]!=data: raise HTTPException(409,'Sobrescritura rechazada')
                self.objects[key]=data
        def read(self,key):
            with self.lock: return self.objects[key]

    checks=0
    with ExitStack() as stack:
        stack.enter_context(patch.object(DotEnvSettingsSource,'_read_env_files',return_value={}))
        stack.enter_context(patch.dict(os.environ,{
            'SUPABASE_DATABASE_URL':url('postgres',pg.admin_password),
            'ENTREGAS_ACADEMICAS_DATABASE_URL':url('eai_http_login',password),
            'JWT_SECRET_KEY':secrets.token_hex(64),
        },clear=True))
        from app.main import app
        from app.core.database import get_db,engine,SessionLocal
        from app.core.security import create_access_token
        from app.entregas_academicas import database,routes
        from app.entregas_academicas.service import EntregasAcademicas
        old=dict(app.dependency_overrides)
        def restore(): app.dependency_overrides.clear(); app.dependency_overrides.update(old)
        stack.callback(restore); stack.callback(engine.dispose)
        def dispose():
            if database._factory is not None: database._factory.kw['bind'].dispose()
        stack.callback(dispose)
        storage=MemoryStorage()
        app.dependency_overrides[routes.get_storage]=lambda:storage
        # Contexto lee exclusivamente la base nueva local; el ejecutor EAI real no se sustituye.
        def context_db():
            with SessionLocal() as db: yield db
        app.dependency_overrides[get_db]=context_db
        stack.enter_context(patch('app.entregas_academicas.service.validate',side_effect=lambda data,fmt:hashlib.sha256(data).hexdigest()))
        client=stack.enter_context(TestClient(app))
        base='/practicas/9109/entregas-academicas'
        def headers(actor,key=None):
            result={'Authorization':'Bearer '+create_access_token(actor)}
            if key: result['Idempotency-Key']=str(key)
            return result
        def expect(response,status):
            nonlocal checks
            if response.status_code!=status: raise AssertionError(f'HTTP {response.status_code}, expected {status}: {response.text[:200]}')
            if any(word in response.text for word in [password,pg.admin_password,'practicas/9109/academicas/','sha256','objeto']):
                raise AssertionError('Private metadata leaked')
            checks+=1
            return response.json() if response.headers.get('content-type','').startswith('application/json') else response.content
        def create(title):
            body={'titulo':title,'instrucciones':'Sinteticas','apertura':'2026-01-01T00:00:00Z','plazo':'2099-01-01T00:00:00Z'}
            key=uuid4()
            first=expect(client.post(base,json=body,headers=headers(9102,key)),201)
            second=expect(client.post(base,json=body,headers=headers(9102,key)),201)
            if first!=second: raise AssertionError('Creation replay differs')
            i=first['id_actividad']
            before=pg.sql(f"SELECT count(*) FROM public.evento_academico WHERE id_actividad={i}").stdout.strip()
            recovery=expect(client.get(base+f'/{i}/operaciones/{key}',headers=headers(9102)),200)
            if recovery['resultado']!=first: raise AssertionError('Original management result changed')
            if pg.sql(f"SELECT count(*) FROM public.evento_academico WHERE id_actividad={i}").stdout.strip()!=before:
                raise AssertionError('GET recovery wrote an event')
            expect(client.post(base+f'/{i}/publicacion',json={'revision_esperada':1},headers=headers(9102,uuid4())),200)
            return i
        def upload(i,key,version=0,config=2,fmt='PDF'):
            mime='application/pdf' if fmt=='PDF' else 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            name='sintetico.pdf' if fmt=='PDF' else 'sintetico.docx'
            return client.post(base+f'/{i}/entregas',content=b'synthetic-parser-mocked',headers={**headers(9100,key),
                'Content-Type':mime,'Version-Esperada':str(version),'Revision-Configuracion':str(config),'Nombre-Archivo':name})
        def start(i,ent):
            result=expect(client.post(base+f'/{i}/revisiones/inicio',json={'id_entrega':ent['id_entrega'],'id_documento':ent['id_documento'],'version':ent['version']},headers=headers(9102,uuid4())),200)
            return result['id_revision']
        i=create('HTTP ciclo')
        for actor in (9100,9101,9102):
            expect(client.get(base+f'/{i}',headers=headers(actor)),200)
            listed=expect(client.get(base+'?limit=1&offset=0&estado=PUBLICADA',headers=headers(actor)),200)
            if len(listed['items'])!=1 or not listed['hay_mas'] or 'total' in listed:
                raise AssertionError('Incorrect real SQL pagination')
        expect(client.get(base+'?limit=101',headers=headers(9102)),400)
        if expect(client.get(base+'?estado=BORRADOR',headers=headers(9100)),200)['items']:
            raise AssertionError('Draft exposed')
        for actor in (9103,9104,9105,9106): expect(client.get(base+f'/{i}',headers=headers(actor)),403)
        expect(client.post(base,json={'titulo':'No','instrucciones':'No','apertura':'2026-01-01T00:00:00Z','plazo':'2099-01-01T00:00:00Z'},headers=headers(9101,uuid4())),403)
        key=uuid4(); first=expect(upload(i,key),200); expect(upload(i,key),200)
        expect(upload(i,uuid4(),version=1),409)  # Solo tras observaciones.
        rev=start(i,first)
        resolution=uuid4()
        body={'resultado':'CON_OBSERVACIONES','observaciones':'Corregir'}
        for _ in range(2): expect(client.post(base+f'/{i}/revisiones/{rev}/resolucion',json=body,headers=headers(9102,resolution)),200)
        expect(client.patch(base+f'/{i}',json={'revision_esperada':2,'instrucciones':'Version segunda'},headers=headers(9102,uuid4())),200)
        expect(upload(i,uuid4(),version=1,config=2),409)
        second=expect(upload(i,uuid4(),version=1,config=3,fmt='DOCX'),200)
        expect(client.get(base+f'/{i}/versiones/1/archivo',headers=headers(9101)),200)
        versions=expect(client.get(base+f'/{i}/versiones?limit=1&offset=0',headers=headers(9100)),200)
        if versions['items'][0]['version']!=2 or not versions['hay_mas']: raise AssertionError('Version pagination failed')
        history=expect(client.get(base+f'/{i}/revisiones?limit=1&offset=0',headers=headers(9101)),200)
        if history['items'][0]['version']!=1: raise AssertionError('Review history lost')
        student_events=expect(client.get(base+f'/{i}/eventos?limit=100',headers=headers(9100)),200)
        if any(x['tipo']=='CREADA' for x in student_events['items']): raise AssertionError('Draft event leaked')
        expect(client.get(base+f'/{i}/operaciones/{uuid4()}',headers=headers(9102)),404)
        expect(client.get(base+f'/{i}/operaciones/{uuid4()}',headers=headers(9101)),403)
        expect(client.get('/practicas/9108/entregas-academicas/'+str(i)+'/versiones',headers=headers(9100)),404)
        rev=start(i,second)
        expect(client.post(base+f'/{i}/revisiones/{rev}/resolucion',json={'resultado':'APROBADO'},headers=headers(9102,uuid4())),200)
        expect(upload(i,uuid4(),version=2,config=3),409)
        expect(client.post(base+f'/{i}/cancelacion',json={'revision_esperada':3,'motivo':'No'},headers=headers(9102,uuid4())),409)
        # Confirmacion ya persistida, HTTP incierto y GET inicialmente fallido.
        i=create('HTTP incierto'); key=uuid4(); original=EntregasAcademicas.entregar
        def lost_response(self,*args,**kwargs):
            original(self,*args,**kwargs)
            raise HTTPException(503,'Resultado incierto')
        with patch.object(EntregasAcademicas,'entregar',lost_response): expect(upload(i,key),503)
        with patch.object(EntregasAcademicas,'intento',side_effect=HTTPException(503,'Lectura fallida')):
            expect(client.get(base+f'/{i}/entregas/{key}',headers=headers(9100)),503)
        recovered=expect(client.get(base+f'/{i}/entregas/{key}',headers=headers(9100)),200)
        if recovered['estado']!='CONFIRMADA': raise AssertionError('Confirmed creation lost')
        # Dos POST simultaneos conservan una sola version.
        i=create('HTTP concurrencia')
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses=sorted(r.status_code for r in pool.map(lambda key:upload(i,key),[uuid4(),uuid4()]))
        if statuses!=[200,409]: raise AssertionError('Unexpected concurrent delivery statuses')
        checks+=1
        raw=pg.sql(f"SELECT count(*) FROM public.entrega_academica WHERE id_actividad={i} AND estado='CONFIRMADA'").stdout.strip()
        if raw!='1': raise AssertionError('Duplicate confirmed version')
        checks+=1
        # Reasignacion real entre autorizacion de descarga e I/O: no liberar bytes.
        original_read=storage.read
        def reassigned_read(object_key):
            data=original_read(object_key)
            pg.sql("SET ROLE pl_s41_docente_executor; SELECT docente_privado.fn_gestionar_asignacion(9109,9101,9103,'Reasignacion sintetica durante descarga');")
            return data
        with patch.object(storage,'read',side_effect=reassigned_read):
            expect(client.get(base+f'/{i}/versiones/1/archivo',headers=headers(9102)),403)
        expect(client.get(base+f'/{i}/eventos',headers=headers(9102)),403)
        expect(client.get(base+f'/{i}/eventos',headers=headers(9103)),200)
        # Cambio de identidad entre peticiones no permite recuperar el intento ajeno.
        expect(client.get(base+f'/{i}/entregas/{key}',headers=headers(9104)),403)
        print(f'PASS {checks} HTTP checks: FastAPI + PostgreSQL 18.6 real, dedicated executor; Storage/parsers mocked.',flush=True)
        print('No remote Supabase, deployed migrations, provider calls or real document validation.',flush=True)
        return 0


if __name__=='__main__':
    raise SystemExit(main())
