-- EAI etapa SQL. Aplicar atomica y exclusivamente mediante despliegue autorizado.
-- Dependencias: S4.1/S4.3/PDF-DOCX/S4.5. No altera funciones ni requisitos de cierre.
-- p_actor procede exclusivamente del JWT validado por el futuro backend, no del cliente.
CREATE ROLE pl_eai_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE pl_eai_executor NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE pl_eai_cleanup NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE SCHEMA entregas_academicas_privadas;
REVOKE ALL ON SCHEMA entregas_academicas_privadas FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA entregas_academicas_privadas TO pl_eai_owner, pl_eai_executor, pl_eai_cleanup;
GRANT USAGE ON SCHEMA public TO pl_eai_owner;

INSERT INTO public.tipo_documento(nombre, descripcion)
VALUES ('ENTREGA_ACADEMICA', 'Entrega academica individual PDF/DOCX versionada');

CREATE TABLE public.actividad_academica (
 id_actividad bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 id_practica bigint NOT NULL REFERENCES public.practica ON DELETE RESTRICT,
 id_estudiante bigint NOT NULL REFERENCES public.estudiante ON DELETE RESTRICT,
 creada_por bigint NOT NULL REFERENCES public.usuario ON DELETE RESTRICT,
 titulo varchar(150) NOT NULL CHECK(titulo ~ '[^[:space:]]'),
 instrucciones varchar(2000) NOT NULL CHECK(instrucciones ~ '[^[:space:]]'),
 apertura timestamptz NOT NULL CHECK(isfinite(apertura)),
 plazo timestamptz NOT NULL CHECK(isfinite(plazo) AND plazo > apertura),
 estado text NOT NULL DEFAULT 'BORRADOR' CHECK(estado IN ('BORRADOR','PUBLICADA','CANCELADA')),
 revision_config bigint NOT NULL DEFAULT 1 CHECK(revision_config > 0),
 creada timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(creada)),
 modificada timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(modificada) AND modificada >= creada)
);
CREATE INDEX eai_actividad_practica ON public.actividad_academica(id_practica, apertura, id_actividad);
CREATE TABLE public.entrega_academica (
 id_entrega uuid PRIMARY KEY,
 id_actividad bigint NOT NULL REFERENCES public.actividad_academica ON DELETE RESTRICT,
 id_actor bigint NOT NULL REFERENCES public.usuario ON DELETE RESTRICT,
 version_esperada bigint NOT NULL CHECK(version_esperada >= 0),
 revision_config bigint NOT NULL CHECK(revision_config > 0),
 formato text NOT NULL CHECK(formato IN ('PDF','DOCX')),
 nombre text NOT NULL CHECK(char_length(nombre) BETWEEN 1 AND 200 AND nombre !~ '[[:cntrl:]/\\]' AND nombre = normalize(nombre, NFC)
   AND ((formato='PDF' AND lower(right(nombre,4))='.pdf') OR (formato='DOCX' AND lower(right(nombre,5))='.docx'))),
 tamano bigint NOT NULL CHECK(tamano BETWEEN 1 AND 10485760),
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 objeto text NOT NULL UNIQUE,
 estado text NOT NULL DEFAULT 'RESERVADA' CHECK(estado IN ('RESERVADA','CONFIRMADA','CANCELADA')),
 creada timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(creada)),
 vence timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes' CHECK(isfinite(vence)),
 id_documento bigint UNIQUE REFERENCES public.documento ON DELETE RESTRICT,
 version bigint CHECK(version > 0),
 confirmada timestamptz CHECK(isfinite(confirmada)),
 CHECK((estado='CONFIRMADA' AND id_documento IS NOT NULL AND version IS NOT NULL AND version=version_esperada+1 AND confirmada IS NOT NULL)
    OR (estado<>'CONFIRMADA' AND id_documento IS NULL AND version IS NULL AND confirmada IS NULL)),
 UNIQUE(id_actividad, id_entrega, id_documento, version, sha256)
);
CREATE UNIQUE INDEX eai_version ON public.entrega_academica(id_actividad, version) WHERE estado='CONFIRMADA';
CREATE INDEX eai_reservas ON public.entrega_academica(vence,id_entrega) WHERE estado<>'CONFIRMADA';
CREATE TABLE public.revision_academica (
 id_revision uuid PRIMARY KEY,
 id_actividad bigint NOT NULL REFERENCES public.actividad_academica ON DELETE RESTRICT,
 id_entrega uuid NOT NULL,
 id_documento bigint NOT NULL,
 version bigint NOT NULL CHECK(version > 0),
 sha256 text NOT NULL,
 id_docente bigint NOT NULL REFERENCES public.usuario ON DELETE RESTRICT,
 estado text NOT NULL DEFAULT 'EN_CURSO' CHECK(estado IN ('EN_CURSO','RESUELTA','INTERRUMPIDA')),
 resultado text CHECK(resultado IN ('APROBADO','CON_OBSERVACIONES')),
 observaciones text CHECK(char_length(observaciones) <= 2000),
 motivo text CHECK(char_length(motivo) <= 2000),
 inicio timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(inicio)),
 termino timestamptz CHECK(isfinite(termino) AND termino >= inicio),
 id_resolucion uuid UNIQUE,
 FOREIGN KEY(id_actividad,id_entrega,id_documento,version,sha256)
  REFERENCES public.entrega_academica(id_actividad,id_entrega,id_documento,version,sha256) ON DELETE RESTRICT,
 CHECK((estado='EN_CURSO' AND resultado IS NULL AND observaciones IS NULL AND motivo IS NULL AND termino IS NULL AND id_resolucion IS NULL)
  OR (estado='RESUELTA' AND resultado IS NOT NULL AND termino IS NOT NULL AND id_resolucion IS NOT NULL AND motivo IS NULL
      AND (resultado='APROBADO' OR coalesce(observaciones ~ '[^[:space:]]', false)))
  OR (estado='INTERRUMPIDA' AND resultado IS NULL AND observaciones IS NULL AND motivo IS NOT NULL AND motivo ~ '[^[:space:]]' AND termino IS NOT NULL AND id_resolucion IS NULL))
);
CREATE UNIQUE INDEX eai_revision_activa ON public.revision_academica(id_actividad) WHERE estado='EN_CURSO';
CREATE UNIQUE INDEX eai_revision_resuelta ON public.revision_academica(id_entrega) WHERE estado='RESUELTA';
CREATE INDEX eai_revision_historial ON public.revision_academica(id_actividad,inicio,id_revision);
CREATE TABLE public.evento_academico (
 id_evento bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 id_actividad bigint NOT NULL REFERENCES public.actividad_academica ON DELETE RESTRICT,
 id_entrega uuid REFERENCES public.entrega_academica ON DELETE RESTRICT,
 id_revision uuid REFERENCES public.revision_academica ON DELETE RESTRICT,
 id_actor bigint REFERENCES public.usuario ON DELETE RESTRICT,
 origen text NOT NULL DEFAULT 'USUARIO' CHECK(origen IN ('USUARIO','SISTEMA')),
 tipo text NOT NULL CHECK(tipo IN ('CREADA','CONFIGURACION_CAMBIADA','PUBLICADA','PRORROGADA','CANCELADA',
  'ENTREGA_RESERVADA','ENTREGA_CANCELADA','ENTREGA_CONFIRMADA','REVISION_INICIADA','REVISION_RESUELTA','REVISION_INTERRUMPIDA')),
 fecha timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(fecha)),
 motivo text CHECK(char_length(motivo) <= 2000 AND motivo ~ '[^[:space:]]'),
 revision_config bigint CHECK(revision_config > 0),
 configuracion jsonb CHECK(jsonb_typeof(configuracion)='object'),
 clave uuid,
 operacion text,
 huella text CHECK(huella ~ '^[0-9a-f]{64}$'),
 respuesta jsonb CHECK(jsonb_typeof(respuesta)='object'),
 CHECK((origen='SISTEMA')=(id_actor IS NULL)),
 CHECK((clave IS NULL AND operacion IS NULL AND huella IS NULL AND respuesta IS NULL)
  OR (clave IS NOT NULL AND id_actor IS NOT NULL AND operacion IS NOT NULL AND huella IS NOT NULL AND respuesta IS NOT NULL)),
 CHECK((revision_config IS NULL AND configuracion IS NULL) OR (revision_config IS NOT NULL AND configuracion IS NOT NULL)),
 UNIQUE(id_actividad,revision_config),
 UNIQUE(id_actor,clave)
);
CREATE INDEX eai_eventos ON public.evento_academico(id_actividad,id_evento);
ALTER TABLE public.entrega_academica ADD CONSTRAINT eai_configuracion_entrega
 FOREIGN KEY(id_actividad,revision_config) REFERENCES public.evento_academico(id_actividad,revision_config)
 DEFERRABLE INITIALLY DEFERRED;

-- Propietario sin LOGIN; FORCE RLS tambien en tablas propias.
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['actividad_academica','entrega_academica','revision_academica','evento_academico'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO pl_eai_owner',t);
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role,pl_s42_executor,pl_eai_executor,pl_eai_cleanup',t);
  EXECUTE format('CREATE POLICY eai_owner ON public.%I TO pl_eai_owner USING(true) WITH CHECK(true)',t);
 END LOOP;
END $$;
GRANT SELECT(id_usuario,activo) ON public.usuario TO pl_eai_owner;
GRANT SELECT(id_usuario,id_rol) ON public.usuario_rol TO pl_eai_owner;
GRANT SELECT(id_rol,nombre,activo) ON public.rol TO pl_eai_owner;
GRANT SELECT(id_practica,id_estudiante,id_gestor,id_docente,id_estado_actual) ON public.practica TO pl_eai_owner;
GRANT SELECT(id_estudiante,id_usuario) ON public.estudiante TO pl_eai_owner;
GRANT SELECT(id_estado,nombre) ON public.estado_practica TO pl_eai_owner;
GRANT SELECT(id_tipo_documento,nombre,activo) ON public.tipo_documento TO pl_eai_owner;
GRANT SELECT ON public.documento TO pl_eai_owner;
GRANT SELECT(id_practica,id_usuario) ON public.cierre_practica TO pl_eai_owner;
GRANT INSERT ON public.documento TO pl_eai_owner;
GRANT USAGE ON SEQUENCE public.documento_id_documento_seq TO pl_eai_owner;
-- UPDATE de una columna para bloqueos; politicas restrictivas impiden escribir.
DO $$ DECLARE t text; col text; BEGIN
 FOREACH t IN ARRAY ARRAY['usuario','usuario_rol','rol','practica','estudiante','estado_practica'] LOOP
  col:=CASE t WHEN 'usuario' THEN 'id_usuario' WHEN 'usuario_rol' THEN 'id_rol' WHEN 'rol' THEN 'id_rol'
    WHEN 'practica' THEN 'id_practica' WHEN 'estudiante' THEN 'id_estudiante' ELSE 'id_estado' END;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('public.'||t)::regclass) THEN RAISE EXCEPTION 'EAI requiere RLS: %',t; END IF;
  EXECUTE format('GRANT UPDATE(%I) ON public.%I TO pl_eai_owner',col,t);
  EXECUTE format('CREATE POLICY eai_read ON public.%I FOR SELECT TO pl_eai_owner USING(true)',t);
  EXECUTE format('CREATE POLICY eai_lock ON public.%I FOR UPDATE TO pl_eai_owner USING(true) WITH CHECK(false)',t);
  EXECUTE format('CREATE POLICY eai_no_write ON public.%I AS RESTRICTIVE FOR UPDATE TO pl_eai_owner USING(true) WITH CHECK(false)',t);
 END LOOP;
END $$;
CREATE POLICY eai_read ON public.tipo_documento FOR SELECT TO pl_eai_owner USING(true);
CREATE POLICY eai_read ON public.documento FOR SELECT TO pl_eai_owner USING(true);
CREATE POLICY eai_documento_insert ON public.documento FOR INSERT TO pl_eai_owner WITH CHECK(
 id_tipo_documento=(SELECT id_tipo_documento FROM public.tipo_documento WHERE nombre='ENTREGA_ACADEMICA' AND activo));
CREATE POLICY eai_cierre_read ON public.cierre_practica FOR SELECT TO pl_eai_owner USING(true);

CREATE FUNCTION entregas_academicas_privadas.texto(t text,n integer) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF t IS NULL OR char_length(t)>n OR t !~ '[^[:space:]]' THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='TEXTO_INVALIDO'; END IF;
 RETURN regexp_replace(t,'^[[:space:]]+|[[:space:]]+$','','g');
END $$;

CREATE FUNCTION entregas_academicas_privadas.autorizar(p bigint,a bigint,modo text,escritura boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q record; roles text[]; BEGIN
 IF p IS NULL OR p<=0 OR a IS NULL OR a<=0 OR modo IS NULL OR modo NOT IN ('LECTURA','DOCENTE','ESTUDIANTE') OR escritura IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='IDENTIDAD_INVALIDA'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('practicalink-academico:'||p,0));
 PERFORM 1 FROM public.usuario WHERE id_usuario=a AND activo FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='NO_AUTORIZADO'; END IF;
 PERFORM 1 FROM public.usuario_rol WHERE id_usuario=a ORDER BY id_rol FOR SHARE;
 PERFORM 1 FROM public.rol WHERE id_rol IN (SELECT id_rol FROM public.usuario_rol WHERE id_usuario=a) ORDER BY id_rol FOR SHARE;
 SELECT array_agg(r.nombre) INTO roles FROM public.usuario_rol ur JOIN public.rol r USING(id_rol) WHERE ur.id_usuario=a AND r.activo;
 SELECT pr.id_practica,pr.id_estudiante,pr.id_gestor,pr.id_docente,pr.id_estado_actual,e.id_usuario AS estudiante,ep.nombre AS estado_practica INTO q FROM public.practica pr
  JOIN public.estudiante e USING(id_estudiante) JOIN public.estado_practica ep ON ep.id_estado=pr.id_estado_actual WHERE pr.id_practica=p FOR UPDATE OF pr;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='NO_DISPONIBLE'; END IF;
 PERFORM 1 FROM public.estudiante WHERE id_estudiante=q.id_estudiante FOR SHARE;
 PERFORM 1 FROM public.estado_practica WHERE id_estado=q.id_estado_actual FOR SHARE;
 IF NOT coalesce(CASE modo
  WHEN 'DOCENTE' THEN 'DOCENTE'=ANY(roles) AND q.id_docente=a AND q.estudiante<>a
  WHEN 'ESTUDIANTE' THEN 'ESTUDIANTE'=ANY(roles) AND q.estudiante=a
  ELSE ('DOCENTE'=ANY(roles) AND q.id_docente=a AND q.estudiante<>a)
   OR ('ESTUDIANTE'=ANY(roles) AND q.estudiante=a) OR ('GESTOR'=ANY(roles) AND q.id_gestor=a) END,false)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='NO_AUTORIZADO'; END IF;
 IF escritura AND q.estado_practica<>'EN_CURSO' THEN RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='PRACTICA_NO_EN_CURSO'; END IF;
 RETURN to_jsonb(q)||jsonb_build_object('es_estudiante',coalesce('ESTUDIANTE'=ANY(roles) AND q.estudiante=a,false),
  'es_docente',coalesce('DOCENTE'=ANY(roles) AND q.id_docente=a AND q.estudiante<>a,false),
  'es_gestor',coalesce('GESTOR'=ANY(roles) AND q.id_gestor=a,false));
END $$;

CREATE FUNCTION entregas_academicas_privadas.actividad(p bigint,a bigint,i bigint,modo text,escritura boolean)
RETURNS public.actividad_academica LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q jsonb; r public.actividad_academica; BEGIN
 q:=entregas_academicas_privadas.autorizar(p,a,modo,escritura);
 SELECT * INTO r FROM public.actividad_academica WHERE id_actividad=i AND id_practica=p FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='NO_DISPONIBLE'; END IF;
 IF NOT ((q->>'es_docente')::boolean OR (q->>'es_gestor')::boolean) AND NOT EXISTS(
  SELECT 1 FROM public.evento_academico WHERE id_actividad=i AND tipo='PUBLICADA') THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='NO_AUTORIZADO'; END IF;
 RETURN r;
END $$;

CREATE FUNCTION entregas_academicas_privadas.huella(d jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$ SELECT encode(sha256(convert_to(d::text,'UTF8')),'hex') $$;
CREATE FUNCTION entregas_academicas_privadas.repeticion(a bigint,k uuid,op text,h text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e public.evento_academico; BEGIN
 IF k IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='CLAVE_REQUERIDA'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eai-clave:'||a||':'||k,0));
 SELECT * INTO e FROM public.evento_academico WHERE id_actor=a AND clave=k;
 IF FOUND THEN
  IF ROW(e.operacion,e.huella) IS DISTINCT FROM ROW(op,h) THEN RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='IDEMPOTENCIA_CONFLICTO'; END IF;
  RETURN e.respuesta;
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION entregas_academicas_privadas.abierta(r public.actividad_academica) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF r.estado<>'PUBLICADA' OR clock_timestamp()<r.apertura OR clock_timestamp()>=r.plazo THEN
  RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='ENTREGA_FUERA_DE_PLAZO'; END IF;
 IF EXISTS(SELECT 1 FROM public.revision_academica WHERE id_actividad=r.id_actividad AND estado='RESUELTA' AND resultado='APROBADO') THEN
  RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='ACTIVIDAD_APROBADA'; END IF;
END $$;

-- Interfaz SQL interna: datos JSON de claves cerradas, nunca SQL dinamico del cliente.
CREATE FUNCTION entregas_academicas_privadas.gestionar(p bigint,a bigint,k uuid,op text,i bigint,v bigint,d jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q jsonb; r public.actividad_academica; old_config jsonb; h text; replay jsonb; motivo text; tp text; keys text[]; campo text; instante timestamptz;
BEGIN
 q:=entregas_academicas_privadas.autorizar(p,a,'DOCENTE',false);
 IF op IS NULL OR op NOT IN ('CREAR','CONFIGURAR','PUBLICAR','PRORROGAR','CANCELAR') OR d IS NULL OR jsonb_typeof(d)<>'object' THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='OPERACION_INVALIDA'; END IF;
 keys:=CASE op WHEN 'CREAR' THEN ARRAY['titulo','instrucciones','apertura','plazo'] WHEN 'CONFIGURAR' THEN ARRAY['titulo','instrucciones','apertura','plazo']
  WHEN 'PRORROGAR' THEN ARRAY['plazo','motivo'] WHEN 'CANCELAR' THEN ARRAY['motivo'] ELSE ARRAY[]::text[] END;
 IF EXISTS(SELECT 1 FROM jsonb_each(d) x WHERE NOT x.key=ANY(keys) OR jsonb_typeof(x.value)<>'string') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='DATOS_INVALIDOS'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each_text(d) x WHERE x.key IN ('apertura','plazo') AND x.value !~ '(Z|[+-][0-9]{2}:[0-9]{2})$') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='OFFSET_REQUERIDO'; END IF;
 -- Canonicalizar antes de idempotencia: espacios y offsets equivalentes no crean operaciones diferentes.
 FOREACH campo IN ARRAY ARRAY['titulo','instrucciones','motivo'] LOOP
  IF d ? campo THEN d:=jsonb_set(d,ARRAY[campo],to_jsonb(entregas_academicas_privadas.texto(d->>campo,CASE campo WHEN 'titulo' THEN 150 ELSE 2000 END))); END IF;
 END LOOP;
 FOREACH campo IN ARRAY ARRAY['apertura','plazo'] LOOP
  IF d ? campo THEN
   instante:=(d->>campo)::timestamptz;
   IF NOT isfinite(instante) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='FECHA_INVALIDA'; END IF;
   d:=jsonb_set(d,ARRAY[campo],to_jsonb(to_char(instante AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')));
  END IF;
 END LOOP;
 h:=entregas_academicas_privadas.huella(jsonb_build_object('p',p,'i',i,'v',v,'d',d));
 replay:=entregas_academicas_privadas.repeticion(a,k,op,h);
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 PERFORM entregas_academicas_privadas.autorizar(p,a,'DOCENTE',true);
 IF op='CREAR' THEN
  IF i IS NOT NULL OR v IS DISTINCT FROM 0::bigint OR NOT d ?& ARRAY['titulo','instrucciones','apertura','plazo'] THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='DATOS_INVALIDOS'; END IF;
  INSERT INTO public.actividad_academica(id_practica,id_estudiante,creada_por,titulo,instrucciones,apertura,plazo)
   VALUES(p,(q->>'id_estudiante')::bigint,a,entregas_academicas_privadas.texto(d->>'titulo',150),
    entregas_academicas_privadas.texto(d->>'instrucciones',2000),(d->>'apertura')::timestamptz,(d->>'plazo')::timestamptz) RETURNING * INTO r;
  tp:='CREADA';
 ELSE
  r:=entregas_academicas_privadas.actividad(p,a,i,'DOCENTE',true);
  old_config:=to_jsonb(r);
  IF r.estado='CANCELADA' OR r.revision_config IS DISTINCT FROM v OR EXISTS(
    SELECT 1 FROM public.revision_academica WHERE id_actividad=i AND estado='RESUELTA' AND resultado='APROBADO') THEN
   RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='CONFIGURACION_CONFLICTO'; END IF;
  IF op='CONFIGURAR' THEN
   IF d='{}'::jsonb OR (r.estado='PUBLICADA' AND (d ? 'apertura' OR d ? 'plazo')) THEN
    RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='PROGRAMACION_FIJA'; END IF;
   UPDATE public.actividad_academica SET titulo=CASE WHEN d ? 'titulo' THEN entregas_academicas_privadas.texto(d->>'titulo',150) ELSE titulo END,
    instrucciones=CASE WHEN d ? 'instrucciones' THEN entregas_academicas_privadas.texto(d->>'instrucciones',2000) ELSE instrucciones END,
    apertura=CASE WHEN d ? 'apertura' THEN (d->>'apertura')::timestamptz ELSE apertura END,
    plazo=CASE WHEN d ? 'plazo' THEN (d->>'plazo')::timestamptz ELSE plazo END,
    revision_config=revision_config+1,modificada=clock_timestamp() WHERE id_actividad=i RETURNING * INTO r;
   tp:='CONFIGURACION_CAMBIADA';
  ELSIF op='PUBLICAR' THEN
   IF r.estado<>'BORRADOR' OR r.plazo<=clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='PUBLICACION_INVALIDA'; END IF;
   UPDATE public.actividad_academica SET estado='PUBLICADA',revision_config=revision_config+1,modificada=clock_timestamp() WHERE id_actividad=i RETURNING * INTO r;
   tp:='PUBLICADA';
  ELSIF op='PRORROGAR' THEN
   motivo:=entregas_academicas_privadas.texto(d->>'motivo',2000);
   IF r.estado<>'PUBLICADA' OR NOT d ? 'plazo' OR (d->>'plazo')::timestamptz<=r.plazo OR (d->>'plazo')::timestamptz<=clock_timestamp() THEN
    RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='PRORROGA_INVALIDA'; END IF;
   UPDATE public.actividad_academica SET plazo=(d->>'plazo')::timestamptz,revision_config=revision_config+1,modificada=clock_timestamp() WHERE id_actividad=i RETURNING * INTO r;
   tp:='PRORROGADA';
  ELSE
   motivo:=entregas_academicas_privadas.texto(d->>'motivo',2000);
   UPDATE public.actividad_academica SET estado='CANCELADA',revision_config=revision_config+1,modificada=clock_timestamp() WHERE id_actividad=i RETURNING * INTO r;
   PERFORM entregas_academicas_privadas.interrumpir(i,a,motivo);
   tp:='CANCELADA';
  END IF;
 END IF;
 INSERT INTO public.evento_academico(id_actividad,id_actor,tipo,motivo,revision_config,configuracion,clave,operacion,huella,respuesta)
  VALUES(r.id_actividad,a,tp,motivo,r.revision_config,jsonb_build_object('antes',old_config,'despues',to_jsonb(r)),k,op,h,to_jsonb(r));
 RETURN to_jsonb(r);
END $$;

CREATE FUNCTION entregas_academicas_privadas.reservar(p bigint,a bigint,i bigint,k uuid,v bigint,c bigint,h text,n text,b bigint,f text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.actividad_academica; e public.entrega_academica; anterior public.entrega_academica; payload text; replay jsonb;
BEGIN
 r:=entregas_academicas_privadas.actividad(p,a,i,'ESTUDIANTE',false);
 payload:=entregas_academicas_privadas.huella(jsonb_build_object('p',p,'i',i,'v',v,'c',c,'h',h,'n',n,'b',b,'f',f));
 replay:=entregas_academicas_privadas.repeticion(a,k,'RESERVAR',payload);
 IF replay IS NOT NULL THEN
  SELECT * INTO e FROM public.entrega_academica WHERE id_entrega=k AND id_actividad=i AND id_actor=a;
  IF e.estado='CONFIRMADA' THEN RETURN to_jsonb(e); END IF;
  IF e.estado<>'RESERVADA' OR e.vence<=clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='RESERVA_VENCIDA'; END IF;
 END IF;
 PERFORM entregas_academicas_privadas.autorizar(p,a,'ESTUDIANTE',true);
 PERFORM entregas_academicas_privadas.abierta(r);
 IF r.revision_config IS DISTINCT FROM c THEN RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='CONFIGURACION_CONFLICTO'; END IF;
 SELECT * INTO anterior FROM public.entrega_academica WHERE id_actividad=i AND estado='CONFIRMADA' ORDER BY version DESC LIMIT 1;
 IF coalesce(anterior.version,0) IS DISTINCT FROM v OR EXISTS(SELECT 1 FROM public.revision_academica WHERE id_actividad=i AND estado='EN_CURSO')
  OR (anterior.id_entrega IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.revision_academica WHERE id_entrega=anterior.id_entrega AND estado='RESUELTA' AND resultado='CON_OBSERVACIONES')) THEN
  RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='VERSION_NO_ENTREGABLE'; END IF;
 IF replay IS NULL THEN
  INSERT INTO public.entrega_academica(id_entrega,id_actividad,id_actor,version_esperada,revision_config,sha256,nombre,tamano,formato,objeto)
   VALUES(k,i,a,v,c,h,n,b,f,'practicas/'||p||'/academicas/'||i||'/'||k||CASE f WHEN 'PDF' THEN '.pdf' ELSE '.docx' END) RETURNING * INTO e;
  INSERT INTO public.evento_academico(id_actividad,id_entrega,id_actor,tipo,clave,operacion,huella,respuesta)
   VALUES(i,k,a,'ENTREGA_RESERVADA',k,'RESERVAR',payload,jsonb_build_object('id_entrega',k));
 END IF;
 RETURN to_jsonb(e);
END $$;

CREATE FUNCTION entregas_academicas_privadas.confirmar(p bigint,a bigint,i bigint,k uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.actividad_academica; e public.entrega_academica; anterior public.entrega_academica; doc bigint; BEGIN
 r:=entregas_academicas_privadas.actividad(p,a,i,'ESTUDIANTE',false);
 SELECT * INTO e FROM public.entrega_academica WHERE id_entrega=k AND id_actividad=i AND id_actor=a FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='RESERVA_NO_DISPONIBLE'; END IF;
 IF e.estado='CONFIRMADA' THEN RETURN to_jsonb(e); END IF;
 PERFORM entregas_academicas_privadas.autorizar(p,a,'ESTUDIANTE',true);
 PERFORM entregas_academicas_privadas.abierta(r);
 SELECT * INTO anterior FROM public.entrega_academica WHERE id_actividad=i AND estado='CONFIRMADA' ORDER BY version DESC LIMIT 1;
 IF e.estado<>'RESERVADA' OR e.vence<=clock_timestamp() OR e.revision_config<>r.revision_config
  OR e.version_esperada<>coalesce(anterior.version,0) OR EXISTS(SELECT 1 FROM public.revision_academica WHERE id_actividad=i AND estado='EN_CURSO')
  OR (anterior.id_entrega IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.revision_academica WHERE id_entrega=anterior.id_entrega AND estado='RESUELTA' AND resultado='CON_OBSERVACIONES')) THEN
  RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='RESERVA_CONFLICTO'; END IF;
 -- Solo el futuro coordinador backend confirma tras validar bytes y Storage/hash.
 INSERT INTO public.documento(id_practica,id_usuario,id_tipo_documento,nombre_original,nombre_almacenado,ruta_archivo,mime_type,tamano_bytes)
 SELECT p,a,id_tipo_documento,e.nombre,k||CASE e.formato WHEN 'PDF' THEN '.pdf' ELSE '.docx' END,e.objeto,
  CASE e.formato WHEN 'PDF' THEN 'application/pdf' ELSE 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' END,e.tamano
 FROM public.tipo_documento WHERE nombre='ENTREGA_ACADEMICA' AND activo RETURNING id_documento INTO doc;
 IF doc IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='TIPO_DOCUMENTO_NO_DISPONIBLE'; END IF;
 UPDATE public.entrega_academica SET estado='CONFIRMADA',id_documento=doc,version=version_esperada+1,confirmada=clock_timestamp() WHERE id_entrega=k RETURNING * INTO e;
 INSERT INTO public.evento_academico(id_actividad,id_entrega,id_actor,tipo) VALUES(i,k,a,'ENTREGA_CONFIRMADA');
 RETURN to_jsonb(e);
END $$;


CREATE FUNCTION entregas_academicas_privadas.cancelar_reserva(p bigint,a bigint,i bigint,k uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e public.entrega_academica; BEGIN
 PERFORM entregas_academicas_privadas.actividad(p,a,i,'ESTUDIANTE',false);
 SELECT * INTO e FROM public.entrega_academica WHERE id_entrega=k AND id_actividad=i AND id_actor=a FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='RESERVA_NO_DISPONIBLE'; END IF;
 IF e.estado<>'RESERVADA' THEN RETURN to_jsonb(e)-'objeto'-'sha256'; END IF;
 PERFORM entregas_academicas_privadas.autorizar(p,a,'ESTUDIANTE',true);
 UPDATE public.entrega_academica SET estado='CANCELADA',vence=clock_timestamp()+interval '1 day' WHERE id_entrega=k RETURNING * INTO e;
 INSERT INTO public.evento_academico(id_actividad,id_entrega,id_actor,tipo,motivo)
 VALUES(i,k,a,'ENTREGA_CANCELADA','VALIDACION_RECHAZADA');
 RETURN to_jsonb(e)-'objeto'-'sha256';
END $$;

CREATE FUNCTION entregas_academicas_privadas.iniciar_revision(p bigint,a bigint,i bigint,k uuid,ent uuid,d bigint,v bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.actividad_academica; e public.entrega_academica; ev public.revision_academica; h text; replay jsonb; BEGIN
 r:=entregas_academicas_privadas.actividad(p,a,i,'DOCENTE',false);
 h:=entregas_academicas_privadas.huella(jsonb_build_object('p',p,'i',i,'ent',ent,'d',d,'v',v));
 replay:=entregas_academicas_privadas.repeticion(a,k,'INICIAR_REVISION',h);
 IF replay IS NOT NULL THEN SELECT * INTO ev FROM public.revision_academica WHERE id_revision=k; RETURN to_jsonb(ev); END IF;
 PERFORM entregas_academicas_privadas.autorizar(p,a,'DOCENTE',true);
 IF r.estado<>'PUBLICADA' THEN RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='ACTIVIDAD_NO_REVISABLE'; END IF;
 SELECT * INTO e FROM public.entrega_academica WHERE id_actividad=i AND estado='CONFIRMADA' ORDER BY version DESC LIMIT 1;
 IF e.id_entrega IS DISTINCT FROM ent OR e.id_documento IS DISTINCT FROM d OR e.version IS DISTINCT FROM v
  OR EXISTS(SELECT 1 FROM public.revision_academica WHERE id_actividad=i AND estado='EN_CURSO')
  OR EXISTS(SELECT 1 FROM public.revision_academica WHERE id_entrega=ent AND estado='RESUELTA') THEN
  RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='VERSION_NO_REVISABLE'; END IF;
 INSERT INTO public.revision_academica(id_revision,id_actividad,id_entrega,id_documento,version,sha256,id_docente)
 VALUES(k,i,ent,d,v,e.sha256,a) RETURNING * INTO ev;
 INSERT INTO public.evento_academico(id_actividad,id_entrega,id_revision,id_actor,tipo,clave,operacion,huella,respuesta)
 VALUES(i,ent,k,a,'REVISION_INICIADA',k,'INICIAR_REVISION',h,to_jsonb(ev));
 RETURN to_jsonb(ev);
END $$;

CREATE FUNCTION entregas_academicas_privadas.resolver_revision(p bigint,a bigint,i bigint,k uuid,rev uuid,res text,obs text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.actividad_academica; e public.revision_academica; h text; replay jsonb; BEGIN
 r:=entregas_academicas_privadas.actividad(p,a,i,'DOCENTE',false);
 IF res IS NULL OR res NOT IN ('APROBADO','CON_OBSERVACIONES') OR char_length(obs)>2000 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='RESULTADO_INVALIDO'; END IF;
 obs:=nullif(regexp_replace(obs,'^[[:space:]]+|[[:space:]]+$','','g'),'');
 IF res='CON_OBSERVACIONES' AND obs IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='OBSERVACION_REQUERIDA'; END IF;
 h:=entregas_academicas_privadas.huella(jsonb_build_object('p',p,'i',i,'rev',rev,'res',res,'obs',obs));
 replay:=entregas_academicas_privadas.repeticion(a,k,'RESOLVER_REVISION',h);
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 PERFORM entregas_academicas_privadas.autorizar(p,a,'DOCENTE',true);
 SELECT * INTO e FROM public.revision_academica WHERE id_revision=rev AND id_actividad=i AND id_docente=a FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='REVISION_NO_DISPONIBLE'; END IF;
 IF r.estado<>'PUBLICADA' OR e.estado<>'EN_CURSO' OR e.version IS DISTINCT FROM
  (SELECT max(version) FROM public.entrega_academica WHERE id_actividad=i AND estado='CONFIRMADA') THEN
  RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='REVISION_NO_RESOLUBLE'; END IF;
 UPDATE public.revision_academica SET estado='RESUELTA',resultado=res,observaciones=obs,termino=clock_timestamp(),id_resolucion=k WHERE id_revision=rev RETURNING * INTO e;
 INSERT INTO public.evento_academico(id_actividad,id_entrega,id_revision,id_actor,tipo,clave,operacion,huella,respuesta)
 VALUES(i,e.id_entrega,rev,a,'REVISION_RESUELTA',k,'RESOLVER_REVISION',h,to_jsonb(e));
 RETURN to_jsonb(e);
END $$;

CREATE FUNCTION entregas_academicas_privadas.interrumpir(i bigint,a bigint,m text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.revision_academica; BEGIN
 FOR r IN UPDATE public.revision_academica SET estado='INTERRUMPIDA',motivo=m,termino=clock_timestamp()
  WHERE id_actividad=i AND estado='EN_CURSO' RETURNING * LOOP
  INSERT INTO public.evento_academico(id_actividad,id_entrega,id_revision,id_actor,origen,tipo,motivo)
  VALUES(i,r.id_entrega,r.id_revision,a,CASE WHEN a IS NULL THEN 'SISTEMA' ELSE 'USUARIO' END,'REVISION_INTERRUMPIDA',m);
 END LOOP;
END $$;

CREATE FUNCTION entregas_academicas_privadas.consultar(p bigint,a bigint,i bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.actividad_academica; BEGIN
 r:=entregas_academicas_privadas.actividad(p,a,i,'LECTURA',false);
 RETURN jsonb_build_object('actividad',to_jsonb(r),'entrega_vigente',
  (SELECT to_jsonb(e)-'objeto'-'sha256' FROM public.entrega_academica e WHERE id_actividad=i AND estado='CONFIRMADA' ORDER BY version DESC LIMIT 1),
  'revision_activa',(SELECT to_jsonb(e)-'sha256'-'id_resolucion' FROM public.revision_academica e WHERE id_actividad=i AND estado='EN_CURSO'),
  'resultado_vigente',(SELECT to_jsonb(e)-'sha256'-'id_resolucion' FROM public.revision_academica e WHERE id_actividad=i AND estado='RESUELTA' AND id_entrega=(SELECT id_entrega FROM public.entrega_academica WHERE id_actividad=i AND estado='CONFIRMADA' ORDER BY version DESC LIMIT 1)));
END $$;
CREATE FUNCTION entregas_academicas_privadas.intento(p bigint,a bigint,i bigint,k uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e public.entrega_academica; BEGIN
 PERFORM entregas_academicas_privadas.actividad(p,a,i,'ESTUDIANTE',false);
 SELECT * INTO e FROM public.entrega_academica WHERE id_entrega=k AND id_actividad=i AND id_actor=a;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='INTENTO_NO_DISPONIBLE'; END IF;
 RETURN to_jsonb(e)-'objeto'-'sha256';
END $$;
CREATE FUNCTION entregas_academicas_privadas.archivo(p bigint,a bigint,i bigint,v bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e public.entrega_academica; BEGIN
 PERFORM entregas_academicas_privadas.actividad(p,a,i,'LECTURA',false);
 SELECT * INTO e FROM public.entrega_academica WHERE id_actividad=i AND version=v AND estado='CONFIRMADA';
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404',MESSAGE='ARCHIVO_NO_DISPONIBLE'; END IF;
 -- Solo metadatos internos para backend; nunca serializar objeto/hash al cliente.
 RETURN to_jsonb(e);
END $$;

CREATE FUNCTION entregas_academicas_privadas.limpiar() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r record; e public.entrega_academica; objetos jsonb:='[]'::jsonb; BEGIN
 FOR r IN SELECT en.id_entrega,ac.id_practica FROM public.entrega_academica en JOIN public.actividad_academica ac USING(id_actividad)
  WHERE en.estado<>'CONFIRMADA' AND en.vence<=clock_timestamp() ORDER BY en.vence,en.id_entrega LIMIT 100 LOOP
  IF NOT pg_try_advisory_xact_lock(hashtextextended('practicalink-academico:'||r.id_practica,0)) THEN CONTINUE; END IF;
  SELECT * INTO e FROM public.entrega_academica WHERE id_entrega=r.id_entrega AND estado<>'CONFIRMADA' AND vence<=clock_timestamp() FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN CONTINUE; END IF;
  UPDATE public.entrega_academica SET estado='CANCELADA',vence=clock_timestamp()+interval '1 day' WHERE id_entrega=e.id_entrega;
  objetos:=objetos||jsonb_build_array(jsonb_build_object('id_entrega',e.id_entrega,'objeto',e.objeto));
 END LOOP;
 RETURN jsonb_build_object('objetos',objetos);
END $$;

-- Barreras de integridad: no son autorizacion para DML de clientes.
CREATE FUNCTION entregas_academicas_privadas.proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p bigint; ac public.actividad_academica; en public.entrega_academica; BEGIN
 IF TG_OP='DELETE' OR (TG_TABLE_NAME='evento_academico' AND TG_OP='UPDATE') THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='HISTORIAL_INMUTABLE'; END IF;
 IF TG_TABLE_NAME='actividad_academica' THEN
  SELECT id_estudiante INTO p FROM public.practica WHERE id_practica=NEW.id_practica;
  IF p IS DISTINCT FROM NEW.id_estudiante THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ESTUDIANTE_INCONSISTENTE'; END IF;
  IF TG_OP='UPDATE' AND (ROW(NEW.id_actividad,NEW.id_practica,NEW.id_estudiante,NEW.creada_por,NEW.creada)
    IS DISTINCT FROM ROW(OLD.id_actividad,OLD.id_practica,OLD.id_estudiante,OLD.creada_por,OLD.creada)
    OR NEW.revision_config<>OLD.revision_config+1 OR OLD.estado='CANCELADA'
    OR (OLD.estado='PUBLICADA' AND (NEW.apertura<>OLD.apertura OR NEW.plazo<OLD.plazo OR NEW.estado NOT IN ('PUBLICADA','CANCELADA')))
    OR EXISTS(SELECT 1 FROM public.revision_academica WHERE id_actividad=OLD.id_actividad AND resultado='APROBADO')) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ACTIVIDAD_INMUTABLE'; END IF;
 ELSIF TG_TABLE_NAME='entrega_academica' THEN
  IF TG_OP='UPDATE' AND (OLD.estado<>'RESERVADA' AND NOT (OLD.estado='CANCELADA' AND NEW.estado='CANCELADA')
    OR (to_jsonb(NEW)-ARRAY['estado','vence','id_documento','version','confirmada']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['estado','vence','id_documento','version','confirmada'])) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ENTREGA_INMUTABLE'; END IF;
  SELECT * INTO ac FROM public.actividad_academica WHERE id_actividad=NEW.id_actividad;
  IF NOT EXISTS(SELECT 1 FROM public.estudiante WHERE id_estudiante=ac.id_estudiante AND id_usuario=NEW.id_actor)
   OR NEW.objeto IS DISTINCT FROM 'practicas/'||ac.id_practica||'/academicas/'||ac.id_actividad||'/'||NEW.id_entrega||(CASE NEW.formato WHEN 'PDF' THEN '.pdf' ELSE '.docx' END) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ENTREGA_INCONSISTENTE'; END IF;
  IF NEW.estado='CONFIRMADA' AND (NEW.confirmada<ac.apertura OR NEW.confirmada>=ac.plazo OR NEW.confirmada>=NEW.vence) THEN
   RAISE EXCEPTION USING ERRCODE='P0409',MESSAGE='CONFIRMACION_FUERA_DE_PLAZO'; END IF;
  IF NEW.estado='CONFIRMADA' AND NOT EXISTS(SELECT 1 FROM public.documento d JOIN public.tipo_documento t USING(id_tipo_documento)
   WHERE d.id_documento=NEW.id_documento AND d.id_practica=ac.id_practica AND d.id_usuario=NEW.id_actor AND t.nombre='ENTREGA_ACADEMICA'
    AND d.nombre_original=NEW.nombre AND d.ruta_archivo=NEW.objeto AND d.tamano_bytes=NEW.tamano
    AND d.nombre_almacenado=NEW.id_entrega||(CASE NEW.formato WHEN 'PDF' THEN '.pdf' ELSE '.docx' END)
    AND d.mime_type=CASE NEW.formato WHEN 'PDF' THEN 'application/pdf' ELSE 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' END) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DOCUMENTO_INCONSISTENTE'; END IF;
 ELSIF TG_TABLE_NAME='revision_academica' THEN
  IF TG_OP='UPDATE' AND (OLD.estado<>'EN_CURSO' OR NEW.estado NOT IN ('RESUELTA','INTERRUMPIDA')
   OR (to_jsonb(NEW)-ARRAY['estado','resultado','observaciones','motivo','termino','id_resolucion']) IS DISTINCT FROM
      (to_jsonb(OLD)-ARRAY['estado','resultado','observaciones','motivo','termino','id_resolucion'])) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVISION_INMUTABLE'; END IF;
  SELECT * INTO en FROM public.entrega_academica WHERE id_entrega=NEW.id_entrega;
  IF en.estado IS DISTINCT FROM 'CONFIRMADA' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ENTREGA_NO_CONFIRMADA'; END IF;
 ELSIF TG_TABLE_NAME='evento_academico' THEN
  IF NEW.id_entrega IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.entrega_academica WHERE id_entrega=NEW.id_entrega AND id_actividad=NEW.id_actividad)
   OR NEW.id_revision IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.revision_academica WHERE id_revision=NEW.id_revision AND id_actividad=NEW.id_actividad) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='EVENTO_INCONSISTENTE'; END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['actividad_academica','entrega_academica','revision_academica','evento_academico'] LOOP
  EXECUTE format('CREATE TRIGGER eai_integridad BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION entregas_academicas_privadas.proteger()',t);
 END LOOP;
END $$;

CREATE FUNCTION entregas_academicas_privadas.proteger_documento() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.entrega_academica WHERE id_documento=OLD.id_documento AND estado='CONFIRMADA') THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DOCUMENTO_ACADEMICO_INMUTABLE'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER eai_documento BEFORE UPDATE OR DELETE ON public.documento FOR EACH ROW EXECUTE FUNCTION entregas_academicas_privadas.proteger_documento();

CREATE FUNCTION entregas_academicas_privadas.proteger_pertenencia() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ BEGIN
 IF NEW.id_estudiante IS DISTINCT FROM OLD.id_estudiante AND EXISTS(SELECT 1 FROM public.actividad_academica WHERE id_practica=OLD.id_practica) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PERTENENCIA_ACADEMICA_INMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER eai_pertenencia BEFORE UPDATE OF id_estudiante ON public.practica FOR EACH ROW EXECUTE FUNCTION entregas_academicas_privadas.proteger_pertenencia();
CREATE FUNCTION entregas_academicas_privadas.proteger_identidad() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ BEGIN
 IF NEW.id_usuario IS DISTINCT FROM OLD.id_usuario AND EXISTS(SELECT 1 FROM public.actividad_academica WHERE id_estudiante=OLD.id_estudiante) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDENTIDAD_ACADEMICA_INMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER eai_identidad BEFORE UPDATE OF id_usuario ON public.estudiante
 FOR EACH ROW EXECUTE FUNCTION entregas_academicas_privadas.proteger_identidad();

-- Observa la transicion YA autorizada. No llama ni reemplaza funciones de cierre.
CREATE FUNCTION entregas_academicas_privadas.cambio_practica() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ac record; m text; actor bigint; BEGIN
 IF NEW.id_docente IS NOT DISTINCT FROM OLD.id_docente AND NEW.id_estado_actual IS NOT DISTINCT FROM OLD.id_estado_actual THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.actividad_academica WHERE id_practica=NEW.id_practica) THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('practicalink-academico:'||NEW.id_practica,0));
 IF NEW.id_estado_actual IS DISTINCT FROM OLD.id_estado_actual AND EXISTS(SELECT 1 FROM public.estado_practica WHERE id_estado=NEW.id_estado_actual AND nombre='FINALIZADA') THEN
  m:='PRACTICA_FINALIZADA';
  SELECT id_usuario INTO actor FROM public.cierre_practica WHERE id_practica=NEW.id_practica;
 ELSIF NEW.id_docente IS DISTINCT FROM OLD.id_docente THEN m:='DOCENTE_REASIGNADO';
 ELSE RETURN NEW; END IF;
 FOR ac IN SELECT r.id_actividad FROM public.revision_academica r JOIN public.actividad_academica a USING(id_actividad)
  WHERE a.id_practica=NEW.id_practica AND r.estado='EN_CURSO' ORDER BY r.id_actividad LOOP
  -- Asignacion: origen SISTEMA; no atribuir el cambio a un gestor inferido.
  PERFORM entregas_academicas_privadas.interrumpir(ac.id_actividad,actor,m);
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER eai_cambio_practica AFTER UPDATE OF id_docente,id_estado_actual ON public.practica
 FOR EACH ROW EXECUTE FUNCTION entregas_academicas_privadas.cambio_practica();

-- Sin privilegios ambientales: todos los helpers quedan privados.
GRANT CREATE ON SCHEMA entregas_academicas_privadas TO pl_eai_owner;
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure AS firma FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='entregas_academicas_privadas' LOOP
  EXECUTE format('ALTER FUNCTION %s OWNER TO pl_eai_owner',f.firma);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role,pl_eai_executor,pl_eai_cleanup,pl_s42_executor',f.firma);
 END LOOP;
END $$;
REVOKE CREATE ON SCHEMA entregas_academicas_privadas FROM pl_eai_owner;
GRANT EXECUTE ON FUNCTION
 entregas_academicas_privadas.gestionar(bigint,bigint,uuid,text,bigint,bigint,jsonb),
 entregas_academicas_privadas.reservar(bigint,bigint,bigint,uuid,bigint,bigint,text,text,bigint,text),
 entregas_academicas_privadas.confirmar(bigint,bigint,bigint,uuid),
 entregas_academicas_privadas.cancelar_reserva(bigint,bigint,bigint,uuid),
 entregas_academicas_privadas.iniciar_revision(bigint,bigint,bigint,uuid,uuid,bigint,bigint),
 entregas_academicas_privadas.resolver_revision(bigint,bigint,bigint,uuid,uuid,text,text),
 entregas_academicas_privadas.consultar(bigint,bigint,bigint),
 entregas_academicas_privadas.intento(bigint,bigint,bigint,uuid),
 entregas_academicas_privadas.archivo(bigint,bigint,bigint,bigint) TO pl_eai_executor;
GRANT EXECUTE ON FUNCTION entregas_academicas_privadas.limpiar() TO pl_eai_cleanup;
-- No se concede membresia, no se provisionan logins/Storage ni se amplian pl_s42_*.
