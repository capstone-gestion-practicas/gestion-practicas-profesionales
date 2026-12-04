/** Contrato EAI: 1–200 escalares Unicode tras NFC; el transporte usa encodeURIComponent. */
export function errorNombreArchivoEai(nombre: string): string | null {
  const canonico = nombre.normalize('NFC');
  const longitud = Array.from(canonico).length;
  // /u distingue un par UTF-16 valido de un surrogate aislado.
  const peligroso = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069/\\]/u;
  return longitud < 1 || longitud > 200 || peligroso.test(canonico) || /[\ud800-\udfff]/u.test(canonico)
    ? 'Usa un nombre de hasta 200 caracteres, sin rutas ni caracteres de control.' : null;
}
