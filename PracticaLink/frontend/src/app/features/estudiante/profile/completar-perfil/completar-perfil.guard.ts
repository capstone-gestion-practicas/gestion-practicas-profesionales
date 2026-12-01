import { CanDeactivateFn } from '@angular/router';
import type { CompletarPerfil } from './completar-perfil';

export const salirCompletarPerfilGuard: CanDeactivateFn<CompletarPerfil> = pagina => pagina.puedeSalir();
