import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { NavigationEnd, Router, provideRouter } from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { RouterTestingHarness } from '@angular/router/testing';
import { ModalController, provideIonicAngular } from '@ionic/angular';
import { routes } from '../../../../app.routes';
import { environment } from '../../../../../environments/environment';
import { ContextoUsuarioResponse } from '../../../../core/models/auth.models';
import { AuthStore } from '../../../../core/store/auth.store';
import { NotificacionService } from '../../../notificaciones/services/notificacion.service';
import { CompletarPerfil } from './completar-perfil';

@Component({ standalone: true, template: '<h1>Destino de prueba</h1>' })
class DestinoPrueba {}

describe('Completar perfil · rutas reales, eventos y recuperación HTTP simulada', () => {
  let http: HttpTestingController;
  let router: Router;
  let store: AuthStore;
  let harness: RouterTestingHarness;
  let confirmar: jasmine.Spy;
  let modal: jasmine.SpyObj<ModalController>;
  const inicial: ContextoUsuarioResponse = {
    usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
    roles: ['ESTUDIANTE'], perfil: null, practica_actual: null
  };
  const completo: ContextoUsuarioResponse = { ...inicial,
    perfil: { id_estudiante: 8, rut: '90.000.001-4', carrera: 'Ingeniería', sede: 'Central' }
  };

  beforeEach(() => {
    sessionStorage.setItem('access_token', 'synthetic');
    confirmar = spyOn(window, 'confirm').and.returnValue(false);
    modal = jasmine.createSpyObj<ModalController>('ModalController', ['create']);
    TestBed.configureTestingModule({ providers: [
      provideIonicAngular(), provideHttpClient(), provideHttpClientTesting(), provideLocationMocks(),
      provideRouter([
        routes.find(ruta => ruta.path === 'estudiante')!,
        { path: 'login', component: DestinoPrueba },
        { path: 'home', component: DestinoPrueba },
        { path: 'docente/practicas', component: DestinoPrueba }
      ]),
      { provide: ModalController, useValue: modal },
      { provide: NotificacionService, useValue: { noLeidas: signal(0), estadoRegistroPush: signal('inactivo') } }
    ] });
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(AuthStore); store.setContexto(inicial);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    harness?.fixture.destroy();
    http.verify();
    sessionStorage.removeItem('access_token');
  });

  async function esperar(): Promise<void> {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    harness.fixture.detectChanges();
    await harness.fixture.whenStable();
  }

  function pagina(): CompletarPerfil {
    return harness.fixture.debugElement.query(By.directive(CompletarPerfil)).componentInstance as CompletarPerfil;
  }

  function rellenar(): void {
    pagina().formulario.patchValue({ rut: '90000001-4', telefono: '', direccion: '' });
    const input = harness.fixture.nativeElement.querySelector('#perfil-carrera') as HTMLInputElement;
    input.focus(); input.value = 'INFORMATICA'; input.dispatchEvent(new Event('input', { bubbles: true }));
    harness.fixture.detectChanges();
    (harness.fixture.nativeElement.querySelector('[role="option"]') as HTMLElement).click();
    harness.fixture.detectChanges();
  }

  for (const destino of ['inicio', 'mi-practica', 'perfil']) {
    it(`accede desde ${destino} y cancela al mismo contexto sin abrir un modal`, async () => {
      harness = await RouterTestingHarness.create(`/estudiante/${destino}`);
      const root = harness.fixture.nativeElement as HTMLElement;
      const acceso = destino === 'perfil'
        ? root.querySelector<HTMLAnchorElement>('.student-profile__completar')!
        : Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.trim() === 'Completar perfil')!;
      acceso.click(); await esperar();
      expect(router.url).toBe(`/estudiante/completar-perfil?retorno=${destino}`);
      expect(harness.fixture.nativeElement.querySelectorAll('main').length).toBe(1);
      expect(pagina()).toBeDefined(); expect(modal.create).not.toHaveBeenCalled();
      pagina().cancelar(); await esperar();
      expect(router.url).toBe(`/estudiante/${destino}`);
      expect(confirmar).not.toHaveBeenCalled();
    });
  }

  for (const roles of [['ESTUDIANTE'], ['ESTUDIANTE', 'GESTOR'], ['ESTUDIANTE', 'ADMINISTRADOR']]) {
    it(`permite la ruta protegida y conserva el contexto multirrol ${roles.join('+')}`, async () => {
      store.setContexto({ ...inicial, roles });
      harness = await RouterTestingHarness.create('/estudiante/completar-perfil');
      expect(router.url).toBe('/estudiante/completar-perfil');
      expect(pagina()).toBeDefined();
      expect(store.contexto()?.roles).toEqual(roles);
      expect(!!harness.fixture.nativeElement.querySelector('.student-layout__workspace-switch')).toBe(roles.length > 1);
    });
  }

  for (const rol of ['GESTOR', 'ADMINISTRADOR', 'DOCENTE']) {
    it(`rechaza entrada directa sin rol ESTUDIANTE: ${rol}`, async () => {
      store.setContexto({ ...inicial, roles: [rol] });
      harness = await RouterTestingHarness.create('/estudiante/completar-perfil');
      expect(router.url).toBe(rol === 'DOCENTE' ? '/docente/practicas' : '/home');
      expect(harness.fixture.debugElement.query(By.directive(CompletarPerfil))).toBeNull();
    });
  }

  it('exige sesión para la entrada directa', async () => {
    sessionStorage.removeItem('access_token'); store.limpiar();
    harness = await RouterTestingHarness.create('/estudiante/completar-perfil');
    expect(router.url).toBe('/login');
  });

  it('carga el contexto una vez al entrar con sesión y AuthStore vacío', async () => {
    store.limpiar();
    harness = await RouterTestingHarness.create();
    const navegacion = harness.navigateByUrl('/estudiante/completar-perfil');
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    const request = http.expectOne(`${environment.apiUrl}/auth/context`);
    expect(request.request.method).toBe('GET'); request.flush(inicial);
    await navegacion;
    expect(pagina()).toBeDefined();
    expect(store.contexto()).toEqual(inicial);
  });

  for (const retorno of [undefined, 'https://example.invalid', '//example.invalid', '../home', '/estudiante/perfil']) {
    it(`limita el retorno ${retorno ?? '(entrada directa)'} a Inicio`, async () => {
      const query = retorno ? `?retorno=${encodeURIComponent(retorno)}` : '';
      harness = await RouterTestingHarness.create('/estudiante/completar-perfil' + query);
      pagina().cancelar(); await esperar();
      expect(router.url).toBe('/estudiante/inicio');
    });
  }

  for (const retorno of ['inicio', 'mi-practica', 'perfil']) {
    it(`evita recrear un perfil existente y regresa a ${retorno}`, async () => {
      store.setContexto(completo);
      const llegada = firstValueFrom(router.events.pipe(filter(evento => evento instanceof NavigationEnd
        && evento.urlAfterRedirects === `/estudiante/${retorno}`)));
      harness = await RouterTestingHarness.create(`/estudiante/completar-perfil?retorno=${retorno}`);
      await llegada;
      await esperar();
      expect(router.url).toBe(`/estudiante/${retorno}`);
      expect(harness.fixture.debugElement.query(By.directive(CompletarPerfil))).toBeNull();
      expect(store.contexto()?.perfil?.carrera).toBe('Ingeniería'); // Histórico fuera del catálogo.
      if (retorno === 'perfil') expect(harness.fixture.nativeElement.textContent).toContain('Ingeniería');
      http.expectNone(`${environment.apiUrl}/estudiantes/perfil`);
    });
  }

  it('conserva datos al rechazar Cancelar, enlaces y Atrás; permite descartarlos explícitamente', async () => {
    harness = await RouterTestingHarness.create('/estudiante/inicio');
    await harness.navigateByUrl('/estudiante/completar-perfil?retorno=perfil');
    rellenar(); const original = pagina();
    pagina().cancelar(); await esperar();
    expect(router.url).toContain('/estudiante/completar-perfil');
    expect(pagina()).toBe(original);
    expect(pagina().formulario.controls.carrera.value).toBe('Ingeniería en Informática');
    await router.navigateByUrl('/estudiante/mi-practica');
    expect(router.url).toContain('/estudiante/completar-perfil');
    TestBed.inject(Location).back(); await esperar();
    expect(router.url).toContain('/estudiante/completar-perfil');
    expect(pagina()).toBe(original);
    confirmar.and.returnValue(true);
    pagina().cancelar(); await esperar();
    expect(router.url).toBe('/estudiante/perfil');
  });

  it('conserva búsqueda sin selección al cancelar o navegar hacia otra vista', async () => {
    harness = await RouterTestingHarness.create('/estudiante/completar-perfil?retorno=perfil');
    const input = harness.fixture.nativeElement.querySelector('#perfil-carrera') as HTMLInputElement;
    input.value = 'restauracion'; input.dispatchEvent(new Event('input', { bubbles: true }));
    harness.fixture.detectChanges();
    pagina().cancelar(); await esperar();
    expect(router.url).toContain('/estudiante/completar-perfil');
    expect(pagina().formulario.controls.busquedaCarrera.value).toBe('restauracion');
    expect(pagina().formulario.controls.carrera.value).toBe('');
    expect(confirmar).toHaveBeenCalled();
    await router.navigateByUrl('/estudiante/mi-practica');
    expect(router.url).toContain('/estudiante/completar-perfil');
    http.expectNone(`${environment.apiUrl}/estudiantes/perfil`);
  });

  it('recupera un POST confirmado con solo GET, actualiza AuthStore y habilita registrar práctica', async () => {
    harness = await RouterTestingHarness.create('/estudiante/completar-perfil?retorno=inicio');
    const creado: ContextoUsuarioResponse = { ...completo,
      perfil: { ...completo.perfil!, carrera: 'Ingeniería en Informática', sede: 'Alameda' }
    };
    rellenar(); pagina().guardar(); pagina().guardar();
    let request = http.expectOne(`${environment.apiUrl}/estudiantes/perfil`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ rut: '90.000.001-4', carrera: 'Ingeniería en Informática', sede: 'Alameda', telefono: null, direccion: null });
    await router.navigateByUrl('/estudiante/perfil');
    expect(router.url).toContain('/estudiante/completar-perfil');
    request.flush({ id_estudiante: 8, mensaje: 'Perfil completado' }, { status: 201, statusText: 'Created' });
    http.expectOne(`${environment.apiUrl}/auth/context`).flush({}, { status: 503, statusText: 'Unavailable' });
    await esperar();
    expect(pagina().error()).toContain('El perfil se guardó');
    expect(pagina().formulario.controls.carrera.value).toBe('Ingeniería en Informática');
    pagina().guardar();
    http.expectNone(`${environment.apiUrl}/estudiantes/perfil`);
    request = http.expectOne(`${environment.apiUrl}/auth/context`);
    const regreso = firstValueFrom(router.events.pipe(filter(evento => evento instanceof NavigationEnd
      && evento.urlAfterRedirects === '/estudiante/inicio')));
    expect(request.request.method).toBe('GET'); request.flush(creado);
    await regreso;
    await esperar();
    expect(router.url).toBe('/estudiante/inicio');
    expect(store.contexto()).toEqual(creado);
    expect(harness.fixture.nativeElement.textContent).toContain('Registrar práctica');
    expect(confirmar).not.toHaveBeenCalled();
    expect(modal.create).not.toHaveBeenCalled();
  });
});
