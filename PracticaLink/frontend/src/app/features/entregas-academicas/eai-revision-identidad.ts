import { ActividadDetalle, EntregaConfirmada, IniciarRevision, RevisionAcademica } from './eai.models';

export function mismaEntrega(revision: RevisionAcademica, entrega: IniciarRevision & { id_actividad: number }): boolean {
  return revision.id_actividad === entrega.id_actividad && revision.id_entrega === entrega.id_entrega
    && revision.id_documento === entrega.id_documento && revision.version === entrega.version;
}
export function revisionCoherente(r: RevisionAcademica): boolean {
  if (!r.id_revision || !Number.isSafeInteger(r.id_docente) || r.id_docente < 1) return false;
  if (r.estado === 'EN_CURSO') return r.resultado === null && r.observaciones === null && r.motivo === null && r.termino === null;
  if (r.estado === 'INTERRUMPIDA') return r.resultado === null && r.observaciones === null && !!r.motivo?.trim() && !!r.termino;
  return r.estado === 'RESUELTA' && (r.resultado === 'APROBADO' || r.resultado === 'CON_OBSERVACIONES')
    && (r.resultado !== 'CON_OBSERVACIONES' || !!r.observaciones?.trim()) && r.motivo === null && !!r.termino;
}
export function entregaCoherente(e: EntregaConfirmada, actividad: number): boolean {
  return e.id_actividad === actividad && !!e.id_entrega && e.estado === 'CONFIRMADA'
    && Number.isSafeInteger(e.id_documento) && e.id_documento > 0 && Number.isSafeInteger(e.version) && e.version > 0
    && (e.formato === 'PDF' || e.formato === 'DOCX') && e.tamano > 0 && e.tamano <= 10485760;
}
export function detalleRevisionCoherente(d: ActividadDetalle, practica: number): boolean {
  const e = d.entrega_vigente; const r = d.revision_activa; const v = d.resultado_vigente;
  return d.actividad.id_practica === practica && Number.isSafeInteger(d.actividad.id_actividad)
    && (!e || entregaCoherente(e, d.actividad.id_actividad))
    && (!r || (!!e && mismaEntrega(r, e) && revisionCoherente(r) && r.estado === 'EN_CURSO'))
    && (!v || (!!e && mismaEntrega(v, e) && revisionCoherente(v) && v.estado === 'RESUELTA')) && !(r && v);
}
