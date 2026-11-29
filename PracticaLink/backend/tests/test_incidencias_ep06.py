import os
import unittest
from unittest.mock import MagicMock, patch

os.environ.setdefault("SUPABASE_DATABASE_URL", "postgresql+psycopg://localhost/practicalink_test")
os.environ.setdefault("JWT_SECRET_KEY", "unit-test-secret")

from fastapi.testclient import TestClient
from fastapi.exceptions import ResponseValidationError
from pydantic import ValidationError

from app.core.database import get_db
from app.core.incidencias_database import get_incidencias_db
from app.core.security import get_current_user_id
from app.main import app
from app.schemas.incidencia import (
    ActualizarEstadoIncidenciaRequest,
    ActualizarEstadoIncidenciaResponse,
    IncidenciaResponse,
)
from app.incidencias.schemas import IncidenciaCreateResponse, IncidenciaEstadoRequest


ESTADOS_HISTORICOS = ("ABIERTA", "EN_REVISION", "RESUELTA", "CERRADA")
ESTADOS_LECTURA = (*ESTADOS_HISTORICOS, "PENDIENTE", "EN_ATENCION")


def incidencia():
    return {
        "id_incidencia": 41,
        "id_practica": 15,
        "id_usuario": 23,
        "usuario": "Gestor Sintético",
        "fecha": "2026-11-02T12:00:00Z",
        "descripcion": "Situación sintética",
        "prioridad": "ALTA",
        "estado": "ABIERTA",
        "fecha_resolucion": None,
        "alerta": True,
        "estudiante": "Estudiante Sintético",
        "correo_estudiante": "estudiante@example.invalid",
        "centro_practica": "Centro Sintético",
    }


class IncidenciasEp06Tests(unittest.TestCase):
    def setUp(self):
        self.overrides = dict(app.dependency_overrides)
        self.addCleanup(self.restore_overrides)
        self.db = MagicMock()
        self.db.execute.return_value.scalar_one.return_value = [incidencia()]
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[get_current_user_id] = lambda: 23
        self.contexto = self.enterContext(patch(
            "app.core.permissions.obtener_contexto_usuario",
            return_value={"roles": ["GESTOR"]},
        ))
        self.enterContext(patch(
            "sqlalchemy.engine.Engine.connect",
            side_effect=AssertionError("Conexión real prohibida"),
        ))
        self.client = self.enterContext(TestClient(app))

    def restore_overrides(self):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.overrides)

    def test_legacy_create_contract_is_rejected_before_database(self):
        # Contrato EP06 retirado (fecha/prioridad). La creación canónica (tipo, descripcion), la
        # persistencia y el autor autenticado están cubiertos en test_incidencias_routes.py.
        self.contexto.return_value = {"usuario": {"id_usuario": 23}, "roles": ["GESTOR"]}
        # La conexión restringida de incidencias no está configurada aquí; se sustituye por un mock.
        app.dependency_overrides[get_incidencias_db] = lambda: MagicMock()
        for body in [
            {"fecha": "2026-11-02", "descripcion": "Situación sintética", "prioridad": "ALTA"},
            {"descripcion": "Incidente", "prioridad": "URGENTE"},
        ]:
            with self.subTest(body=body):
                self.assertEqual(self.client.post("/practicas/15/incidencias", json=body).status_code, 422)
        self.db.execute.assert_not_called()
        self.db.commit.assert_not_called()

    def test_legacy_state_patch_is_retired_and_canonical_route_remains(self):
        # PATCH /incidencias/{id}/estado fue retirado porque permitía saltarse HU016.
        # El flujo canónico está cubierto en test_incidencias_estados.py.
        response = self.client.patch("/incidencias/41/estado", json={"estado": "RESUELTA"})
        self.assertEqual(response.status_code, 404)
        self.db.execute.assert_not_called()
        self.db.commit.assert_not_called()
        paths = app.openapi()["paths"]
        self.assertNotIn("/incidencias/{id_incidencia}/estado", paths)
        self.assertIn("patch", paths["/practicas/{id_practica}/incidencias/{id_incidencia}/estado"])

    def test_incident_list_exposes_associated_practice_and_pending_state(self):
        response = self.client.get("/incidencias")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()[0]["id_practica"], 15)
        self.assertEqual(response.json()[0]["estado"], "ABIERTA")
        self.assertTrue(response.json()[0]["alerta"])
        self.assertIn("fn_listar_incidencias", str(self.db.execute.call_args.args[0]))

    def test_student_is_denied_list_and_retired_state_patch(self):
        self.contexto.return_value = {"roles": ["ESTUDIANTE"]}
        self.assertEqual(self.client.get("/incidencias").status_code, 403)
        self.assertEqual(self.client.patch("/incidencias/41/estado", json={"estado": "CERRADA"}).status_code, 404)
        self.db.execute.assert_not_called()

    def test_list_accepts_each_historical_and_modern_state(self):
        for estado in ESTADOS_LECTURA:
            with self.subTest(estado=estado):
                fila = {**incidencia(), "estado": estado}
                self.db.execute.return_value.scalar_one.return_value = [fila]
                response = self.client.get("/incidencias")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json(), [fila])
                self.assertEqual(IncidenciaResponse.model_validate(fila).estado, estado)
        self.db.commit.assert_not_called()
        self.db.rollback.assert_not_called()

    def test_mixed_list_preserves_order_fields_and_nulls(self):
        filas = [
            {**incidencia(), "id_incidencia": 100 - indice, "estado": estado,
             "estudiante": None, "correo_estudiante": None, "centro_practica": None}
            for indice, estado in enumerate(reversed(ESTADOS_LECTURA))
        ]
        self.db.execute.return_value.scalar_one.return_value = filas
        response = self.client.get("/incidencias")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), filas)
        self.db.execute.assert_called_once()
        self.assertEqual(str(self.db.execute.call_args.args[0]), "SELECT public.fn_listar_incidencias()")
        self.db.commit.assert_not_called()
        self.db.rollback.assert_not_called()

    def test_empty_list_remains_successful(self):
        self.db.execute.return_value.scalar_one.return_value = []
        response = self.client.get("/incidencias")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])
        self.db.commit.assert_not_called()

    def test_unknown_empty_and_null_states_remain_invalid(self):
        for estado in ("DESCONOCIDO", "", None, "pendiente"):
            with self.subTest(estado=estado):
                fila = {**incidencia(), "estado": estado}
                with self.assertRaises(ValidationError):
                    IncidenciaResponse.model_validate(fila)
                self.db.execute.return_value.scalar_one.return_value = [fila]
                with self.assertRaises(ResponseValidationError):
                    self.client.get("/incidencias")
        self.db.commit.assert_not_called()

    def test_openapi_global_list_exposes_exactly_six_read_states(self):
        schema = app.openapi()
        response = schema["paths"]["/incidencias"]["get"]["responses"]["200"]["content"]["application/json"]["schema"]
        self.assertEqual(response["type"], "array")
        name = response["items"]["$ref"].rsplit("/", 1)[-1]
        estado = schema["components"]["schemas"][name]["properties"]["estado"]
        self.assertEqual(estado["type"], "string")
        self.assertCountEqual(estado["enum"], ESTADOS_LECTURA)

    def test_read_compatibility_does_not_expand_write_contracts(self):
        for modelo in (ActualizarEstadoIncidenciaRequest, ActualizarEstadoIncidenciaResponse):
            self.assertCountEqual(
                modelo.model_json_schema()["properties"]["estado"]["enum"], ESTADOS_HISTORICOS
            )
        for estado in ("PENDIENTE", "EN_ATENCION"):
            with self.subTest(estado=estado):
                with self.assertRaises(ValidationError):
                    ActualizarEstadoIncidenciaRequest(estado=estado)
                with self.assertRaises(ValidationError):
                    ActualizarEstadoIncidenciaResponse(id_incidencia=41, estado=estado, mensaje="Resultado sintético")
        moderno = IncidenciaEstadoRequest.model_json_schema()["properties"]
        for campo in ("estado_esperado", "estado_nuevo"):
            self.assertCountEqual(moderno[campo]["enum"], ("PENDIENTE", "EN_ATENCION", "RESUELTA"))
        self.assertEqual(IncidenciaCreateResponse.model_json_schema()["properties"]["estado"]["const"], "PENDIENTE")

    def test_global_list_preserves_allowed_roles_with_modern_states(self):
        self.db.execute.return_value.scalar_one.return_value = [
            {**incidencia(), "estado": "PENDIENTE"},
            {**incidencia(), "id_incidencia": 42, "estado": "EN_ATENCION"},
        ]
        for roles in (["GESTOR"], ["ADMINISTRADOR"], ["GESTOR", "ADMINISTRADOR"]):
            with self.subTest(roles=roles):
                self.contexto.return_value = {"roles": roles}
                response = self.client.get("/incidencias")
                self.assertEqual(response.status_code, 200)
                self.assertEqual([item["estado"] for item in response.json()], ["PENDIENTE", "EN_ATENCION"])
        self.db.commit.assert_not_called()

    def test_unauthorized_contexts_are_denied_before_listing(self):
        for contexto in (None, {"roles": []}, {"roles": ["ESTUDIANTE"]}, {"roles": ["DOCENTE"]}):
            with self.subTest(contexto=contexto):
                self.contexto.return_value = contexto
                response = self.client.get("/incidencias")
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.json(), {"detail": "No tiene permisos para acceder a esta funcionalidad."})
        self.db.execute.assert_not_called()
        self.db.commit.assert_not_called()

    def test_missing_or_invalid_authentication_does_not_reach_listing(self):
        del app.dependency_overrides[get_current_user_id]
        for headers in ({}, {"Authorization": "Bearer invalid"}):
            with self.subTest(authenticated=bool(headers)):
                response = self.client.get("/incidencias", headers=headers)
                self.assertIn(response.status_code, (401, 403))
        self.contexto.assert_not_called()
        self.db.execute.assert_not_called()
        self.db.commit.assert_not_called()
