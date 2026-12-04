-- EAI consultas. Aditiva; ejecutar atomicamente solo mediante despliegue autorizado.
-- Depende de 20261203100000. No cambia escrituras, InformeFinal ni cierre.
-- Actor suministrado por JWT validado en backend; nunca conceder este rol a clientes.

CREATE FUNCTION entregas_academicas_privadas.validar_pagina(lim integer,despl bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ BEGIN
 IF lim IS NULL OR lim NOT BETWEEN 1 AND 100 OR despl IS NULL OR despl<0 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='PAGINA_INVALIDA'; END IF;
END $$;

CREATE FUNCTION entregas_academicas_privadas.pagina(items jsonb,lim integer,despl bigint) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(value ORDER BY ord)
  FROM jsonb_array_elements(items) WITH ORDINALITY AS x(value,ord) WHERE ord<=lim),'[]'::jsonb),
  'limit',lim,'offset',despl,'hay_mas',jsonb_array_length(items)>lim)
$$;

-- Proyecciones cerradas: no devolver filas tecnicas ni JSON de respuestas/huellas.
CREATE FUNCTION entregas_academicas_privadas.actividad_publica(r jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id_actividad',r->'id_actividad','id_practica',r->'id_practica',
  'id_estudiante',r->'id_estudiante','titulo',r->'titulo','instrucciones',r->'instrucciones',
  'apertura',r->'apertura','plazo',r->'plazo','estado',r->'estado','revision_config',r->'revision_config',
  'creada',r->'creada','modificada',r->'modificada')
$$;
CREATE FUNCTION entregas_academicas_privadas.entrega_publica(r jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id_entrega',r->'id_entrega','id_actividad',r->'id_actividad',
  'id_documento',r->'id_documento','version',r->'version','revision_config',r->'revision_config',
  'formato',r->'formato','nombre',r->'nombre','tamano',r->'tamano','confirmada',r->'confirmada','estado',r->'estado')
$$;
CREATE FUNCTION entregas_academicas_privadas.revision_publica(r jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id_revision',r->'id_revision','id_actividad',r->'id_actividad',
  'id_entrega',r->'id_entrega','id_documento',r->'id_documento','version',r->'version',
  'id_docente',r->'id_docente','estado',r->'estado','resultado',r->'resultado',
  'observaciones',r->'observaciones','motivo',r->'motivo','inicio',r->'inicio','termino',r->'termino')
$$;

CREATE FUNCTION entregas_academicas_privadas.contexto_lectura(p bigint,a bigint,i bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q jsonb; ac public.actividad_academica; publicada bigint; BEGIN
 q:=entregas_academicas_privadas.autorizar(p,a,'LECTURA',false);
 SELECT * INTO ac FROM public.actividad_academica WHERE id_actividad=i AND id_practica=p;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='NO_DISPONIBLE'; END IF;
 SELECT min(id_evento) INTO publicada FROM public.evento_academico WHERE id_actividad=i AND tipo='PUBLICADA';
 IF NOT ((q->>'es_docente')::boolean OR (q->>'es_gestor')::boolean) AND publicada IS NULL THEN
  -- Mismo resultado para identificador inexistente, ajeno o borrador invisible.
  RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='NO_DISPONIBLE'; END IF;
 RETURN q||jsonb_build_object('actividad',entregas_academicas_privadas.actividad_publica(to_jsonb(ac)),
  'primera_publicacion',publicada);
END $$;

CREATE FUNCTION entregas_academicas_privadas.listar_actividades(p bigint,a bigint,lim integer,despl bigint,filtro text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q jsonb; items jsonb; BEGIN
 PERFORM entregas_academicas_privadas.validar_pagina(lim,despl);
 q:=entregas_academicas_privadas.autorizar(p,a,'LECTURA',false);
 IF filtro IS NOT NULL AND filtro NOT IN ('BORRADOR','PUBLICADA','CANCELADA') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='FILTRO_INVALIDO'; END IF;
 WITH seleccion AS MATERIALIZED (
  SELECT ac.* FROM public.actividad_academica ac WHERE ac.id_practica=p AND (filtro IS NULL OR ac.estado=filtro)
   AND ((q->>'es_docente')::boolean OR (q->>'es_gestor')::boolean OR EXISTS(
    SELECT 1 FROM public.evento_academico ev WHERE ev.id_actividad=ac.id_actividad AND ev.tipo='PUBLICADA'))
  ORDER BY ac.apertura,ac.id_actividad LIMIT lim+1 OFFSET despl
 )
 SELECT coalesce(jsonb_agg((entregas_academicas_privadas.actividad_publica(to_jsonb(ac))-'instrucciones')||
  jsonb_build_object('entrega_vigente',CASE WHEN en.id_entrega IS NOT NULL THEN entregas_academicas_privadas.entrega_publica(to_jsonb(en)) END,
   'revision_activa',CASE WHEN activa.id_revision IS NOT NULL THEN entregas_academicas_privadas.revision_publica(to_jsonb(activa)) END,
   'resultado_vigente',CASE WHEN resuelta.id_revision IS NOT NULL THEN entregas_academicas_privadas.revision_publica(to_jsonb(resuelta)) END)
  ORDER BY ac.apertura,ac.id_actividad),'[]'::jsonb) INTO items FROM seleccion ac
 LEFT JOIN LATERAL (SELECT e.* FROM public.entrega_academica e WHERE e.id_actividad=ac.id_actividad AND e.estado='CONFIRMADA' ORDER BY e.version DESC LIMIT 1) en ON true
 LEFT JOIN LATERAL (SELECT r.* FROM public.revision_academica r WHERE r.id_actividad=ac.id_actividad AND r.estado='EN_CURSO') activa ON true
 LEFT JOIN LATERAL (SELECT r.* FROM public.revision_academica r WHERE r.id_entrega=en.id_entrega AND r.estado='RESUELTA') resuelta ON true;
 RETURN entregas_academicas_privadas.pagina(items,lim,despl);
END $$;

CREATE FUNCTION entregas_academicas_privadas.versiones_confirmadas(p bigint,a bigint,i bigint,lim integer,despl bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE items jsonb; BEGIN
 PERFORM entregas_academicas_privadas.validar_pagina(lim,despl);
 PERFORM entregas_academicas_privadas.contexto_lectura(p,a,i);
 WITH seleccion AS MATERIALIZED (
  SELECT * FROM public.entrega_academica WHERE id_actividad=i AND estado='CONFIRMADA'
  ORDER BY version DESC LIMIT lim+1 OFFSET despl
 )
 SELECT coalesce(jsonb_agg(entregas_academicas_privadas.entrega_publica(to_jsonb(en))||jsonb_build_object(
  'revision',CASE WHEN rev.id_revision IS NOT NULL THEN entregas_academicas_privadas.revision_publica(to_jsonb(rev)) END)
  ORDER BY en.version DESC),'[]'::jsonb) INTO items FROM seleccion en
 LEFT JOIN LATERAL (SELECT r.* FROM public.revision_academica r WHERE r.id_entrega=en.id_entrega
  ORDER BY r.inicio DESC,r.id_revision DESC LIMIT 1) rev ON true;
 RETURN entregas_academicas_privadas.pagina(items,lim,despl);
END $$;

CREATE FUNCTION entregas_academicas_privadas.historial_revisiones(p bigint,a bigint,i bigint,lim integer,despl bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE items jsonb; BEGIN
 PERFORM entregas_academicas_privadas.validar_pagina(lim,despl);
 PERFORM entregas_academicas_privadas.contexto_lectura(p,a,i);
 SELECT coalesce(jsonb_agg(entregas_academicas_privadas.revision_publica(to_jsonb(r)) ORDER BY r.inicio DESC,r.id_revision DESC),'[]'::jsonb)
 INTO items FROM (SELECT * FROM public.revision_academica WHERE id_actividad=i ORDER BY inicio DESC,id_revision DESC LIMIT lim+1 OFFSET despl) r;
 RETURN entregas_academicas_privadas.pagina(items,lim,despl);
END $$;

CREATE FUNCTION entregas_academicas_privadas.listar_eventos(p bigint,a bigint,i bigint,lim integer,despl bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q jsonb; profesional boolean; items jsonb; BEGIN
 PERFORM entregas_academicas_privadas.validar_pagina(lim,despl);
 q:=entregas_academicas_privadas.contexto_lectura(p,a,i);
 profesional:=(q->>'es_docente')::boolean OR (q->>'es_gestor')::boolean;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id_evento',e.id_evento,'id_actividad',e.id_actividad,
  'id_entrega',e.id_entrega,'id_revision',e.id_revision,'id_actor',e.id_actor,'origen',e.origen,
  'tipo',e.tipo,'fecha',e.fecha,'motivo',e.motivo,'revision_config',e.revision_config,
  'configuracion',CASE WHEN e.configuracion IS NOT NULL THEN jsonb_build_object(
   'antes',CASE WHEN profesional OR e.tipo<>'PUBLICADA' THEN
     entregas_academicas_privadas.actividad_publica(nullif(e.configuracion->'antes','null'::jsonb)) END,
   'despues',entregas_academicas_privadas.actividad_publica(e.configuracion->'despues')) END)
  ORDER BY e.id_evento DESC),'[]'::jsonb) INTO items
 FROM (SELECT * FROM public.evento_academico WHERE id_actividad=i
  AND (profesional OR id_evento>=(q->>'primera_publicacion')::bigint)
  ORDER BY id_evento DESC LIMIT lim+1 OFFSET despl) e;
 RETURN entregas_academicas_privadas.pagina(items,lim,despl);
END $$;

CREATE FUNCTION entregas_academicas_privadas.recuperar_gestion(p bigint,a bigint,i bigint,k uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q jsonb; e public.evento_academico; BEGIN
 q:=entregas_academicas_privadas.contexto_lectura(p,a,i);
 IF (q->>'es_docente')::boolean IS NOT TRUE THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='NO_AUTORIZADO'; END IF;
 IF k IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='CLAVE_REQUERIDA'; END IF;
 SELECT * INTO e FROM public.evento_academico WHERE id_actividad=i AND id_actor=a AND clave=k
  AND operacion IN ('CREAR','CONFIGURAR','PUBLICAR','PRORROGAR','CANCELAR');
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='OPERACION_NO_DISPONIBLE'; END IF;
 IF (e.respuesta->>'id_actividad')::bigint IS DISTINCT FROM i OR (e.respuesta->>'id_practica')::bigint IS DISTINCT FROM p
  OR (e.respuesta->>'revision_config')::bigint IS DISTINCT FROM e.revision_config THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='OPERACION_INCONSISTENTE'; END IF;
 RETURN jsonb_build_object('operacion',e.operacion,'id_actividad',i,'revision_config',e.revision_config,
  'resultado',entregas_academicas_privadas.actividad_publica(e.respuesta));
END $$;

-- Propietario ya autorizado para leer estas tablas via RLS. Ningun GRANT de tablas,
-- secuencias, membresias, helpers o funciones de InformeFinal al ejecutor.
GRANT CREATE ON SCHEMA entregas_academicas_privadas TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.validar_pagina(integer,bigint) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.pagina(jsonb,integer,bigint) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.actividad_publica(jsonb) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.entrega_publica(jsonb) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.revision_publica(jsonb) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.contexto_lectura(bigint,bigint,bigint) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.listar_actividades(bigint,bigint,integer,bigint,text) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.versiones_confirmadas(bigint,bigint,bigint,integer,bigint) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.historial_revisiones(bigint,bigint,bigint,integer,bigint) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.listar_eventos(bigint,bigint,bigint,integer,bigint) OWNER TO pl_eai_owner;
ALTER FUNCTION entregas_academicas_privadas.recuperar_gestion(bigint,bigint,bigint,uuid) OWNER TO pl_eai_owner;
REVOKE CREATE ON SCHEMA entregas_academicas_privadas FROM pl_eai_owner;
REVOKE ALL ON FUNCTION
 entregas_academicas_privadas.validar_pagina(integer,bigint),
 entregas_academicas_privadas.pagina(jsonb,integer,bigint),
 entregas_academicas_privadas.actividad_publica(jsonb),
 entregas_academicas_privadas.entrega_publica(jsonb),
 entregas_academicas_privadas.revision_publica(jsonb),
 entregas_academicas_privadas.contexto_lectura(bigint,bigint,bigint),
 entregas_academicas_privadas.listar_actividades(bigint,bigint,integer,bigint,text),
 entregas_academicas_privadas.versiones_confirmadas(bigint,bigint,bigint,integer,bigint),
 entregas_academicas_privadas.historial_revisiones(bigint,bigint,bigint,integer,bigint),
 entregas_academicas_privadas.listar_eventos(bigint,bigint,bigint,integer,bigint),
 entregas_academicas_privadas.recuperar_gestion(bigint,bigint,bigint,uuid)
 FROM PUBLIC,anon,authenticated,service_role,pl_s42_executor,pl_eai_executor,pl_eai_cleanup;
GRANT EXECUTE ON FUNCTION
 entregas_academicas_privadas.listar_actividades(bigint,bigint,integer,bigint,text),
 entregas_academicas_privadas.versiones_confirmadas(bigint,bigint,bigint,integer,bigint),
 entregas_academicas_privadas.historial_revisiones(bigint,bigint,bigint,integer,bigint),
 entregas_academicas_privadas.listar_eventos(bigint,bigint,bigint,integer,bigint),
 entregas_academicas_privadas.recuperar_gestion(bigint,bigint,bigint,uuid)
 TO pl_eai_executor;
