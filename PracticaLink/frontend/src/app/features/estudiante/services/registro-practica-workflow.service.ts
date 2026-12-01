import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  Observable, catchError, defer, finalize, map, of, shareReplay, switchMap, tap, throwError
} from 'rxjs';
import { ContextoUsuarioResponse } from '../../../core/models/auth.models';
import { PracticaCreate } from '../../../core/models/practica.models';
import { AuthService } from '../../../core/services/auth.service';
import { PracticaService } from '../../../core/services/practica.service';
import { AuthStore } from '../../../core/store/auth.store';

interface RegistroPractica {
  idUsuario: number;
  estado: 'sin-registrar' | 'confirmada' | 'incierta';
  idPractica?: number;
  enCurso?: Observable<ContextoUsuarioResponse>;
}

class RecuperacionRegistroError extends Error {
  readonly error: { detail: string };
  constructor(detail: string) {
    super(detail);
    this.error = { detail };
  }
}

/** Conserva la evidencia del POST por cuenta, incluso si se cierra el consumidor. */
@Injectable({ providedIn: 'root' })
export class RegistroPracticaWorkflowService {
  private readonly practicaService = inject(PracticaService);
  private readonly authService = inject(AuthService);
  private readonly authStore = inject(AuthStore);
  private readonly registros = new Map<number, RegistroPractica>();

  registrar(datos: PracticaCreate): Observable<ContextoUsuarioResponse> {
    return defer(() => {
      const contexto = this.authStore.contexto();
      if (!contexto) return throwError(() => new RecuperacionRegistroError('Consulta tu sesión antes de registrar.'));
      const registro = this.registros.get(contexto.usuario.id_usuario) ?? {
        idUsuario: contexto.usuario.id_usuario, estado: 'sin-registrar'
      };
      this.registros.set(registro.idUsuario, registro);
      if (registro.enCurso) return registro.enCurso;
      // No habilitar un nuevo registro por la condición final de una práctica histórica.
      if (registro.estado === 'sin-registrar' && contexto.practica_actual) {
        return throwError(() => new RecuperacionRegistroError('Tu cuenta ya tiene una práctica registrada.'));
      }
      const liberar = () => {
        if (registro.enCurso === operacion) registro.enCurso = undefined;
      };
      const operacion = defer(() => this.ejecutar(datos, registro)).pipe(
        tap({ complete: liberar, error: liberar }),
        finalize(liberar),
        shareReplay({ bufferSize: 1, refCount: true })
      );
      registro.enCurso = operacion;
      return operacion;
    });
  }

  private ejecutar(datos: PracticaCreate, registro: RegistroPractica): Observable<ContextoUsuarioResponse> {
    if (registro.estado !== 'sin-registrar') return this.consultarContexto(registro);
    // Cancelar HTTP no demuestra que el servidor haya cancelado la escritura.
    registro.estado = 'incierta';
    return this.practicaService.registrar(datos).pipe(
      catchError((error: unknown) => {
        if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500
            && error.status !== 408 && error.status !== 499) {
          registro.estado = 'sin-registrar';
          return throwError(() => error);
        }
        return of(null);
      }),
      switchMap(respuesta => {
        if (respuesta && Number.isSafeInteger(respuesta.id_practica) && respuesta.id_practica > 0) {
          registro.estado = 'confirmada';
          registro.idPractica = respuesta.id_practica;
        }
        return this.consultarContexto(registro);
      })
    );
  }

  private consultarContexto(registro: RegistroPractica): Observable<ContextoUsuarioResponse> {
    return defer(() => {
      this.verificarUsuario(registro);
      return this.authService.obtenerContexto();
    }).pipe(
      map(contexto => {
        this.verificarUsuario(registro);
        if (contexto.usuario.id_usuario !== registro.idUsuario) {
          throw new RecuperacionRegistroError('El contexto recibido no corresponde a tu cuenta. Consulta tu sesión.');
        }
        // Encontrar una práctica tras un POST incierto no prueba que sea la de este intento.
        if (registro.estado !== 'confirmada' || contexto.practica_actual?.id_practica !== registro.idPractica) {
          throw new RecuperacionRegistroError(this.mensajeRecuperacion(registro));
        }
        this.authStore.setContexto(contexto);
        return contexto;
      }),
      catchError((error: unknown) => throwError(() => error instanceof RecuperacionRegistroError
        ? error : new RecuperacionRegistroError(this.mensajeRecuperacion(registro))))
    );
  }

  private verificarUsuario(registro: RegistroPractica): void {
    if (this.authStore.contexto()?.usuario.id_usuario !== registro.idUsuario) {
      throw new RecuperacionRegistroError('La cuenta cambió durante la operación. Consulta tu sesión.');
    }
  }

  private mensajeRecuperacion(registro: RegistroPractica): string {
    return registro.estado === 'confirmada'
      ? `La práctica #${registro.idPractica} se registró, pero su contexto está pendiente de confirmación. Intenta nuevamente: solo se consultará el contexto.`
      : 'No se pudo confirmar el registro. Solo se consultará el contexto al reintentar; no se enviará otra práctica. Si aparece una práctica, verifica su origen antes de continuar.';
  }
}
