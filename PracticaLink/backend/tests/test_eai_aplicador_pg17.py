"""Validaciones del envoltorio sin Docker, SQL ni servicios externos."""
import importlib.util
from pathlib import Path
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('eai_aplicador_pg17', HERE/'integration/eai_aplicador_pg17.py')
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
SOURCE = (HERE.parents[1]/'supabase/migrations/20261203100000_entregas_academicas_individuales.sql').read_text()


class AplicadorPg17Tests(unittest.TestCase):
    def test_mantiene_todas_las_sentencias_originales_y_su_orden(self):
        wrapped = helper.envolver_inicial(SOURCE)
        self.assertEqual(wrapped.replace(helper.TEMPORAL,'',1).removesuffix(helper.RETIRAR), SOURCE)
        self.assertEqual(wrapped.count('GRANT CREATE ON SCHEMA public TO pl_eai_owner;'),1)
        self.assertTrue(wrapped.endswith(helper.RETIRAR))

    def test_no_acepta_declaraciones_de_roles_diferentes(self):
        with self.assertRaises(ValueError): helper.envolver_inicial(SOURCE.replace('NOLOGIN','LOGIN',1))
        with self.assertRaises(ValueError): helper.envolver_inicial(SOURCE.replace('pl_eai_owner','otro_owner',1))

    def test_no_acepta_marcador_ausente_o_duplicado(self):
        with self.assertRaises(ValueError): helper.envolver_inicial(SOURCE.replace(helper.MARKER,''))
        with self.assertRaises(ValueError): helper.envolver_inicial(SOURCE+'\n'+helper.MARKER)

    def test_permiso_temporal_comprobado_y_sin_privilegios_excesivos(self):
        self.assertIn("current_user='postgres'",helper.TEMPORAL)
        self.assertIn('rolsuper OR rolbypassrls',helper.TEMPORAL)
        self.assertIn("'SET'",helper.TEMPORAL)
        self.assertIn('REVOKE CREATE ON SCHEMA public',helper.RETIRAR)
        self.assertNotIn('CASCADE',helper.RETIRAR)
        self.assertNotIn('GRANT SELECT',helper.TEMPORAL)
        self.assertNotIn('GRANT ALL',helper.TEMPORAL)
