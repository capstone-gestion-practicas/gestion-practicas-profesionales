import { errorNombreArchivoEai } from './eai-nombre-archivo';

describe('Nombre canónico Unicode EAI', () => {
  for (const caracter of ['a', 'á', '界', '😀', 'a\u0301']) {
    it(`cuenta escalares NFC y no bytes ni unidades UTF-16: ${caracter}`, () => {
      const nombre = caracter.repeat(196) + '.pdf';
      expect(errorNombreArchivoEai(nombre)).toBeNull();
      expect(errorNombreArchivoEai(caracter + nombre)).not.toBeNull();
    });
  }
  it('acepta Unicode y porcentajes literales, sin interpretar escapes como rutas', () => {
    for (const nombre of ['á'.repeat(40) + '.pdf', '实践报告.docx', '👩\u200d💻.pdf', 'literal%2F%0A+100%.pdf']) {
      expect(errorNombreArchivoEai(nombre)).toBeNull();
    }
  });
  for (const nombre of ['', '../a.pdf', 'C:\\x.pdf', 'x\x00.pdf', 'x\r\n.pdf', 'x\x85.pdf',
    'x\u2028.pdf', 'x\u202e.pdf', 'x\u2066.pdf', 'x\ud800.pdf', 'x\udfff.pdf']) {
    it(`rechaza rutas, controles y surrogates aislados: ${JSON.stringify(nombre)}`, () => {
      expect(errorNombreArchivoEai(nombre)).not.toBeNull();
    });
  }
});
