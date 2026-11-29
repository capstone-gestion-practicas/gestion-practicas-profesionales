/** Presentación de una colección ya recibida; no sustituye paginación remota. */
export function numeroPagina(valor: string | null): number {
  const numero = Number(valor);
  return valor !== null && /^[1-9][0-9]*$/.test(valor) && Number.isSafeInteger(numero) ? numero : 1;
}

export function paginarLocal<T>(registros: readonly T[], solicitada: number) {
  const tamano = 25;
  const paginas = Math.max(1, Math.ceil(registros.length / tamano));
  const pagina = Math.min(Math.max(1, solicitada), paginas);
  const inicio = (pagina - 1) * tamano;
  return { items: registros.slice(inicio, inicio + tamano), pagina, paginas, total: registros.length,
    desde: registros.length ? inicio + 1 : 0, hasta: Math.min(inicio + tamano, registros.length) };
}
