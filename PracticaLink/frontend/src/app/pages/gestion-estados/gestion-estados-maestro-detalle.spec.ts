import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { AuthStore } from '../../core/store/auth.store';
import { PracticaEstadoResumen, HistorialEstadoPractica } from '../../core/models/practica.models';
import { PracticaService } from '../../core/services/practica.service';
import { GestionEstados } from './gestion-estados';

describe('Estados Gestor · selección maestro-detalle y contexto seguro', () => {
  let fixture: ComponentFixture<GestionEstados>;
  let servicio: jasmine.SpyObj<PracticaService>;
  let router: jasmine.SpyObj<Router>;
  const clave = 'practicalink-gestor-estados:88001';
  let original: string | null;
  const params = new BehaviorSubject(convertToParamMap({}));
  const practicas: PracticaEstadoResumen[] = Array.from({ length: 31 }, (_, n) => ({
    id_practica: n + 1, id_estado: 4, estado: n % 2 ? 'EN_CURSO' : 'APROBADA',
    descripcion_estado: 'Descripción completa', es_final: false, estudiante: `Estudiante sintético ${n + 1}`,
    rut_estudiante: '11111111-1', centro_practica: 'Centro sintético', gestor: 'Gestor sintético', id_gestor: 88001,
    fecha_registro: '2026-01-01', fecha_actualizacion: '2026-01-01', fecha_inicio: '2026-01-01', fecha_termino: '2099-12-31', horas_semanales: 40
  }));
  const crear = () => {
    fixture = TestBed.createComponent(GestionEstados); fixture.detectChanges();
    return fixture.componentInstance;
  };
  beforeEach(async () => {
    original = sessionStorage.getItem(clave); sessionStorage.removeItem(clave);
    params.next(convertToParamMap({}));
    servicio = jasmine.createSpyObj<PracticaService>('PracticaService', [
      'listarPracticasParaGestion', 'listarEstados', 'listarGestores', 'obtenerHistorialEstados', 'actualizarEstado', 'iniciarPractica', 'cerrarPractica'
    ]);
    servicio.listarPracticasParaGestion.and.returnValue(of(practicas));
    servicio.listarEstados.and.returnValue(of([])); servicio.listarGestores.and.returnValue(of([]));
    servicio.obtenerHistorialEstados.and.returnValue(of([]));
    router = jasmine.createSpyObj<Router>('Router', ['navigate']); router.navigate.and.returnValue(Promise.resolve(true));
    await TestBed.configureTestingModule({ imports: [GestionEstados], providers: [
      { provide: PracticaService, useValue: servicio }, { provide: Router, useValue: router },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) }, queryParamMap: params } }
    ] }).compileComponents();
    TestBed.inject(AuthStore).setContexto({
      usuario: { id_usuario: 88001, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
      roles: ['GESTOR'], perfil: null, practica_actual: null
    });
  });
  afterEach(() => {
    fixture?.destroy();
    if (original === null) sessionStorage.removeItem(clave); else sessionStorage.setItem(clave, original);
  });

  it('empieza sin selección automática ni operaciones ocultas en el panel vacío', () => {
    const c = crear();
    expect(c.practicaEnPanel).toBeNull();
    expect(fixture.nativeElement.querySelector('#gestor-estados-panel').textContent).toContain('Selecciona una práctica');
    expect(fixture.nativeElement.querySelector('.lifecycle-operations')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.lifecycle-select').length).toBe(25);
  });

  it('seleccionar actualiza datos y operaciones sin navegar, consultar ni escribir', () => {
    const c = crear();
    c.seleccionarPractica(practicas[0]); fixture.detectChanges();
    expect(c.practicaEnPanel?.id_practica).toBe(1);
    c.seleccionarPractica(practicas[1]); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#gestor-estados-panel-titulo').textContent).toBe(practicas[1].estudiante);
    expect(fixture.nativeElement.querySelector('.lifecycle-data').textContent).toContain('Centro sintético');
    expect(router.navigate).not.toHaveBeenCalled();
    expect(servicio.listarPracticasParaGestion).toHaveBeenCalledTimes(1);
    expect(servicio.listarEstados).toHaveBeenCalledTimes(1);
    expect(servicio.obtenerHistorialEstados).not.toHaveBeenCalled();
    expect(servicio.actualizarEstado).not.toHaveBeenCalled();
    expect(servicio.iniciarPractica).not.toHaveBeenCalled(); expect(servicio.cerrarPractica).not.toHaveBeenCalled();
  });

  it('separa la selección contextual de la práctica capturada por el modal', () => {
    const c = crear(); c.seleccionarPractica(practicas[0]); c.abrirCambio(practicas[0]);
    c.seleccionarPractica(practicas[1]);
    expect(c.practicaEnPanel?.id_practica).toBe(2);
    expect(c.practicaSeleccionada?.id_practica).toBe(1); expect(c.modalAbierto).toBeTrue();
    expect(servicio.actualizarEstado).not.toHaveBeenCalled();
  });

  it('flechas, Inicio y Fin mantienen un único punto de Tab y foco en el listado', async () => {
    const c = crear();
    document.body.append(fixture.nativeElement);
    (fixture.nativeElement as HTMLElement).style.cssText = 'display:block;height:800px';
    await fixture.whenStable();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const filas = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.lifecycle-select'));
    for (const [indice, tecla, id] of [[0, 'ArrowDown', 2], [1, 'End', 25], [24, 'Home', 1], [0, 'ArrowUp', 1]] as const) {
      const evento = new KeyboardEvent('keydown', { key: tecla, bubbles: true, cancelable: true });
      filas()[indice].dispatchEvent(evento); fixture.detectChanges();
      expect(evento.defaultPrevented).toBeTrue(); expect(c.practicaEnPanel?.id_practica).toBe(id);
      expect(filas().filter(fila => fila.tabIndex === 0).length).toBe(1);
      expect(document.activeElement).toBe(filas()[id - 1]);
    }
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('cambiar selección conserva búsqueda, filtro y página; el detalle conserva el retorno permitido', () => {
    const c = crear();
    params.next(convertToParamMap({ q: 'Centro', estado: 'APROBADA', pagina: '1' }));
    c.seleccionarPractica(practicas[0]); c.seleccionarPractica(practicas[2]);
    expect(c.busqueda).toBe('Centro'); expect(c.filtroEstado).toBe('APROBADA'); expect(c.paginaCompacta.pagina).toBe(1);
    c.verDetalle(practicas[2]);
    expect(router.navigate).toHaveBeenCalledWith(['/practicas', 3], {
      queryParams: { origen: 'gestion-estados', estado: 'APROBADA', q: 'Centro' }
    });
  });

  it('restaura selección al recrear la vista con el mismo contexto', () => {
    let c = crear(); c.seleccionarPractica(practicas[1]); fixture.destroy();
    c = crear();
    expect(c.practicaEnPanel?.id_practica).toBe(2);
    expect(servicio.listarPracticasParaGestion).toHaveBeenCalledTimes(2);
    expect(servicio.obtenerHistorialEstados).not.toHaveBeenCalled();
  });

  it('una selección no aparece en otra página ni admite un registro ajeno a la página cargada', () => {
    const c = crear(); c.seleccionarPractica(practicas[1]); c.cambiarPagina(2);
    c.seleccionarPractica(practicas[1]); fixture.detectChanges();
    expect(c.practicaEnPanel).toBeNull();
    expect(fixture.nativeElement.querySelector('.lifecycle-operations')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.lifecycle-select').length).toBe(6);
    c.seleccionarPractica(practicas[25]); expect(c.practicaEnPanel?.id_practica).toBe(26);
    expect(servicio.listarPracticasParaGestion).toHaveBeenCalledTimes(1);
  });

  it('rechaza datos de sesión inválidos o de otro contexto sin aceptar destinos arbitrarios', () => {
    sessionStorage.setItem(clave, JSON.stringify({ practica: 'https://ejemplo.invalid', q: '', estado: null, pagina: 1 }));
    const c = crear(); expect(c.practicaEnPanel).toBeNull();
    c.seleccionarPractica(practicas[1]); params.next(convertToParamMap({ q: 'Sin coincidencias' }));
    expect(c.practicaEnPanel).toBeNull(); expect(router.navigate).not.toHaveBeenCalled();
  });

  it('las respuestas tardías del historial no contaminan el panel de otra práctica', () => {
    const uno = new Subject<HistorialEstadoPractica[]>(), dos = new Subject<HistorialEstadoPractica[]>();
    servicio.obtenerHistorialEstados.and.callFake(id => id === 1 ? uno : dos);
    const c = crear(); c.seleccionarPractica(practicas[0]); c.alternarHistorial(practicas[0]);
    c.seleccionarPractica(practicas[1]); c.alternarHistorial(practicas[1]);
    uno.error(new HttpErrorResponse({ status: 500 }));
    expect(c.errorHistorial).toBe(''); expect(c.cargandoHistorialId).toBe(2);
    dos.next([]); dos.complete(); fixture.detectChanges();
    expect(c.historialAbiertoId).toBe(2); expect(c.historialDe(2)).toEqual([]);
  });

  it('Administrador mantiene su presentación y no adquiere selección contextual', () => {
    const auth = TestBed.inject(AuthStore);
    auth.setContexto({ ...auth.contexto()!, roles: ['ADMINISTRADOR'] });
    const c = crear(); c.seleccionarPractica(practicas[0]); fixture.detectChanges();
    expect(c.practicaEnPanel).toBeNull(); expect(fixture.nativeElement.querySelector('.lifecycle-workspace')).toBeNull();
    expect(servicio.listarGestores).toHaveBeenCalledTimes(1);
  });
});
