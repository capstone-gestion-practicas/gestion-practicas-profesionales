import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideIonicAngular } from '@ionic/angular';
import { of } from 'rxjs';
import { AuthStore } from '../../../../core/store/auth.store';
import { PracticaService } from '../../../../core/services/practica.service';
import { RecordatoriosEstudiantes } from '../../../gestor/recordatorios/recordatorios-estudiantes';
import { NotificacionService } from '../../services/notificacion.service';
import { EnvioNotificaciones } from './envio-notificaciones';

// Router Angular real, historial simulado y APIs sustituidas: no se emiten comunicaciones.
describe('Avisos Gestor · URL, historial y paneles sincronizados', () => {
  let harness: RouterTestingHarness;
  let router: Router;
  let location: Location;
  let avisos: jasmine.SpyObj<NotificacionService>;
  let practicas: jasmine.SpyObj<PracticaService>;
  let externo: HTMLButtonElement | undefined;
  const base = '/envio-notificaciones?origen=prueba&valor=uno&valor=dos';
  const root = () => harness.routeNativeElement!;
  const tab = (nombre: 'nuevo' | 'recordatorios') => root().querySelector<HTMLButtonElement>(`#aviso-tab-${nombre}`)!;
  const hijo = () => harness.routeDebugElement!.query(By.directive(RecordatoriosEstudiantes)).componentInstance as RecordatoriosEstudiantes;

  async function esperar(): Promise<void> {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    await harness.fixture.whenStable(); harness.fixture.detectChanges();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  }
  async function abrir(url = base): Promise<EnvioNotificaciones> {
    const componente = await harness.navigateByUrl(url, EnvioNotificaciones);
    root().style.cssText = 'display:block;height:800px';
    await esperar(); return componente;
  }
  async function pulsar(nombre: 'nuevo' | 'recordatorios'): Promise<void> {
    tab(nombre).focus(); tab(nombre).click(); await esperar();
  }
  function activa(nombre: 'nuevo' | 'recordatorios'): void {
    expect((harness.routeDebugElement!.componentInstance as EnvioNotificaciones).pestanaAvisos).toBe(nombre);
    expect(tab(nombre).getAttribute('aria-selected')).toBe('true');
    expect(tab(nombre).tabIndex).toBe(0);
    expect(root().querySelectorAll('[role="tab"][tabindex="0"]').length).toBe(1);
    const id = tab(nombre).getAttribute('aria-controls')!;
    expect(root().querySelector<HTMLElement>('#' + id)!.hidden).toBeFalse();
    expect(root().querySelector<HTMLElement>('#' + id)!.getAttribute('aria-labelledby')).toBe(tab(nombre).id);
    expect(tab(nombre === 'nuevo' ? 'recordatorios' : 'nuevo').getAttribute('aria-selected')).toBe('false');
  }

  beforeEach(async () => {
    avisos = jasmine.createSpyObj<NotificacionService>('NotificacionService', ['listarDestinatariosPush', 'enviarMensajePersonalizado', 'enviarBroadcastPersonalizado']);
    avisos.listarDestinatariosPush.and.returnValue(of([{ id_usuario: 9, nombre: 'Estudiante sintético' }]));
    practicas = jasmine.createSpyObj<PracticaService>('PracticaService', ['listarEstudiantesSinPractica', 'enviarRecordatorioEstudiante']);
    practicas.listarEstudiantesSinPractica.and.returnValue(of([
      { id_usuario: 9, nombre: 'Estudiante', apellido: 'Sintético', tiene_perfil: true, tiene_practica: false, recordatorio_enviado_hoy: false }
    ]));
    TestBed.configureTestingModule({ providers: [
      provideRouter([{ path: 'envio-notificaciones', component: EnvioNotificaciones }]),
      provideLocationMocks(), provideIonicAngular(), provideHttpClient(), provideHttpClientTesting(),
      { provide: NotificacionService, useValue: avisos }, { provide: PracticaService, useValue: practicas }
    ] });
    TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
      roles: ['GESTOR'], perfil: null, practica_actual: null });
    router = TestBed.inject(Router); location = TestBed.inject(Location);
    router.setUpLocationChangeListener(); harness = await RouterTestingHarness.create();
    harness.fixture.nativeElement.classList.add('gestor-ui');
    harness.fixture.nativeElement.style.cssText = 'display:block;height:800px';
  });
  afterEach(async () => {
    expect(avisos.enviarMensajePersonalizado).not.toHaveBeenCalled();
    expect(avisos.enviarBroadcastPersonalizado).not.toHaveBeenCalled();
    expect(practicas.enviarRecordatorioEstudiante).not.toHaveBeenCalled();
    TestBed.inject(HttpTestingController).verify();
    harness?.fixture.destroy(); await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    externo?.remove(); externo = undefined;
  });

  for (const [sufijo, nombre] of [['', 'nuevo'], ['#recordatorios', 'recordatorios']] as const) {
    it(`entrada directa ${sufijo || 'sin fragmento'}: activa el panel correspondiente`, async () => {
      await abrir(base + sufijo); activa(nombre);
      expect(router.parseUrl(router.url).fragment).toBe(sufijo ? 'recordatorios' : null);
      expect(root().querySelector('#push-title')).not.toBeNull(); expect(hijo()).toBeDefined();
      expect(avisos.listarDestinatariosPush).toHaveBeenCalledTimes(1);
      expect(practicas.listarEstudiantesSinPractica).toHaveBeenCalledTimes(1);
    });
  }

  it('actualiza y elimina el fragmento conservando todos los parámetros de consulta', async () => {
    await abrir(); await pulsar('recordatorios'); activa('recordatorios');
    expect(router.url).toBe(base + '#recordatorios');
    expect(router.parseUrl(router.url).queryParamMap.getAll('valor')).toEqual(['uno', 'dos']);
    await pulsar('nuevo'); activa('nuevo'); expect(router.url).toBe(base);
    expect(router.parseUrl(router.url).queryParamMap.get('origen')).toBe('prueba');
  });

  it('activar la pestaña actual no añade entradas duplicadas al historial', async () => {
    await abrir(); const escrituras = spyOn(location, 'go').and.callThrough();
    await pulsar('nuevo'); expect(escrituras).not.toHaveBeenCalled();
    await pulsar('recordatorios'); expect(escrituras).toHaveBeenCalledTimes(1);
    await pulsar('recordatorios'); expect(escrituras).toHaveBeenCalledTimes(1);
    await pulsar('nuevo'); expect(escrituras).toHaveBeenCalledTimes(2);
    await pulsar('nuevo'); expect(escrituras).toHaveBeenCalledTimes(2);
    location.back(); await esperar(); activa('recordatorios');
    location.back(); await esperar(); activa('nuevo'); expect(router.url).toBe(base);
  });

  it('Atrás y Adelante recorren ambas pestañas y conservan la instancia de la página', async () => {
    const componente = await abrir(); const instancia = hijo();
    await pulsar('recordatorios'); await pulsar('nuevo');
    for (const [direccion, nombre] of [['back', 'recordatorios'], ['back', 'nuevo'], ['forward', 'recordatorios'], ['forward', 'nuevo']] as const) {
      location[direccion](); await esperar(); activa(nombre);
      expect(harness.routeDebugElement!.componentInstance).toBe(componente); expect(hijo()).toBe(instancia);
      expect(router.url).toBe(base + (nombre === 'recordatorios' ? '#recordatorios' : ''));
    }
    expect(avisos.listarDestinatariosPush).toHaveBeenCalledTimes(1); expect(practicas.listarEstudiantesSinPractica).toHaveBeenCalledTimes(1);
  });

  it('el fragmento vacío vuelve a Nuevo aviso y no provoca otra navegación al activarlo', async () => {
    await abrir(base + '#recordatorios');
    await router.navigate([], { relativeTo: harness.routeDebugElement!.injector.get(ActivatedRoute), fragment: '', queryParamsHandling: 'preserve' });
    await esperar(); activa('nuevo'); expect(router.parseUrl(router.url).fragment).toBe('');
    const escrituras = spyOn(location, 'go').and.callThrough();
    await pulsar('nuevo'); expect(escrituras).not.toHaveBeenCalled();
  });

  it('sincroniza un cambio externo de fragmento en ambos sentidos sin recrear el componente', async () => {
    const componente = await abrir();
    await router.navigateByUrl(base + '#recordatorios'); await esperar(); activa('recordatorios');
    await router.navigateByUrl(base); await esperar(); activa('nuevo');
    expect(harness.routeDebugElement!.componentInstance).toBe(componente);
    expect(practicas.listarEstudiantesSinPractica).toHaveBeenCalledTimes(1);
  });

  it('conserva borrador, selección y resultados al cambiar de pestaña y recorrer el historial', async () => {
    const componente = await abrir(); const campo = root().querySelector('#push-title'); const instancia = hijo();
    componente.destinatarioId = '9'; componente.titulo = 'Borrador sintético'; componente.mensaje = 'Mensaje conservado';
    harness.fixture.detectChanges(); await pulsar('recordatorios');
    root().querySelector<HTMLInputElement>('.gh-estudiante input')!.click();
    instancia.resultados.set({ 9: { mensaje: 'Resultado sintético previo', error: true } }); harness.fixture.detectChanges();
    await pulsar('nuevo');
    location.back(); await esperar(); activa('recordatorios');
    expect(hijo()).toBe(instancia); expect(instancia.seleccionados()).toEqual([9]);
    expect(root().querySelector('.gh-lista')!.textContent).toContain('Resultado sintético previo');
    location.forward(); await esperar(); activa('nuevo');
    expect(root().querySelector('#push-title')).toBe(campo);
    expect(componente.destinatarioId).toBe('9'); expect(componente.titulo).toBe('Borrador sintético'); expect(componente.mensaje).toBe('Mensaje conservado');
    expect(avisos.listarDestinatariosPush).toHaveBeenCalledTimes(1); expect(practicas.listarEstudiantesSinPractica).toHaveBeenCalledTimes(1);
  });

  it('flechas e Inicio/Fin actualizan URL, ARIA y foco mediante Router', async () => {
    await abrir();
    for (const [origen, tecla, destino] of [['nuevo', 'ArrowRight', 'recordatorios'], ['recordatorios', 'Home', 'nuevo'], ['nuevo', 'End', 'recordatorios'], ['recordatorios', 'ArrowLeft', 'nuevo']] as const) {
      tab(origen).focus(); tab(origen).dispatchEvent(new KeyboardEvent('keydown', { key: tecla, bubbles: true, cancelable: true }));
      await esperar(); activa(destino);
      expect(document.activeElement).toBe(tab(destino));
      expect(router.parseUrl(router.url).fragment).toBe(destino === 'recordatorios' ? 'recordatorios' : null);
    }
  });

  it('al volver oculta el panel anterior y recupera el foco en la pestaña activa', async () => {
    await abrir(); await pulsar('recordatorios');
    const control = root().querySelector<HTMLInputElement>('.gh-estudiante input')!;
    control.focus(); expect(document.activeElement).toBe(control);
    location.back(); await esperar(); activa('nuevo');
    expect(document.activeElement).toBe(tab('nuevo')); expect(control.checkVisibility({ visibilityProperty: true })).toBeFalse();
    location.forward(); await esperar(); activa('recordatorios'); expect(document.activeElement).toBe(tab('recordatorios'));
  });

  it('no roba el foco externo al restaurar una pestaña mediante el historial', async () => {
    await abrir(); await pulsar('recordatorios');
    externo = document.createElement('button'); externo.textContent = 'Control ajeno al panel'; document.body.append(externo); externo.focus();
    location.back(); await esperar(); activa('nuevo'); expect(document.activeElement).toBe(externo);
  });
});
