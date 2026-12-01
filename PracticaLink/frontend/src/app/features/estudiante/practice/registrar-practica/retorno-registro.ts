export type RetornoRegistro = 'inicio' | 'mi-practica';

/** Solo destinos internos enumerados; nunca acepta una URL arbitraria. */
export function retornoRegistro(valor: string | null | undefined): RetornoRegistro {
  return valor === 'mi-practica' ? valor : 'inicio';
}
