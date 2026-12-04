import { renderizarEnViewport } from '../../../shared/testing/renderizar-viewport';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Type } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { of } from 'rxjs';
import { PracticaService } from '../../../core/services/practica.service';
import { RevisionService } from '../../../core/services/revision.service';
import { AuthStore } from '../../../core/store/auth.store';
import { PracticaEstadoResumen, PracticaResumen, IncidenciaPractica } from '../../../core/models/practica.models';
import { PracticasListado } from '../../../pages/practicas-listado/practicas-listado';
import { GestionEstados } from '../../../pages/gestion-estados/gestion-estados';
import { Seguimientos } from '../../../pages/seguimientos/seguimientos';
import { Incidencias } from '../../../pages/incidencias/incidencias';
import { Revisiones } from '../../../pages/revisiones/revisiones';

const vistas: { nombre: string; componente: Type<unknown>; registros: string; filtros: string }[] = [
  { nombre: 'Prácticas', componente: PracticasListado, registros: 'ion-card:has(h2)', filtros: 'form' },
  { nombre: 'Estados', componente: GestionEstados, registros: '.practice-card', filtros: 'ion-searchbar' },
  { nombre: 'Seguimientos', componente: Seguimientos, registros: '.practice-card', filtros: '.compact-filters' },
  { nombre: 'Incidencias', componente: Incidencias, registros: '.incident-card', filtros: '.pending-summary' },
  { nombre: 'Solicitudes', componente: Revisiones, registros: '.tabla-solicitudes tbody tr, .solicitud-tarjeta', filtros: '.controles' }
];

describe('Gestor · densidad medida en componentes reales con datos sintéticos', () => {
  let fixture: ComponentFixture<unknown>;
  let frame: HTMLIFrameElement;
  afterEach(() => { TestBed.inject(HttpTestingController).verify(); fixture?.destroy(); frame?.remove(); });

  for (const vista of vistas) for (const ancho of [320, 768, 1280]) for (const cantidad of [10, 100, 500]) {
    it(`${vista.nombre} · ${cantidad} registros · ${ancho}px`, async () => {
      const practicas: PracticaEstadoResumen[] = Array.from({ length: cantidad }, (_, n) => ({
        id_practica: n + 1, id_estado: 5, estado: 'EN_CURSO', descripcion_estado: null, es_final: false,
        estudiante: `Estudiante sintético de nombre extenso ${String(n + 1).padStart(3, '0')}`,
        rut_estudiante: '11111111-1', centro_practica: 'Centro sintético de formación profesional',
        fecha_registro: '2026-11-01T12:00:00Z', fecha_actualizacion: '2026-11-01T12:00:00Z',
        fecha_inicio: '2026-11-01', fecha_termino: '2099-12-31', horas_semanales: 40,
        id_gestor: 1, gestor: 'Gestor sintético'
      }));
      const listado: PracticaResumen[] = practicas.slice(0, 50).map(p => ({
        ...p, estudiante: { id_estudiante: p.id_practica, nombre: p.estudiante },
        estado: { id_estado: 5, nombre: p.estado, es_final: false }, fecha_ultimo_cambio_estado: p.fecha_registro
      }));
      const incidencias: IncidenciaPractica[] = practicas.map(p => ({
        id_incidencia: p.id_practica, id_practica: p.id_practica, id_usuario: 1, usuario: 'Gestor sintético',
        fecha: p.fecha_registro, descripcion: 'Situación sintética que requiere atención y seguimiento.',
        prioridad: 'ALTA', estado: 'ABIERTA', fecha_resolucion: null, alerta: true,
        estudiante: p.estudiante, correo_estudiante: 'estudiante@example.invalid', centro_practica: p.centro_practica
      }));
      const servicio = jasmine.createSpyObj<PracticaService>('PracticaService', [
        'listar', 'listarPracticasParaGestion', 'listarEstados', 'obtenerResumenIncidenciasPendientes', 'listarIncidencias'
      ]);
      servicio.listar.and.returnValue(of({ items: listado, limit: 50, offset: 0, hay_mas: cantidad > 50 }));
      servicio.listarPracticasParaGestion.and.returnValue(of(practicas));
      servicio.listarEstados.and.returnValue(of([]));
      servicio.obtenerResumenIncidenciasPendientes.and.returnValue(of({ items: [], limit: 100, offset: 0, hay_mas: false }));
      servicio.listarIncidencias.and.returnValue(of(incidencias));
      TestBed.configureTestingModule({ imports: [vista.componente], providers: [
        provideIonicAngular(), provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})), snapshot: { queryParamMap: convertToParamMap({}) } } },
        { provide: PracticaService, useValue: servicio },
        { provide: RevisionService, useValue: { listar: () => of(practicas) } }
      ] });
      TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
        roles: ['GESTOR'], perfil: null, practica_actual: null });
      fixture = TestBed.createComponent(vista.componente); fixture.detectChanges(); await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      frame = await renderizarEnViewport(root, ancho);
      const doc = frame.contentDocument!;
      const compactos = root.querySelectorAll<HTMLElement>('[data-registro]');
      const registros = Array.from(compactos.length ? compactos : root.querySelectorAll<HTMLElement>(vista.registros))
        .filter(el => el.getBoundingClientRect().height > 0);
      const rects = registros.map(el => el.getBoundingClientRect());
      expect(rects.length).toBeGreaterThanOrEqual(10);
      expect(rects.every(r => r.width > 0)).toBeTrue();
      expect(rects.every(r => r.left >= 0 && r.right <= ancho + 1)).withContext('filas dentro del viewport').toBeTrue();
      const control = root.querySelector<HTMLElement>(vista.filtros);
      console.log('DENSIDAD ' + JSON.stringify({ vista: vista.nombre, ancho, cantidad,
        renderizados: rects.length, alturaMedia: Math.round(rects.reduce((s, r) => s + r.height, 0) / rects.length),
        visibles: rects.filter(r => r.top >= 0 && r.bottom <= 800).length,
        desplazamiento10: Math.round(Math.max(0, rects[9].bottom - 800)),
        filtros: Math.round(control?.getBoundingClientRect().height ?? 0),
        desborde: Math.round(Math.max(0, ...rects.map(r => r.right - ancho))) }));
      const controles = registros.flatMap(el => Array.from(el.querySelectorAll<HTMLElement>('button, ion-button, summary')))
        .filter(el => el.getBoundingClientRect().height > 0);
      for (const control of controles) expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      const foco = controles[0];
      if (foco) {
        const destino = foco.shadowRoot?.querySelector<HTMLElement>('button') ?? foco;
        destino.focus();
        expect(doc.activeElement === foco || doc.activeElement === destino).withContext('control operable por foco').toBeTrue();
      }
      doc.documentElement.style.fontSize = '200%';
      for (const registro of registros) {
        const rect = registro.getBoundingClientRect();
        expect(rect.left).toBeGreaterThanOrEqual(0); expect(rect.right).toBeLessThanOrEqual(ancho + 1);
      }
      const scroll = root.querySelector('ion-content')?.shadowRoot?.querySelector<HTMLElement>('.inner-scroll');
      if (scroll) expect(scroll.scrollWidth).withContext('sin desplazamiento horizontal con texto al 200%').toBeLessThanOrEqual(ancho + 1);
      if (vista.nombre === 'Prácticas') expect(servicio.listar).toHaveBeenCalledOnceWith(50, 0, undefined);
      if (['Estados', 'Seguimientos', 'Incidencias'].includes(vista.nombre)) expect(servicio.listarPracticasParaGestion).toHaveBeenCalledOnceWith();
      if (vista.nombre === 'Incidencias') expect(servicio.listarIncidencias).toHaveBeenCalledOnceWith();
    });
  }
});
