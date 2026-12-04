"""Ejecutor EAI dedicado: sin DML, helpers, mantenimiento ni fallback general."""
from threading import Lock
from dataclasses import dataclass
from types import MappingProxyType

from fastapi import HTTPException
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.sql.elements import TextClause
from sqlalchemy.orm import sessionmaker

from app.core.config import settings

_factory = None
_factory_profile = None
_lock = Lock()
SIGNATURES = (
    'gestionar(bigint,bigint,uuid,text,bigint,bigint,jsonb)',
    'reservar(bigint,bigint,bigint,uuid,bigint,bigint,text,text,bigint,text)',
    'confirmar(bigint,bigint,bigint,uuid)',
    'cancelar_reserva(bigint,bigint,bigint,uuid)',
    'iniciar_revision(bigint,bigint,bigint,uuid,uuid,bigint,bigint)',
    'resolver_revision(bigint,bigint,bigint,uuid,uuid,text,text)',
    'consultar(bigint,bigint,bigint)',
    'intento(bigint,bigint,bigint,uuid)',
    'archivo(bigint,bigint,bigint,bigint)',
    'listar_actividades(bigint,bigint,integer,bigint,text)',
    'versiones_confirmadas(bigint,bigint,bigint,integer,bigint)',
    'historial_revisiones(bigint,bigint,bigint,integer,bigint)',
    'listar_eventos(bigint,bigint,bigint,integer,bigint)',
    'recuperar_gestion(bigint,bigint,bigint,uuid)',
)
# Lista cerrada de firmas inspeccionadas en las migraciones, nunca entrada HTTP.
_REQUIRED = ','.join("('entregas_academicas_privadas." + value + "')" for value in SIGNATURES)
PREFLIGHT = text("""
 WITH requeridas(firma) AS (VALUES """ + _REQUIRED + """),
 funciones AS (SELECT to_regprocedure(firma) AS oid FROM requeridas)
 SELECT NOT rolsuper AND NOT rolbypassrls AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
 AND pg_has_role(current_user,'pl_eai_executor','USAGE')
 AND NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname NOT IN (current_user,'pl_eai_executor') AND pg_has_role(current_user,r.oid,'MEMBER'))
 AND NOT has_schema_privilege(current_user,'entregas_academicas_privadas','CREATE')
 AND NOT has_schema_privilege(current_user,'public','CREATE')
 AND has_schema_privilege(current_user,'entregas_academicas_privadas','USAGE')
 AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m')
  AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
 AND NOT EXISTS(SELECT 1 FROM funciones WHERE oid IS NULL OR NOT has_function_privilege(current_user,oid,'EXECUTE'))
 AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='entregas_academicas_privadas'
  AND p.oid NOT IN (SELECT oid FROM funciones WHERE oid IS NOT NULL) AND has_function_privilege(current_user,p.oid,'EXECUTE'))
 AND NOT EXISTS(SELECT 1 FROM pg_roles r CROSS JOIN funciones f WHERE r.rolname IN ('anon','authenticated','service_role') AND f.oid IS NOT NULL
  AND has_function_privilege(r.oid,f.oid,'EXECUTE'))
 FROM pg_roles WHERE rolname=current_user
""")


@dataclass(frozen=True)
class PerfilSQL:
    rol: str
    firmas: tuple[str, ...]
    consulta: TextClause

    @property
    def funciones(self):
        return frozenset(firma.split('(', 1)[0] for firma in self.firmas)


def _consulta_perfil(rol, firmas):
    # Ambos argumentos proceden exclusivamente del catalogo cerrado de este modulo.
    requeridas = ','.join("('entregas_academicas_privadas."+f+"')" for f in firmas)
    sql = str(PREFLIGHT).replace(_REQUIRED, requeridas).replace("'pl_eai_executor'", "'"+rol+"'")
    # Ademas de los controles heredados: owner/definer/retorno/search_path exactos,
    # rol restringido y ausencia de permisos sobre secuencias.
    controles = """
 AND EXISTS(SELECT 1 FROM pg_roles esperado WHERE rolname='ROL_PERFIL'
  AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolbypassrls
  AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication)
 AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.admin_option
  AND pg_has_role(current_user,m.member,'MEMBER'))
 AND NOT EXISTS(SELECT 1 FROM funciones f JOIN pg_proc p ON p.oid=f.oid
  WHERE has_function_privilege(current_user,p.oid,'EXECUTE WITH GRANT OPTION') OR NOT p.prosecdef OR p.prokind<>'f' OR p.prorettype<>'jsonb'::regtype
   OR p.proowner IS DISTINCT FROM to_regrole('pl_eai_owner')::oid
   OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[])
 AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='S' AND has_sequence_privilege(current_user,c.oid,'USAGE,SELECT,UPDATE'))
""".replace('ROL_PERFIL', rol)
    return text(sql.replace(' FROM pg_roles WHERE rolname=current_user', controles+' FROM pg_roles WHERE rolname=current_user'))


# legacy14 preserva el contrato anterior; nunca se elige mediante autodeteccion.
PERFILES_SQL = MappingProxyType({
    'legacy14': PerfilSQL('pl_eai_executor', SIGNATURES, PREFLIGHT),
    'v1': PerfilSQL('pl_eai_executor_v1', SIGNATURES[:9], _consulta_perfil('pl_eai_executor_v1', SIGNATURES[:9])),
    'v2': PerfilSQL('pl_eai_executor_v2', SIGNATURES, _consulta_perfil('pl_eai_executor_v2', SIGNATURES)),
})


def get_entregas_db():
    global _factory, _factory_profile
    db = None
    try:
        nombre_perfil = settings.entregas_academicas_sql_profile
        perfil = PERFILES_SQL[nombre_perfil]
        with _lock:
            if _factory is None:
                url = make_url(settings.entregas_academicas_database_url or '')
                others = (settings.supabase_database_url, settings.informe_database_url,
                          settings.docente_assignment_database_url, settings.inicio_practica_database_url,
                          settings.seguimientos_database_url, settings.seguimientos_lectura_database_url,
                          settings.incidencias_database_url)
                if (url.drivername != 'postgresql+psycopg' or not url.host or not url.username or not url.database
                        or set(url.query) - {'sslmode', 'sslrootcert', 'connect_timeout'}
                        or any(url.username == make_url(other).username for other in others if other)):
                    raise ValueError('Ejecutor no dedicado')
                nueva = sessionmaker(bind=create_engine(url, pool_pre_ping=True, hide_parameters=True,
                                                        connect_args={'connect_timeout': 10}))
                _factory = nueva
                _factory_profile = nombre_perfil
            elif _factory_profile != nombre_perfil:
                raise ValueError('Cambio de perfil requiere reiniciar el proceso')
        db = _factory()
        if db.execute(perfil.consulta).scalar_one_or_none() is not True:
            raise ValueError('ACL incompatibles')
    except Exception:
        if db is not None:
            db.close()
        raise HTTPException(503, 'La conexión de entregas académicas no está disponible') from None
    try:
        db.info['eai_sql_profile'] = nombre_perfil
        yield db
    finally:
        db.close()
