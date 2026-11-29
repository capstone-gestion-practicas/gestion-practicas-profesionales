import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { of, throwError } from 'rxjs';
import { PracticaResumen } from '../../core/models/practica.models';
import { PracticaService } from '../../core/services/practica.service';
import { AuthStore } from '../../core/store/auth.store';
import { CLAVE_ESPACIO_TRABAJO } from '../../core/navigation/espacio-gestor';
import { renderizarEnViewport } from '../../shared/testing/renderizar-viewport';
import { PracticasListado } from './practicas-listado';

describe('Prácticas · presentación exclusiva del listado del Gestor', () => {
  let fixture: ComponentFixture<PracticasListado>;
  let servicio: jasmine.SpyObj<PracticaService>;
  let router: jasmine.SpyObj<Router>;
  let frame: HTMLIFrameElement | undefined;
  let espacioAnterior: string | null;
  const datos: PracticaResumen[] = ['EN_CURSO', 'APROBADA', 'FINALIZADA'].map((estado, i) => ({
    id_practica: i + 1,
    estudiante: { id_estudiante: i + 1, nombre: i === 0 ? 'Ana Soto' :
      'Estudiante sintético con apellidos extensos ' + 'ApellidoExtenso'.repeat(6) },
    centro_practica: i === 0 ? 'Centro' : 'Centro de formación ' + 'ProfesionalExtenso'.repeat(8),
    estado: { id_estado: i + 1, nombre: estado, es_final: estado === 'FINALIZADA' },
    fecha_inicio: '2026-01-01', fecha_termino: '2026-12-31',
    fecha_registro: '2026-01-01T12:00:00Z', fecha_ultimo_cambio_estado: null,
    rut_estudiante: '11111111-1', id_gestor: 1, gestor: 'Gestor sintético'
  }));

  beforeEach(() => {
    espacioAnterior = sessionStorage.getItem(CLAVE_ESPACIO_TRABAJO);
    sessionStorage.removeItem(CLAVE_ESPACIO_TRABAJO);
    servicio = jasmine.createSpyObj<PracticaService>('PracticaService', [
      'listar', 'obtenerResumenIncidenciasPendientes'
    ]);
    servicio.listar.and.callFake((limit = 50, offset = 0) => of({
      items: datos, limit, offset, hay_mas: offset === 0
    }));
    servicio.obtenerResumenIncidenciasPendientes.and.returnValue(of({
      items: [{ id_practica: 1, pendientes: 3, en_atencion: 1,
        fecha_pendiente_antigua: '2026-01-01T12:00:00Z' }],
      limit: 100, offset: 0, hay_mas: false
    }));
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    TestBed.configureTestingModule({ imports: [PracticasListado], providers: [
      provideIonicAngular(), provideHttpClient(), provideHttpClientTesting(),
      { provide: PracticaService, useValue: servicio }, { provide: Router, useValue: router }
    ] });
    TestBed.inject(AuthStore).setContexto({
      usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
      roles: ['GESTOR'], perfil: null, practica_actual: null
    });
  });

  afterEach(async () => {
    TestBed.inject(HttpTestingController).verify();
    fixture?.destroy();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    frame?.remove(); frame = undefined;
    if (espacioAnterior === null) sessionStorage.removeItem(CLAVE_ESPACIO_TRABAJO);
    else sessionStorage.setItem(CLAVE_ESPACIO_TRABAJO, espacioAnterior);
  });

  function crear(): HTMLElement {
    fixture = TestBed.createComponent(PracticasListado);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  for (const ancho of [320, 768, 1280]) {
    it(`alinea controles, columnas y acciones con datos extensos a ${ancho}px`, async () => {
      const root = crear();
      await fixture.whenStable();
      frame = await renderizarEnViewport(root, ancho);
      const win = frame.contentWindow!;
      const rut = root.querySelector<HTMLInputElement>('#rut-busqueda')!;
      const estado = root.querySelector<HTMLSelectElement>('#estado-filtro')!;
      const filtros = root.querySelector('form')!;
      const controles = Array.from(filtros.querySelectorAll<HTMLElement>('.controls ion-button'));
      if (ancho > 700) {
        for (const control of [estado, ...controles]) {
          expect(Math.abs(control.getBoundingClientRect().bottom - rut.getBoundingClientRect().bottom))
            .withContext('borde inferior de los filtros y acciones').toBeLessThanOrEqual(1);
        }
      }
      expect(root.querySelectorAll('#rut-ayuda').length).toBe(1);
      expect(root.querySelector('#rut-ayuda')!.parentElement).toBe(filtros);
      const filas = Array.from(root.querySelectorAll<HTMLElement>('tr[data-registro]'));
      const cabeceras = Array.from(root.querySelectorAll<HTMLElement>('thead th'));
      expect(filas.length).toBe(3);
      for (const fila of filas) {
        expect(fila.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
        const celdas = Array.from(fila.querySelectorAll<HTMLElement>('td'));
        if (ancho > 700) {
          celdas.forEach((celda, i) => {
            expect(Math.abs(celda.getBoundingClientRect().left - cabeceras[i].getBoundingClientRect().left))
              .toBeLessThanOrEqual(1);
            expect(Math.abs(celda.getBoundingClientRect().width - cabeceras[i].getBoundingClientRect().width))
              .toBeLessThanOrEqual(1);
          });
        }
        expect(fila.querySelector('td[data-label="Período"] details')).toBeNull();
        expect(fila.querySelector('td.compact-identity details')).not.toBeNull();
      }
      expect(filas[1].querySelector('.compact-link')!.textContent).toBe(datos[1].estudiante.nombre);
      expect(filas[1].querySelector('[data-label="Centro"]')!.textContent).toBe(datos[1].centro_practica);
      const acciones = filas[0].querySelectorAll<HTMLIonButtonElement>('.listado-actions ion-button');
      expect(Array.from(acciones, b => b.textContent!.trim())).toEqual(['Seguimiento', 'Incidencia']);
      for (const accion of acciones) {
        expect(accion.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        expect(accion.getBoundingClientRect().height).toBeLessThanOrEqual(45);
        const nativo = accion.shadowRoot?.querySelector('button') ?? accion;
        expect(nativo.getAttribute('aria-label')!.toLowerCase()).toContain(accion.textContent!.trim().toLowerCase());
        expect(nativo.getAttribute('aria-label')).toContain('práctica 1');
      }
      for (const fila of filas.slice(1)) {
        expect(fila.querySelector('.listado-actions')).toBeNull();
        expect(fila.querySelector('.registro-no-disponible')!.textContent).toContain('en curso');
      }
      const pendientes = filas[0].querySelector<HTMLElement>('.badge-pendiente')!;
      expect(pendientes.classList.contains('badge')).toBeTrue();
      expect(pendientes.textContent).toContain('Pendientes: 3');
      expect(filas[0].querySelector('.badge-gestion')!.textContent).toContain('En gestión: 1');
      expect(filas[1].querySelector('.sin-pendientes')!.textContent).toContain('Pendientes: 0');
      const summary = filas[0].querySelector<HTMLElement>('summary')!;
      summary.focus();
      expect(frame.contentDocument!.activeElement).toBe(summary);
      expect(parseFloat(win.getComputedStyle(summary).outlineWidth)).toBeGreaterThanOrEqual(2);
      summary.click();
      expect(filas[0].querySelector<HTMLDetailsElement>('details')!.open).toBeTrue();
      expect(filas[0].textContent).toContain('Gestor: Gestor sintético');
      const pagina = root.querySelector<HTMLElement>('.listado-pagination')!;
      const botonesPagina = pagina.querySelectorAll<HTMLIonButtonElement>('ion-button');
      const numero = pagina.querySelector('span')!;
      expect(botonesPagina[0].disabled).toBeTrue(); expect(botonesPagina[1].disabled).toBeFalse();
      const a = botonesPagina[0].getBoundingClientRect();
      const b = botonesPagina[1].getBoundingClientRect();
      const n = numero.getBoundingClientRect();
      expect(Math.abs(a.top - b.top)).toBeLessThanOrEqual(1);
      if (ancho > 480) { expect(n.left).toBeGreaterThanOrEqual(a.right); expect(n.right).toBeLessThanOrEqual(b.left); }
      else expect(n.bottom).toBeLessThanOrEqual(a.top);
      for (const control of root.querySelectorAll<HTMLElement>('input, select, summary, button, ion-button')) {
        if (control.checkVisibility()) expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
      frame.contentDocument!.documentElement.style.fontSize = '200%';
      for (const elemento of [filtros, pagina, ...filas]) {
        expect(elemento.scrollWidth).withContext(elemento.className).toBeLessThanOrEqual(elemento.clientWidth + 1);
        expect(elemento.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
      }
      frame.contentDocument!.documentElement.style.fontSize = '';
      expect(servicio.listar).toHaveBeenCalledOnceWith(50, 0, undefined);
      expect(servicio.obtenerResumenIncidenciasPendientes).toHaveBeenCalledOnceWith(100, 0);
      acciones[0].click();
      expect(router.navigate).toHaveBeenCalledWith(['/practicas', 1, 'seguimiento', 'nuevo'], {
        queryParams: { origen: 'practicas', vista: 'seguimientos' }
      });
      acciones[1].click();
      expect(router.navigate).toHaveBeenCalledWith(['/practicas', 1, 'incidencias', 'nueva'], {
        queryParams: { origen: 'practicas', vista: 'incidencias' }
      });
      const alturas = Array.from(acciones, el => Math.round(el.getBoundingClientRect().height));
      botonesPagina[1].click(); fixture.detectChanges();
      expect(servicio.listar).toHaveBeenCalledWith(50, 50, undefined);
      expect(servicio.obtenerResumenIncidenciasPendientes).toHaveBeenCalledTimes(1);
      console.log('LISTADO_GEOMETRIA ' + JSON.stringify({ ancho,
        alturaBotones: alturas,
        filtros: Math.round(filtros.getBoundingClientRect().height) }));
    });
  }

  it('conserva el error independiente del resumen sin representar ceros', () => {
    servicio.obtenerResumenIncidenciasPendientes.and.returnValue(throwError(() => new Error('Fallo sintético')));
    const root = crear();
    expect(root.querySelectorAll('tr[data-registro]').length).toBe(3);
    expect(root.querySelector('.badge-pendiente')).toBeNull();
    expect(root.textContent).toContain('Incidencias no disponibles');
    expect(root.textContent).toContain('Reintentar incidencias');
  });

  for (const rol of ['ADMINISTRADOR', 'DOCENTE', 'ESTUDIANTE']) {
    it(`mantiene la presentación alternativa del rol ${rol}`, () => {
      const auth = TestBed.inject(AuthStore);
      auth.setContexto({ ...auth.contexto()!, roles: [rol] });
      const root = crear();
      expect(root.querySelector('.gestor-listado')).toBeNull();
      expect(root.querySelector('.listado-table')).toBeNull();
      expect(root.querySelectorAll('ion-card').length).toBe(3);
      expect(root.querySelector('.listado-pagination')).toBeNull();
      expect(root.querySelector('#rut-ayuda')!.parentElement!.classList.contains('compact-field')).toBeTrue();
    });
  }
});
