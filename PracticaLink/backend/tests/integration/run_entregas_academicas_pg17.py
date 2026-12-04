"""EAI PG17 desechable, aplicador NO SUPERUSER. Sin Supabase ni puertos publicos."""
import argparse
import copy
import json
from pathlib import Path
import run_inicio_practica as lab
from eai_aplicador_pg17 import envolver_inicial
from eai_pg17_bloqueos import aplicar_observando

HERE = Path(__file__).resolve().parent


def error_seguro(result):
    return next((line for line in result.stderr.splitlines() if 'ERROR:' in line),'ERROR sin mensaje')


def historico(pg):
    # Identificadores separados de las suites originales; no personas ni cuentas reales.
    pg.sql("""INSERT INTO public.usuario(id_usuario,nombre,apellido,correo,password_hash)
      SELECT id,'Sintetico','PG17','pg17-'||id||'@example.invalid','not-a-login' FROM generate_series(9500,9502) id;
      INSERT INTO public.usuario_rol SELECT id,id_rol FROM (VALUES(9500,'ESTUDIANTE'),(9501,'GESTOR'),(9502,'DOCENTE')) x(id,nombre) JOIN public.rol USING(nombre);
      INSERT INTO public.estudiante(id_estudiante,id_usuario,rut,carrera,sede) VALUES(9500,9500,'99000000-K','Sintetica','Alameda');
      INSERT INTO public.centro_practica(id_centro,nombre) VALUES(9500,'Centro sintetico PG17');
      INSERT INTO public.practica(id_practica,id_estudiante,id_centro,id_gestor,id_docente,id_estado_actual)
       SELECT 9500,9500,9500,9501,9502,id_estado FROM public.estado_practica WHERE nombre='EN_CURSO';
      SET ROLE pl_eai_executor;
      SELECT entregas_academicas_privadas.gestionar(9500,9502,gen_random_uuid(),'CREAR',NULL,0,
       jsonb_build_object('titulo','Historica antes de avisos','instrucciones','Sinteticas','apertura',clock_timestamp()-interval '1 day','plazo',clock_timestamp()+interval '1 day'));
      SELECT entregas_academicas_privadas.gestionar(9500,9502,gen_random_uuid(),'PUBLICAR',
       (entregas_academicas_privadas.listar_actividades(9500,9502,20,0,NULL)->'items'->0->>'id_actividad')::bigint,1,'{}');
      RESET ROLE;
      INSERT INTO public.notificacion(id_usuario,id_practica,tipo,titulo,mensaje)
       SELECT 9500,9500,'MENSAJE_GESTOR','Sintetico','Bandeja laboratorio' FROM generate_series(1,10000);
    """)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--docker-local',action='store_true',required=True)
    parser.add_argument('--archivos',action='store_true',help='FastAPI y parsers reales sobre clon del esquema final')
    args = parser.parse_args()
    pg = lab.LocalPostgres('postgres:17',version_major=17,version_num=None)
    try:
        pg.start()
        migrations = lab.ROOT/'PracticaLink/supabase/migrations'
        for path in sorted(migrations.glob('*.sql')):
            if '20261103130000' < path.name[:14] < '20261203000000':
                pg.sql('BEGIN;\n'+path.read_text()+'\nCOMMIT;')
        # Bootstrap administrativo de objetos previos; nunca aplica archivos EAI.
        pg.sql("""CREATE ROLE eai_qa_ddl_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
          CREATE ROLE eai_qa_aplicador LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB CREATEROLE NOREPLICATION;
          GRANT CREATE ON DATABASE ep04_integration TO eai_qa_aplicador;
          GRANT USAGE ON SCHEMA public TO eai_qa_aplicador;
          GRANT CREATE ON SCHEMA public TO eai_qa_aplicador WITH GRANT OPTION;
          GRANT eai_qa_ddl_owner TO eai_qa_aplicador WITH INHERIT TRUE, SET TRUE, ADMIN FALSE;""")
        for table in ['usuario','usuario_rol','rol','practica','estudiante','estado_practica','tipo_documento','documento','cierre_practica','notificacion']:
            pg.sql(f'ALTER TABLE public.{table} OWNER TO eai_qa_ddl_owner;')
        fingerprint = """SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_functiondef(p.oid),p.proacl::text) ORDER BY p.oid)
         FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
         WHERE n.nspname='informes_privados' OR (n.nspname='public' AND p.proname='fn_cerrar_practica')"""
        before = pg.sql(fingerprint).stdout
        def aplicar(source, ajustes="SET LOCAL createrole_self_grant='inherit,set';\n"):
            return lab.docker('exec','-i',pg.container_id,'psql','-X','-qAt','-v','ON_ERROR_STOP=1',
                              '-U','eai_qa_aplicador','-d',pg.database,
                              source='\\set VERBOSITY default\nBEGIN; '+ajustes+source+'\nCOMMIT;',check=False)
        def rollback_inicial(result, etiqueta):
            assert result.returncode, 'Se esperaba rechazo: '+etiqueta
            print('REPRODUCIDO '+etiqueta+': '+error_seguro(result),flush=True)
            assert pg.sql("SELECT to_regclass('public.actividad_academica') IS NULL AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pl_eai_owner')").stdout.strip()=='t'
        print('APLICADOR '+aplicar("SELECT jsonb_build_object('usuario',current_user,'super',rolsuper,'bypass',rolbypassrls,'createdb',rolcreatedb,'createrole',rolcreaterole) FROM pg_roles WHERE rolname=current_user;").stdout.strip(),flush=True)
        initial = (migrations/'20261203100000_entregas_academicas_individuales.sql').read_text()
        rollback_inicial(aplicar(initial,''),'sin SET/INHERIT del creador')
        rollback_inicial(aplicar(initial),'sin CREATE temporal del nuevo owner')
        pg.sql('ALTER ROLE eai_qa_aplicador NOCREATEROLE;')
        rollback_inicial(aplicar(initial,''),'sin CREATEROLE')
        pg.sql('ALTER ROLE eai_qa_aplicador CREATEROLE; REVOKE GRANT OPTION FOR CREATE ON SCHEMA public FROM eai_qa_aplicador;')
        rollback_inicial(aplicar(envolver_inicial(initial)),'sin GRANT OPTION CREATE public')
        pg.sql('GRANT CREATE ON SCHEMA public TO eai_qa_aplicador WITH GRANT OPTION;')
        result = aplicar(envolver_inicial(initial))
        assert result.returncode==0,error_seguro(result)
        print('PASS primera migracion: mismos bytes SQL, permiso temporal retirado al commit',flush=True)
        result = aplicar((migrations/'20261203110000_entregas_academicas_consultas.sql').read_text())
        assert result.returncode==0,error_seguro(result)
        print('PASS consultas por aplicador no superusuario',flush=True)
        historico(pg)
        notification_sql = (migrations/'20261203120000_entregas_academicas_notificaciones.sql').read_text()
        result = aplicar(notification_sql)
        assert result.returncode and 'must be owner of function fn_listar_notificaciones' in result.stderr
        assert pg.sql("SELECT NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='notificacion' AND column_name='id_evento_academico') AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pl_eai_notificacion_owner')").stdout.strip()=='t'
        print('REPRODUCIDO falta propiedad de fn_listar_notificaciones; PASS rollback tardio de DDL/roles',flush=True)
        # Delegacion administrativa sobre UNA funcion preexistente; cuerpo/ACL intactos.
        pg.sql('ALTER FUNCTION public.fn_listar_notificaciones(bigint) OWNER TO eai_qa_ddl_owner;')
        aplicar_observando(pg,notification_sql)
        assert pg.sql('SELECT count(*) FROM public.notificacion WHERE id_evento_academico IS NOT NULL').stdout.strip()=='0'
        print('PASS sin backfill con actividad/eventos anteriores y 10000 avisos legacy',flush=True)
        result = aplicar((migrations/'20261204100000_entregas_academicas_perfiles_sql.sql').read_text())
        assert result.returncode==0,error_seguro(result)
        assert pg.sql(fingerprint).stdout==before,'Cambio de InformeFinal/cierre'
        print('PASS perfiles por aplicador no superusuario; InformeFinal/cierre intactos',flush=True)
        verificar_catalogo(pg)
        # Clon final: los cuatro archivos EAI ya se aplicaron con el operador restringido.
        if args.archivos:
            pg.sql('CREATE DATABASE eai_qa_archivos TEMPLATE ep04_integration;')
            archivos = copy.copy(pg); archivos.database = 'eai_qa_archivos'
            archivos.sql((HERE/'entregas_academicas_individuales.sql').read_text())
            from run_entregas_academicas_archivos import exercise
            assert exercise(archivos, perfil='v2', notificaciones=True) == 0, 'Fallo integrado de archivos/avisos'
        # Clones del esquema migrado: no se vuelven a aplicar migraciones con postgres.
        for name in ['eai_qa_integridad','eai_qa_avisos']:
            pg.sql(f'CREATE DATABASE {name} TEMPLATE ep04_integration;')
        clone = copy.copy(pg); clone.database = 'eai_qa_integridad'
        from run_entregas_academicas_preflights import comprobar_perfiles
        comprobar_perfiles(clone,migrations,aplicar_migracion=False)
        clone = copy.copy(pg); clone.database = 'eai_qa_avisos'
        fixture = (HERE/'entregas_academicas_individuales.sql').read_text()
        seed = fixture.split('CREATE FUNCTION pg_temp.ok',1)[0]+'\nCOMMIT;'
        clone.sql(seed)
        print(clone.sql((HERE/'entregas_academicas_notificaciones.sql').read_text()).stdout.strip().splitlines()[-1],flush=True)
        assert pg.sql(fingerprint).stdout==before
        retirar_aplicador(pg)
        print('PASS PG17 completo; sin Supabase; '+('Storage privado sustituto' if args.archivos else 'sin Storage')+'; aplicador retirado',flush=True)
        return 0
    finally:
        pg.close()


def verificar_catalogo(pg):
    result = pg.sql("""SELECT jsonb_build_object(
     'owner_tablas',(SELECT bool_and(relowner='pl_eai_owner'::regrole AND relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE oid IN
      ('public.actividad_academica'::regclass,'public.entrega_academica'::regclass,'public.revision_academica'::regclass,'public.evento_academico'::regclass)),
     'owner_sin_create_public',NOT has_schema_privilege('pl_eai_owner','public','CREATE'),
     'sin_owner_postgres',NOT pg_has_role('eai_qa_aplicador','postgres','MEMBER'),
     'sin_read_all',NOT pg_has_role('eai_qa_aplicador','pg_read_all_data','MEMBER'),
     'sin_write_all',NOT pg_has_role('eai_qa_aplicador','pg_write_all_data','MEMBER'))""").stdout.strip()
    assert all(json.loads(result).values()),result
    print('MATRIZ_CATALOGO '+result,flush=True)


def retirar_aplicador(pg):
    # Retirada administrativa del operador, no aplicacion de migraciones EAI.
    rows = json.loads(pg.sql("""SELECT coalesce(jsonb_agg(jsonb_build_object('rol',r.rolname,'grantor',g.rolname)
     ORDER BY m.admin_option,r.rolname),'[]'::jsonb) FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
     JOIN pg_roles g ON g.oid=m.grantor WHERE m.member='eai_qa_aplicador'::regrole""").stdout)
    permitted = {'pl_eai_owner','pl_eai_executor','pl_eai_cleanup','pl_eai_notificacion_owner','pl_eai_executor_v1','pl_eai_executor_v2','eai_qa_ddl_owner'}
    for row in rows:
        assert row['rol'] in permitted and row['grantor'] in {'postgres','eai_qa_aplicador'}
        # Primero autogrants SET/INHERIT; despues ADMIN otorgado al creador.
        # RESTRICT deliberado: nunca CASCADE sobre ACL del runtime.
        pg.sql(f"REVOKE {row['rol']} FROM eai_qa_aplicador GRANTED BY {row['grantor']};")
    pg.sql('ALTER ROLE eai_qa_aplicador NOLOGIN NOCREATEROLE; REVOKE CREATE ON DATABASE ep04_integration FROM eai_qa_aplicador; REVOKE CREATE ON SCHEMA public FROM eai_qa_aplicador;')
    assert pg.sql("SELECT NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member='eai_qa_aplicador'::regrole)").stdout.strip()=='t'
    from app.entregas_academicas.database import PERFILES_SQL
    for contrato in PERFILES_SQL.values():
        assert pg.sql(f'SET ROLE {contrato.rol}; '+str(contrato.consulta)).stdout.strip()=='t'
    assert pg.sql("SELECT NOT rolcanlogin AND NOT rolcreaterole AND NOT rolsuper AND NOT rolbypassrls FROM pg_roles WHERE rolname='eai_qa_aplicador'").stdout.strip()=='t'


if __name__=='__main__':
    raise SystemExit(main())
