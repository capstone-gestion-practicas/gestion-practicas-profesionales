import { numeroPagina, paginarLocal } from './paginacion-local';

describe('Paginación local de colecciones completas', () => {
  for (const cantidad of [10, 100, 500]) {
    it(`${cantidad}: recorre todos los registros una vez sin alterar la colección`, () => {
      const datos = Array.from({ length: cantidad }, (_, n) => n + 1);
      const vistos: number[] = [];
      const paginas = paginarLocal(datos, 1).paginas;
      for (let n = 1; n <= paginas; n++) {
        const pagina = paginarLocal(datos, n);
        expect(pagina.items.length).toBeLessThanOrEqual(25);
        expect(pagina.desde).toBe((n - 1) * 25 + 1);
        vistos.push(...pagina.items);
      }
      expect(vistos).toEqual(datos); expect(new Set(vistos).size).toBe(cantidad);
      expect(paginarLocal(datos, 999).pagina).toBe(paginas);
      expect(datos.length).toBe(cantidad);
    });
  }
  it('filtra antes de paginar y distingue vacío de página fuera de rango', () => {
    const datos = Array.from({ length: 500 }, (_, n) => n).filter(n => n % 10 === 0);
    expect(paginarLocal(datos, 2).items[0]).toBe(250);
    expect(paginarLocal([], 10)).toEqual({ items: [], pagina: 1, paginas: 1, total: 0, desde: 0, hasta: 0 });
  });
  it('rechaza páginas inseguras o no enteras en URL', () => {
    for (const valor of [null, '', '-1', '0', '2.5', '1e2', '9007199254740992', '/usuarios']) expect(numeroPagina(valor)).toBe(1);
    expect(numeroPagina('20')).toBe(20);
  });
});
