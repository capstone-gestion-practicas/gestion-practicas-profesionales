import { inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap } from '@angular/router';
import { Observable, distinctUntilChanged, map, of } from 'rxjs';
import { Notificacion } from '../notificaciones/models/notificacion.models';

export interface ReferenciaAvisoEai { actividad: number; evento: number; }
export function esAvisoEai(tipo: string): boolean {
  return ['ENTREGA_ACADEMICA_PUBLICADA', 'ENTREGA_ACADEMICA_ENTREGADA', 'ENTREGA_ACADEMICA_REVISADA'].includes(tipo);
}
const idValido = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
export function referenciaAvisoEai(n: Notificacion): ReferenciaAvisoEai | null {
  return esAvisoEai(n.tipo) && idValido(n.id_practica) && idValido(n.id_actividad_academica) && idValido(n.id_evento_academico)
    ? { actividad: n.id_actividad_academica, evento: n.id_evento_academico } : null;
}
export function referenciaEaiQuery(params: ParamMap): ReferenciaAvisoEai | null {
  const claves = ['actividad_academica', 'evento_academico'];
  const valores = claves.map(k => params.getAll(k));
  if (valores.some(v => v.length !== 1 || !/^[1-9][0-9]*$/.test(v[0]))) return null;
  const [actividad, evento] = valores.map(v => Number(v[0]));
  return idValido(actividad) && idValido(evento) ? { actividad, evento } : null;
}
/** Solo referencias enumeradas. La consulta de detalle revalida la relacion y permisos vigentes. */
export function contextoAvisoEai() {
  const route = inject(ActivatedRoute, { optional: true });
  const params: Observable<ParamMap | null> = route?.queryParamMap ?? of(null);
  return toSignal(params.pipe(
    map(p => p ? referenciaEaiQuery(p) : null),
    distinctUntilChanged((a, b) => a?.actividad === b?.actividad && a?.evento === b?.evento)
  ), { initialValue: null });
}
