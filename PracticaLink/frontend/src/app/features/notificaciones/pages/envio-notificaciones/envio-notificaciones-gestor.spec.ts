import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { AuthStore } from '../../../../core/store/auth.store';
import { PracticaService } from '../../../../core/services/practica.service';
import { EstudianteSinPractica, RecordatorioEstudianteResponse } from '../../../../core/models/practica.models';
import { RecordatoriosEstudiantes } from '../../../gestor/recordatorios/recordatorios-estudiantes';
import { NotificacionService } from '../../services/notificacion.service';
import { renderizarEnViewport } from '../../../../shared/testing/renderizar-viewport';
import { EnvioNotificaciones } from './envio-notificaciones';

function contraste(color: string, fondo: string): number {
  const luminancia = (texto: string) => {
    const canales = texto.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(c => {
      const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return canales[0] * 0.2126 + canales[1] * 0.7152 + canales[2] * 0.0722;
  };
  const valores = [luminancia(color), luminancia(fondo)].sort((a, b) => a - b);
  return (valores[1] + 0.05) / (valores[0] + 0.05);
}

// Los envíos de esta suite son espías: no hay conexiones a FastAPI, Supabase ni proveedores.
describe('Avisos Gestor · paneles persistentes y claridad de alcance', () => {
  let fixture: ComponentFixture<EnvioNotificaciones>;
  let avisos: jasmine.SpyObj<NotificacionService>;
  let practicas: jasmine.SpyObj<PracticaService>;
  let host: HTMLElement;
  let frame: HTMLIFrameElement | undefined;
  let fragmentos: BehaviorSubject<string | null>;
  let ruta: { snapshot: { fragment: string | null }; fragment: BehaviorSubject<string | null> };
  const estudiantes: EstudianteSinPractica[] = [
    { id_usuario: 9, nombre: 'Ana', apellido: 'Sintética', tiene_perfil: true, tiene_practica: false, recordatorio_enviado_hoy: false },
    { id_usuario: 10, nombre: 'Beto', apellido: 'Sintético', tiene_perfil: true, tiene_practica: false, recordatorio_enviado_hoy: true },
    { id_usuario: 11, nombre: 'Carlos', apellido: 'Sintético', tiene_perfil: false, tiene_practica: false, recordatorio_enviado_hoy: false }
  ];
  const respuesta = (id: number): RecordatorioEstudianteResponse => ({
    id_usuario: id, mensaje: 'Recordatorio sintético enviado.', correo_enviado: false, recordatorio_enviado_hoy: true
  });
  const crear = (roles = ['GESTOR']) => {
    TestBed.inject(AuthStore).setContexto({
      usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' }, roles, perfil: null, practica_actual: null
    });
    fixture = TestBed.createComponent(EnvioNotificaciones);
    host = document.createElement('div');
    host.className = fixture.componentInstance.espacioGestor ? 'gestor-ui' : '';
    host.style.cssText = 'display:block;height:800px';
    host.append(fixture.nativeElement); document.body.append(host);
    fixture.detectChanges(); return fixture.componentInstance;
  };
  const recordatorios = () => fixture.debugElement.query(By.directive(RecordatoriosEstudiantes)).componentInstance as RecordatoriosEstudiantes;
  const root = () => fixture.nativeElement as HTMLElement;
  const estable = async () => { await fixture.whenStable(); await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); };

  beforeEach(async () => {
    avisos = jasmine.createSpyObj<NotificacionService>('NotificacionService', ['listarDestinatariosPush', 'enviarMensajePersonalizado', 'enviarBroadcastPersonalizado']);
    avisos.listarDestinatariosPush.and.returnValue(of([{ id_usuario: 9, nombre: 'Ana Sintética' }, { id_usuario: 11, nombre: 'Carlos Sintético' }]));
    avisos.enviarMensajePersonalizado.and.returnValue(of({ id_notificacion: 1, dispositivos_enviados: 0, mensaje: 'Aviso sintético guardado.' }));
    avisos.enviarBroadcastPersonalizado.and.returnValue(of({ destinatarios: 2, dispositivos_enviados: 0, mensaje: 'Difusión sintética completada.' }));
    practicas = jasmine.createSpyObj<PracticaService>('PracticaService', ['listarEstudiantesSinPractica', 'enviarRecordatorioEstudiante']);
    practicas.listarEstudiantesSinPractica.and.returnValue(of(estudiantes));
    practicas.enviarRecordatorioEstudiante.and.callFake(id => of(respuesta(id)));
    fragmentos = new BehaviorSubject<string | null>(null);
    ruta = { snapshot: { fragment: null }, fragment: fragmentos };
    const router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.callFake((_comandos, opciones) => {
      ruta.snapshot.fragment = opciones?.fragment ?? null;
      fragmentos.next(ruta.snapshot.fragment);
      return Promise.resolve(true);
    });
    await TestBed.configureTestingModule({ imports: [EnvioNotificaciones], providers: [
      provideIonicAngular(), provideHttpClient(), provideHttpClientTesting(),
      { provide: NotificacionService, useValue: avisos }, { provide: PracticaService, useValue: practicas },
      { provide: Router, useValue: router }, { provide: ActivatedRoute, useValue: ruta }
    ] }).compileComponents();
  });
  afterEach(async () => {
    TestBed.inject(HttpTestingController).verify();
    fixture?.destroy(); await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    frame?.remove(); frame = undefined; host?.remove();
  });

  it('cambia paneles sin recrear el formulario ni perder destinatario, borrador, selección o resultados', () => {
    const c = crear(); const hijo = recordatorios(); const campo = root().querySelector('#push-title');
    c.destinatarioId = '9'; c.titulo = 'Borrador'; c.mensaje = 'Mensaje pendiente';
    c.seleccionarPestana('recordatorios'); fixture.detectChanges();
    const checks = root().querySelectorAll<HTMLInputElement>('.gh-estudiante input');
    checks[0].click(); fixture.detectChanges();
    hijo.resultados.set({ 9: { mensaje: 'Resultado previo conservado', error: true } });
    c.seleccionarPestana('nuevo'); fixture.detectChanges();
    expect(recordatorios()).toBe(hijo); expect(root().querySelector('#push-title')).toBe(campo);
    expect(c.destinatarioId).toBe('9'); expect(c.titulo).toBe('Borrador'); expect(c.mensaje).toBe('Mensaje pendiente');
    expect(root().querySelector('.recipient-summary')?.textContent).toContain('Ana Sintética');
    c.seleccionarPestana('recordatorios'); fixture.detectChanges();
    expect(hijo.seleccionados()).toEqual([9]); expect(root().textContent).toContain('Resultado previo conservado');
    expect(avisos.listarDestinatariosPush).toHaveBeenCalledTimes(1); expect(practicas.listarEstudiantesSinPractica).toHaveBeenCalledTimes(1);
    expect(avisos.enviarMensajePersonalizado).not.toHaveBeenCalled(); expect(practicas.enviarRecordatorioEstudiante).not.toHaveBeenCalled();
  });

  it('preserva la confirmación individual y su foco al revisar, alternar y volver a editar', async () => {
    const c = crear(); await estable();
    c.destinatarioId = '11'; c.titulo = '  Título  '; c.mensaje = '  Mensaje completo  ';
    fixture.detectChanges();
    expect(root().querySelector('ion-button[type="submit"]')!.textContent?.trim()).toBe('Revisar aviso');
    c.enviar(); fixture.detectChanges(); await estable();
    expect(document.activeElement?.id).toBe('confirmacion-aviso');
    expect(c.confirmacion).toEqual({ id_usuario: 11, nombre: 'Carlos Sintético', titulo: 'Título', mensaje: 'Mensaje completo' });
    expect(root().querySelector('.recipient-summary')?.textContent).toContain('Carlos Sintético');
    c.seleccionarPestana('recordatorios'); fixture.detectChanges(); c.seleccionarPestana('nuevo'); fixture.detectChanges();
    expect(c.confirmacion?.id_usuario).toBe(11); expect(avisos.enviarMensajePersonalizado).not.toHaveBeenCalled();
    c.cancelarRevision(); fixture.detectChanges(); await estable();
    expect(document.activeElement?.id).toBe('push-recipient'); expect(c.titulo).toBe('  Título  ');
    c.enviar(); c.confirmarEnvio(); c.confirmarEnvio();
    expect(avisos.enviarMensajePersonalizado).toHaveBeenCalledOnceWith({ id_usuario: 11, titulo: 'Título', mensaje: 'Mensaje completo' });
  });

  it('aclara difusión sin convertirla en una selección ni alterar su payload y confirmación', () => {
    const c = crear(); c.modoEnvio = 'broadcast'; c.titulo = 'Aviso'; c.mensaje = 'Mensaje'; fixture.detectChanges();
    expect(root().querySelector('.notice-recipients')?.textContent).toContain('2 en la última consulta');
    expect(root().querySelector('.notice-recipients')?.textContent).toContain('La cantidad puede cambiar');
    const confirmar = spyOn(window, 'confirm').and.returnValue(false); c.enviar();
    expect(avisos.enviarBroadcastPersonalizado).not.toHaveBeenCalled();
    expect(confirmar.calls.mostRecent().args[0]).toContain('todos los estudiantes activos');
    expect(confirmar.calls.mostRecent().args[0]).toContain('Título: Aviso'); expect(confirmar.calls.mostRecent().args[0]).toContain('Mensaje: Mensaje');
    confirmar.and.returnValue(true); c.enviar();
    expect(avisos.enviarBroadcastPersonalizado).toHaveBeenCalledOnceWith({ titulo: 'Aviso', mensaje: 'Mensaje' });
    expect(avisos.enviarMensajePersonalizado).not.toHaveBeenCalled();
  });

  it('seleccionar todos conserva elegibilidad y el resumen sin eliminar el listado completo', () => {
    const c = crear(); c.seleccionarPestana('recordatorios'); fixture.detectChanges();
    const hijo = recordatorios();
    expect(root().querySelector('.gh-todos')!.textContent).toContain('Seleccionar los 2 disponibles de esta consulta');
    root().querySelector<HTMLInputElement>('.gh-todos input')!.click(); fixture.detectChanges();
    expect(hijo.seleccionados()).toEqual([9, 11]);
    expect(root().querySelector('.reminder-selection')!.textContent).toContain('disponibles para enviar: 2');
    expect(root().querySelector('.reminder-selection')!.textContent).toContain('Carlos Sintético');
    expect(root().querySelectorAll('.gh-estudiante').length).toBe(3);
    expect(root().querySelectorAll<HTMLInputElement>('.gh-estudiante input')[1].disabled).toBeTrue();
    root().querySelector<HTMLInputElement>('.gh-todos input')!.click(); expect(hijo.seleccionados()).toEqual([]);
    expect(practicas.enviarRecordatorioEstudiante).not.toHaveBeenCalled();
  });

  it('conserva confirmación colectiva y continúa el lote simulado al cambiar de pestaña', () => {
    const pendiente = new Subject<RecordatorioEstudianteResponse>();
    practicas.enviarRecordatorioEstudiante.and.callFake(id => id === 9 ? pendiente : of(respuesta(id)));
    const c = crear(); const hijo = recordatorios(); hijo.seleccionados.set([9, 11]); hijo.solicitar();
    c.seleccionarPestana('recordatorios'); fixture.detectChanges();
    expect(hijo.confirmacionPendiente()).toEqual([9, 11]); expect(practicas.enviarRecordatorioEstudiante).not.toHaveBeenCalled();
    hijo.confirmar(); c.seleccionarPestana('nuevo'); fixture.detectChanges();
    expect(recordatorios()).toBe(hijo); expect(practicas.enviarRecordatorioEstudiante).toHaveBeenCalledOnceWith(9);
    pendiente.error(new HttpErrorResponse({ status: 503 })); fixture.detectChanges();
    expect(practicas.enviarRecordatorioEstudiante.calls.allArgs()).toEqual([[9], [11]]);
    c.seleccionarPestana('recordatorios'); fixture.detectChanges();
    expect(hijo.resultados()[9].error).toBeTrue(); expect(hijo.resultados()[11].error).toBeFalse();
    expect(hijo.enviables()).toEqual([9]); expect(hijo.fallidos()).toEqual([9]);
    expect(practicas.listarEstudiantesSinPractica).toHaveBeenCalledTimes(2);
    expect(avisos.enviarMensajePersonalizado).not.toHaveBeenCalled();
  });

  it('mantiene el recordatorio individual directo sin introducir otra confirmación', () => {
    crear(); const hijo = recordatorios(); hijo.seleccionados.set([9]); hijo.solicitar();
    expect(hijo.confirmacionPendiente()).toBeNull(); expect(practicas.enviarRecordatorioEstudiante).toHaveBeenCalledOnceWith(9);
  });

  it('el acceso inicial por fragmento abre Recordatorios sin desmontar Nuevo aviso', () => {
    ruta.snapshot.fragment = 'recordatorios'; fragmentos.next('recordatorios'); const scroll = spyOn(HTMLElement.prototype, 'scrollIntoView');
    const c = crear();
    expect(c.pestanaAvisos).toBe('recordatorios'); expect(scroll).toHaveBeenCalled();
    expect(root().querySelector<HTMLElement>('#aviso-panel-nuevo')!.hidden).toBeTrue();
    expect(root().querySelector('#push-title')).not.toBeNull();
    expect(root().querySelector<HTMLElement>('#recordatorios')!.hidden).toBeFalse();
  });

  it('atiende #recordatorios sobre la vista abierta sin nuevas consultas', async () => {
    const c = crear(); const hijo = recordatorios(); const scroll = spyOn(HTMLElement.prototype, 'scrollIntoView');
    fragmentos.next('recordatorios'); fixture.detectChanges(); await estable();
    expect(c.pestanaAvisos).toBe('recordatorios'); expect(recordatorios()).toBe(hijo); expect(scroll).toHaveBeenCalled();
    expect(practicas.listarEstudiantesSinPractica).toHaveBeenCalledTimes(1);
  });

  it('pestañas accesibles con flechas, Inicio/Fin y un único punto de Tab', async () => {
    const c = crear(); await estable();
    const tabs = Array.from(root().querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    for (const [indice, tecla, destino] of [[0, 'ArrowRight', 1], [1, 'Home', 0], [0, 'End', 1], [1, 'ArrowLeft', 0]] as const) {
      tabs[indice].dispatchEvent(new KeyboardEvent('keydown', { key: tecla, bubbles: true, cancelable: true })); fixture.detectChanges();
      expect(document.activeElement).toBe(tabs[destino]); expect(tabs.filter(t => t.tabIndex === 0).length).toBe(1);
      expect(tabs[destino].getAttribute('aria-selected')).toBe('true');
      const panel = root().querySelector<HTMLElement>('#' + tabs[destino].getAttribute('aria-controls'))!;
      expect(panel.hidden).toBeFalse(); expect(panel.getAttribute('aria-labelledby')).toBe(tabs[destino].id);
    }
    expect(c.pestanaAvisos).toBe('nuevo'); expect(practicas.enviarRecordatorioEstudiante).not.toHaveBeenCalled();
  });

  it('Administrador mantiene su formulario sin pestañas ni recordatorios', () => {
    const c = crear(['ADMINISTRADOR']);
    expect(root().querySelector('[role="tablist"]')).toBeNull(); expect(root().querySelector('app-recordatorios-estudiantes')).toBeNull();
    expect(root().querySelector('ion-button[type="submit"]')!.textContent?.trim()).toBe('Enviar notificación');
    expect(c.destinatarioId).toBe(''); expect(practicas.listarEstudiantesSinPractica).not.toHaveBeenCalled();
  });

  for (const ancho of [320, 768, 1280]) {
    it(`dos columnas, reflujo, selección y foco con nombres extensos a ${ancho}px`, async () => {
      const nombre = 'Estudiante con nombres y apellidos extensos ' + 'Apellido'.repeat(12);
      avisos.listarDestinatariosPush.and.returnValue(of([{ id_usuario: 9, nombre }]));
      practicas.listarEstudiantesSinPractica.and.returnValue(of(Array.from({ length: 30 }, (_, n) => ({ ...estudiantes[0], id_usuario: n + 1, nombre: n % 2 ? nombre : 'Ana', apellido: 'Sintética', recordatorio_enviado_hoy: n === 0 }))));
      const c = crear(); await estable(); c.destinatarioId = '9'; fixture.detectChanges();
      frame = await renderizarEnViewport(root(), ancho);
      const doc = frame.contentDocument!;
      const estilos = (elemento: Element) => frame!.contentWindow!.getComputedStyle(elemento);
      for (const tab of root().querySelectorAll('[role="tab"]')) {
        expect(contraste(estilos(tab).color, estilos(tab).backgroundColor)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contraste(estilos(root().querySelector('.recipient-summary')!).color, estilos(root().querySelector('ion-card')!).backgroundColor)).toBeGreaterThanOrEqual(4.5);
      const izquierda = root().querySelector<HTMLElement>('.notice-recipients')!, derecha = root().querySelector<HTMLElement>('.notice-composition')!;
      if (ancho > 600) expect(derecha.getBoundingClientRect().left).toBeGreaterThan(izquierda.getBoundingClientRect().right);
      else expect(derecha.getBoundingClientRect().top).toBeGreaterThan(izquierda.getBoundingClientRect().bottom);
      expect(root().querySelector('.recipient-summary')!.textContent).toContain(nombre);
      const verificar = () => {
        for (const control of root().querySelectorAll<HTMLElement>('button, ion-button, input, select, textarea')) {
          if (!control.checkVisibility({ visibilityProperty: true })) continue;
          const tactil = control.matches('input[type="checkbox"]') ? control.closest('label')! : control;
          const rect = tactil.getBoundingClientRect();
          expect(rect.height).toBeGreaterThanOrEqual(44); expect(rect.left).toBeGreaterThanOrEqual(0); expect(rect.right).toBeLessThanOrEqual(ancho + 1);
        }
        const scroll = root().querySelector('ion-content')?.shadowRoot?.querySelector<HTMLElement>('.inner-scroll');
        expect(scroll?.scrollWidth ?? ancho).toBeLessThanOrEqual(ancho + 1);
      };
      verificar();
      c.titulo = 'Título sintético'; c.mensaje = 'Mensaje completo'; c.enviar(); fixture.detectChanges(); await estable();
      expect(doc.activeElement?.id).toBe('confirmacion-aviso'); verificar();
      expect(root().querySelector('.recipient-summary')!.textContent).toContain(nombre);
      c.cancelarRevision(); fixture.detectChanges(); await estable(); expect(doc.activeElement?.id).toBe('push-recipient');
      const tabRecordatorios = root().querySelector<HTMLButtonElement>('#aviso-tab-recordatorios')!;
      tabRecordatorios.focus(); c.seleccionarPestana('recordatorios'); fixture.detectChanges(); await estable();
      expect(doc.activeElement).toBe(tabRecordatorios);
      expect(parseFloat(estilos(tabRecordatorios).outlineWidth)).toBeGreaterThanOrEqual(2);
      verificar();
      root().querySelector<HTMLInputElement>('.gh-todos input')!.click(); fixture.detectChanges();
      expect(recordatorios().enviables().length).toBe(29); expect(root().querySelectorAll('.gh-estudiante').length).toBe(30);
      expect(root().querySelector('.reminder-selection')!.textContent).toContain('disponibles para enviar: 29');
      const elegidos = root().querySelector<HTMLUListElement>('.reminder-selection ul')!;
      elegidos.focus(); expect(doc.activeElement).toBe(elegidos);
      expect(parseFloat(estilos(elegidos).outlineWidth)).toBeGreaterThanOrEqual(2);
      expect(contraste(estilos(root().querySelector('.reminder-selection h3')!).color, estilos(root().querySelector('.reminder-selection')!).backgroundColor)).toBeGreaterThanOrEqual(4.5);
      for (const fuente of ['100%', '200%']) { doc.documentElement.style.fontSize = fuente; verificar(); }
      expect(avisos.enviarMensajePersonalizado).not.toHaveBeenCalled(); expect(avisos.enviarBroadcastPersonalizado).not.toHaveBeenCalled();
      expect(practicas.enviarRecordatorioEstudiante).not.toHaveBeenCalled();
      expect(avisos.listarDestinatariosPush).toHaveBeenCalledTimes(1); expect(practicas.listarEstudiantesSinPractica).toHaveBeenCalledTimes(1);
    });
  }
});
