-- EAI perfiles cerrados. Depende de 20261203110000/20261203120000.
-- Aplicacion atomica autorizada; NO provisiona LOGIN, membresias ni credenciales.
-- Mantiene intacto pl_eai_executor (legacy14); no altera InformeFinal ni cierre.
CREATE ROLE pl_eai_executor_v1 NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE pl_eai_executor_v2 NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT USAGE ON SCHEMA entregas_academicas_privadas TO pl_eai_executor_v1,pl_eai_executor_v2;
GRANT EXECUTE ON FUNCTION
 entregas_academicas_privadas.gestionar(bigint,bigint,uuid,text,bigint,bigint,jsonb),
 entregas_academicas_privadas.reservar(bigint,bigint,bigint,uuid,bigint,bigint,text,text,bigint,text),
 entregas_academicas_privadas.confirmar(bigint,bigint,bigint,uuid),
 entregas_academicas_privadas.cancelar_reserva(bigint,bigint,bigint,uuid),
 entregas_academicas_privadas.iniciar_revision(bigint,bigint,bigint,uuid,uuid,bigint,bigint),
 entregas_academicas_privadas.resolver_revision(bigint,bigint,bigint,uuid,uuid,text,text),
 entregas_academicas_privadas.consultar(bigint,bigint,bigint),
 entregas_academicas_privadas.intento(bigint,bigint,bigint,uuid),
 entregas_academicas_privadas.archivo(bigint,bigint,bigint,bigint)
 TO pl_eai_executor_v1,pl_eai_executor_v2;
GRANT EXECUTE ON FUNCTION
 entregas_academicas_privadas.listar_actividades(bigint,bigint,integer,bigint,text),
 entregas_academicas_privadas.versiones_confirmadas(bigint,bigint,bigint,integer,bigint),
 entregas_academicas_privadas.historial_revisiones(bigint,bigint,bigint,integer,bigint),
 entregas_academicas_privadas.listar_eventos(bigint,bigint,bigint,integer,bigint),
 entregas_academicas_privadas.recuperar_gestion(bigint,bigint,bigint,uuid)
 TO pl_eai_executor_v2;
-- Sin SELECT/DML/secuencias, CREATE, helpers, mantenimiento ni permiso de emision.
-- Los preflights verifican privilegios efectivos, no solo estas concesiones directas.
