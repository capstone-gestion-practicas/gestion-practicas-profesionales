import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { HttpResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { IncidenciaResponse } from '../../core/models/incidencia.models';
import { PracticaDetalleGestionResponse, PracticaEstadoResumen, PracticaResumen } from '../../core/models/practica.models';
import { PracticaService } from '../../core/services/practica.service';
import { AuthStore } from '../../core/store/auth.store';
import { DocenteService } from '../../features/docente/docente.service';
import { GestionEstados } from '../gestion-estados/gestion-estados';
import { Seguimientos } from '../seguimientos/seguimientos';
import { Incidencias } from '../incidencias/incidencias';
import { PracticaDetalle } from '../practica-detalle/practica-detalle';
import { RegistroPractica } from '../registro-practica/registro-practica';
import { PracticasListado } from './practicas-listado';

const resumen: PracticaEstadoResumen = {
  id_practica: 15, id_estado: 5, estado: 'EN_CURSO', descripcion_estado: null, es_final: false,
  estudiante: 'Estudiante sintético', rut_estudiante: '11111111-1', centro_practica: 'Centro sintético',
  fecha_registro: '2026-11-01T12:00:00Z', fecha_actualizacion: '2026-11-01T12:00:00Z',
  fecha_inicio: null, fecha_termino: null, horas_semanales: null, id_gestor: 1, gestor: 'Cuenta sintética'
};
const detalle: PracticaDetalleGestionResponse = {
  id_practica: 15, estudiante: { id_estudiante: 7, nombre: resumen.estudiante },
  centro_practica: { id_centro: 9, nombre: resumen.centro_practica },
  estado: { id_estado: 5, nombre: 'EN_CURSO', es_final: false },
  fecha_registro: resumen.fecha_registro, fecha_ultimo_cambio_estado: null,
  fecha_inicio: null, fecha_termino: null, horas: null, cargo_funcion: null, descripcion: null
};

describe('Gestor · listados reales → detalle → formulario → contexto seguro', () => {
  let harness: RouterTestingHarness;
  let router: Router;
  let servicio: jasmine.SpyObj<PracticaService>;

  async function esperar(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 0));
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  beforeEach(async () => {
    servicio = jasmine.createSpyObj<PracticaService>('PracticaService', [
      'listarPracticasParaGestion', 'listarEstados', 'obtenerDetalle', 'obtenerHistorial',
      'obtenerSeguimientos', 'obtenerIncidencias', 'listarIncidencias', 'listar',
      'obtenerResumenIncidenciasPendientes', 'registrarSeguimiento', 'registrarIncidencia', 'obtenerHistorialIncidencia'
    ]);
    servicio.listarPracticasParaGestion.and.returnValue(of([resumen]));
    servicio.listarEstados.and.returnValue(of([]));
    servicio.listarIncidencias.and.returnValue(of([]));
    servicio.obtenerDetalle.and.returnValue(of(detalle));
    servicio.obtenerHistorial.and.callFake((id, limit = 50, offset = 0) =>
      of({ id_practica: 15, items: [], limit, offset, hay_mas: false }));
    servicio.obtenerSeguimientos.and.callFake((id, limit = 50, offset = 0) =>
      of({ id_practica: 15, items: [], limit, offset, hay_mas: false }));
    servicio.obtenerIncidencias.and.callFake((id, limit = 50, offset = 0) =>
      of({ id_practica: 15, items: [], limit, offset, hay_mas: false }));
    servicio.listar.and.returnValue(of({ items: [], limit: 50, offset: 0, hay_mas: false }));
    servicio.obtenerResumenIncidenciasPendientes.and.returnValue(of({ items: [], limit: 100, offset: 0, hay_mas: false }));
    const docentes = jasmine.createSpyObj<DocenteService>('DocenteService', ['consultarAsignacion']);
    docentes.consultarAsignacion.and.returnValue(of({ id_practica: 15, docente_actual: null, docentes_disponibles: [] }));
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(),
      provideLocationMocks(), provideRouter([
        { path: 'gestion-estados', component: GestionEstados },
        { path: 'seguimientos', component: Seguimientos },
        { path: 'incidencias', component: Incidencias },
        { path: 'practicas', component: PracticasListado },
        { path: 'practicas/:id/seguimiento/nuevo', component: RegistroPractica, data: { tipoRegistro: 'seguimiento' } },
        { path: 'practicas/:id/incidencias/nueva', component: RegistroPractica, data: { tipoRegistro: 'incidencia' } },
        { path: 'practicas/:id', component: PracticaDetalle }
      ]), { provide: PracticaService, useValue: servicio }, { provide: DocenteService, useValue: docentes }
    ] });
    TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
      roles: ['GESTOR'], perfil: null, practica_actual: null });
    router = TestBed.inject(Router);
    router.setUpLocationChangeListener();
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  for (const origen of ['gestion-estados', 'seguimientos', 'incidencias'] as const) {
    it(`${origen}: conserva el origen y sus filtros a través del formulario sin escribir`, async () => {
      const url = origen === 'gestion-estados' ? '/gestion-estados?estado=EN_CURSO&q=Centro'
        : origen === 'incidencias' ? '/incidencias?pendientes=0' : '/seguimientos';
      if (origen === 'gestion-estados') {
        const lista = await harness.navigateByUrl(url, GestionEstados);
        expect(lista.busqueda).toBe('Centro');
        expect(lista.practicasFiltradas().length).toBe(1);
        lista.verDetalle(resumen);
      } else if (origen === 'seguimientos') {
        const lista = await harness.navigateByUrl(url, Seguimientos);
        lista.abrirDetalle(resumen);
      } else {
        const lista = await harness.navigateByUrl(url, Incidencias);
        expect(lista.soloPendientes).toBeFalse();
        lista.abrirDetalle(15);
      }
      await esperar();
      const practica = harness.routeDebugElement!.componentInstance as PracticaDetalle;
      expect(router.url).toContain(`origen=${origen}`);
      practica.registrarSeguimiento();
      await esperar();
      const form = harness.routeDebugElement!.componentInstance as RegistroPractica;
      expect(router.url).toContain('/seguimiento/nuevo?');
      form.cancelar();
      await esperar();
      expect(harness.routeNativeElement!.textContent).toContain(`Volver a ${origen === 'gestion-estados' ? 'estados' : origen}`);
      (harness.routeDebugElement!.componentInstance as PracticaDetalle).volver();
      await esperar();
      expect(router.url).toBe(url);
      expect(servicio.registrarSeguimiento).not.toHaveBeenCalled();
      expect(servicio.registrarIncidencia).not.toHaveBeenCalled();
    });
  }

  it('restaura pestaña y páginas del detalle al cancelar sin cambiar las consultas canónicas', async () => {
    const url = '/practicas/15?origen=seguimientos&vista=incidencias&offset_seguimientos=50&offset_incidencias=100&offset_antecedentes=150';
    const practica = await harness.navigateByUrl(url, PracticaDetalle);
    expect(practica.vistaHistorial).toBe('incidencias');
    practica.registrarIncidencia();
    await esperar();
    (harness.routeDebugElement!.componentInstance as RegistroPractica).cancelar();
    await esperar();
    const vuelta = harness.routeDebugElement!.componentInstance as PracticaDetalle;
    expect(vuelta.offsetSeguimientos).toBe(50);
    expect(vuelta.offsetIncidencias).toBe(100);
    expect(vuelta.offsetHistorial).toBe(150);
    expect(vuelta.vistaHistorial).toBe('incidencias');
    expect(servicio.obtenerHistorial).toHaveBeenCalledWith('15', 50, 150);
    expect(servicio.obtenerSeguimientos).toHaveBeenCalledWith('15', 50, 50);
    expect(servicio.obtenerIncidencias).toHaveBeenCalledWith('15', 50, 100);
  });

  it('tras crear una incidencia consulta la primera página y conserva el retorno a la bandeja', async () => {
    const form = await harness.navigateByUrl('/practicas/15/incidencias/nueva?origen=incidencias&pendientes=0&offset_incidencias=100', RegistroPractica);
    servicio.registrarIncidencia.and.returnValue(of(new HttpResponse<IncidenciaResponse>({ status: 201, body: {
      id_incidencia: 42, id_practica: 15, id_usuario: 1, tipo: 'SALUD', descripcion: 'Situación sintética',
      estado: 'PENDIENTE' as const, fecha: '2026-11-23T12:00:00Z'
    } })));
    form.tipoIncidencia = 'SALUD'; form.descripcionIncidencia = 'Situación sintética';
    form.guardar();
    expect(servicio.registrarIncidencia).toHaveBeenCalledOnceWith('15', { tipo: 'SALUD', descripcion: 'Situación sintética' });
    form.cancelar(); await esperar();
    expect(servicio.obtenerIncidencias).toHaveBeenCalledOnceWith('15', 50, 0);
    (harness.routeDebugElement!.componentInstance as PracticaDetalle).volver();
    await esperar();
    expect(router.url).toBe('/incidencias?pendientes=0');
  });

  it('Estados guarda la búsqueda local en URL sin volver a consultar el listado', async () => {
    const lista = await harness.navigateByUrl('/gestion-estados?estado=EN_CURSO', GestionEstados);
    lista.cambiarBusqueda('Centro sintético'); await esperar();
    expect(router.parseUrl(router.url).queryParams['q']).toBe('Centro sintético');
    expect(servicio.listarPracticasParaGestion).toHaveBeenCalledTimes(1);
    lista.verDetalle(resumen); await esperar();
    const urlDetalle = router.url;
    TestBed.inject(Location).back(); await esperar();
    expect(router.parseUrl(router.url).queryParams['q']).toBe('Centro sintético');
    TestBed.inject(Location).forward(); await esperar();
    expect(router.url).toBe(urlDetalle);
  });

  it('un origen arbitrario se descarta al atravesar el formulario y vuelve a prácticas', async () => {
    const form = await harness.navigateByUrl('/practicas/15/seguimiento/nuevo?origen=https:%2F%2Fexample.invalid&destino=%2Fusuarios', RegistroPractica);
    form.cancelar(); await esperar();
    expect(router.url).toBe('/practicas/15');
    (harness.routeDebugElement!.componentInstance as PracticaDetalle).volver();
    await esperar();
    expect(router.url).toBe('/practicas');
  });

  for (const cantidad of [100, 500]) for (const origen of ['gestion-estados', 'seguimientos', 'incidencias'] as const) {
    it(`${origen}: ${cantidad} registros, página y búsqueda sobreviven al detalle sin nuevas consultas del listado`, async () => {
      const practicas = Array.from({ length: cantidad }, (_, n) => ({ ...resumen, id_practica: n + 100 }));
      practicas[25] = resumen;
      servicio.listarPracticasParaGestion.and.returnValue(of(practicas));
      servicio.listarIncidencias.and.returnValue(of(practicas.map((p, n) => ({
        id_incidencia: n + 1, id_practica: p.id_practica, id_usuario: 1, usuario: 'Cuenta sintética',
        estudiante: p.estudiante, centro_practica: p.centro_practica, correo_estudiante: null,
        fecha: p.fecha_registro, descripcion: 'Situación sintética', estado: 'ABIERTA' as const,
        prioridad: 'ALTA' as const, fecha_resolucion: null, alerta: false
      }))));
      const filtros = origen === 'gestion-estados' ? 'estado=EN_CURSO&q=Centro&pagina=2'
        : origen === 'incidencias' ? 'pendientes=0&q=Centro&pagina=2' : 'q=Centro&pagina=2';
      const url = '/' + origen + '?' + filtros;
      if (origen === 'gestion-estados') {
        const pagina = await harness.navigateByUrl(url, GestionEstados);
        expect(pagina.paginaCompacta.pagina).toBe(2);
        pagina.seleccionarPractica(resumen); pagina.verDetalle(resumen);
      } else if (origen === 'seguimientos') {
        const pagina = await harness.navigateByUrl(url, Seguimientos);
        expect(pagina.paginaCompacta.pagina).toBe(2); pagina.abrirDetalle(resumen);
      } else {
        const pagina = await harness.navigateByUrl(url, Incidencias);
        expect(pagina.paginaCompacta.pagina).toBe(2); pagina.abrirDetalle(15);
      }
      await esperar();
      expect(router.parseUrl(router.url).queryParams['pagina']).toBe('2');
      (harness.routeDebugElement!.componentInstance as PracticaDetalle).volver(); await esperar();
      expect(router.parseUrl(router.url).queryParams).toEqual(router.parseUrl(url).queryParams);
      expect(harness.routeNativeElement!.querySelectorAll('[data-registro]').length).toBe(25);
      if (origen === 'gestion-estados') expect((harness.routeDebugElement!.componentInstance as GestionEstados).practicaEnPanel?.id_practica).toBe(15);
      expect(servicio.registrarSeguimiento).not.toHaveBeenCalled();
      expect(servicio.registrarIncidencia).not.toHaveBeenCalled();
      // Entrar al detalle y volver recarga una vez, como antes; la paginación local no consulta.
      const consultas = servicio.listarPracticasParaGestion.calls.count();
      const lista = harness.routeDebugElement!.componentInstance as GestionEstados | Seguimientos | Incidencias;
      lista.cambiarPagina(3); await esperar();
      expect(servicio.listarPracticasParaGestion.calls.count()).toBe(consultas);
    });
  }

  it('pestañas: relaciones ARIA, un único Tab y flechas/Home/End sin escrituras', async () => {
    const practica = await harness.navigateByUrl('/practicas/15?origen=seguimientos', PracticaDetalle);
    const tabs = Array.from(harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.filter(tab => tab.tabIndex === 0).length).toBe(1);
    for (const [tecla, indice] of [['ArrowRight', 1], ['End', 2], ['ArrowRight', 0], ['Home', 0], ['ArrowLeft', 2]] as const) {
      const actual = tabs.find(tab => tab.getAttribute('aria-selected') === 'true')!;
      actual.dispatchEvent(new KeyboardEvent('keydown', { key: tecla, bubbles: true, cancelable: true }));
      await esperar();
      const panel = harness.routeNativeElement!.querySelector<HTMLElement>('[role="tabpanel"]')!;
      expect(panel.id).toBe(tabs[indice].getAttribute('aria-controls')!);
      expect(panel.getAttribute('aria-labelledby')).toBe(tabs[indice].id);
      expect(document.activeElement).toBe(tabs[indice]);
      expect(tabs[indice].tabIndex).toBe(0);
      expect(tabs.filter(tab => tab.tabIndex === 0).length).toBe(1);
    }
    practica.gestionPendiente = true;
    const anterior = practica.vistaHistorial;
    tabs[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(practica.vistaHistorial).toBe(anterior);
    expect(servicio.registrarIncidencia).not.toHaveBeenCalled();
    expect(servicio.registrarSeguimiento).not.toHaveBeenCalled();
  });

  it('la miga del formulario retorna al listado de origen con filtros validados', async () => {
    await harness.navigateByUrl('/practicas/15/seguimiento/nuevo?origen=gestion-estados&q=Centro&estado=EN_CURSO&destino=%2Fusuarios', RegistroPractica);
    harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('.breadcrumb button')[1].click();
    await esperar();
    expect(router.url).toBe('/gestion-estados?estado=EN_CURSO&q=Centro');
    expect(servicio.registrarSeguimiento).not.toHaveBeenCalled();
  });

  it('selecciona una incidencia disponible sin consultar otras páginas ni modificarla', async () => {
    servicio.obtenerIncidencias.and.returnValue(of({ id_practica: 15, limit: 50, offset: 0, hay_mas: false,
      items: [{ id_incidencia: 42, id_practica: 15, id_usuario: 1, tipo: null,
        descripcion: 'Situación sintética histórica', estado: 'ABIERTA', fecha: '2026-11-01T12:00:00Z',
        sin_tipo_registrado: true, fecha_resolucion: null, resolucion: null }] }));
    servicio.obtenerHistorialIncidencia.and.returnValue(of({ id_practica: 15, id_incidencia: 42,
      limit: 50, offset: 0, hay_mas: false, items: [] }));
    const practica = await harness.navigateByUrl('/practicas/15?origen=incidencias&pendientes=0&vista=incidencias&incidencia=42', PracticaDetalle);
    await esperar();
    expect(practica.incidenciaSeleccionada?.id_incidencia).toBe(42);
    expect(servicio.obtenerIncidencias).toHaveBeenCalledOnceWith('15', 50, 0);
    expect(servicio.obtenerHistorialIncidencia).toHaveBeenCalledOnceWith('15', '42', 50, 0);
    expect(servicio.registrarIncidencia).not.toHaveBeenCalled();
  });

  it('localiza solo en la página consultada y no recorre automáticamente otras páginas', async () => {
    const practica = await harness.navigateByUrl('/practicas/15?origen=incidencias&pendientes=0&vista=incidencias&incidencia=42', PracticaDetalle);
    expect(practica.incidenciaSeleccionada).toBeNull();
    expect(harness.routeNativeElement!.textContent).toContain('no está disponible en esta página');
    expect(servicio.obtenerIncidencias).toHaveBeenCalledOnceWith('15', 50, 0);
    expect(servicio.obtenerHistorialIncidencia).not.toHaveBeenCalled();
  });

  it('conserva la pestaña y página del detalle en URL sin repetir la lectura de la práctica', async () => {
    const practica = await harness.navigateByUrl('/practicas/15?origen=seguimientos', PracticaDetalle);
    practica.seleccionarVista('antecedentes'); await esperar();
    expect(router.parseUrl(router.url).queryParams['vista']).toBe('antecedentes');
    practica.hayMasHistorial = true; practica.siguienteHistorial(); await esperar();
    expect(router.parseUrl(router.url).queryParams['offset_antecedentes']).toBe('50');
    expect(servicio.obtenerDetalle).toHaveBeenCalledTimes(1);
  });

  const practicaEnCurso: PracticaResumen = {
    ...detalle, centro_practica: resumen.centro_practica, rut_estudiante: '11111111-1',
    id_gestor: 1, gestor: 'Cuenta sintética'
  };

  for (const tipo of ['seguimiento', 'incidencia'] as const) {
    it(`acceso rápido de ${tipo}: abre el formulario sin escribir y conserva los filtros aplicados`, async () => {
      servicio.listar.and.returnValue(of({ items: [practicaEnCurso], limit: 50, offset: 100, hay_mas: false }));
      const url = '/practicas?rut=11111111-1&estado=EN_CURSO&offset=100';
      const lista = await harness.navigateByUrl(url, PracticasListado);
      lista.rutBusqueda = '22222222-2';
      const botones = Array.from(harness.routeNativeElement!.querySelectorAll<HTMLElement>('.acciones-registro ion-button'));
      expect(botones.length).toBe(2);
      expect(harness.routeNativeElement!.querySelector('[aria-label$="Ver detalle de práctica 15"]')!.getAttribute('aria-label')).toContain('Ver detalle');
      const etiqueta = tipo === 'seguimiento' ? 'Seguimiento' : 'Incidencia';
      const acceso = botones.find(boton => boton.textContent!.trim() === etiqueta)!;
      const nativo = acceso.shadowRoot?.querySelector('button') ?? acceso;
      expect(nativo.getAttribute('aria-label')).toBe(`Registrar ${tipo} de práctica 15`);
      acceso.click();
      await esperar();
      expect(router.url).toContain(tipo === 'seguimiento' ? '/seguimiento/nuevo?' : '/incidencias/nueva?');
      expect(router.parseUrl(router.url).queryParams['rut']).toBe('11111111-1');
      (harness.routeDebugElement!.componentInstance as RegistroPractica).cancelar();
      await esperar();
      expect((harness.routeDebugElement!.componentInstance as PracticaDetalle).vistaHistorial)
        .toBe(tipo === 'seguimiento' ? 'seguimientos' : 'incidencias');
      (harness.routeDebugElement!.componentInstance as PracticaDetalle).volver();
      await esperar();
      expect(router.url).toBe(url);
      expect(servicio.registrarIncidencia).not.toHaveBeenCalled();
      expect(servicio.registrarSeguimiento).not.toHaveBeenCalled();
    });
  }

  it('no ofrece registro para estados distintos de EN_CURSO ni identificadores inválidos', async () => {
    const aprobada: PracticaResumen = { ...practicaEnCurso, estado: { ...detalle.estado, nombre: 'APROBADA' } };
    servicio.listar.and.returnValue(of({ items: [aprobada], limit: 50, offset: 0, hay_mas: false }));
    const lista = await harness.navigateByUrl('/practicas', PracticasListado);
    expect(harness.routeNativeElement!.querySelector('.acciones-registro')).toBeNull();
    lista.abrirRegistro(aprobada, 'seguimiento');
    lista.abrirRegistro({ ...practicaEnCurso, id_practica: -1 }, 'incidencia');
    await esperar();
    expect(router.url).toBe('/practicas');
  });

  it('Administrador conserva el listado sin accesos rápidos del Gestor', async () => {
    const auth = TestBed.inject(AuthStore);
    auth.setContexto({ ...auth.contexto()!, roles: ['ADMINISTRADOR'] });
    servicio.listar.and.returnValue(of({ items: [practicaEnCurso], limit: 50, offset: 0, hay_mas: false }));
    const lista = await harness.navigateByUrl('/practicas', PracticasListado);
    expect(harness.routeNativeElement!.querySelector('.acciones-registro')).toBeNull();
    lista.abrirRegistro(practicaEnCurso, 'seguimiento');
    await esperar();
    expect(router.url).toBe('/practicas');
  });
});
