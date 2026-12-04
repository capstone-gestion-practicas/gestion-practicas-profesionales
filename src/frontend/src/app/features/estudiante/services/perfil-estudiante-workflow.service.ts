import { Injectable, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Observable, catchError, defer, finalize, map, of, shareReplay, switchMap, tap, throwError
} from 'rxjs';

import { ContextoUsuarioResponse } from '../../../core/models/auth.models';
import { PerfilEstudianteCreate } from '../../../core/models/estudiante.models';
import { AuthService } from '../../../core/services/auth.service';
import { EstudianteService } from '../../../core/services/estudiante.service';
import { AuthStore } from '../../../core/store/auth.store';

interface CreacionPerfil {
  idUsuario: number;
  estado: 'sin-crear' | 'confirmada' | 'incierta';
  enCurso?: Observable<ContextoUsuarioResponse>;
}

/** Error local compatible con error.error.detail, que ya utiliza el modal. */
class RecuperacionPerfilError extends Error {
  readonly error: { detail: string };

  constructor(detail: string) {
    super(detail);
    this.error = { detail };
  }
}

/** Operación compartida de completar perfil y refrescar el contexto autenticado. */
@Injectable({ providedIn: 'root' })
export class PerfilEstudianteWorkflowService {
  private readonly estudianteService = inject(EstudianteService);
  private readonly authService = inject(AuthService);
  private readonly authStore = inject(AuthStore);
  private readonly creaciones = new Map<number, CreacionPerfil>();

  completar(datos: PerfilEstudianteCreate): Observable<ContextoUsuarioResponse> {
    return defer(() => {
      const contexto = this.authStore.contexto();
      if (!contexto) {
        return throwError(() => new RecuperacionPerfilError('Consulta tu sesión antes de completar el perfil.'));
      }
      const creacion: CreacionPerfil = this.creaciones.get(contexto.usuario.id_usuario) ?? {
        idUsuario: contexto.usuario.id_usuario,
        estado: contexto.perfil ? 'confirmada' : 'sin-crear'
      };
      this.creaciones.set(creacion.idUsuario, creacion);
      if (creacion.enCurso) return creacion.enCurso;
      if (contexto.perfil) creacion.estado = 'confirmada';

      const liberar = () => {
        if (creacion.enCurso === operacion) creacion.enCurso = undefined;
      };
      const operacion = defer(() => this.ejecutar(datos, creacion)).pipe(
        tap({ error: liberar, complete: liberar }),
        finalize(liberar),
        shareReplay({ bufferSize: 1, refCount: true })
      );
      creacion.enCurso = operacion;
      return operacion;
    });
  }

  private ejecutar(datos: PerfilEstudianteCreate, creacion: CreacionPerfil): Observable<ContextoUsuarioResponse> {
    if (creacion.estado !== 'sin-crear') return this.consultarContexto(creacion);

    // También conserva la incertidumbre si el consumidor cancela antes de recibir respuesta.
    creacion.estado = 'incierta';
    return this.estudianteService.completarPerfil(datos).pipe(
      catchError((error: unknown) => {
        if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500
            && error.status !== 408 && error.status !== 499) {
          creacion.estado = 'sin-crear';
          return throwError(() => error);
        }
        // Red, timeout, fallo del servidor o respuesta ilegible: consultar antes de decidir.
        return of(null);
      }),
      switchMap(respuesta => {
        if (respuesta !== null) creacion.estado = 'confirmada';
        return this.consultarContexto(creacion);
      })
    );
  }

  private consultarContexto(creacion: CreacionPerfil): Observable<ContextoUsuarioResponse> {
    return defer(() => {
      this.verificarUsuario(creacion);
      return this.authService.obtenerContexto();
    }).pipe(
      map(contexto => {
        this.verificarUsuario(creacion);
        if (contexto.usuario.id_usuario !== creacion.idUsuario) {
          throw new RecuperacionPerfilError('El contexto recibido no corresponde a tu cuenta. Consulta tu sesión.');
        }
        if (!contexto.perfil) {
          // Un GET sin perfil no prueba que un POST incierto haya terminado: podría seguir procesándose.
          throw new RecuperacionPerfilError(this.mensajeRecuperacion(creacion));
        }
        creacion.estado = 'confirmada';
        this.authStore.setContexto(contexto);
        return contexto;
      }),
      catchError((error: unknown) => throwError(() => error instanceof RecuperacionPerfilError
        ? error : new RecuperacionPerfilError(this.mensajeRecuperacion(creacion))))
    );
  }

  private verificarUsuario(creacion: CreacionPerfil): void {
    if (this.authStore.contexto()?.usuario.id_usuario !== creacion.idUsuario) {
      throw new RecuperacionPerfilError('La cuenta cambió durante la operación. Consulta tu sesión.');
    }
  }

  private mensajeRecuperacion(creacion: CreacionPerfil): string {
    return creacion.estado === 'confirmada'
      ? 'El perfil se guardó, pero no fue posible confirmar el contexto actualizado. Intenta nuevamente: solo se consultará el contexto.'
      : 'No se pudo confirmar si el perfil se guardó. Intenta nuevamente: solo se consultará el contexto para evitar un envío duplicado.';
  }
}
