export interface CarreraCatalogo {
  readonly nombre: string;
  readonly escuela: string;
}

/** Oferta publicada de Alameda. Actualizar con revisión funcional de la fuente; no usar fixtures. */
export const CATALOGO_CARRERAS = Object.freeze({
  sede: 'Alameda',
  fuente: 'https://www.duoc.cl/sedes/alameda/',
  fechaRevision: '2026-11-29',
  escuelas: Object.freeze([
    Object.freeze({
      nombre: 'Construcción',
      carreras: Object.freeze([
        'Técnico Modelador Proyectista',
        'Conservación y Restauración del Patrimonio',
        'Ingeniería en Construcción',
        'Ingeniería en Prevención de Riesgos',
        'Técnico en Construcción',
        'Técnico Topógrafo Geomático'
      ])
    }),
    Object.freeze({
      nombre: 'Informática y Telecomunicaciones',
      carreras: Object.freeze(['Ingeniería en Informática'])
    }),
    Object.freeze({
      nombre: 'Administración y Negocios',
      carreras: Object.freeze([
        'Ingeniería en Marketing Digital',
        'Auditoría',
        'Ingeniería en Gestión Logística',
        'Ingeniería en Comercio Exterior',
        'Ingeniería en Administración Mención Gestión de Personas',
        'Ingeniería en Administración Mención Finanzas'
      ])
    })
  ])
});

export const CARRERAS_ALAMEDA: readonly CarreraCatalogo[] = Object.freeze(
  CATALOGO_CARRERAS.escuelas.flatMap(escuela => escuela.carreras.map(nombre => Object.freeze({
    nombre, escuela: escuela.nombre
  })))
);

const nombres = new Set(CARRERAS_ALAMEDA.map(carrera => carrera.nombre));

export function esCarreraCatalogada(valor: string): boolean {
  return nombres.has(valor);
}
