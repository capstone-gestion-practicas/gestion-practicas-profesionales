-- Solo fixtures sinteticas del laboratorio desechable; NO ejecutar en Supabase.
BEGIN;
INSERT INTO public.usuario(id_usuario,nombre,apellido,correo,password_hash)
 SELECT id,'Sintetico','EAI','eai-'||id||'@example.invalid','not-a-login' FROM generate_series(9100,9107) id;
INSERT INTO public.usuario_rol SELECT id,id_rol FROM (VALUES (9100,'ESTUDIANTE'),(9101,'GESTOR'),(9102,'DOCENTE'),(9103,'DOCENTE'),
 (9104,'ESTUDIANTE'),(9105,'GESTOR'),(9106,'ADMINISTRADOR'),(9107,'DOCENTE'),(9100,'DOCENTE')) x(id,nombre) JOIN public.rol USING(nombre);
INSERT INTO public.estudiante(id_estudiante,id_usuario,rut,carrera,sede) VALUES
 (9100,9100,'91000000-4','Carrera sintetica','Alameda'),(9104,9104,'91000001-2','Carrera sintetica','Alameda');
INSERT INTO public.centro_practica(id_centro,nombre) VALUES(9100,'Centro sintetico EAI');
INSERT INTO public.practica(id_practica,id_estudiante,id_centro,id_gestor,id_docente,id_estado_actual,fecha_termino)
 SELECT id,9100,9100,9101,9102,ep.id_estado,(clock_timestamp() AT TIME ZONE 'America/Santiago')::date-1
 FROM generate_series(9100,9110) id CROSS JOIN public.estado_practica ep WHERE nombre='EN_CURSO';

CREATE FUNCTION pg_temp.ok(t boolean,m text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF t IS NOT TRUE THEN RAISE EXCEPTION 'EAI assertion: %',m; END IF;
 PERFORM set_config('eai.checks',(coalesce(nullif(current_setting('eai.checks',true),''),'0')::integer+1)::text,false);
END $$;
CREATE FUNCTION pg_temp.err(s text,c text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 BEGIN EXECUTE s; EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE=c THEN PERFORM pg_temp.ok(true,'expected error'); RETURN; END IF;
  RAISE EXCEPTION 'EAI expected %, got %',c,SQLSTATE;
 END;
 RAISE EXCEPTION 'EAI missing error %',c;
END $$;
CREATE FUNCTION pg_temp.nueva(p bigint,t text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE r jsonb; i bigint; BEGIN
 r:=entregas_academicas_privadas.gestionar(p,9102,gen_random_uuid(),'CREAR',NULL,0,
  jsonb_build_object('titulo',t,'instrucciones','Instrucciones sinteticas','apertura',clock_timestamp()-interval '1 day','plazo',clock_timestamp()+interval '1 day'));
 i:=(r->>'id_actividad')::bigint;
 PERFORM entregas_academicas_privadas.gestionar(p,9102,gen_random_uuid(),'PUBLICAR',i,1,'{}'); RETURN i;
END $$;
CREATE FUNCTION pg_temp.subir(p bigint,i bigint,k uuid,v bigint,c bigint) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 PERFORM entregas_academicas_privadas.reservar(p,9100,i,k,v,c,repeat('a',64),'sintetico.pdf',10,'PDF');
 RETURN entregas_academicas_privadas.confirmar(p,9100,i,k);
END $$;

-- ACL y RLS: executor no posee DML ni helpers, ni puede asumir el propietario.
SELECT pg_temp.ok(NOT pg_has_role('pl_eai_executor','pl_eai_owner','MEMBER'),'no owner membership');
SELECT pg_temp.ok(NOT pg_has_role('pl_s42_executor','pl_eai_executor','MEMBER'),'old executor unchanged');
SELECT pg_temp.ok(NOT has_column_privilege('pl_eai_owner','public.usuario','password_hash','SELECT'),'owner cannot read password');
SELECT pg_temp.ok((SELECT bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE oid IN
 ('public.actividad_academica'::regclass,'public.entrega_academica'::regclass,'public.revision_academica'::regclass,'public.evento_academico'::regclass)),'force RLS');
DO $$ DECLARE r text; t text; f record; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','pl_s42_executor','pl_eai_executor','pl_eai_cleanup'] LOOP
  FOREACH t IN ARRAY ARRAY['actividad_academica','entrega_academica','revision_academica','evento_academico'] LOOP
   PERFORM pg_temp.ok(NOT has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),'no table access');
  END LOOP;
 END LOOP;
 FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='entregas_academicas_privadas' LOOP
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','pl_s42_executor'] LOOP
   PERFORM pg_temp.ok(NOT has_function_privilege(r,f.oid,'EXECUTE'),'no ambient EXECUTE');
  END LOOP;
 END LOOP;
END $$;
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.err('SELECT * FROM public.actividad_academica','42501');
SELECT pg_temp.err('SELECT entregas_academicas_privadas.autorizar(9100,9100,''LECTURA'',false)','42501');
SELECT pg_temp.err('SELECT entregas_academicas_privadas.limpiar()','42501');
DO $$ DECLARE i bigint; r jsonb; e jsonb; k uuid:=gen_random_uuid(); rev uuid:=gen_random_uuid(); key2 uuid:=gen_random_uuid(); d jsonb; BEGIN
 d:=jsonb_build_object('titulo','principal','instrucciones','Version inicial','apertura',clock_timestamp()-interval '1 day','plazo',clock_timestamp()+interval '1 day');
 r:=entregas_academicas_privadas.gestionar(9100,9102,k,'CREAR',NULL,0,d); i:=(r->>'id_actividad')::bigint;
 PERFORM pg_temp.ok(r=entregas_academicas_privadas.gestionar(9100,9102,k,'CREAR',NULL,0,d),'creation replay');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9100,9102,%L,''CREAR'',NULL,0,%L)',k,d||'{"titulo":"otro"}'),'P0409');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.consultar(9100,9100,%s)',i),'42501');
 PERFORM pg_temp.ok(entregas_academicas_privadas.consultar(9100,9101,i) IS NOT NULL,'gestor reads draft');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.consultar(9100,9106,%s)',i),'42501');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.consultar(9100,9104,%s)',i),'42501');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9100,9101,%L,''PUBLICAR'',%s,1,''{}'')',gen_random_uuid(),i),'42501');
 PERFORM entregas_academicas_privadas.gestionar(9100,9102,gen_random_uuid(),'PUBLICAR',i,1,'{}');
 PERFORM pg_temp.ok(entregas_academicas_privadas.consultar(9100,9100,i) IS NOT NULL,'published visible');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9100,9102,%L,''CONFIGURAR'',%s,2,%L)',gen_random_uuid(),i,jsonb_build_object('apertura',clock_timestamp())),'P0409');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.reservar(9100,9100,%s,%L,0,1,%L,''a.pdf'',10,''PDF'')',i,gen_random_uuid(),repeat('a',64)),'P0409');
 k:=gen_random_uuid(); e:=pg_temp.subir(9100,i,k,0,2);
 PERFORM pg_temp.ok((e->>'version')::bigint=1,'first version');
 PERFORM pg_temp.ok(e=entregas_academicas_privadas.confirmar(9100,9100,i,k),'confirmation replay');
 PERFORM pg_temp.ok((entregas_academicas_privadas.intento(9100,9100,i,k)->>'estado')='CONFIRMADA','uncertain HTTP recovery');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.reservar(9100,9100,%s,%L,1,2,%L,''a.pdf'',10,''PDF'')',i,gen_random_uuid(),repeat('a',64)),'P0409');
 r:=entregas_academicas_privadas.iniciar_revision(9100,9102,i,rev,k,(e->>'id_documento')::bigint,1);
 PERFORM pg_temp.ok(r=entregas_academicas_privadas.iniciar_revision(9100,9102,i,rev,k,(e->>'id_documento')::bigint,1),'start replay');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.resolver_revision(9100,9102,%s,%L,%L,''CON_OBSERVACIONES'','' '')',i,gen_random_uuid(),rev),'22023');
 r:=entregas_academicas_privadas.resolver_revision(9100,9102,i,key2,rev,'CON_OBSERVACIONES','Corregir');
 PERFORM pg_temp.ok(r=entregas_academicas_privadas.resolver_revision(9100,9102,i,key2,rev,'CON_OBSERVACIONES','Corregir'),'resolve replay');
 PERFORM entregas_academicas_privadas.gestionar(9100,9102,gen_random_uuid(),'CONFIGURAR',i,2,'{"instrucciones":"Version segunda"}');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.reservar(9100,9100,%s,%L,1,2,%L,''a.pdf'',10,''PDF'')',i,gen_random_uuid(),repeat('a',64)),'P0409');
 k:=gen_random_uuid(); e:=pg_temp.subir(9100,i,k,1,3);
 PERFORM pg_temp.ok((e->>'version')::bigint=2,'resubmission observed');
 PERFORM pg_temp.ok(entregas_academicas_privadas.consultar(9100,9100,i)->'resultado_vigente'='null'::jsonb,'old result not current');
 rev:=gen_random_uuid(); PERFORM entregas_academicas_privadas.iniciar_revision(9100,9102,i,rev,k,(e->>'id_documento')::bigint,2);
 PERFORM entregas_academicas_privadas.resolver_revision(9100,9102,i,gen_random_uuid(),rev,'APROBADO',NULL);
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9100,9102,%L,''CANCELAR'',%s,3,''{"motivo":"no"}'')',gen_random_uuid(),i),'P0409');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.reservar(9100,9100,%s,%L,2,3,%L,''a.pdf'',10,''PDF'')',i,gen_random_uuid(),repeat('a',64)),'P0409');
 PERFORM pg_temp.ok(entregas_academicas_privadas.archivo(9100,9101,i,1)->>'nombre'='sintetico.pdf','gestor reads old version');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.resolver_revision(9100,9101,%s,%L,%L,''APROBADO'',NULL)',i,gen_random_uuid(),rev),'42501');
 PERFORM set_config('eai.principal',i::text,false);
END $$;
RESET ROLE;
-- Historial y documentos no se pueden reescribir ni siquiera mediante DML privilegiado accidental.
SELECT pg_temp.err('UPDATE public.evento_academico SET motivo=''alterado''','23514');
SELECT pg_temp.err('DELETE FROM public.entrega_academica','23514');
SELECT pg_temp.err('UPDATE public.documento SET nombre_original=''otro.pdf'' WHERE id_documento IN (SELECT id_documento FROM public.entrega_academica)','23514');
SELECT pg_temp.ok((SELECT configuracion->'despues'->>'instrucciones'='Version inicial' FROM public.evento_academico
 WHERE id_actividad=current_setting('eai.principal')::bigint AND revision_config=2),'instructions snapshot retained');
SELECT pg_temp.err('UPDATE public.practica SET id_estudiante=9104 WHERE id_practica=9100','23514');
SET LOCAL ROLE pl_eai_executor;
DO $$ DECLARE i bigint; k uuid:=gen_random_uuid(); e jsonb; rev uuid:=gen_random_uuid(); BEGIN
 i:=pg_temp.nueva(9101,'cancelable'); e:=pg_temp.subir(9101,i,k,0,2);
 PERFORM entregas_academicas_privadas.iniciar_revision(9101,9102,i,rev,k,(e->>'id_documento')::bigint,1);
 PERFORM entregas_academicas_privadas.gestionar(9101,9102,gen_random_uuid(),'CANCELAR',i,2,'{"motivo":"Cancelacion sintetica"}');
 PERFORM pg_temp.ok(entregas_academicas_privadas.consultar(9101,9100,i)->'revision_activa'='null'::jsonb,'cancellation interrupts');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9101,9102,%L,''PUBLICAR'',%s,3,''{}'')',gen_random_uuid(),i),'P0409');
 PERFORM pg_temp.ok(entregas_academicas_privadas.archivo(9101,9100,i,1) IS NOT NULL,'cancelled retains document');
END $$;
-- Limites documentales, fechas, mutaciones invalidas.
DO $$ DECLARE i bigint; BEGIN
 i:=pg_temp.nueva(9102,'limites');
 PERFORM set_config('eai.limites',i::text,false);
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.reservar(9102,9100,%s,%L,0,2,%L,''a.pdf'',10485761,''PDF'')',i,gen_random_uuid(),repeat('a',64)),'23514');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.reservar(9102,9100,%s,%L,0,2,%L,''../a.pdf'',10,''PDF'')',i,gen_random_uuid(),repeat('a',64)),'23514');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9102,9102,%L,''PRORROGAR'',%s,2,%L)',gen_random_uuid(),i,jsonb_build_object('plazo',clock_timestamp()+interval '2 days','motivo',' ')),'22023');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9102,9102,%L,''PRORROGAR'',%s,2,%L)',gen_random_uuid(),i,jsonb_build_object('plazo',clock_timestamp(),'motivo','Reducir')),'P0409');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9102,9102,%L,''CONFIGURAR'',%s,2,''{"id_actor":"9101"}'')',gen_random_uuid(),i),'22023');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9102,9102,%L,''CREAR'',NULL,0,''{"titulo":"x","instrucciones":"x","apertura":"2026-01-01T00:00:00","plazo":"2026-01-02T00:00:00"}'')',gen_random_uuid()),'22023');
END $$;
-- Fixtures persistentes SOLO en contenedor exclusivo, para carreras independientes.
SELECT pg_temp.nueva(9103,'race-delivery');
SELECT pg_temp.nueva(9104,'race-resolution');
SELECT pg_temp.nueva(9105,'race-assignment');
SELECT pg_temp.nueva(9106,'race-close');
SELECT pg_temp.nueva(9107,'expired-resubmit');
SELECT pg_temp.nueva(9108,'cleanup');
SELECT pg_temp.nueva(9109,'future');
RESET ROLE;
-- Identidad, roles inactivos y estado de practica: pruebas negativas con fixtures propias.
SELECT pg_temp.err('UPDATE public.estudiante SET id_usuario=9104 WHERE id_estudiante=9100','23514');
UPDATE public.usuario SET activo=false WHERE id_usuario=9102;
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.consultar(9100,9102,%s)',current_setting('eai.principal')),'42501');
RESET ROLE;
UPDATE public.usuario SET activo=true WHERE id_usuario=9102;
UPDATE public.usuario SET activo=false WHERE id_usuario=9100;
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.consultar(9100,9100,%s)',current_setting('eai.principal')),'42501');
RESET ROLE;
UPDATE public.usuario SET activo=true WHERE id_usuario=9100;
UPDATE public.rol SET activo=false WHERE nombre='DOCENTE';
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.consultar(9100,9102,%s)',current_setting('eai.principal')),'42501');
RESET ROLE;
UPDATE public.rol SET activo=true WHERE nombre='DOCENTE';
UPDATE public.practica SET id_estado_actual=(SELECT id_estado FROM public.estado_practica WHERE nombre='APROBADA') WHERE id_practica=9110;
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9110,9102,%L,''CREAR'',NULL,0,''{}'')',gen_random_uuid()),'P0409');
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.consultar(9100,9100,%s)',current_setting('eai.limites')),'P0404');
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9100,9100,%L,''CREAR'',NULL,0,''{}'')',gen_random_uuid()),'42501');
DO $$ DECLARE i bigint; k uuid:=gen_random_uuid(); e jsonb; r jsonb; d jsonb; BEGIN
 i:=pg_temp.nueva(9102,'docx-max');
 e:=entregas_academicas_privadas.reservar(9102,9100,i,k,0,2,repeat('c',64),'sintetico.docx',10485760,'DOCX');
 r:=entregas_academicas_privadas.confirmar(9102,9100,i,k);
 PERFORM pg_temp.ok(r->>'formato'='DOCX' AND (r->>'tamano')::bigint=10485760,'DOCX max metadata');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.reservar(9102,9100,%s,%L,0,2,%L,''otro.docx'',10485760,''DOCX'')',i,k,repeat('c',64)),'P0409');
 -- Offset equivalente y trim conservan idempotencia de configuracion.
 d:='{"titulo":"  Zonas  ","instrucciones":"  Sinteticas  ","apertura":"2026-01-05T00:00:00-03:00","plazo":"2026-01-06T00:00:00-03:00"}';
 k:=gen_random_uuid();
 r:=entregas_academicas_privadas.gestionar(9102,9102,k,'CREAR',NULL,0,d);
 PERFORM set_config('TimeZone','Pacific/Honolulu',true);
 d:='{"titulo":"Zonas","instrucciones":"Sinteticas","apertura":"2026-01-05T03:00:00+00:00","plazo":"2026-01-06T03:00:00+00:00"}';
 PERFORM pg_temp.ok(r=entregas_academicas_privadas.gestionar(9102,9102,k,'CREAR',NULL,0,d),'normalized replay independent of TimeZone');
 PERFORM set_config('TimeZone','UTC',true);
 -- La segunda actividad de esta practica no puede revisar el documento de otra.
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.iniciar_revision(9102,9102,%s,%L,%L,%s,1)',current_setting('eai.limites'),gen_random_uuid(),e->>'id_entrega',r->>'id_actividad'),'P0409');
END $$;
RESET ROLE;
SELECT 'PASS SQL assertions: '||current_setting('eai.checks');
COMMIT;
