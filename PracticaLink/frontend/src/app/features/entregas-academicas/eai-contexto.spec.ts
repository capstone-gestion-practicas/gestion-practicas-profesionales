import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideIonicAngular } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { routes } from '../../app.routes';
import { AuthStore } from '../../core/store/auth.store';
import { AuthService } from '../../core/services/auth.service';
import { SesionService } from '../../core/session/sesion.service';
import { NotificacionService } from '../notificaciones/services/notificacion.service';
import { EaiService } from './eai.service';

describe('EAI dentro de la ruta real del Docente', () => {
  let http: HttpTestingController; let token: string | null;
  const practica = { id_practica: 7, estado: 'EN_CURSO', estudiante: 'Estudiante sintético', centro_practica: 'Centro sintético',
    fecha_inicio: null, fecha_termino: null, cargo_funcion: null, descripcion: null,
    informe_estado: null, informe_version: null, evaluacion_resultado: null };
  beforeEach(async () => {
    token = sessionStorage.getItem('access_token'); sessionStorage.setItem('access_token', 'sintetico');
    await TestBed.configureTestingModule({ providers: [
      provideRouter(routes), provideIonicAngular(), provideHttpClient(), provideHttpClientTesting(),
      { provide: AuthService, useValue: jasmine.createSpyObj('AuthService', ['obtenerContexto']) },
      { provide: SesionService, useValue: jasmine.createSpyObj('SesionService', ['cerrar']) },
      { provide: NotificacionService, useValue: { noLeidas: signal(0) } }
    ] }).compileComponents();
    TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 3, nombre: 'Docente', apellido: 'Sintético', correo: 'docente@example.test' }, roles: ['DOCENTE', 'GESTOR'], perfil: null, practica_actual: null });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.verify();
    if (token === null) sessionStorage.removeItem('access_token'); else sessionStorage.setItem('access_token', token);
  });
  it('monta EAI solo tras confirmar la práctica asignada y mantiene InformeFinal', async () => {
    const harness = await RouterTestingHarness.create('/docente/practicas/7');
    expect(harness.routeNativeElement?.querySelector('app-eai-docente')).toBeNull();
    http.expectOne(`${environment.apiUrl}/docente/practicas/7`).flush(practica);
    harness.detectChanges();
    const consulta = http.expectOne(r => r.url === `${environment.apiUrl}/practicas/7/entregas-academicas`);
    expect(consulta.request.method).toBe('GET');
    consulta.flush({ items: [], offset: 0, limit: 20, hay_mas: false }); harness.detectChanges();
    const root = harness.routeNativeElement!;
    expect(root.querySelector('app-eai-docente')).not.toBeNull();
    expect(root.querySelector('app-informe-final')).not.toBeNull();
    expect(root.querySelector('a.back-link')?.getAttribute('href')).toBe('/docente/practicas');
    http.expectNone(r => r.method !== 'GET');
    await harness.navigateByUrl('/docente/practicas');
    http.expectOne(`${environment.apiUrl}/docente/practicas`).flush([practica]); harness.detectChanges();
    expect(harness.routeNativeElement?.querySelector('app-eai-docente')).toBeNull();
    expect(harness.routeNativeElement?.querySelector('app-informe-final')).toBeNull();
  });
  it('no monta EAI ni consulta actividades si la práctica fue reasignada', async () => {
    const harness = await RouterTestingHarness.create('/docente/practicas/7');
    http.expectOne(`${environment.apiUrl}/docente/practicas/7`).flush({}, { status: 404, statusText: 'Not Found' });
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).toContain('no está asignada');
    expect(harness.routeNativeElement?.querySelector('app-eai-docente')).toBeNull();
    http.expectNone(r => r.url.includes('entregas-academicas'));
  });
  it('restaura una revisión pendiente fuera de la página sin repetir escrituras ni habilitar programación', async () => {
    const intento = TestBed.inject(EaiService).prepararRevision(3, 7, 9,
      { id_entrega: '00000000-0000-4000-8000-000000000001', id_documento: 4, version: 1 },
      { operacion: 'INICIAR', datos: { id_entrega: '00000000-0000-4000-8000-000000000001', id_documento: 4, version: 1 } })!;
    intento.incierto = true;
    const harness = await RouterTestingHarness.create('/docente/practicas/7');
    http.expectOne(`${environment.apiUrl}/docente/practicas/7`).flush(practica); harness.detectChanges();
    const base = `${environment.apiUrl}/practicas/7/entregas-academicas`;
    http.expectOne(r => r.url === base).flush({ items: [], limit: 20, offset: 0, hay_mas: false });
    http.expectOne(`${base}/9`).flush({ actividad: { id_actividad: 9, id_practica: 7, id_estudiante: 21,
      titulo: 'Avance', instrucciones: 'Explica', apertura: '2026-01-01T12:00:00Z', plazo: '2030-01-01T12:00:00Z',
      estado: 'PUBLICADA', revision_config: 1, creada: '2026-01-01T10:00:00Z', modificada: '2026-01-01T10:00:00Z' },
      entrega_vigente: { ...intento.entrega, id_actividad: 9, revision_config: 1, formato: 'PDF', nombre: 'avance.pdf', tamano: 3, confirmada: '2026-12-01T10:00:00Z', estado: 'CONFIRMADA' },
      revision_activa: null, resultado_vigente: null });
    harness.detectChanges();
    for (const tipo of ['versiones', 'revisiones']) http.expectOne(r => r.url === `${base}/9/${tipo}`).flush({ items: [], limit: 20, offset: 0, hay_mas: false });
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).toContain('Revisión pendiente de confirmar');
    const crear = Array.from(harness.routeNativeElement!.querySelectorAll('button')).find(b => b.textContent?.includes('Crear borrador'))!;
    expect(crear.disabled).toBeTrue();
    http.expectNone(r => r.method !== 'GET');
  });
});
