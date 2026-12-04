"""Perfiles explicitos; pruebas unitarias sin conexiones ni proveedores."""
import os
import unittest
from unittest.mock import MagicMock, patch

os.environ.setdefault('SUPABASE_DATABASE_URL', 'postgresql+psycopg://unit:unit@localhost/unit')
os.environ.setdefault('JWT_SECRET_KEY', 'synthetic-unit-test-key-with-at-least-48-bytes-long')
from fastapi import HTTPException
from app.main import app
from app.entregas_academicas import database, routes
from app.entregas_academicas.service import EntregasAcademicas
from tests import test_entregas_academicas_http as http_contract
from tests.test_entregas_academicas import detail


class PerfilesTests(unittest.TestCase):
    def test_catalogo_es_cerrado_y_no_acepta_supersets(self):
        self.assertEqual(set(database.PERFILES_SQL), {'legacy14', 'v1', 'v2'})
        self.assertEqual(len(database.PERFILES_SQL['v1'].firmas), 9)
        self.assertEqual(len(database.PERFILES_SQL['v2'].firmas), 14)
        self.assertEqual(database.PERFILES_SQL['legacy14'].consulta, database.PREFLIGHT)
        with self.assertRaises(TypeError): database.PERFILES_SQL['otro'] = None
        for name in ('v1', 'v2'):
            perfil = database.PERFILES_SQL[name]
            with self.subTest(perfil=name):
                query = str(perfil.consulta)
                for firma in perfil.firmas: self.assertIn(firma, query)
                for control in ['has_any_column_privilege', 'has_sequence_privilege', 'rolbypassrls', 'prosecdef', 'proowner', 'proconfig', 'admin_option', 'EXECUTE WITH GRANT OPTION']:
                    self.assertIn(control, query)
                for firma in database.SIGNATURES[9:]:
                    self.assertEqual(firma in query, name == 'v2')

    def test_seleccion_exacta_y_sesion_etiquetada(self):
        for name in database.PERFILES_SQL:
            with self.subTest(perfil=name):
                db = MagicMock(); db.info = {}; db.execute.return_value.scalar_one_or_none.return_value = True
                with patch.object(database.settings, 'entregas_academicas_sql_profile', name), patch.object(database, '_factory', lambda: db), patch.object(database, '_factory_profile', name):
                    dependency = database.get_entregas_db()
                    self.assertIs(next(dependency), db)
                    db.execute.assert_called_once_with(database.PERFILES_SQL[name].consulta)
                    self.assertEqual(db.info['eai_sql_profile'], name)
                    dependency.close(); db.close.assert_called_once()

    def test_perfil_invalido_o_cambio_en_vivo_no_conecta_ni_hace_fallback(self):
        for name in ['desconocido', 'v1', 'v2']:
            with self.subTest(perfil=name), patch.object(database.settings, 'entregas_academicas_sql_profile', name), patch.object(database, '_factory', MagicMock()) as factory, patch.object(database, '_factory_profile', 'legacy14'), patch.object(database, 'create_engine') as engine:
                with self.assertRaises(HTTPException) as error: next(database.get_entregas_db())
                self.assertEqual(error.exception.status_code, 503)
                factory.assert_not_called(); engine.assert_not_called()

    def test_rechazo_de_cualquier_perfil_no_prueba_otro(self):
        for name in database.PERFILES_SQL:
            for valor in [False, None, RuntimeError('secreto sintetico')]:
                db = MagicMock(); db.info = {}
                if isinstance(valor, Exception): db.execute.side_effect = valor
                else: db.execute.return_value.scalar_one_or_none.return_value = valor
                with self.subTest(perfil=name, resultado=type(valor).__name__), patch.object(database.settings, 'entregas_academicas_sql_profile', name), patch.object(database, '_factory', lambda: db), patch.object(database, '_factory_profile', name), patch('app.core.database.SessionLocal') as general:
                    with self.assertRaises(HTTPException) as error: next(database.get_entregas_db())
                    self.assertEqual(error.exception.status_code, 503)
                    self.assertNotIn('secreto', error.exception.detail)
                    db.execute.assert_called_once_with(database.PERFILES_SQL[name].consulta)
                    db.close.assert_called_once(); general.assert_not_called()

    def test_settings_rechaza_perfil_no_declarado(self):
        from app.core.config import Settings
        from pydantic import ValidationError
        with self.assertRaises(ValidationError):
            Settings(_env_file=None, supabase_database_url='postgresql+psycopg://unit:unit@localhost/unit', jwt_secret_key='synthetic-unit-test-key', entregas_academicas_sql_profile='otro')

    def test_v1_no_ejecuta_consultas_no_concedidas(self):
        db = MagicMock()
        servicio = EntregasAcademicas(db, funciones=database.PERFILES_SQL['v1'].funciones)
        for funcion in database.SIGNATURES[9:]:
            with self.subTest(funcion=funcion):
                with self.assertRaises(HTTPException) as error: servicio._call(funcion.split('(')[0], {}, lambda x: x)
                self.assertEqual(error.exception.status_code, 503)
        db.execute.assert_not_called(); db.commit.assert_not_called(); db.rollback.assert_not_called()


class PerfilesHttpTests(unittest.TestCase):
    setUp = http_contract.RoutesTests.setUp
    restore = http_contract.RoutesTests.restore

    def test_v1_consulta_conocida_y_rechazo_explicito_de_listado(self):
        db = MagicMock(); db.info = {'eai_sql_profile': 'v1'}
        db.execute.return_value.scalar_one.return_value = detail()
        app.dependency_overrides.pop(routes.get_service)
        app.dependency_overrides[routes.get_entregas_db] = lambda: db
        self.assertEqual(self.client.get(http_contract.BASE+'/5', headers=self.headers).status_code, 200)
        db.execute.reset_mock()
        response = self.client.get(http_contract.BASE, headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.assertIn('perfil SQL', response.json()['detail'])
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
        db.execute.assert_not_called()
