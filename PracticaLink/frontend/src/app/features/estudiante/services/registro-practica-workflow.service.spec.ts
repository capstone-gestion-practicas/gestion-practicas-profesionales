import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { PracticaCreate } from '../../../core/models/practica.models';
import { AuthStore } from '../../../core/store/auth.store';
import {
  CONTEXTO_INICIAL, CONTEXTO_REGISTRADO, REGISTRO, URL_CONTEXTO, URL_REGISTRO
} from '../practice/registrar-practica/registrar-practica.testing';
import { RegistroPracticaWorkflowService } from './registro-practica-workflow.service';

// HTTP interceptado, sin backend ni base de datos real.
describe('RegistroPracticaWorkflowService', () => {
  let workflow: RegistroPracticaWorkflowService;
  let http: HttpTestingController;
  let store: AuthStore;
  const datos: PracticaCreate = {
    centro: { nombre: 'Centro sintético', rut_empresa: null, direccion: null,
      telefono: null, correo: null, contacto_nombre: null, contacto_cargo: null },
    fecha_inicio: null, fecha_termino: null, horas: null, horas_semanales: null,
    cargo_funcion: null, descripcion: null
  };
  const iniciar = () => {
    const next = jasmine.createSpy('next');
    const error = jasmine.createSpy('error');
    const subscription = workflow.registrar(datos).subscribe({ next, error });
    return { next, error, subscription };
  };
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    workflow = TestBed.inject(RegistroPracticaWorkflowService);
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(AuthStore);
    store.setContexto(CONTEXTO_INICIAL);
  });
  afterEach(() => http.verify());

  it('comparte el POST y GET entre consumidores concurrentes', () => {
    const a = iniciar(); const b = iniciar();
    const post = http.expectOne(URL_REGISTRO); expect(post.request.body).toEqual(datos);
    post.flush(REGISTRO);
    expect(a.next).not.toHaveBeenCalled(); expect(b.next).not.toHaveBeenCalled();
    http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(a.next).toHaveBeenCalledOnceWith(CONTEXTO_REGISTRADO);
    expect(b.next).toHaveBeenCalledOnceWith(CONTEXTO_REGISTRADO);
    expect(store.contexto()).toEqual(CONTEXTO_REGISTRADO);
  });

  for (const status of [401, 403, 409, 422]) {
    it(`un rechazo POST ${status} permite corregir y reenviar sin GET automático`, () => {
      const intento = iniciar();
      http.expectOne(URL_REGISTRO).flush({ detail: 'Rechazo sintético' }, { status, statusText: 'Rejected' });
      expect(intento.error).toHaveBeenCalled(); http.expectNone(URL_CONTEXTO);
      iniciar(); http.expectOne(URL_REGISTRO).flush(REGISTRO);
      http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    });
  }

  it('retiene el ID confirmado a través de varios fallos de GET y cambios de payload', () => {
    const intento = iniciar(); http.expectOne(URL_REGISTRO).flush(REGISTRO);
    http.expectOne(URL_CONTEXTO).flush({}, { status: 503, statusText: 'Unavailable' });
    expect(intento.error.calls.mostRecent().args[0].error.detail).toContain('#101 se registró');
    const error = jasmine.createSpy('error');
    workflow.registrar({ ...datos, descripcion: 'Borrador diferente' }).subscribe({ error });
    http.expectNone(URL_REGISTRO);
    http.expectOne(URL_CONTEXTO).flush(CONTEXTO_INICIAL);
    expect(error).toHaveBeenCalled();
    const recuperacion = iniciar(); http.expectNone(URL_REGISTRO);
    http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(recuperacion.next).toHaveBeenCalledOnceWith(CONTEXTO_REGISTRADO);
  });

  it('rechaza un contexto con otro ID de práctica aunque el POST esté confirmado', () => {
    const intento = iniciar(); http.expectOne(URL_REGISTRO).flush(REGISTRO);
    http.expectOne(URL_CONTEXTO).flush({ ...CONTEXTO_REGISTRADO,
      practica_actual: { ...CONTEXTO_REGISTRADO.practica_actual!, id_practica: 202 } });
    expect(intento.next).not.toHaveBeenCalled(); expect(intento.error).toHaveBeenCalled();
    expect(store.contexto()).toEqual(CONTEXTO_INICIAL);
  });

  for (const status of [0, 408, 499, 500, 503]) {
    for (const contexto of [CONTEXTO_INICIAL, CONTEXTO_REGISTRADO]) {
      it(`POST incierto ${status}: GET con práctica=${!!contexto.practica_actual} no prueba autoría ni permite otro POST`, () => {
        const intento = iniciar(); const post = http.expectOne(URL_REGISTRO);
        if (status === 0) post.error(new ProgressEvent('error'));
        else post.flush({}, { status, statusText: 'Uncertain' });
        http.expectOne(URL_CONTEXTO).flush(contexto);
        expect(intento.next).not.toHaveBeenCalled(); expect(intento.error).toHaveBeenCalled();
        expect(store.contexto()).toEqual(CONTEXTO_INICIAL);
        const reintento = iniciar(); http.expectNone(URL_REGISTRO);
        http.expectOne(URL_CONTEXTO).flush(contexto);
        expect(reintento.next).not.toHaveBeenCalled(); expect(reintento.error).toHaveBeenCalled();
      });
    }
  }

  it('conserva incertidumbre si también falla la lectura de recuperación', () => {
    const intento = iniciar(); http.expectOne(URL_REGISTRO).error(new ProgressEvent('error'));
    http.expectOne(URL_CONTEXTO).flush({}, { status: 503, statusText: 'Unavailable' });
    expect(intento.error).toHaveBeenCalled();
    const reintento = iniciar(); http.expectNone(URL_REGISTRO);
    http.expectOne(URL_CONTEXTO).flush(CONTEXTO_INICIAL);
    expect(reintento.next).not.toHaveBeenCalled(); expect(reintento.error).toHaveBeenCalled();
    expect(store.contexto()).toEqual(CONTEXTO_INICIAL);
  });

  it('cancelar el POST deja el siguiente intento limitado a GET', () => {
    const intento = iniciar(); const post = http.expectOne(URL_REGISTRO);
    intento.subscription.unsubscribe(); expect(post.cancelled).toBeTrue();
    const reintento = iniciar(); http.expectNone(URL_REGISTRO);
    http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(reintento.next).not.toHaveBeenCalled(); expect(reintento.error).toHaveBeenCalled();
  });

  it('cancelar GET tras POST confirmado permite recuperar exclusivamente ese ID', () => {
    const intento = iniciar(); http.expectOne(URL_REGISTRO).flush(REGISTRO);
    const get = http.expectOne(URL_CONTEXTO);
    intento.subscription.unsubscribe(); expect(get.cancelled).toBeTrue();
    const reintento = iniciar(); http.expectNone(URL_REGISTRO);
    http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(reintento.next).toHaveBeenCalledOnceWith(CONTEXTO_REGISTRADO);
  });

  it('desuscribir un consumidor no cancela la operación de otro', () => {
    const a = iniciar(); const b = iniciar(); const post = http.expectOne(URL_REGISTRO);
    a.subscription.unsubscribe(); expect(post.cancelled).toBeFalse();
    post.flush(REGISTRO); http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(a.next).not.toHaveBeenCalled(); expect(b.next).toHaveBeenCalled();
  });

  for (const momento of ['POST', 'GET']) {
    it(`ignora respuestas tras cambio de cuenta durante ${momento}, conservando evidencia para la cuenta original`, () => {
      const intento = iniciar(); const post = http.expectOne(URL_REGISTRO);
      if (momento === 'GET') post.flush(REGISTRO);
      const otraCuenta = { ...CONTEXTO_INICIAL, usuario: { ...CONTEXTO_INICIAL.usuario, id_usuario: 2 } };
      store.setContexto(otraCuenta);
      if (momento === 'POST') { post.flush(REGISTRO); http.expectNone(URL_CONTEXTO); }
      else http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
      expect(store.contexto()).toEqual(otraCuenta); expect(intento.next).not.toHaveBeenCalled();
      expect(intento.error).toHaveBeenCalled();
      store.setContexto(CONTEXTO_INICIAL);
      const recuperacion = iniciar(); http.expectNone(URL_REGISTRO);
      http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
      expect(recuperacion.next).toHaveBeenCalled();
    });
  }

  it('rechaza un contexto perteneciente a otra cuenta', () => {
    const intento = iniciar(); http.expectOne(URL_REGISTRO).flush(REGISTRO);
    http.expectOne(URL_CONTEXTO).flush({ ...CONTEXTO_REGISTRADO,
      usuario: { ...CONTEXTO_INICIAL.usuario, id_usuario: 2 } });
    expect(intento.next).not.toHaveBeenCalled(); expect(store.contexto()).toEqual(CONTEXTO_INICIAL);
  });

  it('no inicia escrituras sin sesión', () => {
    store.limpiar(); const intento = iniciar(); expect(intento.error).toHaveBeenCalled();
    http.expectNone(URL_REGISTRO); http.expectNone(URL_CONTEXTO);
  });

  it('no habilita registro para una práctica histórica', () => {
    store.setContexto({ ...CONTEXTO_REGISTRADO, practica_actual: {
      ...CONTEXTO_REGISTRADO.practica_actual!, estado: { id_estado: 6, nombre: 'FINALIZADA', es_final: true }
    } });
    const intento = iniciar(); expect(intento.error).toHaveBeenCalled(); http.expectNone(URL_REGISTRO);
  });
});
