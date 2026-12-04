import { convertToParamMap } from '@angular/router';
import { contextoDetalleGestor, contextoRetornoGestor, filtrosRetornoPracticas, retornoGestor } from './retorno-practicas';

describe('Retorno acotado al listado de prácticas', () => {
  it('conserva únicamente RUT, estado y offset con origen explícito', () => {
    expect(filtrosRetornoPracticas(convertToParamMap({
      origen: 'practicas', rut: '12345678-5', estado: 'en_curso', offset: '100', destino: '/usuarios'
    }))).toEqual({ rut: '12345678-5', estado: 'EN_CURSO', offset: 100 });
  });

  it('sin origen o desde otra sección usa el regreso seguro sin filtros', () => {
    expect(filtrosRetornoPracticas(undefined)).toBeNull();
    expect(filtrosRetornoPracticas(convertToParamMap({ rut: '12345678-5' }))).toBeNull();
    expect(filtrosRetornoPracticas(convertToParamMap({ origen: 'gestion-estados', estado: 'APROBADA' }))).toBeNull();
  });

  for (const origen of ['https://example.invalid', '//example.invalid', '/usuarios', '/practicas',
    '../practicas', 'practicas/15', 'javascript:alert(1)']) {
    it(`rechaza el destino no permitido ${origen}`, () => {
      expect(filtrosRetornoPracticas(convertToParamMap({ origen }))).toBeNull();
    });
  }

  it('rechaza valores inválidos, duplicados y offsets inseguros o fuera de página', () => {
    for (const filtro of [
      { rut: '../usuarios' }, { estado: 'EN CURSO' }, { offset: '-50' }, { offset: '51' },
      { offset: '9007199254741000' }, { origen: ['practicas', 'usuarios'] },
      { rut: ['12345678-5', '10000013-K'] }, { offset: '' }
    ]) {
      expect(filtrosRetornoPracticas(convertToParamMap({ origen: 'practicas', ...filtro }))).toBeNull();
    }
  });
});

describe('Retorno contextual del Gestor', () => {
  it('conserva búsqueda y página locales solo en los orígenes que las admiten', () => {
    for (const origen of ['gestion-estados', 'seguimientos', 'incidencias']) {
      expect(retornoGestor(convertToParamMap({ origen, pagina: '20', q: 'Centro sintético', destino: '/usuarios' }))?.filtros)
        .toEqual({ pagina: 20, q: 'Centro sintético' });
    }
  });
  it('rechaza páginas locales ambiguas, inseguras o que aparentan ser URLs', () => {
    for (const pagina of ['0', '-1', '2.5', '/usuarios', '9007199254740992', ['1', '2']]) {
      expect(retornoGestor(convertToParamMap({ origen: 'seguimientos', pagina }))).toBeNull();
    }
  });
  it('enumera destinos y conserva solo los filtros propios', () => {
    for (const [origen, filtros, ruta] of [
      ['practicas', { rut: '12345678-5', estado: 'EN_CURSO', offset: '100' }, '/practicas'],
      ['gestion-estados', { q: 'Centro sintético', estado: 'APROBADA' }, '/gestion-estados'],
      ['seguimientos', {}, '/seguimientos'],
      ['incidencias', { pendientes: '0' }, '/incidencias'],
      ['notificaciones', { filtro_notificaciones: 'no_leidas' }, '/notificaciones']
    ] as const) {
      const params = convertToParamMap({ origen, ...filtros, destino: '//example.invalid', vista: 'incidencias' });
      expect(retornoGestor(params)?.ruta).toBe(ruta);
      expect(contextoRetornoGestor(params)['destino']).toBeUndefined();
      expect(contextoRetornoGestor(params)['vista']).toBeUndefined();
    }
    expect(retornoGestor(convertToParamMap({ origen: 'gestion-estados', q: '  salud / centro  ', estado: 'en_curso' }))?.filtros)
      .toEqual({ q: '  salud / centro  ', estado: 'EN_CURSO' });
  });

  it('rechaza destinos arbitrarios, filtros inválidos y parámetros duplicados', () => {
    for (const params of [
      { origen: '//example.invalid' }, { origen: '/usuarios' }, { origen: 'javascript:alert(1)' },
      { origen: '__proto__' }, { origen: 'notificaciones', filtro_notificaciones: '/usuarios' },
      { origen: 'notificaciones', filtro_notificaciones: ['todas', 'no_leidas'] }, { origen: ['incidencias', 'practicas'] },
      { origen: 'gestion-estados', estado: 'EN CURSO' }, { origen: 'gestion-estados', q: ['a', 'b'] },
      { origen: 'incidencias', pendientes: 'false' }, { origen: 'incidencias', pendientes: ['0', '1'] },
      { origen: 'practicas', offset: '9007199254741000' }
    ]) {
      expect(retornoGestor(convertToParamMap(params))).toBeNull();
    }
  });

  it('transporta pestaña y páginas del detalle sin convertirlas en filtros del listado', () => {
    const params = convertToParamMap({ origen: 'incidencias', pendientes: '0', vista: 'incidencias',
      offset_seguimientos: '50', offset_incidencias: '100', offset_antecedentes: '150', url: '/usuarios' });
    expect(contextoDetalleGestor(params)).toEqual({ origen: 'incidencias', pendientes: '0', vista: 'incidencias',
      offset_seguimientos: 50, offset_incidencias: 100, offset_antecedentes: 150 });
    expect(retornoGestor(params)?.filtros).toEqual({ pendientes: '0' });
    for (const offset of ['-50', '1', '9007199254741000', '', '1e2']) {
      expect(contextoDetalleGestor(convertToParamMap({ vista: '/usuarios', offset_incidencias: offset }))).toEqual({});
    }
    expect(contextoDetalleGestor(convertToParamMap({ vista: ['incidencias', 'antecedentes'], offset_incidencias: ['50', '100'] }))).toEqual({});
  });
});
