import { CARRERAS_ALAMEDA, CATALOGO_CARRERAS, esCarreraCatalogada } from './carreras';

describe('Catálogo local de carreras · Sede Alameda', () => {
  it('conserva fuente, fecha y las 13 opciones aprobadas por escuela', () => {
    expect(CATALOGO_CARRERAS.sede).toBe('Alameda');
    expect(CATALOGO_CARRERAS.fuente).toBe('https://www.duoc.cl/sedes/alameda/');
    expect(CATALOGO_CARRERAS.fechaRevision).toBe('2026-11-29');
    expect(CATALOGO_CARRERAS.escuelas.map(e => [e.nombre, e.carreras.length])).toEqual([
      ['Construcción', 6], ['Informática y Telecomunicaciones', 1], ['Administración y Negocios', 6]
    ]);
    expect(CARRERAS_ALAMEDA.map(c => c.nombre)).toEqual([
      'Técnico Modelador Proyectista', 'Conservación y Restauración del Patrimonio',
      'Ingeniería en Construcción', 'Ingeniería en Prevención de Riesgos', 'Técnico en Construcción',
      'Técnico Topógrafo Geomático', 'Ingeniería en Informática', 'Ingeniería en Marketing Digital',
      'Auditoría', 'Ingeniería en Gestión Logística', 'Ingeniería en Comercio Exterior',
      'Ingeniería en Administración Mención Gestión de Personas',
      'Ingeniería en Administración Mención Finanzas'
    ]);
  });

  it('es inmutable también en ejecución, sin nombres duplicados ni fuera de longitud', () => {
    expect(Object.isFrozen(CATALOGO_CARRERAS)).toBeTrue();
    expect(Object.isFrozen(CATALOGO_CARRERAS.escuelas)).toBeTrue();
    for (const escuela of CATALOGO_CARRERAS.escuelas) {
      expect(Object.isFrozen(escuela)).toBeTrue();
      expect(Object.isFrozen(escuela.carreras)).toBeTrue();
    }
    expect(Object.isFrozen(CARRERAS_ALAMEDA)).toBeTrue();
    expect(new Set(CARRERAS_ALAMEDA.map(c => c.nombre)).size).toBe(13);
    for (const carrera of CARRERAS_ALAMEDA) {
      expect(Object.isFrozen(carrera)).toBeTrue();
      expect(carrera.nombre.trim()).toBe(carrera.nombre);
      expect(Array.from(carrera.nombre).length).toBeGreaterThanOrEqual(2);
      expect(Array.from(carrera.nombre).length).toBeLessThanOrEqual(150);
      expect(esCarreraCatalogada(carrera.nombre)).toBeTrue();
    }
  });

  it('exige pertenencia exacta, sin aceptar variantes de búsqueda ni opciones inventadas', () => {
    for (const valor of ['', 'Ingeniería', 'Otra', 'ingenieria en informatica', ' Ingeniería en Informática ']) {
      expect(esCarreraCatalogada(valor)).withContext(valor).toBeFalse();
    }
  });
});
