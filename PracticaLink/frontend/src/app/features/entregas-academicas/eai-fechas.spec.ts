import { fechaLocalSantiago, instantesSantiago, offsetSantiago } from './eai-fechas';

describe('Fechas EAI en America/Santiago', () => {
  it('convierte invierno y verano sin usar la zona del navegador', () => {
    spyOn(Date.prototype, 'getTimezoneOffset').and.throwError('No usar zona local');
    expect(instantesSantiago('2026-07-10T10:30')).toEqual(['2026-07-10T14:30:00.000Z']);
    expect(instantesSantiago('2026-12-10T10:30')).toEqual(['2026-12-10T13:30:00.000Z']);
    expect(fechaLocalSantiago('2026-12-10T02:30:00Z')).toBe('2026-12-09T23:30:00');
  });
  it('rechaza horas inexistentes, fechas normalizadas y texto sin formato', () => {
    for (const v of ['2026-09-06T00:30', '2026-02-30T12:00', '', 'mañana', '2026-13-01T10:00']) {
      expect(instantesSantiago(v)).withContext(v).toEqual([]);
    }
  });
  it('ofrece ambos instantes con offset para la hora ambigua de otoño', () => {
    const values = instantesSantiago('2026-04-04T23:30');
    expect(values).toEqual(['2026-04-05T02:30:00.000Z', '2026-04-05T03:30:00.000Z']);
    expect(values.map(offsetSantiago)).toEqual(['UTC-03:00', 'UTC-04:00']);
  });
  it('conserva segundos al editar una programación', () => {
    const iso = '2026-07-10T14:30:42.000Z';
    expect(instantesSantiago(fechaLocalSantiago(iso))).toEqual([iso]);
  });
});
