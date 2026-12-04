export type EstadoActividad = 'BORRADOR' | 'PUBLICADA' | 'CANCELADA';
export interface Actividad {
  id_actividad: number; id_practica: number; id_estudiante: number;
  titulo: string; instrucciones: string; apertura: string; plazo: string;
  estado: EstadoActividad; revision_config: number; creada: string; modificada: string;
}
export interface EntregaConfirmada {
  id_entrega: string; id_actividad: number; id_documento: number; version: number;
  revision_config: number; formato: 'PDF' | 'DOCX'; nombre: string; tamano: number;
  confirmada: string; estado: 'CONFIRMADA';
}
export interface RevisionAcademica {
  id_revision: string; id_actividad: number; id_entrega: string; id_documento: number;
  version: number; id_docente: number; estado: 'EN_CURSO' | 'RESUELTA' | 'INTERRUMPIDA';
  resultado: 'APROBADO' | 'CON_OBSERVACIONES' | null; observaciones: string | null;
  motivo: string | null; inicio: string; termino: string | null;
}
export interface ResumenActividad extends Omit<Actividad, 'instrucciones'> {
  entrega_vigente: EntregaConfirmada | null;
  revision_activa: RevisionAcademica | null; resultado_vigente: RevisionAcademica | null;
}
export interface ActividadDetalle {
  actividad: Actividad; entrega_vigente: EntregaConfirmada | null;
  revision_activa: RevisionAcademica | null; resultado_vigente: RevisionAcademica | null;
}
export interface Pagina<T> { items: T[]; limit: number; offset: number; hay_mas: boolean; }
export interface CrearActividad { titulo: string; instrucciones: string; apertura: string; plazo: string; }
export interface ModificarActividad extends CrearActividad { revision_esperada: number; }
export interface ProrrogarActividad { revision_esperada: number; plazo: string; motivo: string; }
export interface CancelarActividad { revision_esperada: number; motivo: string; }
export type Gestion =
  | { operacion: 'CREAR'; id: null; datos: CrearActividad }
  | { operacion: 'CONFIGURAR'; id: number; datos: ModificarActividad }
  | { operacion: 'PUBLICAR'; id: number; datos: { revision_esperada: number } }
  | { operacion: 'PRORROGAR'; id: number; datos: ProrrogarActividad }
  | { operacion: 'CANCELAR'; id: number; datos: CancelarActividad };
export interface IntentoGestion { actor: number; practica: number; clave: string; gestion: Gestion; incierto: boolean; }
export interface OperacionGestion {
  operacion: Gestion['operacion']; id_actividad: number; revision_config: number; resultado: Actividad;
}
export interface VersionConfirmada extends EntregaConfirmada { revision: RevisionAcademica | null; }
export interface IniciarRevision { id_entrega: string; id_documento: number; version: number; }
export interface ResolverRevision { resultado: 'APROBADO' | 'CON_OBSERVACIONES'; observaciones: string | null; }
export type OperacionRevision =
  | { operacion: 'INICIAR'; datos: IniciarRevision }
  | { operacion: 'RESOLVER'; revision: string; datos: ResolverRevision };
export interface IntentoRevision {
  actor: number; practica: number; actividad: number; clave: string; incierto: boolean;
  entrega: IniciarRevision; operacion: OperacionRevision;
}
export interface ArchivoAcademico { blob: Blob; nombre: string; }
export interface EstadoIntentoEntrega {
  id_entrega: string; id_actividad: number; estado: 'RESERVADA' | 'CONFIRMADA' | 'CANCELADA';
  vence: string; confirmada: string | null; entrega: EntregaConfirmada | null;
}
/** Estado local de coordinación; no se envía como parte del contrato HTTP. */
export interface IntentoArchivo {
  actor: number; estudiante: number; practica: number; actividad: number; clave: string;
  archivo: File; nombre: string; formato: 'PDF' | 'DOCX'; versionEsperada: number; revisionConfig: number;
  fase: 'ENVIANDO' | 'PENDIENTE' | 'CONFIRMADA'; incierto: boolean; ultimoError: number | null;
  confirmada: EntregaConfirmada | null;
}
