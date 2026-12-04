export type RetornoPerfil = 'inicio' | 'mi-practica' | 'perfil';

/** Destinos internos enumerados; nunca interpreta una URL proporcionada por el usuario. */
export function retornoPerfil(valor: string | null | undefined): RetornoPerfil {
  return valor === 'mi-practica' || valor === 'perfil' ? valor : 'inicio';
}
