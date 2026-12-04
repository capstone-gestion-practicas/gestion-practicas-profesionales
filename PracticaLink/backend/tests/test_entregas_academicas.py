import hashlib
import os
import unittest
from types import SimpleNamespace
from uuid import UUID
from unittest.mock import MagicMock, patch

os.environ.setdefault('SUPABASE_DATABASE_URL', 'postgresql+psycopg://synthetic:synthetic@localhost/synthetic')
os.environ.setdefault('JWT_SECRET_KEY', 'synthetic-unit-test-key')

from fastapi import HTTPException
from pydantic import ValidationError
from app.entregas_academicas.schemas import CrearActividad, ModificarActividad, ResolverRevision, IniciarRevision
from app.entregas_academicas.service import EntregasAcademicas

KEY = UUID('e1000000-0000-0000-0000-000000000001')
REV = UUID('e1000000-0000-0000-0000-000000000002')
RES = UUID('e1000000-0000-0000-0000-000000000003')
NOW = '2026-12-03T12:00:00+00:00'
DATA = b'synthetic document bytes'
DIGEST = hashlib.sha256(DATA).hexdigest()


def activity(**changes):
    value = dict(id_actividad=5, id_practica=7, id_estudiante=10, creada_por=12, titulo='Actividad',
                 instrucciones='Instrucciones', apertura='2026-12-01T00:00:00+00:00', plazo='2026-12-10T00:00:00+00:00',
                 estado='PUBLICADA', revision_config=2, creada=NOW, modificada=NOW)
    return {**value, **changes}


def delivery(confirmed=False, **changes):
    value = dict(id_entrega=str(KEY), id_actividad=5, id_actor=10, version_esperada=0, revision_config=2,
                 formato='PDF', nombre='sintetico.pdf', tamano=len(DATA), sha256=DIGEST,
                 objeto=f'practicas/7/academicas/5/{KEY}.pdf', estado='RESERVADA', creada=NOW,
                 vence='2026-12-03T12:15:00+00:00', id_documento=None, version=None, confirmada=None)
    if confirmed:
        value.update(estado='CONFIRMADA', id_documento=30, version=1, confirmada=NOW)
    return {**value, **changes}


def revision(**changes):
    return dict(id_revision=str(REV), id_actividad=5, id_entrega=str(KEY), id_documento=30, version=1,
                id_docente=12, estado='EN_CURSO', resultado=None, observaciones=None, motivo=None,
                inicio=NOW, termino=None, sha256=DIGEST) | changes


def detail(**changes):
    return dict(actividad=activity(), entrega_vigente=None, revision_activa=None, resultado_vigente=None) | changes


def db_error(code):
    error = RuntimeError('synthetic private database detail')
    error.orig = SimpleNamespace(sqlstate=code)
    return error


class SchemaTests(unittest.TestCase):
    def test_create_normalizes_text_and_requires_explicit_instants(self):
        raw = dict(titulo='  Actividad  ', instrucciones=' Texto ', apertura='2026-12-01T09:00:00-03:00', plazo='2026-12-02T09:00:00-03:00')
        self.assertEqual(CrearActividad(**raw).titulo, 'Actividad')
        for value in [0, True, '2026-12-01', '2026-12-01T09:00:00', None]:
            with self.subTest(value=value), self.assertRaises(ValidationError):
                CrearActividad(**{**raw, 'apertura': value})

    def test_unknown_actor_and_overlength_are_rejected(self):
        base = dict(titulo='A', instrucciones='B', apertura=NOW, plazo='2026-12-04T00:00:00Z')
        for extra in [dict(id_actor=99), dict(titulo=' '), dict(instrucciones='x'*2001), dict(titulo='x\x00'), dict(apertura='2026-12-05T00:00:00Z')]:
            with self.subTest(keys=list(extra)), self.assertRaises(ValidationError):
                CrearActividad(**{**base, **extra})

    def test_patch_rejects_empty_null_boolean_revision_and_extra_fields(self):
        for payload in [dict(revision_esperada=2), dict(revision_esperada=2, titulo=None),
                        dict(revision_esperada=True, titulo='A'), dict(revision_esperada=2, id_docente=12)]:
            with self.subTest(payload=payload), self.assertRaises(ValidationError):
                ModificarActividad(**payload)

    def test_observations_required_only_when_observed(self):
        self.assertIsNone(ResolverRevision(resultado='APROBADO').observaciones)
        self.assertEqual(ResolverRevision(resultado='CON_OBSERVACIONES', observaciones=' Corregir ').observaciones, 'Corregir')
        for obs in [None, '', ' ', 'x'*2001, '\x00']:
            with self.subTest(length=len(obs or '')), self.assertRaises(ValidationError):
                ResolverRevision(resultado='CON_OBSERVACIONES', observaciones=obs)


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.db = MagicMock()
        self.storage = MagicMock()
        self.storage.read.return_value = DATA
        self.service = EntregasAcademicas(self.db)

    def rows(self, *values):
        self.db.execute.return_value.scalar_one.side_effect = values

    def upload(self, data=DATA, formato='PDF', nombre='sintetico.pdf'):
        return self.service.entregar(7,10,5,KEY,0,2,nombre,data,formato,self.storage)

    def test_exact_management_signature_and_bound_actor(self):
        self.rows(activity(estado='BORRADOR', revision_config=1))
        result = self.service.gestionar(7,12,KEY,'CREAR',None,0,{'titulo':'Actividad'})
        query, params = self.db.execute.call_args.args
        self.assertIn('gestionar(:p,:a,CAST(:k AS uuid),:op,:i,:v,CAST(:d AS jsonb))',str(query))
        self.assertEqual(params['a'],12)
        self.assertNotIn('creada_por',result.model_dump())
        self.db.commit.assert_called_once()

    def test_create_wrong_identity_or_scope_rolls_back(self):
        for changes in [dict(id_practica=999),dict(creada_por=99),dict(revision_config=99)]:
            with self.subTest(changes=changes):
                self.db.reset_mock(); self.rows(activity(estado='BORRADOR',revision_config=1) | changes)
                with self.assertRaises(HTTPException) as error:
                    self.service.gestionar(7,12,KEY,'CREAR',None,0,{})
                self.assertEqual(error.exception.status_code,503)
                self.db.commit.assert_not_called()

    def test_scope_and_current_document_are_validated_before_commit(self):
        invalid = []
        raw = detail(); raw['actividad']=activity(id_practica=99); invalid.append(raw)
        raw = detail(); raw['entrega_vigente']=delivery(True); raw['resultado_vigente']=revision(); invalid.append(raw)
        for raw in invalid:
            self.db.reset_mock(); self.rows(raw)
            with self.assertRaises(HTTPException): self.service.consultar(7,12,5)
            self.db.commit.assert_not_called()

    def test_owner_precheck_uses_session_profile_and_denies_multirole_other_student(self):
        self.rows(detail())
        with self.assertRaises(HTTPException) as error: self.service.propietario(7,12,5,99)
        self.assertEqual(error.exception.status_code,403)
        self.storage.put.assert_not_called()

    def test_reserve_commit_validate_put_verify_confirm_order(self):
        order=[]
        def execute(query, params):
            order.append('reserve' if 'reservar(' in str(query) else 'confirm')
            return MagicMock(scalar_one=lambda: delivery(order[-1]=='confirm'))
        self.db.execute.side_effect=execute
        self.db.commit.side_effect=lambda: order.append('commit')
        self.storage.put.side_effect=lambda *args: order.append('put')
        self.storage.read.side_effect=lambda *args: (order.append('read') or DATA)
        with patch('app.entregas_academicas.service.validate',side_effect=lambda *args:(order.append('validate') or DIGEST)):
            result=self.upload()
        self.assertEqual(order,['reserve','commit','validate','put','read','confirm','commit'])
        self.assertEqual(result.version,1)
        self.assertNotIn('objeto',result.model_dump()); self.assertNotIn('sha256',result.model_dump())

    def test_confirmed_replay_never_validates_uploads_or_confirms_again(self):
        self.rows(delivery(True))
        with patch('app.entregas_academicas.service.validate') as validator:
            self.upload()
        validator.assert_not_called(); self.storage.put.assert_not_called()
        self.assertEqual(self.db.execute.call_count,1)

    def test_confirmed_creation_followup_get_failure_does_not_repeat_post(self):
        self.rows(delivery(True),db_error('XX000'),delivery(True))
        self.upload()
        with self.assertRaises(HTTPException): self.service.intento(7,10,5,KEY)
        self.assertEqual(self.service.intento(7,10,5,KEY).estado,'CONFIRMADA')
        names=[str(c.args[0]) for c in self.db.execute.call_args_list]
        self.assertEqual(sum('reservar(' in n for n in names),1)
        self.assertTrue(all('intento(' in n for n in names[1:]))

    def test_invalid_content_cancels_reservation_without_storage(self):
        self.rows(delivery(),{'estado':'CANCELADA'})
        with patch('app.entregas_academicas.service.validate',side_effect=HTTPException(422,'Archivo inválido')):
            with self.assertRaises(HTTPException) as error: self.upload()
        self.assertEqual(error.exception.status_code,422)
        self.assertIn('cancelar_reserva',str(self.db.execute.call_args.args[0]))
        self.storage.put.assert_not_called(); self.storage.delete.assert_not_called()

    def test_transient_validation_failure_does_not_cancel_reservation(self):
        for status in [429,503]:
            with self.subTest(status=status):
                self.db.reset_mock(); self.rows(delivery())
                with patch('app.entregas_academicas.service.validate',side_effect=HTTPException(status,'No disponible')):
                    with self.assertRaises(HTTPException) as error: self.upload()
                self.assertEqual(error.exception.status_code,status)
                self.assertEqual(self.db.execute.call_count,1)

    def test_unexpected_parser_failure_is_safe_and_preserves_attempt(self):
        self.rows(delivery())
        with patch('app.entregas_academicas.service.validate',side_effect=OSError('private interpreter path')):
            with self.assertRaises(HTTPException) as error: self.upload()
        self.assertEqual(error.exception.status_code,503)
        self.assertNotIn('private',error.exception.detail)
        self.assertEqual(self.db.execute.call_count,1)
        self.storage.put.assert_not_called()

    def test_storage_failure_preserves_attempt_and_never_deletes(self):
        self.rows(delivery()); self.storage.put.side_effect=RuntimeError('private provider URL')
        with patch('app.entregas_academicas.service.validate',return_value=DIGEST):
            with self.assertRaises(HTTPException) as error: self.upload()
        self.assertEqual(error.exception.status_code,503)
        self.assertNotIn('private',error.exception.detail)
        self.assertEqual(self.db.execute.call_count,1); self.storage.delete.assert_not_called()

    def test_storage_or_parser_hash_mismatch_never_confirms(self):
        for parsed, stored in [('b'*64,DATA),(DIGEST,b'wrong')]:
            with self.subTest(parsed=parsed):
                self.db.reset_mock(); self.rows(delivery()); self.storage.read.return_value=stored
                with patch('app.entregas_academicas.service.validate',return_value=parsed):
                    with self.assertRaises(HTTPException) as error: self.upload()
                self.assertEqual(error.exception.status_code,503)
                self.assertEqual(self.db.execute.call_count,1)

    def test_commit_uncertain_never_compensates_or_repeats_write(self):
        self.rows(delivery(),delivery(True)); self.db.commit.side_effect=[None,RuntimeError('private commit result')]
        with patch('app.entregas_academicas.service.validate',return_value=DIGEST):
            with self.assertRaises(HTTPException) as error: self.upload()
        self.assertEqual(error.exception.status_code,503); self.storage.delete.assert_not_called()
        self.assertEqual(self.db.execute.call_count,2)

    def test_reservation_mismatch_rejected_before_external_io(self):
        for changes in [dict(id_actor=99),dict(id_actividad=99),dict(sha256='b'*64),dict(objeto='other/private/path'),dict(version_esperada=2),dict(nombre='otro.pdf')]:
            with self.subTest(changes=changes):
                self.db.reset_mock(); self.rows(delivery(**changes))
                with self.assertRaises(HTTPException): self.upload()
                self.storage.put.assert_not_called()
                self.db.commit.assert_not_called()

    def test_empty_oversize_and_wrong_extension_fail_before_reservation(self):
        for data,name,status in [(b'','a.pdf',422),(b'x'*(10485760+1),'a.pdf',413),(DATA,'a.doc',422)]:
            with self.subTest(status=status), self.assertRaises(HTTPException) as error:
                self.upload(data=data,nombre=name)
            self.assertEqual(error.exception.status_code,status)
        self.db.execute.assert_not_called()

    def test_pdf_and_docx_delegate_to_shared_validator(self):
        for formato,name,extension in [('PDF','sintetico.pdf','.pdf'),('DOCX','sintetico.docx','.docx')]:
            with self.subTest(formato=formato):
                self.db.reset_mock()
                args=dict(formato=formato,nombre=name,objeto=f'practicas/7/academicas/5/{KEY}{extension}')
                self.rows(delivery(**args),delivery(True,**args))
                with patch('app.entregas_academicas.service.validate',return_value=DIGEST) as validator:
                    self.upload(formato=formato,nombre=name)
                validator.assert_called_once_with(DATA,formato)

    def test_recovery_is_scoped_to_actor_and_excludes_private_metadata(self):
        self.rows(delivery(True))
        result=self.service.intento(7,10,5,KEY)
        serialized=result.model_dump_json()
        for forbidden in ['objeto','sha256','id_actor']: self.assertNotIn(forbidden,serialized)
        self.rows(delivery(True,id_actor=99))
        with self.assertRaises(HTTPException): self.service.intento(7,10,5,KEY)

    def test_download_checks_integrity_and_authorization_after_read(self):
        self.rows(delivery(True),delivery(True))
        result=self.service.descargar(7,12,5,1,self.storage)
        self.assertEqual(result.data,DATA)
        self.assertEqual(self.db.execute.call_count,2)
        for last in [db_error('42501'),delivery(True,objeto='other/path')]:
            self.rows(delivery(True),last)
            with self.assertRaises(HTTPException): self.service.descargar(7,12,5,1,self.storage)

    def test_corrupt_download_never_releases_bytes(self):
        self.rows(delivery(True)); self.storage.read.return_value=b'corrupt'
        with self.assertRaises(HTTPException) as error: self.service.descargar(7,12,5,1,self.storage)
        self.assertEqual(error.exception.status_code,503)
        self.assertEqual(self.db.execute.call_count,1)

    def test_sqlstates_are_safe_and_never_repeat(self):
        for code,status in [('42501',403),('P0404',404),('P0409',409),('22023',400),('23505',409),('40P01',409),('40001',409),('XX000',503)]:
            with self.subTest(code=code):
                self.db.reset_mock(); self.db.execute.side_effect=db_error(code)
                with self.assertRaises(HTTPException) as error: self.service.consultar(7,12,5)
                self.assertEqual(error.exception.status_code,status); self.assertNotIn('private',error.exception.detail)
                self.assertEqual(self.db.execute.call_count,1)
        self.db.execute.side_effect=None
