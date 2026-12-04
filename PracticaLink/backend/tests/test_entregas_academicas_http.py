import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

os.environ.setdefault('SUPABASE_DATABASE_URL', 'postgresql+psycopg://synthetic:synthetic@localhost/synthetic')
os.environ.setdefault('JWT_SECRET_KEY', 'synthetic-unit-test-key')
import jwt
from fastapi import HTTPException
from fastapi.testclient import TestClient
from app.main import app
from app.core.config import settings
from app.core.database import get_db
from app.core.security import create_access_token
from app.entregas_academicas import routes
from app.informes.formats import Download
from tests.test_entregas_academicas import KEY, REV, NOW, DATA, activity, delivery, detail, revision

BASE='/practicas/7/entregas-academicas'


class RoutesTests(unittest.TestCase):
    def setUp(self):
        self.overrides=dict(app.dependency_overrides); self.addCleanup(self.restore)
        self.enterContext(patch.object(settings,'jwt_secret_key','synthetic-unit-test-key-at-least-forty-eight-bytes-long'))
        self.service=MagicMock(); self.storage=MagicMock()
        app.dependency_overrides[routes.get_service]=lambda:self.service
        app.dependency_overrides[routes.get_storage]=lambda:self.storage
        app.dependency_overrides[get_db]=lambda:MagicMock()
        self.context=dict(usuario=dict(id_usuario=12),roles=['DOCENTE'],perfil=None)
        context_patch=patch('app.core.permissions.obtener_contexto_usuario',side_effect=lambda **kwargs:self.context)
        context_patch.start(); self.addCleanup(context_patch.stop)
        self.client=TestClient(app)
        self.service.consultar.return_value=detail(); self.service.gestionar.return_value=activity()
        self.headers={'Authorization':'Bearer '+create_access_token(12),'Idempotency-Key':str(KEY)}

    def restore(self):
        app.dependency_overrides.clear(); app.dependency_overrides.update(self.overrides)

    def session(self, actor, roles):
        self.context=dict(usuario=dict(id_usuario=actor),roles=roles,perfil=dict(id_estudiante=10) if 'ESTUDIANTE' in roles else None)
        self.headers['Authorization']='Bearer '+create_access_token(actor)

    def test_bearer_missing_invalid_expired_and_wrong_algorithm(self):
        for header in [None,'Bearer invalid','Basic invalid',
                       'Bearer '+jwt.encode({'sub':'12','exp':datetime.now(timezone.utc)-timedelta(seconds=5)},settings.jwt_secret_key,algorithm=settings.jwt_algorithm),
                       'Bearer '+jwt.encode({'sub':'12'},settings.jwt_secret_key,algorithm='HS384')]:
            with self.subTest(kind='absent' if header is None else 'invalid'):
                response=self.client.get(BASE+'/5',headers={} if header is None else {'Authorization':header})
                self.assertEqual(response.status_code,401); self.assertEqual(response.headers['Cache-Control'],'no-store')
        self.service.consultar.assert_not_called()

    def test_read_roles_and_multirole(self):
        for roles in [['ESTUDIANTE'],['DOCENTE'],['GESTOR'],['ADMINISTRADOR','DOCENTE'],['ADMINISTRADOR'],['OTRO']]:
            with self.subTest(roles=roles):
                self.session(12,roles)
                response=self.client.get(BASE+'/5',headers=self.headers)
                self.assertEqual(response.status_code,403 if roles in [['ADMINISTRADOR'],['OTRO']] else 200)

    def test_session_identity_mismatch_never_uses_other_context(self):
        self.context['usuario']['id_usuario']=99
        self.assertEqual(self.client.get(BASE+'/5',headers=self.headers).status_code,403)
        self.service.consultar.assert_not_called()

    def test_sql_authorization_error_not_replaced_by_role_check(self):
        for roles in [['ESTUDIANTE'],['DOCENTE'],['GESTOR']]:
            self.session(12,roles); self.service.consultar.side_effect=HTTPException(403,'Sin acceso')
            self.assertEqual(self.client.get(BASE+'/5',headers=self.headers).status_code,403)

    def test_query_cannot_supply_identity_or_arbitrary_return_url(self):
        for query in ['id_actor=99', 'returnUrl=https://example.invalid', 'id_estudiante=99']:
            response=self.client.get(BASE+'/5?'+query,headers=self.headers)
            self.assertEqual(response.status_code,400)
        self.service.consultar.assert_not_called()

    def test_create_uses_session_actor_and_closed_payload(self):
        payload=dict(titulo='Actividad',instrucciones='Texto',apertura='2026-12-03T09:00:00-03:00',plazo='2026-12-04T09:00:00-03:00')
        response=self.client.post(BASE,json=payload,headers={**self.headers,'Id-Actor':'99'})
        self.assertEqual(response.status_code,201)
        self.assertEqual(self.service.gestionar.call_args.args[:6],(7,12,KEY,'CREAR',None,0))
        self.assertNotIn('creada_por',response.json())
        for forbidden in ['id_actor','id_estudiante','id_docente','objeto','url']:
            self.assertEqual(self.client.post(BASE,json={**payload,forbidden:'99'},headers=self.headers).status_code,400)

    def test_non_teacher_cannot_program_or_review(self):
        for actor,roles in [(10,['ESTUDIANTE']),(11,['GESTOR']),(13,['ADMINISTRADOR'])]:
            self.session(actor,roles)
            self.assertEqual(self.client.post(BASE+'/5/publicacion',json={'revision_esperada':1},headers=self.headers).status_code,403)
            self.assertEqual(self.client.post(BASE+'/5/revisiones/inicio',json={'id_entrega':str(KEY),'id_documento':30,'version':1},headers=self.headers).status_code,403)
        self.service.gestionar.assert_not_called(); self.service.iniciar.assert_not_called()

    def test_management_operations_preserve_expected_revision(self):
        cases=[('PATCH','/5',{'revision_esperada':2,'titulo':' Nuevo '},'CONFIGURAR',{'titulo':'Nuevo'}),
               ('POST','/5/publicacion',{'revision_esperada':2},'PUBLICAR',{}),
               ('POST','/5/prorroga',{'revision_esperada':2,'plazo':'2026-12-12T00:00:00Z','motivo':' Extender '},'PRORROGAR',{'plazo':'2026-12-12T00:00:00Z','motivo':'Extender'}),
               ('POST','/5/cancelacion',{'revision_esperada':2,'motivo':' Cancelar '},'CANCELAR',{'motivo':'Cancelar'})]
        for method,path,payload,op,expected in cases:
            with self.subTest(op=op):
                self.assertEqual(self.client.request(method,BASE+path,json=payload,headers=self.headers).status_code,200)
                self.assertEqual(self.service.gestionar.call_args.args,(7,12,KEY,op,5,2,expected))

    def test_validation_errors_do_not_echo_input(self):
        response=self.client.post(BASE,json={'titulo':'sensitive-synthetic-content'},headers=self.headers)
        self.assertEqual(response.status_code,400); self.assertNotIn('sensitive-synthetic-content',response.text)
        self.assertEqual(self.client.get('/practicas/0/entregas-academicas/5',headers=self.headers).status_code,400)

    def upload_headers(self):
        return {**self.headers,'Content-Type':'application/pdf','Version-Esperada':'0','Revision-Configuracion':'2','Nombre-Archivo':'sintetico.pdf'}

    def test_upload_is_explicit_student_scoped_and_binary(self):
        self.session(10,['ESTUDIANTE']); self.service.entregar.return_value=delivery(True)
        response=self.client.post(BASE+'/5/entregas',content=DATA,headers={**self.upload_headers(),'Id-Actor':'99'})
        self.assertEqual(response.status_code,200); self.service.propietario.assert_called_once_with(7,10,5,10)
        self.service.entregar.assert_called_once_with(7,10,5,KEY,0,2,'sintetico.pdf',DATA,'PDF',self.storage)
        for private in ['objeto','sha256','id_actor','version_esperada']: self.assertNotIn(private,response.text)

    def test_upload_denies_missing_profile_and_wrong_ownership(self):
        self.session(10,['ESTUDIANTE']); self.context['perfil']=None
        self.assertEqual(self.client.post(BASE+'/5/entregas',content=DATA,headers=self.upload_headers()).status_code,403)
        self.context['perfil']={'id_estudiante':10}; self.service.propietario.side_effect=HTTPException(403,'Otra práctica')
        self.assertEqual(self.client.post(BASE+'/5/entregas',content=DATA,headers=self.upload_headers()).status_code,403)
        self.service.entregar.assert_not_called()

    def test_stream_limit_format_headers_and_non_student(self):
        self.session(10,['ESTUDIANTE'])
        self.assertEqual(self.client.post(BASE+'/5/entregas',content=b'x'*(10485760+1),headers=self.upload_headers()).status_code,413)
        self.assertEqual(self.client.post(BASE+'/5/entregas',content=DATA,headers={**self.upload_headers(),'Content-Type':'application/msword'}).status_code,415)
        self.assertEqual(self.client.post(BASE+'/5/entregas',content=DATA,headers=self.headers).status_code,400)
        self.service.entregar.assert_not_called(); self.session(12,['DOCENTE'])
        self.assertEqual(self.client.post(BASE+'/5/entregas',content=DATA,headers=self.upload_headers()).status_code,403)

    def test_retry_reads_attempt_without_post_or_storage(self):
        self.session(10,['ESTUDIANTE'])
        self.service.intento.return_value={'id_entrega':str(KEY),'id_actividad':5,'estado':'CONFIRMADA','vence':NOW,'confirmada':NOW,'entrega':delivery(True)}
        self.assertEqual(self.client.get(BASE+'/5/entregas/'+str(KEY),headers=self.headers).status_code,200)
        self.service.intento.assert_called_once_with(7,10,5,KEY); self.service.entregar.assert_not_called(); self.storage.put.assert_not_called()

    def test_download_returns_attachment_and_propagates_denial(self):
        self.service.descargar.return_value=Download(DATA,'DOCX','application/vnd.openxmlformats-officedocument.wordprocessingml.document')
        response=self.client.get(BASE+'/5/versiones/1/archivo',headers=self.headers)
        self.assertEqual(response.status_code,200); self.assertEqual(response.content,DATA)
        self.assertIn('v1.docx',response.headers['Content-Disposition']); self.assertEqual(response.headers['X-Content-Type-Options'],'nosniff')
        self.service.descargar.side_effect=HTTPException(403,'Reasignada')
        self.assertEqual(self.client.get(BASE+'/5/versiones/1/archivo',headers=self.headers).status_code,403)

    def test_revisions_use_exact_ids_and_hide_hash(self):
        self.service.iniciar.return_value=revision()
        response=self.client.post(BASE+'/5/revisiones/inicio',json={'id_entrega':str(KEY),'id_documento':30,'version':1},headers=self.headers)
        self.assertEqual(response.status_code,200); self.assertNotIn('sha256',response.text)
        self.assertEqual(self.service.iniciar.call_args.args[:4],(7,12,5,KEY))
        self.service.resolver.return_value=revision(estado='RESUELTA',resultado='CON_OBSERVACIONES',observaciones='Corregir',termino=NOW)
        response=self.client.post(BASE+f'/5/revisiones/{REV}/resolucion',json={'resultado':'CON_OBSERVACIONES','observaciones':' Corregir '},headers=self.headers)
        self.assertEqual(response.status_code,200); self.assertEqual(self.service.resolver.call_args.args[:5],(7,12,5,KEY,REV))

    def test_openapi_new_contract_and_legacy_report_endpoint_remains(self):
        schema=self.client.get('/openapi.json').json()
        self.assertIn('/practicas/{id_practica}/entregas-academicas/{id_actividad}/entregas',schema['paths'])
        self.assertIn('/practicas/{id_practica}/informe-final',schema['paths']); self.assertIn('/practicas/{id_practica}/cierre',schema['paths'])
