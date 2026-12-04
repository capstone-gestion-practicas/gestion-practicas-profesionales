import { CanDeactivateFn } from '@angular/router';
import type { RegistrarPractica } from './registrar-practica';

export const salirRegistrarPracticaGuard: CanDeactivateFn<RegistrarPractica> = pagina => pagina.puedeSalir();
