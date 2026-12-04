import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideIonicAngular } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { routes } from '../../app.routes';
import { AuthService } from '../../core/services/auth.service';
import { SesionService } from '../../core/session/sesion.service';
import { AuthStore } from '../../core/store/auth.store';
import { NotificacionService } from '../notificaciones/services/notificacion.service';

describe('EAI integrado en Mi práctica mediante Router real y HTTP simulado', () => {
  let http: HttpTestingController; let token: string | null;
  beforeEach(async () => {
    token = sessionStorage.getItem('access_token'); sessionStorage.setItem('access_token', 'sintetico');
    await TestBed.configureTestingModule({ providers: [provideRouter(routes), provideIonicAngular(), provideHttpClient(), provideHttpClientTesting(),
      { provide: AuthService, useValue: jasmine.createSpyObj('AuthService', ['obtenerContexto']) },
      { provide: SesionService, useValue: jasmine.createSpyObj('SesionService', ['cerrar']) },
      { provide: NotificacionService, useValue: { noLeidas: signal(0) } }
    ] }).compileComponents();
    TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 5, nombre: 'Estudiante', apellido: 'Sintético', correo: 'estudiante@example.test' },
      roles: ['ESTUDIANTE'], perfil: { id_estudiante: 21, rut: '90.000.001-4', carrera: 'Carrera sintética', sede: 'Alameda' },
      practica_actual: { id_practica: 7, estado: { id_estado: 4, nombre: 'EN_CURSO', es_final: false }, centro_practica: { id_centro: 1, nombre: 'Centro sintético' }, fecha_inicio: null, fecha_termino: null, horas: null, horas_semanales: null, cargo_funcion: null } });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { http.verify(); if (token === null) sessionStorage.removeItem('access_token'); else sessionStorage.setItem('access_token', token); });
  it('monta la sección tras confirmar la práctica propia y mantiene InformeFinal separado sin escrituras', async () => {
    const harness = await RouterTestingHarness.create('/estudiante/mi-practica');
    expect(harness.routeNativeElement?.querySelector('app-eai-estudiante')).toBeNull();
    http.expectOne(`${environment.apiUrl}/practicas/me`).flush({ id_practica: 7, fecha_registro: '2026-01-01T12:00:00Z', estado: { id_estado: 4, nombre: 'EN_CURSO', es_final: false },
      centro_practica: { id_centro: 1, nombre: 'Centro sintético', rut_empresa: null, direccion: null, telefono: null, correo: null, contacto_nombre: null, contacto_cargo: null },
      fecha_inicio: null, fecha_termino: null, horas: null, horas_semanales: null, cargo_funcion: null, descripcion: null });
    http.expectOne(`${environment.apiUrl}/practicas/7/historial-estados`).flush([]); harness.detectChanges();
    const query = http.expectOne(r => r.url === `${environment.apiUrl}/practicas/7/entregas-academicas`);
    expect(query.request.params.get('estado')).toBe('PUBLICADA'); query.flush({ items: [], offset: 0, limit: 20, hay_mas: false }); harness.detectChanges();
    expect(harness.routeNativeElement?.querySelector('app-eai-estudiante')).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('app-informe-final')).not.toBeNull();
    http.expectNone(r => r.method !== 'GET'); http.expectNone(r => r.url.includes('informe-final'));
  });
  it('no consulta EAI si los antecedentes corresponden a otra práctica', async () => {
    const harness = await RouterTestingHarness.create('/estudiante/mi-practica');
    http.expectOne(`${environment.apiUrl}/practicas/me`).flush({ id_practica: 99 }); harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).toContain('no coinciden');
    expect(harness.routeNativeElement?.querySelector('app-eai-estudiante')).toBeNull(); http.expectNone(r => r.url.includes('entregas-academicas'));
  });
});
