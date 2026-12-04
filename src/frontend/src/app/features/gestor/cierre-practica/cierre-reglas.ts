import { ContextoUsuarioResponse } from '../../../core/models/auth.models';
import { PracticaEstadoResumen } from '../../../core/models/practica.models';
import { EstadoAcademico, aprobacionVigente } from '../../evaluaciones/evaluacion.service';

/**
 * Reglas compartidas de presentación del cierre académico.
 *
 * Son pistas de interfaz: deciden qué se muestra, no qué se permite. La autorización y
 * todas las condiciones de cierre las valida el servidor (POST /practicas/{id}/cierre →
 * fn_cerrar_practica → informes_privados.validar_cierre), que es la autoridad final.
 */

/** Datos mínimos de una práctica para evaluar si es candidata a cierre. */
export type PracticaCandidataCierre = Pick<PracticaEstadoResumen, 'estado' | 'fecha_termino' | 'id_gestor'>;

// Reutilizar el formatter evita crearlo para cada fila. Intl aplica el horario de verano;
// no asumir un desplazamiento UTC fijo ni el orden de los campos de una configuración regional.
const FECHA_SANTIAGO = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Santiago', calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit'
});

/** Día calendario de Santiago en formato AAAA-MM-DD, independiente de la zona del navegador. */
function fechaSantiagoIso(hoy: Date): string {
  const partes = FECHA_SANTIAGO.formatToParts(hoy);
  const valor = (tipo: Intl.DateTimeFormatPartTypes): string =>
    partes.find(parte => parte.type === tipo)?.value ?? '';
  return `${valor('year').padStart(4, '0')}-${valor('month')}-${valor('day')}`;
}

/**
 * true si la fecha de término ya se cumplió (hoy incluido); false sin fecha.
 *
 * fecha_termino representa DATE, no un instante: comparar su día contractual sin pasarlo
 * por Date/UTC. Se conserva el prefijo calendario si llega una representación histórica
 * con hora. El día actual coincide con la zona usada por SQL, cuya validación sigue siendo
 * la autoridad final; esta función solo es una pista visual.
 */
export function fechaTerminoCumplida(fechaTermino: string | null, hoy: Date = new Date()): boolean {
  if (!fechaTermino || !Number.isFinite(hoy.getTime())) return false;
  return fechaTermino.slice(0, 10) <= fechaSantiagoIso(hoy);
}

/** Candidata a cierre: rol GESTOR, gestor responsable, EN_CURSO y término cumplido. */
export function esCandidataCierre(
  practica: PracticaCandidataCierre,
  contexto: ContextoUsuarioResponse | null | undefined,
  hoy: Date = new Date()
): boolean {
  return contexto?.roles.includes('GESTOR') === true
    && practica.id_gestor === contexto.usuario.id_usuario
    && practica.estado === 'EN_CURSO' && fechaTerminoCumplida(practica.fecha_termino, hoy);
}

/** Texto de estado de la verificación académica previa al cierre. */
export function mensajeAprobacionAcademica(consultando: boolean, estado: EstadoAcademico | null | undefined): string {
  if (consultando) return 'Consultando aprobación académica…';
  if (!estado) return 'Consulta la evaluación antes de cerrar.';
  return aprobacionVigente(estado)
    ? `Aprobación académica vigente de la versión ${estado.version}. El servidor verificará las demás condiciones de cierre.`
    : 'Sin aprobación académica vigente: no se puede cerrar la práctica.';
}

/** Mensaje para un error HTTP al consultar la evaluación vigente. */
export function mensajeErrorConsultaAcademica(status: number): string {
  return [401, 403, 404].includes(status)
    ? 'Sin acceso a la evaluación. Revisa tu sesión y asignación.'
    : 'No se pudo verificar la aprobación. Actualiza antes de cerrar.';
}
