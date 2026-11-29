import { ParamMap, Params } from '@angular/router';

/**
 * Origen acotado del listado: nunca se interpreta como URL ni como destino de redirección.
 * El destino siempre es /practicas y solo se recuperan sus tres parámetros conocidos.
 * Sin almacenamiento adicional: el patrón es el mismo del retorno de RevisionDetalle.
 */
export function filtrosRetornoPracticas(parametros: ParamMap | undefined): Params | null {
  if (parametros?.get('origen') !== 'practicas') return null;
  const filtros: Params = {};
  for (const clave of ['origen', 'rut', 'estado', 'offset']) {
    if (parametros.getAll(clave).length > 1) return null;
  }
  const rut = parametros.get('rut');
  const estado = parametros.get('estado');
  const offset = parametros.get('offset');
  if (rut !== null) {
    if (!/^[0-9]{7,8}-[0-9Kk]$/.test(rut)) return null;
    filtros['rut'] = rut;
  }
  if (estado !== null) {
    if (!/^[A-Za-z_]{1,50}$/.test(estado)) return null;
    filtros['estado'] = estado.toUpperCase();
  }
  if (offset !== null) {
    const valor = Number(offset);
    if (!/^\d+$/.test(offset) || !Number.isSafeInteger(valor) || valor % 50 !== 0) return null;
    filtros['offset'] = valor;
  }
  return filtros;
}

export const FILTROS_RETORNO_NOTIFICACIONES = ['todas', 'no_leidas', 'solicitudes', 'estados', 'seguimientos', 'incidencias', 'general'] as const;
export type FiltroRetornoNotificaciones = typeof FILTROS_RETORNO_NOTIFICACIONES[number];
export function filtroRetornoNotificaciones(valor: string | null): FiltroRetornoNotificaciones {
  return FILTROS_RETORNO_NOTIFICACIONES.find(filtro => filtro === valor) ?? 'todas';
}

export type OrigenRetornoGestor = 'practicas' | 'gestion-estados' | 'seguimientos' | 'incidencias' | 'notificaciones';

export interface RetornoGestor {
  origen: OrigenRetornoGestor;
  ruta: '/practicas' | '/gestion-estados' | '/seguimientos' | '/incidencias' | '/notificaciones';
  etiqueta: string;
  filtros: Params;
}

/** Solo presentación: destinos fijos y filtros propios de cada listado. Nunca una URL del cliente. */
export function retornoGestor(parametros: ParamMap | undefined): RetornoGestor | null {
  if (!parametros || parametros.getAll('origen').length !== 1) return null;
  const origen = parametros.get('origen');
  const locales: Params = {};
  if (['gestion-estados', 'seguimientos', 'incidencias'].includes(origen ?? '')) {
    if (['pagina', 'q'].some(clave => parametros.getAll(clave).length > 1)) return null;
    const pagina = parametros.get('pagina');
    if (pagina !== null) {
      if (!/^[1-9][0-9]*$/.test(pagina) || !Number.isSafeInteger(Number(pagina))) return null;
      locales['pagina'] = Number(pagina);
    }
    const q = parametros.get('q');
    if (q !== null) locales['q'] = q;
  }
  switch (origen) {
    case 'practicas': {
      const filtros = filtrosRetornoPracticas(parametros);
      return filtros === null ? null : { origen, ruta: '/practicas', etiqueta: 'prácticas', filtros };
    }
    case 'gestion-estados': {
      if (['q', 'estado'].some(clave => parametros.getAll(clave).length > 1)) return null;
      const filtros: Params = locales['pagina'] ? { pagina: locales['pagina'] } : {};
      const estado = parametros.get('estado');
      if (estado !== null) {
        if (!/^[A-Za-z_]{1,50}$/.test(estado)) return null;
        filtros['estado'] = estado.toUpperCase();
      }
      const q = parametros.get('q');
      if (q !== null) filtros['q'] = q;
      return { origen, ruta: '/gestion-estados', etiqueta: 'estados', filtros };
    }
    case 'seguimientos':
      return { origen, ruta: '/seguimientos', etiqueta: 'seguimientos', filtros: locales };
    case 'notificaciones': {
      if (parametros.getAll('filtro_notificaciones').length > 1) return null;
      const filtro = parametros.get('filtro_notificaciones');
      if (filtro !== null && !FILTROS_RETORNO_NOTIFICACIONES.some(valor => valor === filtro)) return null;
      return { origen, ruta: '/notificaciones', etiqueta: 'notificaciones',
        filtros: filtro === null ? {} : { filtro_notificaciones: filtro } };
    }
    case 'incidencias': {
      if (parametros.getAll('pendientes').length > 1) return null;
      const pendientes = parametros.get('pendientes');
      if (pendientes !== null && pendientes !== '0' && pendientes !== '1') return null;
      return { origen, ruta: '/incidencias', etiqueta: 'incidencias',
        filtros: { ...locales, ...(pendientes === null ? {} : { pendientes }) } };
    }
    default:
      return null;
  }
}

/** Transporta exclusivamente el contexto validado del listado. */
export function contextoRetornoGestor(parametros: ParamMap | undefined): Params {
  const retorno = retornoGestor(parametros);
  return retorno ? { origen: retorno.origen, ...retorno.filtros } : {};
}

/** Paginación y pestaña del detalle: no se trasladan como parámetros de los listados. */
export function contextoDetalleGestor(parametros: ParamMap | undefined): Params {
  const contexto = contextoRetornoGestor(parametros);
  if (!parametros) return contexto;
  const vista = parametros.get('vista');
  if (parametros.getAll('vista').length === 1 && ['seguimientos', 'incidencias', 'antecedentes'].includes(vista ?? '')) {
    contexto['vista'] = vista;
  }
  for (const clave of ['offset_seguimientos', 'offset_incidencias', 'offset_antecedentes']) {
    const texto = parametros.get(clave);
    if (parametros.getAll(clave).length !== 1 || texto === null || !/^\d+$/.test(texto)) continue;
    const valor = Number(texto);
    if (Number.isSafeInteger(valor) && valor >= 0 && valor % 50 === 0) contexto[clave] = valor;
  }
  const incidencia = parametros.get('incidencia');
  if (parametros.getAll('incidencia').length === 1 && incidencia !== null
      && /^[1-9][0-9]*$/.test(incidencia) && Number.isSafeInteger(Number(incidencia))) {
    contexto['incidencia'] = Number(incidencia);
  }
  return contexto;
}
