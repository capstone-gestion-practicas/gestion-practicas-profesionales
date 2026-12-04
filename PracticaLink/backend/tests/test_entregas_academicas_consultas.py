import unittest
from uuid import uuid4

from fastapi import HTTPException
from pydantic import ValidationError

from app.entregas_academicas.schemas import Pagina, ResumenActividad, VersionConfirmada, EventoAcademico, ActividadDetalle
from tests.test_entregas_academicas import KEY, NOW, activity, delivery, detail, revision
from tests import test_entregas_academicas as fixtures
from tests.test_entregas_academicas_http import BASE
from tests import test_entregas_academicas_http as http_fixtures


def summary(**changes):
    return {k: v for k, v in activity().items() if k not in ('instrucciones','creada_por')} | {
        'entrega_vigente':None,'revision_activa':None,'resultado_vigente':None} | changes


def page(items, limit=20, offset=0, more=False):
    return dict(items=items, limit=limit, offset=offset, hay_mas=more)


def event(**changes):
    return dict(id_evento=1,id_actividad=5,id_entrega=str(KEY),id_revision=None,id_actor=10,origen='USUARIO',
                tipo='ENTREGA_CONFIRMADA',fecha=NOW,motivo=None,revision_config=None,configuracion=None) | changes


def operation(**changes):
    return dict(operacion='CREAR',id_actividad=5,revision_config=1,
                resultado=activity(estado='BORRADOR',revision_config=1)) | changes


class PageSchemasTests(unittest.TestCase):
    def test_bounds_and_more_are_consistent(self):
        for payload in [page([],0),page([],101),page([],20,-1),page([],20,0,True),
                        page([summary(),summary(id_actividad=6)],1),page([],20,0,1)]:
            with self.subTest(payload=payload),self.assertRaises(ValidationError):
                Pagina[ResumenActividad].model_validate(payload)
        self.assertEqual(Pagina[ResumenActividad].model_validate(page([],1,9223372036854775807)).offset,9223372036854775807)

    def test_version_revision_bound_to_document(self):
        raw=delivery(True) | {'revision':revision(id_documento=99)}
        with self.assertRaises(ValidationError): VersionConfirmada.model_validate(raw)

    def test_nested_event_configuration_cannot_reference_other_activity(self):
        with self.assertRaises(ValidationError):
            EventoAcademico.model_validate(event(revision_config=2,configuracion={'antes':None,'despues':activity(id_actividad=99)}))


class PageServiceTests(unittest.TestCase):
    setUp=fixtures.ServiceTests.setUp
    rows=fixtures.ServiceTests.rows

    def test_list_calls_exact_sql_once_with_remote_filter_and_scope(self):
        self.rows(page([summary()],10,40))
        result=self.service.listar(7,12,10,40,'PUBLICADA')
        query,params=self.db.execute.call_args.args
        self.assertIn('listar_actividades(:p,:a,:lim,:despl,:filtro)',str(query))
        self.assertEqual(params,dict(p=7,a=12,lim=10,despl=40,filtro='PUBLICADA'))
        self.assertEqual(result.items[0].id_actividad,5)
        self.assertNotIn('instrucciones',result.model_dump_json())
        self.db.execute.assert_called_once(); self.db.commit.assert_called_once()

    def test_page_mismatch_duplicates_order_filter_and_practice_are_rejected(self):
        invalid=[page([summary()],10,1),page([summary(id_practica=99)],10),
                 page([summary(estado='BORRADOR')],10),page([summary(),summary()],10),
                 page([summary(id_actividad=6),summary(id_actividad=5)],10),page([summary()],10,0,True)]
        for raw in invalid:
            with self.subTest(raw=raw):
                self.db.reset_mock(); self.rows(raw)
                with self.assertRaises(HTTPException) as error: self.service.listar(7,12,10,0,'PUBLICADA')
                self.assertEqual(error.exception.status_code,503); self.db.commit.assert_not_called()

    def test_all_child_pages_use_sql_pagination_and_never_read_tables(self):
        cases=[('versiones','versiones_confirmadas',delivery(True)|{'revision':None}),
               ('revisiones','historial_revisiones',revision()),('eventos','listar_eventos',event())]
        for method,function,item in cases:
            with self.subTest(method=method):
                self.db.reset_mock(); self.rows(page([item],1,2))
                result=getattr(self.service,method)(7,12,5,1,2)
                query,params=self.db.execute.call_args.args
                self.assertIn(function+'(:p,:a,:i,:lim,:despl)',str(query))
                self.assertNotIn('FROM public.',str(query)); self.assertEqual(len(result.items),1)
                self.assertEqual(params,dict(p=7,a=12,i=5,lim=1,despl=2)); self.db.execute.assert_called_once()

    def test_foreign_activity_page_never_commits(self):
        for method,item in [('versiones',delivery(True,id_actividad=99)|{'revision':None}),
                            ('revisiones',revision(id_actividad=99)),('eventos',event(id_actividad=99))]:
            self.db.reset_mock(); self.rows(page([item]))
            with self.assertRaises(HTTPException): getattr(self.service,method)(7,12,5,20,0)
            self.db.commit.assert_not_called()

    def test_version_and_event_order_is_descending(self):
        v1=delivery(True)|{'revision':None}
        v2=delivery(True,id_entrega=str(uuid4()),version=2,version_esperada=1)|{'revision':None}
        for method,items in [('versiones',[v1,v2]),('eventos',[event(id_evento=1),event(id_evento=2)])]:
            self.db.reset_mock(); self.rows(page(items))
            with self.assertRaises(HTTPException): getattr(self.service,method)(7,12,5,20,0)
            self.db.commit.assert_not_called()

    def test_events_public_models_strip_nested_internal_fields(self):
        raw=event(clave='private-key',huella='private-hash',respuesta={'objeto':'private'},revision_config=2,
                  configuracion={'antes':None,'despues':activity(objeto='private',sha256='private')})
        self.rows(page([raw])); encoded=self.service.eventos(7,12,5,20,0).model_dump_json()
        for forbidden in ['private','clave','huella','respuesta','objeto','sha256','creada_por']:
            self.assertNotIn(forbidden,encoded)

    def test_event_snapshot_from_other_practice_never_commits(self):
        self.rows(page([event(revision_config=2,configuracion={'antes':None,'despues':activity(id_practica=99)})]))
        with self.assertRaises(HTTPException): self.service.eventos(7,12,5,20,0)
        self.db.commit.assert_not_called()

    def test_operation_reads_without_replaying_management(self):
        self.rows(operation())
        result=self.service.operacion(7,12,5,KEY)
        query,params=self.db.execute.call_args.args
        self.assertIn('recuperar_gestion(:p,:a,:i,CAST(:k AS uuid))',str(query))
        self.assertEqual(params,dict(p=7,a=12,i=5,k=str(KEY)))
        self.assertEqual(result.resultado.estado,'BORRADOR')
        self.db.execute.assert_called_once()

    def test_incompatible_operation_scope_or_snapshot_rejected(self):
        for raw in [operation(id_actividad=99),operation(resultado=activity(id_practica=99,revision_config=1)),operation(revision_config=2)]:
            self.db.reset_mock(); self.rows(raw)
            with self.assertRaises(HTTPException): self.service.operacion(7,12,5,KEY)
            self.db.commit.assert_not_called()


class PageRoutesTests(unittest.TestCase):
    setUp=http_fixtures.RoutesTests.setUp
    restore=http_fixtures.RoutesTests.restore
    session=http_fixtures.RoutesTests.session

    def test_list_default_and_explicit_filter_pagination(self):
        self.service.listar.return_value=page([summary()])
        response=self.client.get(BASE,headers=self.headers)
        self.assertEqual(response.status_code,200); self.assertNotIn('total',response.json())
        self.service.listar.assert_called_once_with(7,12,20,0,None)
        self.service.listar.return_value=page([],1,100)
        response=self.client.get(BASE+'?limit=1&offset=100&estado=CANCELADA',headers=self.headers)
        self.assertEqual(response.status_code,200)
        self.service.listar.assert_called_with(7,12,1,100,'CANCELADA')

    def test_list_limits_invalid_filter_and_query_actor_rejected(self):
        for query in ['limit=0','limit=101','offset=-1','offset=9223372036854775808','limit=true','estado=EN_CURSO','id_actor=99']:
            with self.subTest(query=query):
                self.assertEqual(self.client.get(BASE+'?'+query,headers=self.headers).status_code,400)
        self.service.listar.assert_not_called()

    def test_child_reads_share_role_context_and_explicit_bounds(self):
        for roles in [['ESTUDIANTE'],['DOCENTE'],['GESTOR'],['ADMINISTRADOR','DOCENTE']]:
            self.session(12,roles)
            for suffix,method in [('versiones','versiones'),('revisiones','revisiones'),('eventos','eventos')]:
                getattr(self.service,method).return_value=page([],10,30)
                response=self.client.get(BASE+'/5/'+suffix+'?limit=10&offset=30',headers=self.headers)
                self.assertEqual(response.status_code,200)
                getattr(self.service,method).assert_called_with(7,12,5,10,30)
        self.session(12,['ADMINISTRADOR'])
        self.assertEqual(self.client.get(BASE+'/5/eventos',headers=self.headers).status_code,403)

    def test_child_unauthorized_and_unknown_resource_are_preserved(self):
        self.service.versiones.side_effect=HTTPException(404,'No disponible')
        self.assertEqual(self.client.get(BASE+'/5/versiones',headers=self.headers).status_code,404)
        self.service.eventos.side_effect=HTTPException(403,'Reasignada')
        self.assertEqual(self.client.get(BASE+'/5/eventos',headers=self.headers).status_code,403)

    def test_recovery_uses_authenticated_actor_key_and_resource(self):
        self.service.operacion.return_value=operation()
        response=self.client.get(BASE+f'/5/operaciones/{KEY}',headers={**self.headers,'Id-Actor':'99'})
        self.assertEqual(response.status_code,200); self.service.operacion.assert_called_once_with(7,12,5,KEY)
        self.service.gestionar.assert_not_called()
        self.assertNotIn('creada_por',response.text)
        self.session(10,['ESTUDIANTE'])
        self.assertEqual(self.client.get(BASE+f'/5/operaciones/{KEY}',headers=self.headers).status_code,403)
        self.session(11,['GESTOR'])
        self.assertEqual(self.client.get(BASE+f'/5/operaciones/{KEY}',headers=self.headers).status_code,403)

    def test_operation_unknown_key_and_invalid_ids(self):
        self.service.operacion.side_effect=HTTPException(404,'No disponible')
        self.assertEqual(self.client.get(BASE+f'/5/operaciones/{KEY}',headers=self.headers).status_code,404)
        self.assertEqual(self.client.get(BASE+'/5/operaciones/invalid',headers=self.headers).status_code,400)

    def test_existing_detail_endpoint_remains_unchanged(self):
        self.service.consultar.return_value=detail()
        self.assertEqual(self.client.get(BASE+'/5',headers=self.headers).json(),ActividadDetalle.model_validate(detail()).model_dump(mode='json'))
