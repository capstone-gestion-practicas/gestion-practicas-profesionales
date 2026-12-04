import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { PracticaDetalleGestionResponse } from '../../core/models/practica.models';
import { PracticaService } from '../../core/services/practica.service';
import { SesionService } from '../../core/session/sesion.service';
import { AuthStore } from '../../core/store/auth.store';
import { PracticaDetalle } from '../../pages/practica-detalle/practica-detalle';
import { DocenteService } from '../docente/docente.service';
import { environment } from '../../../environments/environment';

describe('Sección EAI en el detalle Gestor', () => {
  let fixture: ComponentFixture<PracticaDetalle>; let http: HttpTestingController; let espacio: string | null;
  let practicas: jasmine.SpyObj<PracticaService>;
  const detalle: PracticaDetalleGestionResponse = { id_practica: 7, estudiante: { id_estudiante: 21, nombre: 'Estudiante sintético' },
    centro_practica: { id_centro: 1, nombre: 'Centro sintético' }, fecha_registro: '2026-01-01T10:00:00Z',
    estado: { id_estado: 4, nombre: 'EN_CURSO', es_final: false }, fecha_ultimo_cambio_estado: null,
    fecha_inicio: null, fecha_termino: null, horas: null, cargo_funcion: null, descripcion: null };
  beforeEach(async () => {
    espacio = sessionStorage.getItem('practicalink-workspace'); sessionStorage.setItem('practicalink-workspace', 'GESTOR');
    practicas = jasmine.createSpyObj<PracticaService>('PracticaService', ['obtenerDetalle', 'obtenerHistorial', 'obtenerSeguimientos', 'obtenerIncidencias']);
    practicas.obtenerDetalle.and.returnValue(of(detalle));
    const page = { id_practica: 7, items: [], limit: 50, offset: 0, hay_mas: false };
    practicas.obtenerHistorial.and.returnValue(of(page)); practicas.obtenerSeguimientos.and.returnValue(of(page)); practicas.obtenerIncidencias.and.returnValue(of(page));
    const docentes = jasmine.createSpyObj<DocenteService>('DocenteService', ['consultarAsignacion']);
    docentes.consultarAsignacion.and.returnValue(of({ id_practica: 7, docente_actual: null, docentes_disponibles: [] }));
    await TestBed.configureTestingModule({ imports: [PracticaDetalle], providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: PracticaService, useValue: practicas }, { provide: DocenteService, useValue: docentes },
      { provide: SesionService, useValue: jasmine.createSpyObj('SesionService', ['cerrar']) },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: '7' })), snapshot: { queryParamMap: convertToParamMap({}) } } },
      { provide: Router, useValue: jasmine.createSpyObj('Router', ['navigate']) }
    ] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { fixture?.destroy(); http.verify(); if (espacio === null) sessionStorage.removeItem('practicalink-workspace'); else sessionStorage.setItem('practicalink-workspace', espacio); });
  function montar(roles = ['GESTOR']) {
    TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 10, nombre: 'Gestor', apellido: 'Sintético', correo: 'gestor@example.test' }, roles, perfil: null, practica_actual: null });
    fixture = TestBed.createComponent(PracticaDetalle); fixture.detectChanges();
  }
  it('mantiene InformeFinal, docente y contactos; EAI no consulta hasta activarlo', () => {
    montar(); const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('app-eai-consulta-gestor')).not.toBeNull(); expect(root.querySelector('app-informe-final')).not.toBeNull();
    expect(root.querySelector('#detalle-tab-seguimientos')).not.toBeNull(); expect(root.querySelector('app-docente-asignacion')).not.toBeNull();
    http.expectNone(() => true);
    const button = Array.from(root.querySelectorAll('button')).find(b => b.textContent?.includes('Consultar entregas académicas'))!; button.click(); fixture.detectChanges();
    const req = http.expectOne(r => r.url === `${environment.apiUrl}/practicas/7/entregas-academicas`);
    expect(req.request.method).toBe('GET'); req.flush({ items: [], limit: 20, offset: 0, hay_mas: false });
    http.expectNone(r => r.method !== 'GET');
  });
  for (const roles of [['ADMINISTRADOR'], ['GESTOR', 'ADMINISTRADOR']]) {
    it(`no monta la sección en espacio Administrador (${roles.join(',')})`, () => {
      sessionStorage.setItem('practicalink-workspace', 'ADMINISTRADOR'); montar(roles);
      expect(fixture.nativeElement.querySelector('app-eai-consulta-gestor')).toBeNull(); http.expectNone(() => true);
    });
  }
  it('no monta EAI al denegarse el detalle de una práctica no asignada', () => {
    practicas.obtenerDetalle.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))); montar();
    expect(fixture.nativeElement.querySelector('app-eai-consulta-gestor')).toBeNull(); http.expectNone(() => true);
  });
});
