-- Solo laboratorio local desechable. Requiere fixtures EAI; transaccion revertida.
BEGIN;
INSERT INTO public.practica(id_practica,id_estudiante,id_centro,id_gestor,id_docente,id_estado_actual,fecha_termino)
 SELECT id,CASE WHEN id=9302 THEN 9104 ELSE 9100 END,9100,CASE WHEN id=9302 THEN 9105 ELSE 9101 END,
 CASE WHEN id=9302 THEN 9103 ELSE 9102 END,ep.id_estado,(clock_timestamp() AT TIME ZONE 'America/Santiago')::date-1
 FROM generate_series(9300,9302) id CROSS JOIN public.estado_practica ep WHERE nombre='EN_CURSO';
CREATE FUNCTION pg_temp.ok(t boolean,m text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF t IS NOT TRUE THEN RAISE EXCEPTION 'EAI consultas: %',m; END IF;
 PERFORM set_config('eai.read_checks',(coalesce(nullif(current_setting('eai.read_checks',true),''),'0')::integer+1)::text,false);
END $$;
CREATE FUNCTION pg_temp.err(s text,c text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 BEGIN EXECUTE s; EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE=c THEN PERFORM pg_temp.ok(true,'error esperado'); RETURN; END IF;
  RAISE EXCEPTION 'EAI consultas esperaba %, recibio %',c,SQLSTATE;
 END; RAISE EXCEPTION 'EAI consultas: falta error %',c;
END $$;

DO $$ DECLARE t text; rol text; f record; BEGIN
 FOREACH rol IN ARRAY ARRAY['pl_eai_executor','pl_eai_cleanup','pl_s42_executor','anon','authenticated','service_role'] LOOP
  FOREACH t IN ARRAY ARRAY['actividad_academica','entrega_academica','revision_academica','evento_academico'] LOOP
   PERFORM pg_temp.ok(NOT has_table_privilege(rol,'public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND NOT has_any_column_privilege(rol,'public.'||t,'SELECT,INSERT,UPDATE,REFERENCES'),'sin lectura ni DML directo');
  END LOOP;
 END LOOP;
 FOR f IN SELECT p.oid,p.prosecdef,p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='entregas_academicas_privadas' AND p.proname IN ('listar_actividades','versiones_confirmadas','historial_revisiones','listar_eventos','recuperar_gestion') LOOP
  PERFORM pg_temp.ok(f.prosecdef AND 'search_path=pg_catalog, pg_temp'=ANY(f.proconfig),'definer controlado');
  PERFORM pg_temp.ok(has_function_privilege('pl_eai_executor',f.oid,'EXECUTE'),'execute explicito');
  FOREACH rol IN ARRAY ARRAY['pl_eai_cleanup','pl_s42_executor','anon','authenticated','service_role'] LOOP
   PERFORM pg_temp.ok(NOT has_function_privilege(rol,f.oid,'EXECUTE'),'sin execute ambiental');
  END LOOP;
 END LOOP;
END $$;
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.err('SELECT entregas_academicas_privadas.contexto_lectura(9300,9102,1)','42501');
SELECT pg_temp.err('SELECT * FROM public.evento_academico','42501');
DO $$ DECLARE r jsonb; page jsonb; full_page jsonb; d jsonb; ids bigint[]:='{}'; i bigint; j bigint; k uuid; create_key uuid;
 ent uuid; e jsonb; rv uuid; n integer; current_revision bigint; BEGIN
 d:='{"titulo":"Consulta","instrucciones":"Borrador privado sintetico","apertura":"2026-01-01T00:00:00Z","plazo":"2099-01-01T00:00:00Z"}';
 FOR n IN 1..105 LOOP
  k:=gen_random_uuid();
  r:=entregas_academicas_privadas.gestionar(9300,9102,k,'CREAR',NULL,0,d||jsonb_build_object('titulo','Consulta '||n));
  i:=(r->>'id_actividad')::bigint; ids:=array_append(ids,i);
  IF n=2 THEN create_key:=k; END IF;
  IF n%2=0 THEN PERFORM entregas_academicas_privadas.gestionar(9300,9102,gen_random_uuid(),'PUBLICAR',i,1,'{}'); END IF;
 END LOOP;
 i:=ids[2]; j:=ids[4];
 PERFORM set_config('eai.read_i',i::text,false); PERFORM set_config('eai.read_j',j::text,false);
 PERFORM set_config('eai.read_key',create_key::text,false);
 page:=entregas_academicas_privadas.listar_actividades(9300,9102,100,0,NULL);
 PERFORM pg_temp.ok(jsonb_array_length(page->'items')=100 AND (page->>'hay_mas')::boolean,'primera pagina 100 de 105');
 PERFORM pg_temp.ok(NOT page ? 'total' AND NOT (page->'items'->0) ? 'instrucciones','sin total ficticio ni instrucciones en resumen');
 PERFORM pg_temp.ok((page->'items'->0->>'id_actividad')::bigint=ids[1] AND (page->'items'->99->>'id_actividad')::bigint=ids[100],'orden con apertura identica');
 PERFORM pg_temp.ok(page=entregas_academicas_privadas.listar_actividades(9300,9102,100,0,NULL),'orden repetible');
 page:=entregas_academicas_privadas.listar_actividades(9300,9101,100,100,NULL);
 PERFORM pg_temp.ok(jsonb_array_length(page->'items')=5 AND NOT (page->>'hay_mas')::boolean AND (page->'items'->0->>'id_actividad')::bigint=ids[101],'segunda pagina gestor');
 page:=entregas_academicas_privadas.listar_actividades(9300,9102,1,9223372036854775807,NULL);
 PERFORM pg_temp.ok(page->'items'='[]'::jsonb AND NOT (page->>'hay_mas')::boolean,'offset extremo vacio real');
 page:=entregas_academicas_privadas.listar_actividades(9300,9100,100,0,NULL);
 PERFORM pg_temp.ok(jsonb_array_length(page->'items')=52 AND NOT (page->>'hay_mas')::boolean,'estudiante multirrol no ve borradores');
 PERFORM pg_temp.ok(entregas_academicas_privadas.listar_actividades(9300,9100,10,0,'BORRADOR')->'items'='[]'::jsonb,'filtro sin enumerar borradores');
 page:=entregas_academicas_privadas.listar_actividades(9300,9102,2,1,'PUBLICADA');
 PERFORM pg_temp.ok((page->'items'->0->>'id_actividad')::bigint=ids[4] AND (page->>'hay_mas')::boolean,'filtro antes de offset');
 FOREACH n IN ARRAY ARRAY[0,101] LOOP
  PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.listar_actividades(9300,9102,%s,0,NULL)',n),'22023');
 END LOOP;
 PERFORM pg_temp.err('SELECT entregas_academicas_privadas.listar_actividades(9300,9102,NULL,0,NULL)','22023');
 PERFORM pg_temp.err('SELECT entregas_academicas_privadas.listar_actividades(9300,9102,1,-1,NULL)','22023');
 PERFORM pg_temp.err('SELECT entregas_academicas_privadas.listar_actividades(9300,9102,1,NULL,NULL)','22023');
 PERFORM pg_temp.err('SELECT entregas_academicas_privadas.listar_actividades(9300,9102,1,0,''EN_CURSO'')','22023');
 FOREACH n IN ARRAY ARRAY[9103,9104,9105,9106] LOOP
  PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.listar_actividades(9300,%s,1,0,NULL)',n),'42501');
 END LOOP;
 PERFORM pg_temp.err('SELECT entregas_academicas_privadas.listar_actividades(9302,9100,1,0,NULL)','42501');
 PERFORM pg_temp.ok(entregas_academicas_privadas.listar_actividades(9302,9104,1,0,NULL)->'items'='[]'::jsonb,'otro estudiante consulta solo su practica');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.versiones_confirmadas(9300,9100,%s,1,0)',ids[1]),'P0404');
 PERFORM pg_temp.ok(entregas_academicas_privadas.versiones_confirmadas(9300,9101,ids[1],1,0)->'items'='[]'::jsonb,'gestor consulta borrador sin entregas');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.historial_revisiones(9301,9100,%s,1,0)',i),'P0404');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.listar_eventos(9301,9102,%s,1,0)',i),'P0404');
 PERFORM pg_temp.err('SELECT entregas_academicas_privadas.listar_eventos(9300,9102,99999999,1,0)','P0404');
 page:=entregas_academicas_privadas.listar_eventos(9300,9100,i,100,0);
 PERFORM pg_temp.ok(jsonb_array_length(page->'items')=1 AND page->'items'->0->>'tipo'='PUBLICADA','historial estudiante desde publicacion');
 PERFORM pg_temp.ok(page->'items'->0->'configuracion'->'antes'='null'::jsonb,'no filtrar snapshot borrador');
 page:=entregas_academicas_privadas.listar_eventos(9300,9101,i,1,0);
 PERFORM pg_temp.ok((page->>'hay_mas')::boolean AND page->'items'->0->'configuracion'->'antes'->>'estado'='BORRADOR','gestor auditoria completa paginada');
 r:=entregas_academicas_privadas.recuperar_gestion(9300,9102,i,create_key);
 PERFORM pg_temp.ok(r->>'operacion'='CREAR' AND r->'resultado'->>'estado'='BORRADOR','resultado original no estado actual');
 PERFORM pg_temp.ok(r=entregas_academicas_privadas.recuperar_gestion(9300,9102,i,create_key),'recuperacion repetible');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.recuperar_gestion(9300,9102,%s,%L)',j,create_key),'P0404');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.recuperar_gestion(9301,9102,%s,%L)',i,create_key),'P0404');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.recuperar_gestion(9300,9101,%s,%L)',i,create_key),'42501');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.recuperar_gestion(9300,9100,%s,%L)',i,create_key),'42501');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.recuperar_gestion(9300,9102,%s,%L)',i,gen_random_uuid()),'P0404');
 PERFORM pg_temp.ok(entregas_academicas_privadas.gestionar(9300,9102,create_key,'CREAR',NULL,0,d||'{"titulo":"Consulta 2"}')->>'id_actividad'=i::text,'mismo payload recupera misma actividad');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9300,9102,%L,''CREAR'',NULL,0,%L)',create_key,d||'{"titulo":"Otro"}'),'P0409');
 -- Versiones: dos confirmadas y una reserva, ninguna lectura devuelve rutas/hash.
 ent:=gen_random_uuid(); PERFORM entregas_academicas_privadas.reservar(9300,9100,i,ent,0,2,repeat('a',64),'a.pdf',10,'PDF');
 e:=entregas_academicas_privadas.confirmar(9300,9100,i,ent); rv:=gen_random_uuid();
 PERFORM entregas_academicas_privadas.iniciar_revision(9300,9102,i,rv,ent,(e->>'id_documento')::bigint,1);
 PERFORM entregas_academicas_privadas.resolver_revision(9300,9102,i,gen_random_uuid(),rv,'CON_OBSERVACIONES','Corregir primera');
 PERFORM entregas_academicas_privadas.gestionar(9300,9102,gen_random_uuid(),'CONFIGURAR',i,2,'{"instrucciones":"Nueva instruccion"}');
 ent:=gen_random_uuid(); PERFORM entregas_academicas_privadas.reservar(9300,9100,i,ent,1,3,repeat('b',64),'b.docx',10,'DOCX');
 e:=entregas_academicas_privadas.confirmar(9300,9100,i,ent); rv:=gen_random_uuid();
 PERFORM entregas_academicas_privadas.iniciar_revision(9300,9102,i,rv,ent,(e->>'id_documento')::bigint,2);
 PERFORM entregas_academicas_privadas.resolver_revision(9300,9102,i,gen_random_uuid(),rv,'CON_OBSERVACIONES','Corregir segunda');
 PERFORM entregas_academicas_privadas.reservar(9300,9100,i,gen_random_uuid(),2,3,repeat('c',64),'c.pdf',10,'PDF');
 page:=entregas_academicas_privadas.versiones_confirmadas(9300,9100,i,1,0);
 PERFORM pg_temp.ok((page->>'hay_mas')::boolean AND page->'items'->0->>'version'='2' AND page->'items'->0->'revision'->>'observaciones'='Corregir segunda','primera pagina versiones');
 page:=entregas_academicas_privadas.versiones_confirmadas(9300,9101,i,1,1);
 PERFORM pg_temp.ok(NOT (page->>'hay_mas')::boolean AND page->'items'->0->>'version'='1' AND page->'items'->0->>'revision_config'='2','version anterior snapshot conservado');
 PERFORM pg_temp.ok(jsonb_array_length(entregas_academicas_privadas.versiones_confirmadas(9300,9102,i,100,0)->'items')=2,'reserva no figura como entrega');
 page:=entregas_academicas_privadas.historial_revisiones(9300,9100,i,1,0);
 PERFORM pg_temp.ok((page->>'hay_mas')::boolean AND page->'items'->0->>'version'='2','historial revisiones paginado');
 page:=entregas_academicas_privadas.historial_revisiones(9300,9101,i,1,1);
 PERFORM pg_temp.ok(NOT (page->>'hay_mas')::boolean AND page->'items'->0->>'version'='1','historial incluye version anterior');
 FOREACH n IN ARRAY ARRAY[9100,9101,9102] LOOP
  full_page:=entregas_academicas_privadas.listar_eventos(9300,n,i,100,0);
  PERFORM pg_temp.ok(full_page::text !~ '"(objeto|sha256|clave|huella|respuesta|id_resolucion|creada_por)"','sin campos internos en eventos');
 END LOOP;
 -- Publicada cancelada sigue consultable; nunca publicada cancelada no se filtra.
 PERFORM entregas_academicas_privadas.gestionar(9300,9102,gen_random_uuid(),'CANCELAR',ids[6],2,'{"motivo":"Cancelada publicada"}');
 PERFORM entregas_academicas_privadas.gestionar(9300,9102,gen_random_uuid(),'CANCELAR',ids[5],1,'{"motivo":"Borrador privado"}');
 page:=entregas_academicas_privadas.listar_actividades(9300,9100,100,0,'CANCELADA');
 PERFORM pg_temp.ok(jsonb_array_length(page->'items')=1 AND (page->'items'->0->>'id_actividad')::bigint=ids[6],'cancelada visible solo si fue publicada');
 PERFORM pg_temp.err(format('SELECT entregas_academicas_privadas.listar_eventos(9300,9100,%s,100,0)',ids[5]),'P0404');
 -- Reasignacion y cierre mantienen historiales sin participar en requisitos.
 ent:=gen_random_uuid(); PERFORM entregas_academicas_privadas.reservar(9300,9100,j,ent,0,2,repeat('a',64),'a.pdf',10,'PDF');
 e:=entregas_academicas_privadas.confirmar(9300,9100,j,ent); rv:=gen_random_uuid();
 PERFORM entregas_academicas_privadas.iniciar_revision(9300,9102,j,rv,ent,(e->>'id_documento')::bigint,1);
 PERFORM set_config('eai.read_ent',ent::text,false); PERFORM set_config('eai.read_doc',e->>'id_documento',false);
END $$;
RESET ROLE;
-- GETs no escriben; comparar contenido de las cuatro tablas antes/despues.
CREATE TEMP TABLE read_snapshot AS SELECT
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY id_actividad) FROM public.actividad_academica a) ac,
 (SELECT jsonb_agg(to_jsonb(e) ORDER BY id_entrega) FROM public.entrega_academica e) en,
 (SELECT jsonb_agg(to_jsonb(r) ORDER BY id_revision) FROM public.revision_academica r) rv,
 (SELECT jsonb_agg(to_jsonb(e) ORDER BY id_evento) FROM public.evento_academico e) ev;
SET LOCAL ROLE pl_eai_executor;
SELECT entregas_academicas_privadas.listar_actividades(9300,9100,20,0,NULL);
SELECT entregas_academicas_privadas.listar_eventos(9300,9102,current_setting('eai.read_i')::bigint,20,0);
SELECT entregas_academicas_privadas.recuperar_gestion(9300,9102,current_setting('eai.read_i')::bigint,current_setting('eai.read_key')::uuid);
RESET ROLE;
SELECT pg_temp.ok((SELECT ac=(SELECT jsonb_agg(to_jsonb(a) ORDER BY id_actividad) FROM public.actividad_academica a)
 AND en=(SELECT jsonb_agg(to_jsonb(e) ORDER BY id_entrega) FROM public.entrega_academica e)
 AND rv=(SELECT jsonb_agg(to_jsonb(r) ORDER BY id_revision) FROM public.revision_academica r)
 AND ev=(SELECT jsonb_agg(to_jsonb(e) ORDER BY id_evento) FROM public.evento_academico e) FROM read_snapshot),'consultas sin escrituras');
SET LOCAL ROLE pl_s41_docente_executor;
SELECT docente_privado.fn_gestionar_asignacion(9300,9101,9103,'Reasignacion sintetica');
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.err('SELECT entregas_academicas_privadas.listar_actividades(9300,9102,20,0,NULL)','42501');
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.recuperar_gestion(9300,9102,%s,%L)',current_setting('eai.read_i'),current_setting('eai.read_key')),'42501');
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.recuperar_gestion(9300,9103,%s,%L)',current_setting('eai.read_i'),current_setting('eai.read_key')),'P0404');
SELECT pg_temp.ok(entregas_academicas_privadas.historial_revisiones(9300,9103,current_setting('eai.read_j')::bigint,20,0)->'items'->0->>'estado'='INTERRUMPIDA','nuevo docente consulta revision anterior');
SELECT entregas_academicas_privadas.iniciar_revision(9300,9103,current_setting('eai.read_j')::bigint,gen_random_uuid(),current_setting('eai.read_ent')::uuid,current_setting('eai.read_doc')::bigint,1);
-- Cierre existente, solo aprobacion final vigente (archivos simulados en SQL).
SET LOCAL ROLE pl_s42_executor;
DO $$ DECLARE k uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); e jsonb; BEGIN
 PERFORM informes_privados.reservar(9300,9100,k,0,repeat('a',64),'final.pdf',10,'PDF');
 e:=informes_privados.confirmar(9300,9100,k);
 PERFORM informes_privados.iniciar_evaluacion(9300,9103,r,(e->>'id_documento')::bigint,1);
 PERFORM informes_privados.resolver_evaluacion(9300,9103,gen_random_uuid(),r,'APROBADO',NULL);
 PERFORM public.fn_cerrar_practica(9300,9101,NULL);
END $$;
SET LOCAL ROLE pl_eai_executor;
SELECT pg_temp.ok(jsonb_array_length(entregas_academicas_privadas.listar_actividades(9300,9100,100,0,NULL)->'items')=52,'finalizada permite consultas');
SELECT pg_temp.ok(entregas_academicas_privadas.historial_revisiones(9300,9101,current_setting('eai.read_j')::bigint,20,0)->'items'->0->>'motivo'='PRACTICA_FINALIZADA','historial cierre conservado');
SELECT pg_temp.ok(entregas_academicas_privadas.versiones_confirmadas(9300,9103,current_setting('eai.read_i')::bigint,1,0)->'items'->0->>'version'='2','versiones tras finalizar');
SELECT pg_temp.err(format('SELECT entregas_academicas_privadas.gestionar(9300,9103,%L,''CREAR'',NULL,0,''{}'')',gen_random_uuid()),'P0409');
RESET ROLE;
SELECT 'PASS EAI consultas SQL: '||current_setting('eai.read_checks');
ROLLBACK;
