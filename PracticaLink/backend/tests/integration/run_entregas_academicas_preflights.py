"""Perfiles EAI: laboratorio PostgreSQL Docker local desechable, sin Supabase/.env."""
import argparse
import ast
import json
import os
import sys
from unittest.mock import patch
from pathlib import Path
import run_inicio_practica as lab

HERE = Path(__file__).resolve().parent


def contrato_actual():
    tree = ast.parse((lab.ROOT/'PracticaLink/backend/app/entregas_academicas/database.py').read_text())
    firmas = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign)
                  and any(isinstance(t, ast.Name) and t.id == 'SIGNATURES' for t in n.targets))
    arg = next(n.value.args[0] for n in tree.body if isinstance(n, ast.Assign)
               and any(isinstance(t, ast.Name) and t.id == 'PREFLIGHT' for t in n.targets))
    requeridas = ','.join("('entregas_academicas_privadas."+f+"')" for f in firmas)
    consulta = eval(compile(ast.Expression(arg), '<preflight cerrado>', 'eval'), {'__builtins__': {}}, {'_REQUIRED': requeridas})
    nueve = ','.join("('entregas_academicas_privadas."+f+"')" for f in firmas[:9])
    return consulta, consulta.replace(requeridas, nueve)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--docker-local', action='store_true', required=True)
    parser.add_argument('--solo-reproduccion', action='store_true')
    args = parser.parse_args()
    pg = lab.LocalPostgres('postgres:18.6')
    try:
        pg.start()
        migrations = lab.ROOT/'PracticaLink/supabase/migrations'
        for path in sorted(migrations.glob('*.sql')):
            if '20261103130000' < path.name[:14] <= '20261203100000':
                pg.sql('BEGIN;\n'+path.read_text()+'\nCOMMIT;')
        nuevo, antiguo = contrato_actual()
        def acepta(query, role='pl_eai_executor'):
            return pg.sql(f'SET ROLE {role}; '+query).stdout.strip() == 't'
        assert acepta(antiguo) and not acepta(nuevo), 'Matriz esquema inicial'
        print('PASS esquema inicial: preflight9 acepta; preflight14 rechaza', flush=True)
        for name in ['20261203110000_entregas_academicas_consultas.sql','20261203120000_entregas_academicas_notificaciones.sql']:
            pg.sql('BEGIN;\n'+(migrations/name).read_text()+'\nCOMMIT;')
        assert not acepta(antiguo) and acepta(nuevo), 'Reproduccion incompatibilidad 9/14'
        print('PASS defecto reproducido: preflight9 rechaza las 14 firmas; preflight14 acepta', flush=True)
        if not args.solo_reproduccion:
            comprobar_perfiles(pg, migrations)
    finally:
        pg.close()


def comprobar_perfiles(pg, migrations, *, aplicar_migracion=True):
    # Importar solo el SQL real del backend; .env deshabilitado y datos sinteticos.
    sys.path.insert(0, str(lab.ROOT/'PracticaLink/backend'))
    os.environ['SUPABASE_DATABASE_URL'] = 'postgresql+psycopg://unit:unit@127.0.0.1:1/unit'
    os.environ['JWT_SECRET_KEY'] = 'synthetic-unit-test-key-with-at-least-48-bytes-long'
    from pydantic_settings import DotEnvSettingsSource
    with patch.object(DotEnvSettingsSource, '__call__', return_value={}):
        from app.entregas_academicas.database import PERFILES_SQL
    fingerprint = """SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_functiondef(p.oid),p.proacl::text) ORDER BY p.oid)
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='informes_privados' OR (n.nspname='public' AND p.proname='fn_cerrar_practica')"""
    acl_original = """SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,has_function_privilege('pl_eai_executor',p.oid,'EXECUTE')) ORDER BY p.oid)
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='entregas_academicas_privadas'"""
    before, original = pg.sql(fingerprint).stdout, pg.sql(acl_original).stdout
    if aplicar_migracion:
        pg.sql('BEGIN;\n'+(migrations/'20261204100000_entregas_academicas_perfiles_sql.sql').read_text()+'\nCOMMIT;')
    assert before == pg.sql(fingerprint).stdout, 'InformeFinal/cierre o ACL cambiados'
    assert original == pg.sql(acl_original).stdout, 'Ejecutor legacy alterado'
    for perfil, contrato in PERFILES_SQL.items():
        for usado in PERFILES_SQL.values():
            result = pg.sql(f'SET ROLE {usado.rol}; '+str(contrato.consulta)).stdout.strip()
            assert (result == 't') == (contrato.rol == usado.rol), f'Perfil cruzado: {perfil}/{usado.rol}'
        print(f'PASS perfil {perfil}: rol propio acepta; roles cruzados rechazan', flush=True)
    # Dos conexiones LOGIN sinteticas independientes, una sola membresia efectiva.
    import secrets
    logins = {}
    for perfil, contrato in PERFILES_SQL.items():
        login = 'eai_lab_'+perfil
        password = secrets.token_hex(32)
        logins[perfil] = (login, password)
        pg.sql(f"CREATE ROLE {login} LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '{password}'; GRANT {contrato.rol} TO {login};")
        assert pg.sql(f'SET ROLE {login}; '+str(contrato.consulta)).stdout.strip() == 't', 'LOGIN restringido '+perfil
    print('PASS principals restringidos de los tres perfiles, sin membresias cruzadas', flush=True)
    checks = 0
    for perfil in ('v1','v2'):
        c = PERFILES_SQL[perfil]
        cases = [
            f'GRANT SELECT ON public.actividad_academica TO {c.rol}',
            f'GRANT SELECT(password_hash) ON public.usuario TO {c.rol}',
            f'GRANT USAGE ON SEQUENCE public.actividad_academica_id_actividad_seq TO {c.rol}',
            f'GRANT CREATE ON SCHEMA public TO {c.rol}',
            f'GRANT pl_eai_owner TO {c.rol}',
            f'GRANT EXECUTE ON FUNCTION entregas_academicas_privadas.limpiar() TO {c.rol}',
            f'GRANT EXECUTE ON FUNCTION entregas_academicas_privadas.consultar(bigint,bigint,bigint) TO {c.rol} WITH GRANT OPTION',
            f'REVOKE EXECUTE ON FUNCTION entregas_academicas_privadas.consultar(bigint,bigint,bigint) FROM {c.rol}',
            'GRANT EXECUTE ON FUNCTION entregas_academicas_privadas.consultar(bigint,bigint,bigint) TO PUBLIC',
            "ALTER FUNCTION entregas_academicas_privadas.consultar(bigint,bigint,bigint) SET search_path=public",
            'ALTER FUNCTION entregas_academicas_privadas.consultar(bigint,bigint,bigint) SECURITY INVOKER',
            f'ALTER FUNCTION entregas_academicas_privadas.consultar(bigint,bigint,bigint) OWNER TO {c.rol}',
            f'ALTER ROLE {c.rol} BYPASSRLS',
            f'ALTER ROLE {c.rol} INHERIT',
            f"GRANT {'pl_eai_executor_v2' if perfil=='v1' else 'pl_eai_executor_v1'} TO {c.rol}",
        ]
        for index, ddl in enumerate(cases):
            result = pg.sql(f'BEGIN; {ddl}; SET LOCAL ROLE {c.rol}; '+str(c.consulta)+'; RESET ROLE; ROLLBACK;').stdout.strip()
            assert result == 'f', f'Privilegio no autorizado aceptado: {perfil}/caso{index}'
            checks += 1
        login = logins[perfil][0]
        result = pg.sql(f'BEGIN; GRANT {c.rol} TO {login} WITH ADMIN OPTION; SET LOCAL ROLE {login}; '+str(c.consulta)+'; RESET ROLE; ROLLBACK;').stdout.strip()
        assert result == 'f', f'ADMIN OPTION aceptada: {perfil}'
        checks += 1
        # Pruebas de uso real: no solo inspeccion del catalogo.
        for statement in ['SELECT * FROM public.actividad_academica', 'SELECT password_hash FROM public.usuario',
                          'SELECT entregas_academicas_privadas.limpiar()']:
            result = pg.sql('\\set VERBOSITY sqlstate\n'+f'SET ROLE {c.rol}; '+statement, check=False)
            assert result.returncode and '42501' in result.stderr, f'Acceso directo permitido: {perfil}'
            checks += 1
    print(f'PASS {checks} comprobaciones negativas reales de privilegios/metadatos', flush=True)
    # ACL/RLS y funciones de negocio: fixtures existentes SIN alterar expectativas.
    for name in ('entregas_academicas_individuales.sql','entregas_academicas_consultas.sql'):
        print(pg.sql((HERE/name).read_text()).stdout.strip().splitlines()[-1], flush=True)
    pg.sql("INSERT INTO public.practica(id_practica,id_estudiante,id_centro,id_gestor,id_docente,id_estado_actual) SELECT 9300,9100,9100,9101,9102,id_estado FROM public.estado_practica WHERE nombre='EN_CURSO'")
    from uuid import uuid4
    data = pg.sql("SELECT jsonb_build_object('titulo','Perfiles sinteticos','instrucciones','Prueba de firmas','apertura',clock_timestamp()-interval '1 day','plazo',clock_timestamp()+interval '1 day')").stdout.strip()
    value = pg.sql(f"SET ROLE pl_eai_executor_v1; SELECT entregas_academicas_privadas.gestionar(9300,9102,'{uuid4()}','CREAR',NULL,0,'{data}');").stdout.strip()
    activity = json.loads(value)['id_actividad']
    assert json.loads(pg.sql(f'SET ROLE pl_eai_executor_v1; SELECT entregas_academicas_privadas.consultar(9300,9102,{activity});').stdout)['actividad']['id_actividad'] == activity
    assert len(json.loads(pg.sql("SET ROLE pl_eai_executor_v2; SELECT entregas_academicas_privadas.listar_actividades(9300,9102,20,0,NULL);").stdout)['items']) == 1
    denied = pg.sql("\\set VERBOSITY sqlstate\nSET ROLE pl_eai_executor_v1; SELECT entregas_academicas_privadas.listar_actividades(9300,9102,20,0,NULL);", check=False)
    assert denied.returncode and '42501' in denied.stderr, 'v1 ejecuto una firma v2'
    print('PASS convivencia SQL: v1 crea/consulta; v2 lista; v1 no ejecuta consultas v2', flush=True)
    comprobar_http(pg, logins, activity)
    tree = ast.parse((lab.ROOT/'PracticaLink/backend/app/informes/database.py').read_text())
    informe_query = next(n.args[0].value for n in ast.walk(tree) if isinstance(n,ast.Call) and isinstance(n.func,ast.Name)
                         and n.func.id=='text' and n.args and isinstance(n.args[0],ast.Constant))
    assert pg.sql('SET ROLE pl_s42_executor; '+informe_query).stdout.strip() == 't', 'Preflight InformeFinal'
    pg.sql("UPDATE public.centro_practica SET nombre='Centro base perfiles EAI' WHERE id_centro=100")
    for name in ('s43_evaluacion_academica.sql','s44_docente_listado.sql'):
        pg.sql((HERE/name).read_text())
        print('PASS regresion SQL '+name, flush=True)
    assert before == pg.sql(fingerprint).stdout, 'InformeFinal/cierre o ACL alterados'
    print('PASS InformeFinal preflight, definiciones y permisos intactos; sin cambios de cierre', flush=True)


def comprobar_http(pg, logins, activity):
    from contextlib import ExitStack
    from unittest.mock import MagicMock
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.engine import URL
    from sqlalchemy.orm import sessionmaker
    from app.main import app
    from app.core.database import get_db
    from app.core.security import create_access_token
    from app.entregas_academicas import database
    previous = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = lambda: MagicMock()
    context = {'usuario': {'id_usuario': 9102}, 'roles': ['DOCENTE'], 'perfil': None}
    try:
        with patch('app.core.permissions.obtener_contexto_usuario', return_value=context):
            for perfil, (login, password) in logins.items():
                url = URL.create('postgresql+psycopg', username=login, password=password,
                                 host=pg.host, port=5432, database=pg.database)
                engine = create_engine(url, hide_parameters=True, connect_args={'connect_timeout': 5})
                try:
                    factory = sessionmaker(bind=engine)
                    with ExitStack() as stack:
                        stack.enter_context(patch.object(database, '_factory', factory))
                        stack.enter_context(patch.object(database, '_factory_profile', perfil))
                        stack.enter_context(patch.object(database.settings, 'entregas_academicas_sql_profile', perfil))
                        client = TestClient(app)
                        headers = {'Authorization': 'Bearer '+create_access_token(9102)}
                        base = '/practicas/9300/entregas-academicas'
                        assert client.get(base+f'/{activity}', headers=headers).status_code == 200, 'HTTP consulta '+perfil
                        response = client.get(base, headers=headers)
                        assert response.status_code == (503 if perfil == 'v1' else 200), 'HTTP listado '+perfil
                        assert response.headers['Cache-Control'] == 'no-store'
                        # Perfil cruzado: preflight real falla antes del caso de uso.
                        otro = 'v1' if perfil != 'v1' else 'v2'
                        with patch.object(database, '_factory_profile', otro), patch.object(database.settings, 'entregas_academicas_sql_profile', otro):
                            assert client.get(base+f'/{activity}', headers=headers).status_code == 503, 'HTTP perfil/login cruzados'
                finally:
                    engine.dispose()
        print('PASS 9 comprobaciones HTTP: FastAPI + LOGIN/PostgreSQL reales; contexto autenticado simulado, sin Storage', flush=True)
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)


if __name__ == '__main__':
    main()
