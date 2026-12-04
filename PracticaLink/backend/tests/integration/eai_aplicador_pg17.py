"""Envoltorio DDL acotado para la migracion inicial EAI; no conecta ni lee .env.
Los archivos originales se conservan. Un parche posterior no puede reparar una
migracion previa que aborta. Este envoltorio debe ejecutarse en UNA transaccion.
"""
ROLE_LINES = '\n'.join(
    'CREATE ROLE '+name+' NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;'
    for name in ('pl_eai_owner', 'pl_eai_executor', 'pl_eai_cleanup')
)
MARKER = 'CREATE SCHEMA entregas_academicas_privadas;'
TEMPORAL = """
DO $$ BEGIN
 IF current_user='postgres' OR (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) THEN
  RAISE EXCEPTION 'APLICADOR_NO_RESTRINGIDO'; END IF;
 IF NOT pg_has_role(current_user,'pl_eai_owner','SET') OR NOT pg_has_role(current_user,'pl_eai_owner','USAGE') THEN
  RAISE EXCEPTION 'MEMBRESIA_DEL_APLICADOR_NO_CONFIRMADA'; END IF;
 IF has_schema_privilege('pl_eai_owner','public','CREATE') THEN
  RAISE EXCEPTION 'CREATE_PUBLIC_AMBIENTAL_NO_PERMITIDO'; END IF;
END $$;
GRANT CREATE ON SCHEMA public TO pl_eai_owner;
DO $$ BEGIN
 IF NOT has_schema_privilege('pl_eai_owner','public','CREATE') THEN
  RAISE EXCEPTION 'CREATE_TEMPORAL_NO_CONCEDIDO'; END IF;
END $$;
"""
RETIRAR = """
REVOKE CREATE ON SCHEMA public FROM pl_eai_owner;
DO $$ BEGIN
 IF has_schema_privilege('pl_eai_owner','public','CREATE') THEN
  RAISE EXCEPTION 'CREATE_TEMPORAL_NO_RETIRADO'; END IF;
END $$;
"""


def envolver_inicial(source):
    if source.count(MARKER) != 1:
        raise ValueError('Marcador inicial EAI inesperado; revisar envoltorio')
    prefix, suffix = source.split(MARKER, 1)
    declarations = '\n'.join(line for line in prefix.splitlines() if line.strip() and not line.lstrip().startswith('--'))
    if declarations != ROLE_LINES:
        raise ValueError('Declaraciones EAI cambiadas; no aplicar transformacion implicita')
    # No se suprime ni modifica ninguna sentencia del archivo versionado.
    return prefix+TEMPORAL+MARKER+suffix+RETIRAR
