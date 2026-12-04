-- EAI avisos persistidos: aplicar atomicamente SOLO mediante despliegue autorizado.
-- Dependencias: EAI individuales/consultas y bandeja historica. Sin backfill ni cierre.
DO $$ BEGIN
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.notificacion'::regclass) THEN
  RAISE EXCEPTION 'EAI avisos requiere RLS: notificacion'; END IF;
END $$;
CREATE ROLE pl_eai_notificacion_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT USAGE ON SCHEMA public,entregas_academicas_privadas TO pl_eai_notificacion_owner;

ALTER TABLE public.notificacion
 ADD COLUMN id_actividad_academica bigint,
 ADD COLUMN id_evento_academico bigint;
CREATE UNIQUE INDEX eai_evento_actividad_ref ON public.evento_academico(id_evento,id_actividad);
CREATE UNIQUE INDEX eai_actividad_practica_ref ON public.actividad_academica(id_actividad,id_practica);
ALTER TABLE public.notificacion
 ADD CONSTRAINT eai_aviso_referencias CHECK (
  (id_actividad_academica IS NULL AND id_evento_academico IS NULL) OR
  (id_actividad_academica IS NOT NULL AND id_evento_academico IS NOT NULL AND id_practica IS NOT NULL
   AND tipo IN ('ENTREGA_ACADEMICA_PUBLICADA','ENTREGA_ACADEMICA_ENTREGADA','ENTREGA_ACADEMICA_REVISADA'))),
 ADD CONSTRAINT eai_aviso_evento FOREIGN KEY(id_evento_academico,id_actividad_academica)
  REFERENCES public.evento_academico(id_evento,id_actividad) ON DELETE RESTRICT,
 ADD CONSTRAINT eai_aviso_practica FOREIGN KEY(id_actividad_academica,id_practica)
  REFERENCES public.actividad_academica(id_actividad,id_practica) ON DELETE RESTRICT;
CREATE UNIQUE INDEX eai_aviso_destinatario ON public.notificacion(id_evento_academico,id_usuario)
 WHERE id_evento_academico IS NOT NULL;

-- Propietario propio: solo columnas de enrutamiento, nunca documentos/Storage/credenciales.
GRANT SELECT(id_evento,id_actividad,id_entrega,id_revision,tipo) ON public.evento_academico TO pl_eai_notificacion_owner;
GRANT SELECT(id_actividad,id_practica,id_estudiante,estado) ON public.actividad_academica TO pl_eai_notificacion_owner;
GRANT SELECT(id_entrega,id_actividad,estado) ON public.entrega_academica TO pl_eai_notificacion_owner;
GRANT SELECT(id_revision,id_actividad,estado,resultado) ON public.revision_academica TO pl_eai_notificacion_owner;
GRANT SELECT(id_practica,id_estudiante,id_docente) ON public.practica TO pl_eai_notificacion_owner;
GRANT SELECT(id_estudiante,id_usuario) ON public.estudiante TO pl_eai_notificacion_owner;
GRANT SELECT(id_usuario,activo) ON public.usuario TO pl_eai_notificacion_owner;
GRANT SELECT(id_usuario,id_rol) ON public.usuario_rol TO pl_eai_notificacion_owner;
GRANT SELECT(id_rol,nombre,activo) ON public.rol TO pl_eai_notificacion_owner;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['evento_academico','actividad_academica','entrega_academica','revision_academica',
  'practica','estudiante','usuario','usuario_rol','rol'] LOOP
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('public.'||t)::regclass) THEN
   RAISE EXCEPTION 'EAI avisos requiere RLS: %',t; END IF;
  EXECUTE format('CREATE POLICY eai_aviso_read ON public.%I FOR SELECT TO pl_eai_notificacion_owner USING(true)',t);
 END LOOP;
END $$;
GRANT INSERT(id_usuario,id_practica,tipo,titulo,mensaje,id_actividad_academica,id_evento_academico)
 ON public.notificacion TO pl_eai_notificacion_owner;
-- ON CONFLICT necesita leer exclusivamente la clave de conflicto y su predicado.
GRANT SELECT(id_evento_academico,id_usuario) ON public.notificacion TO pl_eai_notificacion_owner;
GRANT USAGE ON SEQUENCE public.notificacion_id_notificacion_seq TO pl_eai_notificacion_owner;
CREATE POLICY eai_aviso_conflicto ON public.notificacion FOR SELECT TO pl_eai_notificacion_owner
 USING(id_evento_academico IS NOT NULL);
CREATE POLICY eai_aviso_insert ON public.notificacion FOR INSERT TO pl_eai_notificacion_owner WITH CHECK (
 EXISTS(SELECT 1 FROM public.evento_academico ev
 JOIN public.actividad_academica ac ON ac.id_actividad=ev.id_actividad
 JOIN public.practica p ON p.id_practica=ac.id_practica AND p.id_estudiante=ac.id_estudiante
 JOIN public.estudiante es ON es.id_estudiante=p.id_estudiante
 JOIN public.usuario u ON u.id_usuario=notificacion.id_usuario AND u.activo
 JOIN public.usuario_rol ur ON ur.id_usuario=u.id_usuario
 JOIN public.rol r ON r.id_rol=ur.id_rol AND r.activo
 WHERE ev.id_evento=notificacion.id_evento_academico AND ac.id_actividad=notificacion.id_actividad_academica
  AND p.id_practica=notificacion.id_practica AND (
   (ev.tipo='PUBLICADA' AND notificacion.tipo='ENTREGA_ACADEMICA_PUBLICADA' AND u.id_usuario=es.id_usuario AND r.nombre='ESTUDIANTE') OR
   (ev.tipo='ENTREGA_CONFIRMADA' AND notificacion.tipo='ENTREGA_ACADEMICA_ENTREGADA' AND u.id_usuario=p.id_docente AND u.id_usuario<>es.id_usuario AND r.nombre='DOCENTE') OR
   (ev.tipo='REVISION_RESUELTA' AND notificacion.tipo='ENTREGA_ACADEMICA_REVISADA' AND u.id_usuario=es.id_usuario AND r.nombre='ESTUDIANTE'))));

CREATE FUNCTION entregas_academicas_privadas.notificar_evento() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE destino bigint; rol_destino text; aviso text; titulo_aviso text; mensaje_aviso text; practica bigint; BEGIN
 IF NEW.tipo NOT IN ('PUBLICADA','ENTREGA_CONFIRMADA','REVISION_RESUELTA') THEN RETURN NEW; END IF;
 -- Las transiciones EAI ya mantienen bloqueada la practica; la asignacion se resuelve aqui.
 SELECT p.id_practica,CASE WHEN NEW.tipo='ENTREGA_CONFIRMADA' THEN p.id_docente ELSE es.id_usuario END
 INTO practica,destino FROM public.actividad_academica ac
 JOIN public.practica p ON p.id_practica=ac.id_practica AND p.id_estudiante=ac.id_estudiante
 JOIN public.estudiante es ON es.id_estudiante=ac.id_estudiante
 WHERE ac.id_actividad=NEW.id_actividad AND (NEW.tipo<>'ENTREGA_CONFIRMADA' OR p.id_docente<>es.id_usuario);
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NEW.tipo='PUBLICADA' THEN
  IF NOT EXISTS(SELECT 1 FROM public.actividad_academica WHERE id_actividad=NEW.id_actividad AND estado='PUBLICADA') THEN
   RAISE EXCEPTION 'EVENTO_ACADEMICO_INCONSISTENTE'; END IF;
  rol_destino:='ESTUDIANTE'; aviso:='ENTREGA_ACADEMICA_PUBLICADA'; titulo_aviso:='Nueva actividad académica';
  mensaje_aviso:='Consulta las instrucciones, apertura y plazo de la actividad en Mi práctica.';
 ELSIF NEW.tipo='ENTREGA_CONFIRMADA' THEN
  IF NOT EXISTS(SELECT 1 FROM public.entrega_academica WHERE id_entrega=NEW.id_entrega AND id_actividad=NEW.id_actividad AND estado='CONFIRMADA') THEN
   RAISE EXCEPTION 'EVENTO_ACADEMICO_INCONSISTENTE'; END IF;
  rol_destino:='DOCENTE'; aviso:='ENTREGA_ACADEMICA_ENTREGADA'; titulo_aviso:='Entrega académica recibida';
  mensaje_aviso:='Hay un documento de seguimiento disponible para revisión en la práctica asignada.';
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.revision_academica WHERE id_revision=NEW.id_revision AND id_actividad=NEW.id_actividad AND estado='RESUELTA') THEN
   RAISE EXCEPTION 'EVENTO_ACADEMICO_INCONSISTENTE'; END IF;
  rol_destino:='ESTUDIANTE'; aviso:='ENTREGA_ACADEMICA_REVISADA'; titulo_aviso:='Revisión de entrega académica';
  mensaje_aviso:='Consulta el resultado y las observaciones vigentes en Mi práctica. Este seguimiento no reemplaza el informe final.';
 END IF;
 INSERT INTO public.notificacion(id_usuario,id_practica,tipo,titulo,mensaje,id_actividad_academica,id_evento_academico)
 SELECT DISTINCT u.id_usuario,practica,aviso,titulo_aviso,mensaje_aviso,NEW.id_actividad,NEW.id_evento
 FROM public.usuario u JOIN public.usuario_rol ur USING(id_usuario) JOIN public.rol r USING(id_rol)
 WHERE u.id_usuario=destino AND u.activo AND r.activo AND r.nombre=rol_destino
 ON CONFLICT(id_evento_academico,id_usuario) WHERE id_evento_academico IS NOT NULL DO NOTHING;
 RETURN NEW;
END $$;
GRANT CREATE ON SCHEMA entregas_academicas_privadas TO pl_eai_notificacion_owner;
ALTER FUNCTION entregas_academicas_privadas.notificar_evento() OWNER TO pl_eai_notificacion_owner;
REVOKE CREATE ON SCHEMA entregas_academicas_privadas FROM pl_eai_notificacion_owner;
REVOKE ALL ON FUNCTION entregas_academicas_privadas.notificar_evento()
 FROM PUBLIC,anon,authenticated,service_role,pl_eai_executor,pl_eai_cleanup,pl_s42_executor;
CREATE TRIGGER eai_notificacion_confirmada AFTER INSERT ON public.evento_academico
 FOR EACH ROW EXECUTE FUNCTION entregas_academicas_privadas.notificar_evento();

-- Misma firma, limite 100, orden, semantica de lectura y ACL historicas (CREATE OR REPLACE).
CREATE OR REPLACE FUNCTION public.fn_listar_notificaciones(p_id_usuario bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('no_leidas',(SELECT count(*) FROM public.notificacion WHERE id_usuario=p_id_usuario AND fecha_leida IS NULL),
 'notificaciones',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'id_notificacion',id_notificacion,'id_practica',id_practica,'tipo',tipo,'titulo',titulo,'mensaje',mensaje,
  'fecha_creacion',fecha_creacion,'fecha_leida',fecha_leida,
  'id_actividad_academica',id_actividad_academica,'id_evento_academico',id_evento_academico) ORDER BY id_notificacion DESC)
  FROM (SELECT id_notificacion,id_practica,tipo,titulo,mensaje,fecha_creacion,fecha_leida,id_actividad_academica,id_evento_academico
   FROM public.notificacion WHERE id_usuario=p_id_usuario ORDER BY id_notificacion DESC LIMIT 100) n),'[]'::jsonb));
$$;
