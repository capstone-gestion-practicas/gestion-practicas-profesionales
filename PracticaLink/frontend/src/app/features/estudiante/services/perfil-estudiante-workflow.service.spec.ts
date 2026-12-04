import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { ContextoUsuarioResponse } from '../../../core/models/auth.models';
import { PerfilEstudianteCreate } from '../../../core/models/estudiante.models';
import { AuthService } from '../../../core/services/auth.service';
import { EstudianteService } from '../../../core/services/estudiante.service';
import { AuthStore } from '../../../core/store/auth.store';
import { PerfilEstudianteWorkflowService } from './perfil-estudiante-workflow.service';

describe('PerfilEstudianteWorkflowService', () => {
  it('completa el perfil, refresca el contexto y actualiza AuthStore', (done) => {
    const estudiante = jasmine.createSpyObj<EstudianteService>('EstudianteService', ['completarPerfil']);
    const auth = jasmine.createSpyObj<AuthService>('AuthService', ['obtenerContexto']);
    const contexto: ContextoUsuarioResponse = {
      usuario: { id_usuario: 1, nombre: 'Ana', apellido: 'Prueba', correo: 'ana@example.test' },
      roles: ['ESTUDIANTE'],
      perfil: { id_estudiante: 8, rut: '12345678-5', carrera: 'Ingeniería', sede: 'Central' },
      practica_actual: null
    };
    estudiante.completarPerfil.and.returnValue(of({ id_estudiante: 8, mensaje: 'Completado' }));
    auth.obtenerContexto.and.returnValue(of(contexto));
    TestBed.configureTestingModule({ providers: [
      AuthStore,
      { provide: EstudianteService, useValue: estudiante },
      { provide: AuthService, useValue: auth }
    ] });
    const store = TestBed.inject(AuthStore);
    store.setContexto({ ...contexto, perfil: null });
    TestBed.inject(PerfilEstudianteWorkflowService).completar({
      rut: '12345678-5', carrera: 'Ingeniería', sede: 'Central', telefono: null, direccion: null
    }).subscribe({
      next: resultado => {
        expect(resultado).toEqual(contexto);
        expect(store.contexto()).toEqual(contexto);
        expect(estudiante.completarPerfil).toHaveBeenCalledTimes(1);
        expect(auth.obtenerContexto).toHaveBeenCalledTimes(1);
        done();
      },
      error: done.fail
    });
  });
});

describe('PerfilEstudianteWorkflowService · recuperación HTTP sin duplicar escrituras', () => {
  const urlPerfil = `${environment.apiUrl}/estudiantes/perfil`;
  const urlContexto = `${environment.apiUrl}/auth/context`;
  const datos: PerfilEstudianteCreate = {
    rut: '12345678-5', carrera: 'Ingeniería', sede: 'Central', telefono: null, direccion: null
  };
  const contexto: ContextoUsuarioResponse = {
    usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
    roles: ['ESTUDIANTE'],
    perfil: { id_estudiante: 8, rut: datos.rut, carrera: datos.carrera, sede: datos.sede },
    practica_actual: null
  };
  let workflow: PerfilEstudianteWorkflowService;
  let http: HttpTestingController;
  let store: AuthStore;
  let inicial: ContextoUsuarioResponse;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    workflow = TestBed.inject(PerfilEstudianteWorkflowService);
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(AuthStore);
    inicial = { ...contexto, perfil: null };
    store.setContexto(inicial);
  });

  afterEach(() => http.verify());

  function iniciar(payload = datos) {
    const resultados: ContextoUsuarioResponse[] = [];
    const errores: unknown[] = [];
    const subscription = workflow.completar(payload).subscribe({
      next: resultado => resultados.push(resultado),
      error: error => errores.push(error)
    });
    return { resultados, errores, subscription };
  }

  function confirmarPost(): void {
    const request = http.expectOne(urlPerfil);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(datos);
    request.flush({ id_estudiante: 8, mensaje: 'Perfil completado' }, {
      status: 201, statusText: 'Created'
    });
  }

  function consultar() {
    const request = http.expectOne(urlContexto);
    expect(request.request.method).toBe('GET');
    return request;
  }

  for (const status of [400, 401, 403, 409, 422, 429]) {
    it(`conserva el rechazo POST ${status} sin actualizar AuthStore ni reintentar automáticamente`, () => {
      const intento = iniciar();
      http.expectOne(urlPerfil).flush({ detail: 'Solicitud rechazada' }, {
        status, statusText: 'Rejected'
      });
      expect(intento.resultados).toEqual([]);
      expect(intento.errores.length).toBe(1);
      const error = intento.errores[0] as HttpErrorResponse;
      expect(error.status).toBe(status);
      expect(error.error.detail).toBe('Solicitud rechazada');
      expect(store.contexto()).toBe(inicial);
      http.expectNone(urlContexto);
      http.expectNone(urlPerfil);
    });
  }

  it('permite un nuevo POST explícito después de un rechazo de validación', () => {
    iniciar();
    http.expectOne(urlPerfil).flush({ detail: 'Dato inválido' }, {
      status: 422, statusText: 'Unprocessable Entity'
    });
    http.expectNone(urlPerfil);
    const corregidos = { ...datos, carrera: 'Carrera corregida' };
    const intento = iniciar(corregidos);
    const request = http.expectOne(urlPerfil);
    expect(request.request.body).toEqual(corregidos);
    request.flush({ id_estudiante: 8, mensaje: 'Perfil completado' });
    consultar().flush({ ...contexto, perfil: { ...contexto.perfil!, carrera: corregidos.carrera } });
    expect(intento.resultados.length).toBe(1);
    expect(intento.errores).toEqual([]);
  });

  it('conserva la creación confirmada si falla GET y recupera solo mediante GET', () => {
    const primerIntento = iniciar();
    confirmarPost();
    consultar().flush({ detail: 'Temporalmente no disponible' }, {
      status: 503, statusText: 'Service Unavailable'
    });
    expect(primerIntento.resultados).toEqual([]);
    expect(primerIntento.errores[0]).toEqual(jasmine.objectContaining({
      error: { detail: jasmine.stringMatching('El perfil se guardó') }
    }));
    expect(store.contexto()).toBe(inicial);
    const recuperacion = iniciar({ ...datos, sede: 'Otra sede escrita después del error' });
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(recuperacion.resultados).toEqual([contexto]);
    expect(recuperacion.errores).toEqual([]);
    expect(store.contexto()).toEqual(contexto);
    const otraLectura = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(otraLectura.resultados).toEqual([contexto]);
  });

  it('no repite POST aunque fallen varios intentos de recuperar el contexto confirmado', () => {
    iniciar(); confirmarPost();
    consultar().error(new ProgressEvent('error'));
    iniciar();
    http.expectNone(urlPerfil);
    consultar().flush({}, { status: 500, statusText: 'Server Error' });
    const ultimo = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(ultimo.resultados).toEqual([contexto]);
  });

  for (const status of [0, 408, 499, 500, 503]) {
    it(`reconcilia el POST incierto ${status} consultando el contexto sin otra escritura`, () => {
      const intento = iniciar();
      const request = http.expectOne(urlPerfil);
      if (status === 0) request.error(new ProgressEvent('error'));
      else request.flush({}, { status, statusText: 'Uncertain' });
      http.expectNone(urlPerfil);
      expect(store.contexto()).toBe(inicial);
      consultar().flush(contexto);
      expect(intento.resultados).toEqual([contexto]);
      expect(intento.errores).toEqual([]);
      expect(store.contexto()).toEqual(contexto);
    });
  }

  it('mantiene la incertidumbre si POST y GET fallan; el siguiente intento solo consulta', () => {
    const intento = iniciar();
    http.expectOne(urlPerfil).error(new ProgressEvent('error'));
    consultar().flush({}, { status: 503, statusText: 'Service Unavailable' });
    expect(intento.errores[0]).toEqual(jasmine.objectContaining({
      error: { detail: jasmine.stringMatching('No se pudo confirmar si el perfil se guardó') }
    }));
    expect(store.contexto()).toBe(inicial);
    const recuperacion = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(recuperacion.resultados).toEqual([contexto]);
  });

  it('un GET sin perfil no autoriza otro POST cuando la escritura puede seguir procesándose', () => {
    const intento = iniciar();
    http.expectOne(urlPerfil).error(new ProgressEvent('error'));
    consultar().flush(inicial);
    expect(intento.errores.length).toBe(1);
    expect(store.contexto()).toBe(inicial);
    const segundo = iniciar({ ...datos, carrera: 'Otro dato' });
    http.expectNone(urlPerfil);
    consultar().flush(inicial);
    expect(segundo.errores.length).toBe(1);
    const tercero = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(tercero.resultados).toEqual([contexto]);
  });

  it('no pierde la creación confirmada ante un contexto que aún no contiene el perfil', () => {
    const intento = iniciar(); confirmarPost(); consultar().flush(inicial);
    expect(intento.errores[0]).toEqual(jasmine.objectContaining({
      error: { detail: jasmine.stringMatching('El perfil se guardó') }
    }));
    const recuperacion = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(recuperacion.resultados).toEqual([contexto]);
  });

  it('comparte POST y GET entre llamadas concurrentes', () => {
    const primero = iniciar();
    const segundo = iniciar({ ...datos, sede: 'No debe generar otra escritura' });
    confirmarPost();
    consultar().flush(contexto);
    expect(primero.resultados).toEqual([contexto]);
    expect(segundo.resultados).toEqual([contexto]);
    http.expectNone(urlPerfil);
    http.expectNone(urlContexto);
  });

  it('reconcilia antes de escribir si se cancela la suscripción al POST', () => {
    const intento = iniciar();
    const request = http.expectOne(urlPerfil);
    intento.subscription.unsubscribe();
    expect(request.cancelled).toBeTrue();
    const recuperacion = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(recuperacion.resultados).toEqual([contexto]);
  });

  it('conserva la creación confirmada si se cancela únicamente la lectura', () => {
    const intento = iniciar(); confirmarPost();
    const request = consultar();
    intento.subscription.unsubscribe();
    expect(request.cancelled).toBeTrue();
    const recuperacion = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(recuperacion.resultados).toEqual([contexto]);
  });

  it('no escribe si AuthStore ya contiene un perfil', () => {
    store.setContexto(contexto);
    const intento = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(intento.resultados).toEqual([contexto]);
  });

  it('no modifica AuthStore con la respuesta tardía de otra cuenta', () => {
    const intento = iniciar(); confirmarPost();
    const request = consultar();
    const otraCuenta: ContextoUsuarioResponse = {
      ...inicial, usuario: { ...inicial.usuario, id_usuario: 2 }
    };
    store.setContexto(otraCuenta);
    request.flush(contexto);
    expect(intento.errores.length).toBe(1);
    expect(store.contexto()).toBe(otraCuenta);
    const otroIntento = iniciar();
    confirmarPost();
    consultar().flush({ ...contexto, usuario: otraCuenta.usuario });
    expect(otroIntento.resultados[0].usuario.id_usuario).toBe(2);
  });

  it('rechaza un contexto de otra identidad sin reemplazar el estado autenticado', () => {
    const intento = iniciar(); confirmarPost();
    consultar().flush({ ...contexto, usuario: { ...contexto.usuario, id_usuario: 2 } });
    expect(intento.errores.length).toBe(1);
    expect(store.contexto()).toBe(inicial);
    const recuperacion = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(recuperacion.resultados).toEqual([contexto]);
  });

  it('no refresca ni repone el contexto si la sesión se cerró durante el POST', () => {
    const intento = iniciar();
    store.limpiar();
    confirmarPost();
    http.expectNone(urlContexto);
    expect(store.contexto()).toBeNull();
    expect(intento.errores.length).toBe(1);
  });

  it('conserva la incertidumbre de una cuenta al cambiar de usuario y regresar', () => {
    iniciar();
    http.expectOne(urlPerfil).error(new ProgressEvent('error'));
    consultar().flush(inicial);
    const otraCuenta: ContextoUsuarioResponse = {
      ...inicial, usuario: { ...inicial.usuario, id_usuario: 2 }
    };
    store.setContexto(otraCuenta);
    const segundo = iniciar();
    http.expectOne(urlPerfil).flush({ id_estudiante: 9, mensaje: 'Perfil completado' });
    consultar().flush({ ...otraCuenta, perfil: { ...contexto.perfil!, id_estudiante: 9 } });
    expect(segundo.resultados[0].usuario.id_usuario).toBe(2);
    store.setContexto(inicial);
    const recuperacion = iniciar();
    http.expectNone(urlPerfil);
    consultar().flush(contexto);
    expect(recuperacion.resultados).toEqual([contexto]);
    expect(store.contexto()).toEqual(contexto);
  });
});
