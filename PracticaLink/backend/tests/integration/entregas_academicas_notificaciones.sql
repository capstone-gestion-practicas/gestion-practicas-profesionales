-- SOLO PostgreSQL local desechable, posterior a fixture EAI individuales.
BEGIN;
CREATE FUNCTION pg_temp.ok(t boolean,m text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF t IS NOT TRUE THEN RAISE EXCEPTION 'EAI avisos: %',m; END IF;
 PERFORM set_config('eai.avisos_checks',(coalesce(nullif(current_setting('eai.avisos_checks',true),''),'0')::int+1)::text,false);
END $$;
CREATE FUNCTION pg_temp.err(s text,c text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 BEGIN EXECUTE s; EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE=c THEN PERFORM pg_temp.ok(true,'error esperado'); RETURN; END IF;
  RAISE EXCEPTION 'EAI avisos esperaba %, recibido %: %',c,SQLSTATE,SQLERRM;
 END; RAISE EXCEPTION 'EAI avisos falta error %',c;
END $$;
SELECT pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.notificacion WHERE id_evento_academico IS NOT NULL),'sin backfill');
INSERT INTO public.practica(id_practica,id_estudiante,id_centro,id_gestor,id_docente,id_estado_actual,fecha_termino)
 SELECT id,9100,9100,9101,9102,ep.id_estado,current_date-1 FROM generate_series(9200,9204) id
 CROSS JOIN public.estado_practica ep WHERE nombre='EN_CURSO';
DO $$ DECLARE r text; t text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','pl_eai_executor','pl_eai_cleanup','pl_s42_executor'] LOOP
  PERFORM pg_temp.ok(NOT has_function_privilege(r,'entregas_academicas_privadas.notificar_evento()','EXECUTE'),'helper privado '||r);
  PERFORM pg_temp.ok(NOT pg_has_role(r,'pl_eai_notificacion_owner','MEMBER'),'sin membresia '||r);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['actividad_academica','entrega_academica','revision_academica','evento_academico','notificacion'] LOOP
  PERFORM pg_temp.ok(NOT has_table_privilege('pl_eai_executor','public.'||t,'SELECT,INSERT,UPDATE,DELETE'),'sin DML '||t);
 END LOOP;
 PERFORM pg_temp.ok(NOT has_column_privilege('pl_eai_notificacion_owner','public.usuario','password_hash','SELECT'),'sin secretos');
 PERFORM pg_temp.ok(NOT has_column_privilege('pl_eai_notificacion_owner','public.notificacion','mensaje','SELECT'),'sin leer mensajes');
 PERFORM pg_temp.ok(NOT has_schema_privilege('pl_eai_notificacion_owner','entregas_academicas_privadas','CREATE'),'sin create');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pl_eai_notificacion_owner' AND
  (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)),'owner restringido');
END $$;
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.err('INSERT INTO public.notificacion(id_usuario,tipo,titulo,mensaje) VALUES(9100,''ENTREGA_ACADEMICA_PUBLICADA'',''x'',''x'')','42501');
DO $$ DECLARE a bigint; r jsonb; k uuid:=gen_random_uuid(); BEGIN
 a:=(entregas_academicas_privadas.gestionar(9200,9102,gen_random_uuid(),'CREAR',NULL,0,
  jsonb_build_object('titulo','Publicacion futura','instrucciones','Sinteticas','apertura',clock_timestamp()+interval '1 day','plazo',clock_timestamp()+interval '2 days'))->>'id_actividad')::bigint;
 r:=entregas_academicas_privadas.gestionar(9200,9102,k,'PUBLICAR',a,1,'{}');
 PERFORM pg_temp.ok(r=entregas_academicas_privadas.gestionar(9200,9102,k,'PUBLICAR',a,1,'{}'),'replay gestion');
 PERFORM set_config('eai.aviso_futuro',a::text,false);
END $$;
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*)=1 FROM public.notificacion WHERE id_actividad_academica=current_setting('eai.aviso_futuro')::bigint AND id_usuario=9100),'publicacion unica propietario multirrol');
CREATE FUNCTION pg_temp.fallar_aviso() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION USING ERRCODE='P9999',MESSAGE='fallo sintetico'; END $$;
CREATE TRIGGER fallo_aviso BEFORE INSERT ON public.notificacion FOR EACH ROW
 WHEN(NEW.id_evento_academico IS NOT NULL) EXECUTE FUNCTION pg_temp.fallar_aviso();
SET LOCAL ROLE pl_eai_executor;
DO $$ DECLARE a bigint; BEGIN
 a:=(entregas_academicas_privadas.gestionar(9201,9102,gen_random_uuid(),'CREAR',NULL,0,
  jsonb_build_object('titulo','Rollback aviso','instrucciones','Sinteticas','apertura',clock_timestamp()-interval '1 day','plazo',clock_timestamp()+interval '1 day'))->>'id_actividad')::bigint;
 PERFORM set_config('eai.aviso_rollback',a::text,false);
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9201,9102,%L,''PUBLICAR'',%s,1,''{}'')',gen_random_uuid(),a),'P9999');
END $$;
RESET ROLE;
DROP TRIGGER fallo_aviso ON public.notificacion;
SELECT pg_temp.ok((SELECT estado='BORRADOR' AND revision_config=1 FROM public.actividad_academica WHERE id_actividad=current_setting('eai.aviso_rollback')::bigint),'rollback estado');
SELECT pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.evento_academico WHERE id_actividad=current_setting('eai.aviso_rollback')::bigint AND tipo='PUBLICADA'),'rollback evento');
SET LOCAL ROLE pl_eai_executor;
DO $$ DECLARE a bigint; e jsonb; r jsonb; k uuid:=gen_random_uuid(); rev uuid:=gen_random_uuid(); resol uuid:=gen_random_uuid(); BEGIN
 a:=(entregas_academicas_privadas.gestionar(9202,9102,gen_random_uuid(),'CREAR',NULL,0,
  jsonb_build_object('titulo','Ciclo avisos','instrucciones','Sinteticas','apertura',clock_timestamp()-interval '1 day','plazo',clock_timestamp()+interval '1 day'))->>'id_actividad')::bigint;
 PERFORM entregas_academicas_privadas.gestionar(9202,9102,gen_random_uuid(),'PUBLICAR',a,1,'{}');
 PERFORM entregas_academicas_privadas.reservar(9202,9100,a,k,0,2,repeat('a',64),'sintetico.pdf',10,'PDF');
 e:=entregas_academicas_privadas.confirmar(9202,9100,a,k);
 PERFORM pg_temp.ok(e=entregas_academicas_privadas.confirmar(9202,9100,a,k),'replay entrega');
 PERFORM entregas_academicas_privadas.iniciar_revision(9202,9102,a,rev,k,(e->>'id_documento')::bigint,1);
 r:=entregas_academicas_privadas.resolver_revision(9202,9102,a,resol,rev,'CON_OBSERVACIONES','Corregir documento');
 PERFORM pg_temp.ok(r=entregas_academicas_privadas.resolver_revision(9202,9102,a,resol,rev,'CON_OBSERVACIONES','Corregir documento'),'replay revision');
 PERFORM set_config('eai.aviso_ciclo',a::text,false);
END $$;
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*)=3 FROM public.notificacion WHERE id_actividad_academica=current_setting('eai.aviso_ciclo')::bigint),'tres avisos sin duplicados');
SELECT pg_temp.ok((SELECT count(*)=1 FROM public.notificacion WHERE id_actividad_academica=current_setting('eai.aviso_ciclo')::bigint AND tipo='ENTREGA_ACADEMICA_ENTREGADA' AND id_usuario=9102),'docente vigente');
SELECT pg_temp.ok((SELECT count(*)=2 FROM public.notificacion WHERE id_actividad_academica=current_setting('eai.aviso_ciclo')::bigint AND id_usuario=9100),'publicacion y resolucion estudiante');
SELECT pg_temp.err('INSERT INTO public.notificacion(id_usuario,id_practica,tipo,titulo,mensaje,id_actividad_academica,id_evento_academico) SELECT id_usuario,id_practica,tipo,titulo,mensaje,id_actividad_academica,id_evento_academico FROM public.notificacion WHERE id_actividad_academica IS NOT NULL LIMIT 1','23505');
SELECT pg_temp.err('INSERT INTO public.notificacion(id_usuario,id_practica,tipo,titulo,mensaje,id_actividad_academica,id_evento_academico) SELECT 9104,9204,tipo,titulo,mensaje,id_actividad_academica,id_evento_academico FROM public.notificacion WHERE id_actividad_academica IS NOT NULL LIMIT 1','23503');
UPDATE public.practica SET id_docente=9103 WHERE id_practica=9202;
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.consultar(9202,9102,%s)',current_setting('eai.aviso_ciclo')),'42501');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*)=3 FROM public.notificacion WHERE id_actividad_academica=current_setting('eai.aviso_ciclo')::bigint),'sin reenvio al reasignar');
INSERT INTO public.notificacion(id_usuario,id_practica,tipo,titulo,mensaje) VALUES(9100,9200,'CAMBIO_ESTADO','Historico','Sintetico');
SELECT pg_temp.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.fn_listar_notificaciones(9100)->'notificaciones') n WHERE n->>'tipo'='CAMBIO_ESTADO' AND n->'id_actividad_academica'='null'::jsonb),'historico null');
SELECT pg_temp.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.fn_listar_notificaciones(9100)->'notificaciones') n WHERE n->>'id_evento_academico' IS NOT NULL),'refs publicadas');
SELECT pg_temp.ok(NOT public.fn_marcar_notificacion_leida(9104,(SELECT min(id_notificacion) FROM public.notificacion WHERE id_usuario=9100)),'lectura ajena denegada');
SELECT pg_temp.ok(public.fn_marcar_notificacion_leida(9100,(SELECT max(id_notificacion) FROM public.notificacion WHERE id_usuario=9100)),'lectura propia');
-- RLS del emisor rechaza destinatarios que no corresponden al evento.
SET LOCAL ROLE pl_eai_notificacion_owner;
SELECT pg_temp.err(format('INSERT INTO public.notificacion(id_usuario,id_practica,tipo,titulo,mensaje,id_actividad_academica,id_evento_academico) VALUES(9104,9200,''ENTREGA_ACADEMICA_PUBLICADA'',''x'',''x'',%s,%s)',
 current_setting('eai.aviso_futuro'),(SELECT min(id_evento_academico) FROM public.notificacion WHERE id_evento_academico IS NOT NULL)),'42501');
RESET ROLE;
-- Nueva version observada: destinatario resuelto segun asignacion nueva; aprobacion no es cierre.
SET LOCAL ROLE pl_eai_executor;
DO $$ DECLARE a bigint:=current_setting('eai.aviso_ciclo')::bigint; k uuid:=gen_random_uuid(); rev uuid:=gen_random_uuid(); e jsonb; BEGIN
 PERFORM entregas_academicas_privadas.reservar(9202,9100,a,k,1,2,repeat('b',64),'segunda.docx',10,'DOCX');
 e:=entregas_academicas_privadas.confirmar(9202,9100,a,k);
 PERFORM entregas_academicas_privadas.iniciar_revision(9202,9103,a,rev,k,(e->>'id_documento')::bigint,2);
 PERFORM entregas_academicas_privadas.resolver_revision(9202,9103,a,gen_random_uuid(),rev,'APROBADO',NULL);
END $$;
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*)=1 FROM public.notificacion WHERE id_actividad_academica=current_setting('eai.aviso_ciclo')::bigint AND tipo='ENTREGA_ACADEMICA_ENTREGADA' AND id_usuario=9103),'entrega nueva al docente reasignado');
SELECT pg_temp.ok((SELECT count(*)=5 FROM public.notificacion WHERE id_actividad_academica=current_setting('eai.aviso_ciclo')::bigint),'resolucion aprobada unica');
SELECT pg_temp.ok((SELECT ep.nombre='EN_CURSO' FROM public.practica p JOIN public.estado_practica ep ON ep.id_estado=p.id_estado_actual WHERE id_practica=9202),'aprobacion seguimiento no cierra');
UPDATE public.usuario SET activo=false WHERE id_usuario=9100;
SET LOCAL ROLE pl_eai_executor;
DO $$ DECLARE a bigint; BEGIN
 a:=(entregas_academicas_privadas.gestionar(9203,9102,gen_random_uuid(),'CREAR',NULL,0,
  jsonb_build_object('titulo','Sin destinatario activo','instrucciones','Sinteticas','apertura',clock_timestamp()-interval '1 day','plazo',clock_timestamp()+interval '1 day'))->>'id_actividad')::bigint;
 PERFORM entregas_academicas_privadas.gestionar(9203,9102,gen_random_uuid(),'PUBLICAR',a,1,'{}');
 PERFORM entregas_academicas_privadas.gestionar(9203,9102,gen_random_uuid(),'CANCELAR',a,2,'{"motivo":"Cancelacion sintetica"}');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9203,9102,%L,''PUBLICAR'',%s,3,''{}'')',gen_random_uuid(),a),'P0409');
END $$;
RESET ROLE;
UPDATE public.usuario SET activo=true WHERE id_usuario=9100;
SELECT pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.notificacion WHERE id_practica=9203),'sin destinatario activo ni aviso de cancelacion');
SELECT 'PASS EAI avisos SQL assertions: '||current_setting('eai.avisos_checks');
COMMIT;
