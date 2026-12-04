import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideIonicAngular } from '@ionic/angular';
import { of, throwError } from 'rxjs';
import { routes } from '../../../../app.routes';
import { environment } from '../../../../../environments/environment';
import { ContextoUsuarioResponse } from '../../../../core/models/auth.models';
import { PracticaDetalleGestionResponse, PracticaDetalleResponse } from '../../../../core/models/practica.models';
import { PracticaService } from '../../../../core/services/practica.service';
import { AuthStore } from '../../../../core/store/auth.store';
import { DocenteService } from '../../../docente/docente.service';
import { EstadoAcademico } from '../../../evaluaciones/evaluacion.service';
import { CierrePractica } from '../../../gestor/cierre-practica/cierre-practica';
import { InformeFinal } from '../../../informe-final/informe-final';
import { Notificacion } from '../../models/notificacion.models';
import { NotificacionService } from '../../services/notificacion.service';
import { Notificaciones } from './notificaciones';

@Component({ standalone: true, template: '<h1>Destino de prueba</h1>' })
class DestinoPrueba {}

const contexto: ContextoUsuarioResponse = {
  usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
  roles: ['GESTOR'], perfil: { id_estudiante: 3, rut: '90.000.001-4', carrera: 'Carrera sintética', sede: 'Alameda' },
  practica_actual: { id_practica: 15, estado: { id_estado: 4, nombre: 'EN_CURSO', es_final: false },
    centro_practica: { id_centro: 2, nombre: 'Centro sintético' }, fecha_inicio: null,
    fecha_termino: '2020-01-01', horas: null, horas_semanales: null, cargo_funcion: null }
};
const detalle: PracticaDetalleGestionResponse = {
  id_practica: 15, estudiante: { id_estudiante: 3, nombre: 'Estudiante sintético' },
  centro_practica: { id_centro: 2, nombre: 'Centro sintético' }, fecha_registro: '2020-01-01T12:00:00Z',
  estado: { id_estado: 4, nombre: 'EN_CURSO', es_final: false }, fecha_ultimo_cambio_estado: null,
  fecha_inicio: null, fecha_termino: '2020-01-01', horas: null, cargo_funcion: null, descripcion: null
};
const estudiante: PracticaDetalleResponse = {
  ...detalle, centro_practica: { ...detalle.centro_practica, rut_empresa: null, direccion: null,
    telefono: null, correo: null, contacto_nombre: null, contacto_cargo: null }
};
const estado = (): EstadoAcademico => ({
  id_practica: 15, id_documento: 9, version: 1, estado_informe: 'ENTREGADO', evaluacion_pendiente: null,
  resultado_vigente: { id_evaluacion: 'evaluacion-sintetica', id_practica: 15, id_documento: 9, version: 1,
    id_docente: 2, estado: 'RESUELTA', resultado: 'APROBADO', observaciones: null, motivo: null,
    inicio: '2026-12-01T12:00:00Z', termino: '2026-12-01T13:00:00Z' }
});
const aviso = (tipo = 'INFORME_FINAL_EVALUADO'): Notificacion => ({
  id_notificacion: 10, id_practica: 15, tipo, titulo: 'Informe final evaluado', mensaje: 'El informe fue aprobado académicamente.',
  fecha_creacion: '2026-12-01T12:00:00Z', fecha_leida: '2026-12-01T13:00:00Z'
});

// Router, guards y componentes de destino reales. Respuestas HTTP/servicios simuladas.
describe('Avisos académicos → destinos existentes y barrera de cierre', () => {
  let harness: RouterTestingHarness;
  let router: Router;
  let store: AuthStore;
  let http: HttpTestingController;
  let practicas: jasmine.SpyObj<PracticaService>;
  let docentes: jasmine.SpyObj<DocenteService>;
  const gestion = routes.find(ruta => ruta.path === '' && ruta.children)!.children!;
  const alumno = routes.find(ruta => ruta.path === 'estudiante')!.children!;
  const profesor = routes.find(ruta => ruta.path === 'docente')!.children!;
  const vigenteUrl = `${environment.apiUrl}/practicas/15/evaluaciones/vigente`;

  beforeEach(() => {
    sessionStorage.setItem('access_token', 'synthetic');
    practicas = jasmine.createSpyObj<PracticaService>('Prácticas', ['obtenerDetalle', 'obtenerHistorial',
      'obtenerSeguimientos', 'obtenerMiPractica', 'obtenerHistorialEstados', 'cerrarPractica']);
    practicas.obtenerDetalle.and.returnValue(of(detalle));
    practicas.obtenerHistorial.and.returnValue(of({ id_practica: 15, items: [], limit: 50, offset: 0, hay_mas: false }));
    practicas.obtenerSeguimientos.and.returnValue(of({ id_practica: 15, items: [], limit: 50, offset: 0, hay_mas: false }));
    practicas.obtenerMiPractica.and.returnValue(of(estudiante)); practicas.obtenerHistorialEstados.and.returnValue(of([]));
    docentes = jasmine.createSpyObj<DocenteService>('Docentes', ['consultarAsignacion', 'obtener']);
    docentes.consultarAsignacion.and.returnValue(of({ id_practica: 15, docente_actual: null, docentes_disponibles: [] }));
    docentes.obtener.and.returnValue(of({ id_practica: 15, estado: 'EN_CURSO', estudiante: 'Estudiante sintético',
      centro_practica: 'Centro sintético', fecha_inicio: null, fecha_termino: '2020-01-01',
      cargo_funcion: null, descripcion: null, informe_estado: 'ENTREGADO', informe_version: 1, evaluacion_resultado: null }));
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(), provideHttpClientTesting(), provideIonicAngular(),
      provideRouter([
        gestion.find(ruta => ruta.path === 'notificaciones')!, gestion.find(ruta => ruta.path === 'practicas/:id')!,
        { ...alumno.find(ruta => ruta.path === 'notificaciones')!, path: 'estudiante/notificaciones' },
        { ...alumno.find(ruta => ruta.path === 'mi-practica')!, path: 'estudiante/mi-practica' },
        { ...profesor.find(ruta => ruta.path === 'notificaciones')!, path: 'docente/notificaciones' },
        { ...profesor.find(ruta => ruta.path === 'practicas/:id')!, path: 'docente/practicas/:id' },
        { path: 'home', component: DestinoPrueba }, { path: 'login', component: DestinoPrueba },
        { path: 'docente/practicas', component: DestinoPrueba }
      ]),
      { provide: PracticaService, useValue: practicas }, { provide: DocenteService, useValue: docentes },
      { provide: NotificacionService, useValue: { noLeidas: signal(0), estadoRegistroPush: signal('inactivo'),
        listar: () => of({ notificaciones: [aviso()], no_leidas: 0 }) } }
    ] });
    router = TestBed.inject(Router); store = TestBed.inject(AuthStore); http = TestBed.inject(HttpTestingController);
    store.setContexto(contexto);
  });
  afterEach(() => { harness?.fixture.destroy(); http.verify(); sessionStorage.removeItem('access_token'); });
  async function abrir(origen = '/notificaciones', item = aviso()): Promise<void> {
    harness = await RouterTestingHarness.create(origen);
    const pagina = harness.fixture.debugElement.query(By.directive(Notificaciones)).componentInstance as Notificaciones;
    pagina.abrir(item); await harness.fixture.whenStable(); harness.fixture.detectChanges();
  }
  function cierre(): CierrePractica | null {
    return harness.fixture.debugElement.query(By.directive(CierrePractica))?.componentInstance ?? null;
  }

  for (const resultado of ['APROBADO', 'CON_OBSERVACIONES', 'SIN_RESULTADO', 'VERSION_ANTERIOR']) {
    it(`un aviso histórico APROBADO solo habilita cierre con resultado vigente coherente: ${resultado}`, async () => {
      await abrir(); expect(router.url).toContain('/practicas/15');
      const componente = cierre()!; expect(componente).not.toBeNull();
      expect(componente.puedeFinalizar()).toBeFalse(); componente.finalizar();
      expect(practicas.cerrarPractica).not.toHaveBeenCalled(); http.expectNone(vigenteUrl);
      componente.consultarAprobacion(); const consulta = http.expectOne(vigenteUrl);
      expect(consulta.request.method).toBe('GET'); const respuesta = estado();
      if (resultado === 'CON_OBSERVACIONES') respuesta.resultado_vigente = { ...respuesta.resultado_vigente!, resultado, observaciones: 'Corregir informe' };
      if (resultado === 'SIN_RESULTADO') respuesta.resultado_vigente = null;
      if (resultado === 'VERSION_ANTERIOR') respuesta.resultado_vigente = { ...respuesta.resultado_vigente!, version: 0 };
      consulta.flush(respuesta); harness.fixture.detectChanges();
      expect(componente.puedeFinalizar()).toBe(resultado === 'APROBADO');
      expect(practicas.cerrarPractica).not.toHaveBeenCalled();
    });
  }

  for (const status of [401, 403, 404, 409]) {
    it(`una consulta académica vigente ${status} impide finalizar desde un aviso antiguo`, async () => {
      await abrir(); const componente = cierre()!; componente.consultarAprobacion();
      http.expectOne(vigenteUrl).flush({}, { status, statusText: 'Denied' });
      expect(componente.puedeFinalizar()).toBeFalse(); componente.finalizar();
      expect(practicas.cerrarPractica).not.toHaveBeenCalled();
    });
  }

  for (const status of [403, 404]) {
    it(`Gestor: práctica reasignada o inexistente (${status}) no muestra informe ni cierre`, async () => {
      practicas.obtenerDetalle.and.returnValue(throwError(() => new HttpErrorResponse({ status })));
      await abrir();
      expect(harness.fixture.nativeElement.textContent).toContain(status === 403 ? 'Acceso denegado' : 'La práctica no existe');
      expect(cierre()).toBeNull();
      expect(harness.fixture.debugElement.query(By.directive(InformeFinal))).toBeNull();
      expect(practicas.cerrarPractica).not.toHaveBeenCalled(); http.expectNone(vigenteUrl);
    });
    it(`Docente: práctica reasignada o inexistente (${status}) no muestra operaciones académicas`, async () => {
      store.setContexto({ ...contexto, roles: ['DOCENTE'] });
      docentes.obtener.and.returnValue(throwError(() => new HttpErrorResponse({ status })));
      await abrir('/docente/notificaciones', aviso('INFORME_FINAL_ENTREGADO'));
      expect(router.url).toBe('/docente/practicas/15');
      expect(harness.fixture.debugElement.query(By.directive(InformeFinal))).toBeNull();
      expect(harness.fixture.nativeElement.textContent).toContain(status === 403 ? 'DOCENTE activo' : 'no está asignada');
      http.expectNone(() => true);
    });
  }

  it('el Docente abre el informe desde entrega sin iniciar evaluación automáticamente', async () => {
    store.setContexto({ ...contexto, roles: ['DOCENTE'] });
    await abrir('/docente/notificaciones', aviso('INFORME_FINAL_ENTREGADO'));
    expect(router.url).toBe('/docente/practicas/15');
    expect(harness.fixture.debugElement.query(By.directive(InformeFinal))).not.toBeNull();
    const actividades = http.expectOne(r => r.url === `${environment.apiUrl}/practicas/15/entregas-academicas`);
    expect(actividades.request.method).toBe('GET');
    actividades.flush({ items: [], limit: 20, offset: 0, hay_mas: false });
    http.expectNone(() => true); expect(practicas.cerrarPractica).not.toHaveBeenCalled();
  });

  it('el estudiante consulta observaciones y disponibilidad de reentrega en el componente existente', async () => {
    store.setContexto({ ...contexto, roles: ['ESTUDIANTE'] });
    await abrir('/estudiante/notificaciones'); expect(router.url).toBe('/estudiante/mi-practica');
    const actividades = http.expectOne(r => r.url === `${environment.apiUrl}/practicas/15/entregas-academicas`);
    expect(actividades.request.method).toBe('GET'); actividades.flush({ items: [], limit: 20, offset: 0, hay_mas: false });
    const informe = harness.fixture.debugElement.query(By.directive(InformeFinal)).componentInstance as InformeFinal;
    informe.cargar();
    http.expectOne(`${environment.apiUrl}/practicas/15/informe-final`).flush({ id_practica: 15,
      id_documento: 9, version: 1, estado: 'ENTREGADO', habilitada: true, nombre: 'informe-sintetico.pdf',
      tamano: 100, fecha: '2026-12-01T12:00:00Z', fecha_habilitada: '2020-01-01', formato: 'PDF', mime_type: 'application/pdf' });
    const academico = estado(); academico.resultado_vigente = { ...academico.resultado_vigente!, resultado: 'CON_OBSERVACIONES', observaciones: 'Corregir el informe sintético' };
    http.expectOne(`${environment.apiUrl}/practicas/15/evaluaciones`).flush({ ...academico, historial: [] });
    harness.fixture.detectChanges();
    expect(informe.puedeEntregar()).toBeTrue();
    expect(harness.fixture.nativeElement.textContent).toContain('Corregir el informe sintético');
    expect(harness.fixture.nativeElement.querySelector('input[type="file"]')).not.toBeNull();
    expect(cierre()).toBeNull();
    http.expectNone(request => request.method !== 'GET');
  });

  for (const rol of ['ESTUDIANTE', 'DOCENTE']) {
    it(`la URL de gestión directa no evade guards para ${rol}`, async () => {
      store.setContexto({ ...contexto, roles: [rol] });
      harness = await RouterTestingHarness.create('/practicas/15');
      expect(router.url).toBe(rol === 'DOCENTE' ? '/docente/practicas' : '/home');
      expect(practicas.obtenerDetalle).not.toHaveBeenCalled(); expect(cierre()).toBeNull();
    });
  }

  it('sin sesión la apertura directa termina en login', async () => {
    sessionStorage.removeItem('access_token'); store.limpiar();
    harness = await RouterTestingHarness.create('/practicas/15');
    expect(router.url).toBe('/login'); expect(practicas.obtenerDetalle).not.toHaveBeenCalled();
  });
});
