import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { of } from 'rxjs';
import { AuthStore } from '../../core/store/auth.store';
import { PracticaEstadoResumen } from '../../core/models/practica.models';
import { PracticaService } from '../../core/services/practica.service';
import { EstadoAcademico, EvaluacionService } from '../../features/evaluaciones/evaluacion.service';
import { renderizarEnViewport } from '../../shared/testing/renderizar-viewport';
import { GestionEstados } from './gestion-estados';

function contraste(color: string, fondo: string): number {
  const luminancia = (valor: string) => {
    const c = valor.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(n => {
      const v = n / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  };
  const valores = [luminancia(color), luminancia(fondo)].sort((a, b) => a - b);
  return (valores[1] + 0.05) / (valores[0] + 0.05);
}

/** Regresión de la presentación Gestor real con servicios simulados, sin backend ni escrituras. */
export async function verificarMaestroDetalle(ancho: number): Promise<void> {
  const clave = 'practicalink-gestor-estados:1';
  const anterior = sessionStorage.getItem(clave);
  sessionStorage.removeItem(clave);
  const practicas: PracticaEstadoResumen[] = Array.from({ length: 31 }, (_, n) => ({
    id_practica: n + 1, id_estado: n < 3 ? 5 : 4, estado: n < 3 ? 'EN_CURSO' : n === 3 ? 'APROBADA' : 'FINALIZADA',
    descripcion_estado: 'Información completa del estado. '.repeat(n % 2 ? 20 : 1), es_final: n > 3,
    estudiante: n % 2 ? 'Estudiante con nombres y apellidos extensos ' + 'Apellido'.repeat(8) : 'Ana Soto',
    rut_estudiante: '11111111-1', centro_practica: n % 2 ? 'Centro de formación ' + 'Profesional'.repeat(8) : 'Centro',
    fecha_inicio: '2026-01-01', fecha_termino: n < 2 ? '2020-01-01' : '2099-12-31',
    fecha_registro: '2026-01-01T12:00:00Z', fecha_actualizacion: '2026-01-01T12:00:00Z',
    horas_semanales: 40, id_gestor: 1, gestor: 'Gestor sintético'
  }));
  const servicio = jasmine.createSpyObj<PracticaService>('PracticaService', [
    'listarPracticasParaGestion', 'listarEstados', 'obtenerHistorialEstados',
    'actualizarEstado', 'cerrarPractica', 'iniciarPractica'
  ]);
  servicio.listarPracticasParaGestion.and.returnValue(of(practicas));
  servicio.listarEstados.and.returnValue(of([]));
  servicio.obtenerHistorialEstados.and.returnValue(of([]));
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
  TestBed.configureTestingModule({ imports: [GestionEstados], providers: [
    provideIonicAngular(), provideHttpClient(), provideHttpClientTesting(),
    { provide: PracticaService, useValue: servicio }, { provide: EvaluacionService, useValue: academico },
    { provide: Router, useValue: router },
    { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) }, queryParamMap: of(convertToParamMap({})) } }
  ] });
  TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
    roles: ['GESTOR'], perfil: null, practica_actual: null });
  const fixture = TestBed.createComponent(GestionEstados);
  let frame: HTMLIFrameElement | undefined;
  try {
    fixture.detectChanges(); await fixture.whenStable();
    const component = fixture.componentInstance;
    const root = fixture.nativeElement as HTMLElement;
    expect(component.practicaEnPanel).toBeNull();
    expect(root.querySelector('#gestor-estados-panel')!.textContent).toContain('Selecciona una práctica');
    frame = await renderizarEnViewport(root, ancho);
    const lista = root.querySelector<HTMLElement>('.lifecycle-list')!;
    const panel = root.querySelector<HTMLElement>('.lifecycle-panel')!;
    const filas = Array.from(root.querySelectorAll<HTMLButtonElement>('.lifecycle-select'));
    expect(filas.length).toBe(25);
    expect(new Set(component.paginaCompacta.items.map(p => p.id_practica)).size).toBe(25);
    expect(filas[0].textContent).toContain('Revisar término');
    expect(filas[2].textContent).not.toContain('Revisar término');
    if (ancho > 900) expect(panel.getBoundingClientRect().left).toBeGreaterThan(lista.getBoundingClientRect().right);
    else expect(panel.getBoundingClientRect().top).toBeGreaterThan(lista.getBoundingClientRect().bottom);
    for (const fila of filas) {
      expect(fila.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(fila.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
    }
    const acciones = () => Array.from(panel.querySelectorAll<HTMLIonButtonElement>('.lifecycle-operations ion-button'));
    filas[0].click(); fixture.detectChanges();
    expect(filas[0].getAttribute('aria-pressed')).toBe('true');
    expect(acciones().map(b => b.textContent!.trim())).toEqual(['Actualizar estado', 'Historial', 'Consulta académica', 'Finalizar']);
    expect(acciones()[3].disabled).toBeTrue();
    component.consultarAprobacion(practicas[0]); fixture.detectChanges();
    expect(acciones()[3].disabled).toBeFalse();
    filas[0].focus();
    const estilo = frame.contentWindow!.getComputedStyle(filas[0]);
    expect(parseFloat(estilo.outlineWidth)).toBeGreaterThanOrEqual(2);
    const margenFoco = parseFloat(estilo.outlineWidth) + parseFloat(estilo.outlineOffset);
    expect(filas[0].getBoundingClientRect().left - lista.getBoundingClientRect().left).toBeGreaterThanOrEqual(margenFoco);
    expect(lista.getBoundingClientRect().right - filas[0].getBoundingClientRect().right).toBeGreaterThanOrEqual(margenFoco);
    expect(contraste(estilo.color, estilo.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    filas[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(component.practicaEnPanel?.id_practica).toBe(2);
    expect(frame.contentDocument!.activeElement).toBe(filas[1]);
    expect(filas.filter(b => b.tabIndex === 0).length).toBe(1);
    expect(acciones()[3].disabled).toBeTrue();
    const ayuda = panel.querySelector<HTMLDetailsElement>('.compact-state-help')!;
    expect(ayuda.open).toBeFalse();
    expect(contraste(frame.contentWindow!.getComputedStyle(ayuda.querySelector('summary')!).color, frame.contentWindow!.getComputedStyle(panel).backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(ayuda.querySelector('p')!.checkVisibility()).toBeFalse();
    expect(ayuda.querySelector('p')!.textContent).toBe(practicas[1].descripcion_estado!);
    ayuda.querySelector('summary')!.click(); expect(ayuda.open).toBeTrue();
    expect(ayuda.querySelector('p')!.checkVisibility()).toBeTrue();
    ayuda.querySelector('summary')!.click();
    component.alternarHistorial(practicas[1]); fixture.detectChanges();
    expect(panel.querySelector('.history-panel')?.textContent).toContain('Aún no hay cambios');
    expect(servicio.obtenerHistorialEstados).toHaveBeenCalledOnceWith(2);
    filas[3].click(); fixture.detectChanges();
    await fixture.whenStable();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    expect(acciones().map(b => b.textContent!.trim())).toEqual(['Actualizar estado', 'Historial']);
    expect(panel.querySelector('.history-panel')).toBeNull();
    expect(router.navigate).not.toHaveBeenCalled();
    expect(academico.vigente).toHaveBeenCalledTimes(1);
    expect(acciones().every(b => b.checkVisibility({ visibilityProperty: true }))).toBeTrue();
    for (const control of panel.querySelectorAll<HTMLElement>('button, ion-button, summary')) {
      if (!control.checkVisibility({ visibilityProperty: true })) continue;
      expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(control.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
    }
    const paginador = root.querySelector('.compact-pagination > .compact-actions')!;
    const botones = paginador.querySelectorAll<HTMLIonButtonElement>('ion-button');
    const numero = paginador.querySelector('span')!;
    expect(botones[0].disabled).toBeTrue(); expect(botones[1].disabled).toBeFalse();
    const a = botones[0].getBoundingClientRect(), b = botones[1].getBoundingClientRect(), n = numero.getBoundingClientRect();
    expect(Math.abs(a.top - b.top)).toBeLessThanOrEqual(1);
    if (ancho > 600) { expect(n.left).toBeGreaterThanOrEqual(a.right); expect(b.left).toBeGreaterThanOrEqual(n.right); }
    else expect(n.bottom).toBeLessThanOrEqual(a.top);
    frame.contentDocument!.documentElement.style.fontSize = '200%';
    for (const el of [lista, panel, ...filas]) expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
    const scroll = root.querySelector('ion-content')?.shadowRoot?.querySelector<HTMLElement>('.inner-scroll');
    expect(scroll?.scrollWidth ?? ancho).toBeLessThanOrEqual(ancho + 1);
    frame.contentDocument!.documentElement.style.fontSize = '';
    botones[1].click(); fixture.detectChanges(); await fixture.whenStable();
    expect(component.paginaCompacta.pagina).toBe(2);
    expect(component.practicaEnPanel).toBeNull();
    expect(component.paginaCompacta.items.length).toBe(6);
    expect(servicio.listarPracticasParaGestion).toHaveBeenCalledTimes(1);
    expect(servicio.listarEstados).toHaveBeenCalledTimes(1);
    expect(servicio.actualizarEstado).not.toHaveBeenCalled();
    expect(servicio.cerrarPractica).not.toHaveBeenCalled();
    expect(servicio.iniciarPractica).not.toHaveBeenCalled();
    TestBed.inject(HttpTestingController).verify();
    console.log('MAESTRO_DETALLE ' + JSON.stringify({ ancho, filas: filas.length,
      alturaLista: Math.round(lista.getBoundingClientRect().height), columnas: ancho > 900 ? 2 : 1 }));
  } finally {
    fixture.destroy(); await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); frame?.remove();
    if (anterior === null) sessionStorage.removeItem(clave); else sessionStorage.setItem(clave, anterior);
  }
}
