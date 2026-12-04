"""Contrato HTTP: proveedores/DB simulados; SQL se acredita en el laboratorio aparte."""
import os
import unittest
from unittest.mock import MagicMock, patch
from fastapi.testclient import TestClient

os.environ.setdefault('SUPABASE_DATABASE_URL', 'postgresql+psycopg://unit:unit@127.0.0.1:1/unit')
os.environ.setdefault('JWT_SECRET_KEY', 'synthetic-unit-test-secret')
from app.main import app
from app.core.database import get_db
from app.core.security import get_current_user_id
from app.schemas.notificacion import NotificacionResponse


class NotificacionesEaiTests(unittest.TestCase):
    def setUp(self):
        self.previous = dict(app.dependency_overrides)
        self.db = MagicMock()
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[get_current_user_id] = lambda: 91
        self.context = patch('app.core.permissions.obtener_contexto_usuario', return_value={'roles': ['ESTUDIANTE']})
        self.roles = self.context.start()
        self.addCleanup(self.context.stop)
        self.addCleanup(self.restore)

    def restore(self):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.previous)

    def aviso(self, **changes):
        return dict(id_notificacion=9, id_practica=7, tipo='ENTREGA_ACADEMICA_PUBLICADA',
                    titulo='Actividad', mensaje='Consulta autorizada', fecha_creacion='2026-12-03T12:00:00Z', **changes)

    def test_historicos_sin_referencias(self):
        model = NotificacionResponse.model_validate(self.aviso())
        self.assertIsNone(model.id_actividad_academica)
        self.assertIsNone(model.id_evento_academico)

    def test_listado_roles_simples_y_multirrol_conserva_referencias(self):
        for roles in [['ESTUDIANTE'], ['DOCENTE'], ['GESTOR'], ['ESTUDIANTE', 'DOCENTE', 'GESTOR']]:
            with self.subTest(roles=roles):
                self.roles.return_value = {'roles': roles}
                items = [self.aviso(id_actividad_academica=11, id_evento_academico=12, objeto='privado', sha256='secreto'), self.aviso()]
                with patch('app.api.routes.notificaciones.listar_notificaciones', return_value={'notificaciones': items, 'no_leidas': 2}) as query:
                    with TestClient(app) as client:
                        response = client.get('/notificaciones?id_usuario=92')
                self.assertEqual(response.status_code, 200)
                query.assert_called_once_with(self.db, 91)
                first, old = response.json()['notificaciones']
                self.assertEqual((first['id_actividad_academica'], first['id_evento_academico']), (11, 12))
                self.assertNotIn('objeto', first)
                self.assertNotIn('sha256', first)
                self.assertIsNone(old['id_evento_academico'])

    def test_lectura_usa_identidad_autenticada(self):
        with patch('app.api.routes.notificaciones.marcar_notificacion_leida', return_value=True) as mark:
            with TestClient(app) as client:
                self.assertEqual(client.patch('/notificaciones/9/leida?id_usuario=92').status_code, 204)
        mark.assert_called_once_with(self.db, 91, 9)

    def test_lectura_ajena_no_encontrada(self):
        with patch('app.api.routes.notificaciones.marcar_notificacion_leida', return_value=False):
            with TestClient(app) as client:
                self.assertEqual(client.patch('/notificaciones/9/leida').status_code, 404)

    def test_sin_rol_valido_no_consulta(self):
        self.roles.return_value = {'roles': []}
        with patch('app.api.routes.notificaciones.listar_notificaciones') as query:
            with TestClient(app) as client:
                self.assertEqual(client.get('/notificaciones').status_code, 403)
            query.assert_not_called()

    def test_openapi_referencias_opcionales(self):
        schema = app.openapi()['components']['schemas']['NotificacionResponse']
        for key in ('id_actividad_academica', 'id_evento_academico'):
            self.assertIn(key, schema['properties'])
            self.assertNotIn(key, schema['required'])


if __name__ == '__main__':
    unittest.main()
