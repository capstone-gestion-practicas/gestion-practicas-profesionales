import { Component, signal } from '@angular/core';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ModalController, provideIonicAngular } from '@ionic/angular';
import { routes } from '../../../../app.routes';
import { authGuard } from '../../../../core/guards/auth.guard';
import { roleGuard } from '../../../../core/guards/role.guard';
import { AuthStore } from '../../../../core/store/auth.store';
import { NotificacionService } from '../../../notificaciones/services/notificacion.service';
import { RegistrarPractica } from './registrar-practica';
import { salirRegistrarPracticaGuard } from './registrar-practica.guard';
import { CONTEXTO_INICIAL, CONTEXTO_REGISTRADO, REGISTRO, URL_CONTEXTO, URL_REGISTRO } from './registrar-practica.testing';

@Component({ standalone: true, template: '<h1>Destino de prueba</h1>' })
class DestinoPrueba {}

describe('Registrar práctica · Router real y HTTP simulado', () => {
  let http: HttpTestingController;
  let router: Router;
  let store: AuthStore;
  let harness: RouterTestingHarness;
  let confirmar: jasmine.Spy;
  let modal: jasmine.SpyObj<ModalController>;

  beforeEach(() => {
    sessionStorage.setItem('access_token', 'synthetic');
    confirmar = spyOn(window, 'confirm').and.returnValue(false);
    modal = jasmine.createSpyObj<ModalController>('Modal', ['create']);
    TestBed.configureTestingModule({ providers: [
      provideIonicAngular(), provideHttpClient(), provideHttpClientTesting(), provideLocationMocks(),
      provideRouter([routes.find(ruta => ruta.path === 'estudiante')!,
        { path: 'login', component: DestinoPrueba }, { path: 'home', component: DestinoPrueba },
        { path: 'docente/practicas', component: DestinoPrueba }]),
      { provide: ModalController, useValue: modal },
      { provide: NotificacionService, useValue: { noLeidas: signal(0), estadoRegistroPush: signal('inactivo') } }
    ] });
    http = TestBed.inject(HttpTestingController); store = TestBed.inject(AuthStore);
    store.setContexto(CONTEXTO_INICIAL); router = TestBed.inject(Router);
    // El harness no arranca la aplicación: habilitar el listener que instala el bootstrap real.
    router.setUpLocationChangeListener();
  });
  afterEach(() => {
    harness?.fixture.destroy(); http.verify(); sessionStorage.removeItem('access_token');
  });
  function pagina(): RegistrarPractica {
    return harness.fixture.debugElement.query(By.directive(RegistrarPractica)).componentInstance as RegistrarPractica;
  }
  async function esperar(): Promise<void> {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    harness.fixture.detectChanges(); await harness.fixture.whenStable();
  }
  function prepararRegistro(): void {
    pagina().formulario.controls.centroNombre.setValue('Centro sintético');
    pagina().siguiente(); pagina().siguiente(); pagina().enviarFormulario();
  }

  it('declara guards de autenticación, rol y salida, sin restringir cuentas multirrol', () => {
    const ruta = routes.find(ruta => ruta.path === 'estudiante')!.children!.find(ruta => ruta.path === 'registrar-practica')!;
    expect(ruta.canActivate).toEqual([authGuard, roleGuard]);
    expect(ruta.data?.['roles']).toEqual(['ESTUDIANTE']);
    expect(ruta.canDeactivate).toEqual([salirRegistrarPracticaGuard]);
  });

  for (const roles of [['ESTUDIANTE'], ['ESTUDIANTE', 'GESTOR'], ['ESTUDIANTE', 'ADMINISTRADOR'], ['ESTUDIANTE', 'DOCENTE']]) {
    it(`permite entrada directa con ${roles.join('+')} dentro del layout`, async () => {
      store.setContexto({ ...CONTEXTO_INICIAL, roles });
      harness = await RouterTestingHarness.create('/estudiante/registrar-practica');
      expect(pagina().paso).toBe(1); expect(router.url).toBe('/estudiante/registrar-practica');
      expect(harness.fixture.nativeElement.querySelectorAll('main').length).toBe(1);
      expect(harness.fixture.nativeElement.querySelector('app-student-layout')).not.toBeNull();
      http.expectNone(() => true);
    });
  }

  for (const roles of [['GESTOR'], ['ADMINISTRADOR'], ['DOCENTE']]) {
    it(`impide entrada al rol ${roles[0]} sin ESTUDIANTE`, async () => {
      store.setContexto({ ...CONTEXTO_INICIAL, roles });
      harness = await RouterTestingHarness.create('/estudiante/registrar-practica');
      expect(harness.fixture.debugElement.query(By.directive(RegistrarPractica))).toBeNull();
      expect(router.url).toBe(roles[0] === 'DOCENTE' ? '/docente/practicas' : '/home');
      http.expectNone(() => true);
    });
  }

  it('sin token redirige a login sin consultar ni registrar', async () => {
    sessionStorage.removeItem('access_token'); store.limpiar();
    harness = await RouterTestingHarness.create('/estudiante/registrar-practica');
    expect(router.url).toBe('/login'); http.expectNone(() => true);
  });

  for (const destino of ['inicio', 'mi-practica']) {
    it(`navega desde ${destino} mediante su acción y retorna sin abrir modal`, async () => {
      harness = await RouterTestingHarness.create(`/estudiante/${destino}`);
      const boton = Array.from(harness.fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
        .find(item => item.textContent?.includes('Registrar práctica'));
      expect(boton).toBeDefined(); boton!.click(); await esperar();
      expect(router.url).toBe(`/estudiante/registrar-practica?retorno=${destino}`);
      expect(pagina().paso).toBe(1); expect(modal.create).not.toHaveBeenCalled();
      pagina().cancelar(); await esperar();
      expect(router.url).toBe(`/estudiante/${destino}`); expect(confirmar).not.toHaveBeenCalled();
    });
  }

  for (const retorno of ['', '?retorno=perfil', '?retorno=https%3A%2F%2Fexample.invalid', '?retorno=%2Fhome', '?retorno=mi-practica']) {
    it(`limita el retorno en entrada directa ${retorno || '(sin parámetro)'}`, async () => {
      harness = await RouterTestingHarness.create('/estudiante/registrar-practica' + retorno);
      pagina().cancelar(); await esperar();
      expect(router.url).toBe(retorno === '?retorno=mi-practica' ? '/estudiante/mi-practica' : '/estudiante/inicio');
    });
  }

  it('sin perfil no muestra formulario ni habilita registrar', async () => {
    store.setContexto({ ...CONTEXTO_INICIAL, perfil: null });
    harness = await RouterTestingHarness.create('/estudiante/registrar-practica'); await esperar();
    expect(router.url).toBe('/estudiante/inicio');
    expect(harness.fixture.debugElement.query(By.directive(RegistrarPractica))).toBeNull();
    http.expectNone(URL_REGISTRO);
  });

  for (const nombre of ['REGISTRADA', 'FINALIZADA', 'RECHAZADA']) {
    it(`no habilita nuevo registro con práctica ${nombre}`, async () => {
      store.setContexto({ ...CONTEXTO_REGISTRADO, practica_actual: { ...CONTEXTO_REGISTRADO.practica_actual!,
        estado: { id_estado: 6, nombre, es_final: nombre !== 'REGISTRADA' } } });
      harness = await RouterTestingHarness.create('/estudiante/registrar-practica'); await esperar();
      expect(router.url).toBe('/estudiante/inicio'); http.expectNone(() => true);
      expect(harness.fixture.nativeElement.textContent).not.toContain('Paso 1 de 3');
    });
  }

  it('rechazar el descarte conserva datos, paso y URL; aceptarlo permite salir', async () => {
    harness = await RouterTestingHarness.create('/estudiante/registrar-practica?retorno=mi-practica');
    const actual = pagina(); actual.formulario.controls.centroNombre.setValue('Borrador sintético'); actual.siguiente();
    actual.cancelar(); await esperar();
    expect(router.url).toContain('/estudiante/registrar-practica'); expect(pagina()).toBe(actual);
    expect(actual.paso).toBe(2); expect(actual.formulario.controls.centroNombre.value).toBe('Borrador sintético');
    confirmar.and.returnValue(true); actual.cancelar(); await esperar();
    expect(router.url).toBe('/estudiante/mi-practica'); expect(confirmar).toHaveBeenCalledTimes(2);
  });

  it('Atrás respeta la confirmación de descarte', async () => {
    harness = await RouterTestingHarness.create('/estudiante/inicio');
    await harness.navigateByUrl('/estudiante/registrar-practica');
    pagina().formulario.controls.centroNombre.setValue('Borrador sintético');
    TestBed.inject(Location).back(); await esperar();
    expect(router.url).toBe('/estudiante/registrar-practica'); expect(confirmar).toHaveBeenCalled();
    expect(pagina().formulario.controls.centroNombre.value).toBe('Borrador sintético');
  });

  it('bloquea navegación durante POST y GET y libera tras un fallo de contexto', async () => {
    harness = await RouterTestingHarness.create('/estudiante/registrar-practica'); prepararRegistro();
    const post = http.expectOne(URL_REGISTRO);
    expect(await router.navigateByUrl('/estudiante/inicio')).toBeFalse();
    expect(confirmar).not.toHaveBeenCalled();
    post.flush(REGISTRO); const get = http.expectOne(URL_CONTEXTO);
    expect(await router.navigateByUrl('/estudiante/inicio')).toBeFalse();
    get.flush({}, { status: 503, statusText: 'Unavailable' });
    confirmar.and.returnValue(true);
    expect(await router.navigateByUrl('/estudiante/inicio')).toBeTrue();
    await router.navigateByUrl('/estudiante/registrar-practica');
    prepararRegistro(); http.expectNone(URL_REGISTRO);
    http.expectOne(URL_CONTEXTO).flush(CONTEXTO_INICIAL);
    expect(router.url).toBe('/estudiante/registrar-practica');
  });

  it('solo retorna con éxito tras confirmar el mismo ID, sin pedir descarte', async () => {
    harness = await RouterTestingHarness.create('/estudiante/registrar-practica?retorno=inicio'); prepararRegistro();
    http.expectOne(URL_REGISTRO).flush(REGISTRO); expect(router.url).toContain('registrar-practica');
    http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO); await esperar();
    expect(router.url).toBe('/estudiante/inicio'); expect(confirmar).not.toHaveBeenCalled();
    expect(store.contexto()).toEqual(CONTEXTO_REGISTRADO); expect(modal.create).not.toHaveBeenCalled();
  });

  it('el cambio de identidad cancela solicitudes, oculta el borrador y no bloquea salir', async () => {
    harness = await RouterTestingHarness.create('/estudiante/registrar-practica'); prepararRegistro();
    const post = http.expectOne(URL_REGISTRO);
    store.setContexto({ ...CONTEXTO_INICIAL, usuario: { ...CONTEXTO_INICIAL.usuario, id_usuario: 2 } });
    harness.fixture.detectChanges();
    expect(post.cancelled).toBeTrue();
    expect(harness.fixture.nativeElement.querySelector('form')).toBeNull();
    expect(await router.navigateByUrl('/estudiante/inicio')).toBeTrue();
    expect(confirmar).not.toHaveBeenCalled(); http.expectNone(URL_CONTEXTO);
  });
});
