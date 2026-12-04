import { verificarMaestroDetalle } from '../../../pages/gestion-estados/gestion-estados-render.spec';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { defineCustomElement as definirSelectPopover } from '@ionic/core/components/ion-select-popover.js';
import { of } from 'rxjs';
import { AuthStore } from '../../../core/store/auth.store';
import { IncidenciaPractica, PracticaEstadoResumen } from '../../../core/models/practica.models';
import { PracticaService } from '../../../core/services/practica.service';
import { EstadoAcademico, EvaluacionService } from '../../evaluaciones/evaluacion.service';
import { GestionEstados } from '../../../pages/gestion-estados/gestion-estados';
import { Seguimientos } from '../../../pages/seguimientos/seguimientos';
import { Incidencias } from '../../../pages/incidencias/incidencias';
import { renderizarEnViewport } from '../../../shared/testing/renderizar-viewport';

const vistas: { nombre: string; componente: Type<unknown> }[] = [
  { nombre: 'Estados', componente: GestionEstados },
  { nombre: 'Seguimientos', componente: Seguimientos },
  { nombre: 'Incidencias', componente: Incidencias }
];

function contrasteTexto(elemento: HTMLElement, ventana: Window): number {
  const luminancia = (color: string): number => {
    const canales = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(c => {
      const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return canales[0] * 0.2126 + canales[1] * 0.7152 + canales[2] * 0.0722;
  };
  let fondo: HTMLElement | null = elemento;
  while (fondo && ventana.getComputedStyle(fondo).backgroundColor === 'rgba(0, 0, 0, 0)') fondo = fondo.parentElement;
  if (!fondo) throw new Error('No se encontró un fondo opaco para medir el contraste');
  const valores = [luminancia(ventana.getComputedStyle(elemento).color), luminancia(ventana.getComputedStyle(fondo).backgroundColor)].sort((a, b) => a - b);
  return (valores[1] + 0.05) / (valores[0] + 0.05);
}

// Componentes reales y servicios simulados: no acredita escrituras ni integración con Supabase.
describe('Gestor · geometría de tablas operativas con nombres mixtos y estados diversos', () => {
  let fixture: ComponentFixture<unknown>;
  let frame: HTMLIFrameElement;
  afterEach(async () => {
    TestBed.inject(HttpTestingController).verify();
    fixture?.destroy();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    frame?.remove();
  });

  for (const vista of vistas) for (const ancho of [320, 768, 1280]) {
    it(`${vista.nombre} · acciones estables y legibles a ${ancho}px`, async () => {
      if (vista.componente === GestionEstados) {
        await verificarMaestroDetalle(ancho);
        return;
      }
      const nombreLargo = 'María Estudiante con nombres y apellidos extensos ' + 'Apellido'.repeat(8);
      const estados = ['EN_CURSO', 'EN_CURSO', 'EN_CURSO', 'APROBADA', 'REGISTRADA', 'FINALIZADA',
        ...Array.from({ length: 25 }, () => 'EN_CURSO')];
      const practicas: PracticaEstadoResumen[] = estados.map((estado, n) => ({
        id_practica: n + 1, id_estado: n + 1, estado, descripcion_estado: n % 2 ? 'Información completa del estado y sus condiciones de seguimiento. '.repeat(8) : 'Descripción breve.',
        es_final: estado === 'FINALIZADA', estudiante: n % 2 ? nombreLargo : 'Ana Soto',
        rut_estudiante: '11111111-1', centro_practica: n % 2 ? 'Centro de formación ' + 'Profesional'.repeat(8) : 'Centro',
        fecha_registro: '2026-01-01T12:00:00Z', fecha_actualizacion: '2026-01-01T12:00:00Z',
        fecha_inicio: '2026-01-01', fecha_termino: n < 2 ? '2020-01-01' : '2099-12-31',
        horas_semanales: 40, id_gestor: 1, gestor: 'Gestor sintético'
      }));
      const incidencias: IncidenciaPractica[] = practicas.map((p, n) => ({
        id_incidencia: n + 1, id_practica: n === 5 ? 999 : p.id_practica,
        id_usuario: 1, usuario: 'Cuenta sintética', fecha: p.fecha_registro,
        estado: n === 2 ? 'EN_REVISION' : n === 3 ? 'RESUELTA' : 'ABIERTA',
        prioridad: n % 2 ? 'CRITICA' : 'ALTA', descripcion: nombreLargo,
        fecha_resolucion: null, alerta: false, estudiante: p.estudiante,
        correo_estudiante: null, centro_practica: p.centro_practica
      }));
      const servicio = jasmine.createSpyObj<PracticaService>('PracticaService', [
        'listarPracticasParaGestion', 'listarEstados', 'listarIncidencias',
        'actualizarEstado', 'cerrarPractica', 'registrarSeguimiento', 'registrarIncidencia'
      ]);
      servicio.listarPracticasParaGestion.and.returnValue(of(practicas));
      servicio.listarEstados.and.returnValue(of([]));
      servicio.listarIncidencias.and.returnValue(of(incidencias));
      const aprobado: EstadoAcademico = {
        id_practica: 1, id_documento: 9, version: 1, estado_informe: 'ENTREGADO', evaluacion_pendiente: null,
        resultado_vigente: { id_evaluacion: 'sintetica', id_practica: 1, id_documento: 9, version: 1,
          id_docente: 20, estado: 'RESUELTA', resultado: 'APROBADO', observaciones: null, motivo: null,
          inicio: '2026-01-01T12:00:00Z', termino: '2026-01-02T12:00:00Z' }
      };
      const academico = jasmine.createSpyObj<EvaluacionService>('EvaluacionService', ['vigente']);
      academico.vigente.and.returnValue(of(aprobado));
      const router = jasmine.createSpyObj<Router>('Router', ['navigate']);
      router.navigate.and.returnValue(Promise.resolve(true));
      TestBed.configureTestingModule({ imports: [vista.componente], providers: [
        provideIonicAngular(), provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})), snapshot: { queryParamMap: convertToParamMap({}) } } },
        { provide: Router, useValue: router },
        { provide: PracticaService, useValue: servicio }, { provide: EvaluacionService, useValue: academico }
      ] });
      TestBed.inject(AuthStore).setContexto({
        usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
        roles: ['GESTOR'], perfil: null, practica_actual: null
      });
      fixture = TestBed.createComponent(vista.componente);
      fixture.detectChanges();
      const component = fixture.componentInstance;
      if (component instanceof GestionEstados) component.consultarAprobacion(practicas[0]);
      if (component instanceof Incidencias) component.soloPendientes = false;
      fixture.detectChanges();
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      frame = await renderizarEnViewport(root, ancho);
      const filas = Array.from(root.querySelectorAll<HTMLElement>('[data-registro]'));
      expect(filas.length).toBe(25);
      const operaciones = filas.map(f => f.querySelector<HTMLElement>('.compact-operations')!);
      for (const celda of operaciones) {
        const rect = celda.getBoundingClientRect();
        expect(Math.abs(rect.width - operaciones[0].getBoundingClientRect().width)).toBeLessThanOrEqual(1);
        expect(Math.abs(rect.left - operaciones[0].getBoundingClientRect().left)).toBeLessThanOrEqual(1);
      }
      for (const fila of filas) {
        expect(fila.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
        for (const boton of fila.querySelectorAll<HTMLElement>('ion-button')) {
          const rect = boton.getBoundingClientRect();
          expect(rect.height).toBeGreaterThanOrEqual(44);
          expect(rect.left).toBeGreaterThanOrEqual(0);
          expect(rect.right).toBeLessThanOrEqual(ancho + 1);
          const celda = boton.closest('.compact-operations')!.getBoundingClientRect();
          expect(rect.right).toBeLessThanOrEqual(celda.right + 1);
          if (ancho > 700) expect(rect.width).toBeLessThan(celda.width - 16);
          const nativo = boton.shadowRoot?.querySelector<HTMLElement>('.button-native');
          if (nativo) expect(nativo.scrollWidth).toBeLessThanOrEqual(nativo.clientWidth + 1);
          const nombreAccesible = nativo?.getAttribute('aria-label') ?? boton.getAttribute('aria-label') ?? boton.textContent;
          expect(nombreAccesible).toContain(boton.textContent!.trim());
        }
      }
      const botones = (n: number) => Array.from(operaciones[n].querySelectorAll<HTMLElement>('ion-button'));
      if (component instanceof Seguimientos) {
        expect(botones(0).map(b => b.textContent!.trim())).toEqual(['Registrar', 'Historial']);
        expect(botones(3).map(b => b.textContent!.trim())).toEqual(['Historial']);
        botones(0)[0].click();
        expect(router.navigate).toHaveBeenCalledWith(['/practicas', 1, 'seguimiento', 'nuevo'], {
          queryParams: { origen: 'seguimientos', vista: 'seguimientos' }
        });
      } else if (component instanceof Incidencias) {
        expect(botones(0).map(b => b.textContent!.trim())).toEqual(['Gestionar']);
        expect(botones(5).length).toBe(0);
        const ayudaGestion = operaciones[5].querySelector<HTMLDetailsElement>('.compact-management-help')!;
        expect(ayudaGestion.open).toBeFalse();
        const resumenGestion = ayudaGestion.querySelector('summary')!;
        expect(resumenGestion.textContent).toBe('No disponible');
        expect(resumenGestion.getAttribute('aria-label')).toContain('incidencia 6');
        expect(resumenGestion.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        expect(resumenGestion.tabIndex).toBe(0);
        expect(contrasteTexto(resumenGestion, frame.contentWindow!)).toBeGreaterThanOrEqual(4.5);
        resumenGestion.focus();
        expect(frame.contentDocument!.activeElement).toBe(resumenGestion);
        resumenGestion.click();
        expect(ayudaGestion.open).toBeTrue();
        expect(ayudaGestion.textContent).toContain('Esta práctica no está incluida en tu consulta de gestión actual.');
        resumenGestion.click();
        botones(0)[0].click();
        expect(router.navigate).toHaveBeenCalledWith(['/practicas', 1], {
          queryParams: { origen: 'incidencias', pendientes: '0', vista: 'incidencias', incidencia: 1 }
        });
        const select = root.querySelector<HTMLIonSelectElement>('.compact-practica-select')!;
        select.value = 2;
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const texto = select.shadowRoot?.querySelector<HTMLElement>('[part="text"]');
        expect(select.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
        expect(texto?.textContent).toContain(nombreLargo);
        expect(frame.contentWindow!.getComputedStyle(texto!).whiteSpace).toBe('normal');
        expect(select.interfaceOptions.cssClass).toBe('gestor-ui-modal gestor-practicas-select');
        // Contenido Ionic real del desplegable en el mismo viewport; sin seleccionar ni escribir.
        const panel = frame.contentDocument!.createElement('section');
        panel.className = 'gestor-ui-modal gestor-practicas-select';
        definirSelectPopover();
        const opciones = document.createElement('ion-select-popover');
        opciones.options = [
          { text: nombreLargo, value: '2', checked: true, disabled: false },
          { text: 'Ana Soto', value: '1', checked: false, disabled: false }
        ];
        panel.append(opciones); frame.contentDocument!.body.append(panel);
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const etiqueta = opciones.querySelector<HTMLElement>('.select-option-label')!;
        expect(etiqueta.textContent).toBe(nombreLargo);
        expect(frame.contentWindow!.getComputedStyle(etiqueta).whiteSpace).toBe('normal');
        expect(opciones.scrollWidth).toBeLessThanOrEqual(ancho + 1);
        expect(etiqueta.scrollWidth).toBeLessThanOrEqual(etiqueta.clientWidth + 1);

      }
      const foco = botones(0)[0];
      (foco.shadowRoot?.querySelector<HTMLElement>('button') ?? foco).focus();
      expect(frame.contentDocument!.activeElement === foco || frame.contentDocument!.activeElement === foco.shadowRoot?.querySelector('button')).toBeTrue();
      const scroll = root.querySelector('ion-content')?.shadowRoot?.querySelector<HTMLElement>('.inner-scroll');
      expect(scroll?.scrollWidth ?? ancho).toBeLessThanOrEqual(ancho + 1);
      console.log('GEOMETRIA ' + JSON.stringify({ vista: vista.nombre, ancho,
        columnaAcciones: Math.round(operaciones[0].getBoundingClientRect().width),
        alturasBotones: botones(0).map(b => Math.round(b.getBoundingClientRect().height)),
        alturaFilaCorta: Math.round(filas[0].getBoundingClientRect().height),
        alturaFilaLarga: Math.round(filas[1].getBoundingClientRect().height)
      }));
      // El número de página nunca se interpone entre botones en filas distintas en escritorio.
      const paginador = root.querySelector<HTMLElement>('.compact-pagination > .compact-actions')!;
      const anterior = paginador.querySelector<HTMLIonButtonElement>('ion-button:first-child')!;
      const siguiente = paginador.querySelector<HTMLIonButtonElement>('ion-button:last-child')!;
      const numero = paginador.querySelector('span')!;
      const a = anterior.getBoundingClientRect(), n = numero.getBoundingClientRect(), b = siguiente.getBoundingClientRect();
      expect(anterior.disabled).toBeTrue(); expect(siguiente.disabled).toBeFalse();
      expect(a.height).toBeGreaterThanOrEqual(44); expect(b.height).toBeGreaterThanOrEqual(44);
      if (ancho > 600) {
        expect(Math.abs(a.top - b.top)).toBeLessThanOrEqual(1);
        expect(n.left).toBeGreaterThanOrEqual(a.right);
        expect(b.left).toBeGreaterThanOrEqual(n.right);
        expect(n.top).toBeGreaterThanOrEqual(a.top);
        expect(n.bottom).toBeLessThanOrEqual(a.bottom);
      } else {
        expect(n.bottom).toBeLessThanOrEqual(a.top);
        expect(Math.abs(a.top - b.top)).toBeLessThanOrEqual(1);
      }
      expect(paginador.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
      siguiente.click(); fixture.detectChanges();
      await fixture.whenStable();
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      if (component instanceof GestionEstados || component instanceof Seguimientos || component instanceof Incidencias) {
        expect(component.paginaCompacta.pagina).toBe(2);
        expect(component.paginaCompacta.items.length).toBe(6);
      }
      expect(servicio.listarPracticasParaGestion).toHaveBeenCalledTimes(1);
      expect(servicio.actualizarEstado).not.toHaveBeenCalled();
      expect(servicio.cerrarPractica).not.toHaveBeenCalled();
      expect(servicio.registrarSeguimiento).not.toHaveBeenCalled();
      expect(servicio.registrarIncidencia).not.toHaveBeenCalled();
    });
  }
});
