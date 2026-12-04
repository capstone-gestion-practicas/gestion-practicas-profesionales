import os
import unittest
from unittest.mock import MagicMock, patch
os.environ.setdefault('SUPABASE_DATABASE_URL','postgresql+psycopg://synthetic:synthetic@localhost/synthetic')
os.environ.setdefault('JWT_SECRET_KEY','synthetic-unit-test-key')
from fastapi import HTTPException
from app.entregas_academicas import database, routes
from app.informes.storage import Storage


class ExecutorTests(unittest.TestCase):
    def test_preflight_is_dedicated_closed_and_no_table_access(self):
        db=MagicMock(); db.execute.return_value.scalar_one_or_none.return_value=True
        with patch.object(database,'_factory',lambda:db),patch.object(database,'_factory_profile','legacy14'):
            dependency=database.get_entregas_db(); self.assertIs(next(dependency),db)
            query=str(db.execute.call_args.args[0])
            for value in database.SIGNATURES: self.assertIn(value,query)
            for word in ['pl_eai_executor','has_any_column_privilege','rolbypassrls','pg_has_role','NOT IN']: self.assertIn(word,query)
            dependency.close(); db.close.assert_called_once()

    def test_missing_unsafe_or_shared_url_never_connects(self):
        for url in [None,'postgresql+psycopg://synthetic:secret@localhost/test','postgresql+psycopg://other:secret@/test','postgresql+psycopg://other:secret@localhost/test?options=unsafe']:
            with self.subTest(configured=url is not None),patch.object(database,'_factory',None),patch.object(database.settings,'entregas_academicas_database_url',url),patch.object(database.settings,'supabase_database_url','postgresql+psycopg://synthetic:secret@localhost/test'),patch.object(database,'create_engine') as engine:
                with self.assertRaises(HTTPException) as error: next(database.get_entregas_db())
                self.assertEqual(error.exception.status_code,503); engine.assert_not_called(); self.assertNotIn('secret',error.exception.detail)

    def test_failed_preflight_closes_and_has_no_fallback(self):
        for value in [False,None,RuntimeError('private credentials')]:
            db=MagicMock()
            if isinstance(value,Exception): db.execute.side_effect=value
            else: db.execute.return_value.scalar_one_or_none.return_value=value
            with self.subTest(value=type(value).__name__),patch.object(database,'_factory',lambda:db),patch.object(database,'_factory_profile','legacy14'),patch('app.core.database.SessionLocal') as ordinary:
                with self.assertRaises(HTTPException) as error: next(database.get_entregas_db())
                self.assertEqual(error.exception.status_code,503); db.close.assert_called_once(); ordinary.assert_not_called()


class StorageConfigurationTests(unittest.TestCase):
    def test_defaults_unchanged_and_new_settings_do_not_mutate_them(self):
        with patch.object(routes.settings,'informe_storage_url','https://reports.example.invalid'),patch.object(routes.settings,'informe_storage_key','synthetic-report-key'),patch.object(routes.settings,'informe_storage_bucket','informes-finales'),patch.object(routes.settings,'entregas_academicas_storage_url','https://academic.example.invalid'),patch.object(routes.settings,'entregas_academicas_storage_key','synthetic-academic-key'),patch.object(routes.settings,'entregas_academicas_storage_bucket','entregas-academicas'):
            old=Storage(); new=routes.get_storage(); again=Storage()
            self.assertEqual(old.base,again.base); self.assertEqual(old.bucket,again.bucket)
            self.assertEqual(new.bucket,'entregas-academicas'); self.assertNotEqual(old.headers,new.headers)

    def test_absent_new_storage_never_falls_back_to_report(self):
        with patch.object(routes.settings,'entregas_academicas_storage_url',None),patch.object(routes.settings,'entregas_academicas_storage_key',None):
            with self.assertRaises(HTTPException): routes.get_storage()

    def test_shared_bucket_rejected(self):
        with patch.object(routes.settings,'entregas_academicas_storage_bucket',routes.settings.informe_storage_bucket):
            with self.assertRaises(HTTPException): routes.get_storage()

    def test_storage_no_upsert_and_verifies_after_write(self):
        import hashlib
        client=MagicMock(); response=MagicMock(); response.status_code=409
        client.__enter__.return_value=client; client.post.return_value=response
        storage=Storage(base_url='https://academic.example.invalid',key='synthetic',bucket='entregas-academicas')
        with patch.object(storage,'verify') as verify,patch.object(storage,'_client',return_value=client),patch.object(storage,'read',return_value=b'test'):
            storage.put('practicas/7/academicas/5/attempt.pdf',b'test',hashlib.sha256(b'test').hexdigest(),'application/pdf')
        verify.assert_called_once_with('application/pdf'); self.assertEqual(client.post.call_args.kwargs['headers']['x-upsert'],'false')
