import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthStore } from '../../core/store/auth.store';

import { environment } from '../../../environments/environment';
import { Incidencias } from './incidencias';
import { renderizarEnViewport } from '../../shared/testing/renderizar-viewport';
import { codigosInternosVisibles } from '../../shared/testing/codigos-internos';

describe('Incidencias (pantalla HU016: sin cambio de estado legado)', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [Incidencias],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])]
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const practica = { id_practica: 15, estado: 'EN_CURSO', es_final: false, estudiante: 'Estudiante sintético', centro_practica: 'Centro sintético' };
  const incidencia = {
    id_incidencia: 42, id_practica: 15, id_usuario: 9, usuario: 'Gestor sintético',
    fecha: '2026-11-01T00:00:00Z', descripcion: 'Situación sintética', prioridad: 'MEDIA',
    estado: 'ABIERTA', fecha_resolucion: null, alerta: false,
    estudiante: 'Estudiante sintético', correo_estudiante: null, centro_practica: 'Centro sintético'
  };

  it('distingue carga y vacío confirmado de cada consulta sin adelantar ceros', () => {
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    const practicas = http.expectOne(`${environment.apiUrl}/practicas/gestion-estados`);
    const incidencias = http.expectOne(`${environment.apiUrl}/incidencias`);
    expect(fixture.nativeElement.querySelector('.pending-number').textContent).toBe('…');
    expect(fixture.nativeElement.textContent).toContain('Cargando prácticas...');
    expect(fixture.nativeElement.textContent).not.toContain('No hay');

    incidencias.flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.pending-number').textContent).toBe('0');
    expect(fixture.nativeElement.textContent).toContain('No hay incidencias pendientes.');
    expect(fixture.nativeElement.textContent).not.toContain('No hay prácticas activas');
    practicas.flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No hay prácticas activas disponibles');
  });

  it('conserva prácticas y alta si fallan incidencias; reintenta solo esa lectura sin duplicarla', () => {
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    http.expectOne(`${environment.apiUrl}/practicas/gestion-estados`).flush([practica]);
    http.expectOne(`${environment.apiUrl}/incidencias`).flush(null, { status: 500, statusText: 'Error' });
    fixture.detectChanges();
    expect(fixture.componentInstance.puedeRegistrar()).toBeTrue();
    expect(fixture.nativeElement.querySelector('ion-select[label="Práctica"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.pending-number').textContent).toBe('—');
    expect(fixture.nativeElement.textContent).not.toContain('No hay incidencias');
    expect(fixture.nativeElement.textContent).not.toContain('0 registros');
    const reintentar = Array.from(fixture.nativeElement.querySelectorAll('ion-button') as NodeListOf<HTMLElement>)
      .find(boton => boton.textContent?.trim() === 'Reintentar incidencias');
    reintentar?.click();
    fixture.componentInstance.cargarIncidencias();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.pending-number').textContent).toBe('…');
    http.expectNone(`${environment.apiUrl}/practicas/gestion-estados`);
    http.expectOne(`${environment.apiUrl}/incidencias`).flush([incidencia]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.pending-number').textContent).toBe('1');
    expect(fixture.nativeElement.textContent).toContain('Situación sintética');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('conserva incidencias si fallan prácticas y recupera solo las prácticas y sus enlaces', () => {
    TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' }, roles: ['GESTOR'], perfil: null, practica_actual: null });
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    http.expectOne(`${environment.apiUrl}/incidencias`).flush([incidencia]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Situación sintética');
    http.expectOne(`${environment.apiUrl}/practicas/gestion-estados`).flush(null, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.pending-number').textContent).toBe('1');
    expect(fixture.nativeElement.textContent).toContain('No fue posible cargar las prácticas disponibles.');
    expect(fixture.nativeElement.textContent).not.toContain('No hay prácticas activas');
    expect(fixture.componentInstance.puedeRegistrar()).toBeFalse();
    expect(fixture.componentInstance.puedeConsultar(15)).toBeFalse();
    expect(fixture.nativeElement.querySelector('.incident-card ion-button')).toBeNull();
    const navegar = spyOn(TestBed.inject(Router), 'navigate');
    fixture.componentInstance.abrirDetalle(15);
    fixture.componentInstance.abrirRegistro();
    expect(navegar).not.toHaveBeenCalled();

    const reintentar = Array.from(fixture.nativeElement.querySelectorAll('ion-button') as NodeListOf<HTMLElement>)
      .find(boton => boton.textContent?.trim() === 'Reintentar prácticas');
    reintentar?.click();
    fixture.componentInstance.cargarPracticas();
    http.expectNone(`${environment.apiUrl}/incidencias`);
    http.expectOne(`${environment.apiUrl}/practicas/gestion-estados`).flush([practica]);
    fixture.detectChanges();
    expect(fixture.componentInstance.puedeRegistrar()).toBeTrue();
    expect(fixture.nativeElement.querySelector('.incident-card ion-button')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Situación sintética');
  });

  it('no presenta vacíos cuando fallan ambas consultas, incluso tras un reintento fallido', () => {
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    http.expectOne(`${environment.apiUrl}/practicas/gestion-estados`).flush(null, { status: 403, statusText: 'Forbidden' });
    http.expectOne(`${environment.apiUrl}/incidencias`).error(new ProgressEvent('error'));
    fixture.componentInstance.cargarIncidencias();
    http.expectOne(`${environment.apiUrl}/incidencias`).flush(null, { status: 500, statusText: 'Error' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('[role="alert"]').length).toBe(2);
    expect(fixture.nativeElement.querySelector('.pending-number').textContent).toBe('—');
    expect(fixture.nativeElement.textContent).not.toContain('No hay');
    expect(fixture.nativeElement.textContent).not.toContain('0 registros');
  });

  it('no presenta datos anteriores como actuales si una recarga falla', () => {
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    cargarListados([incidencia]);
    fixture.componentInstance.cargarIncidencias();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.incident-card')).toBeNull();
    http.expectOne(`${environment.apiUrl}/incidencias`).flush(null, { status: 500, statusText: 'Error' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.pending-number').textContent).toBe('—');
    expect(fixture.nativeElement.querySelector('.incident-card')).toBeNull();
    expect(fixture.componentInstance.puedeRegistrar()).toBeTrue();
    http.expectNone(`${environment.apiUrl}/practicas/gestion-estados`);
  });

  it('cancela lecturas pendientes al destruir la vista', () => {
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    const practicas = http.expectOne(`${environment.apiUrl}/practicas/gestion-estados`);
    const incidencias = http.expectOne(`${environment.apiUrl}/incidencias`);
    fixture.destroy();
    expect(practicas.cancelled).toBeTrue();
    expect(incidencias.cancelled).toBeTrue();
  });

  function cargarListados(incidencias: unknown[] = []): void {
    http.expectOne(request => request.method === 'GET'
      && request.url === `${environment.apiUrl}/practicas/gestion-estados`).flush([
      { id_practica: 15, estado: 'EN_CURSO', es_final: false, estudiante: 'Estudiante', centro_practica: 'Centro' }
    ]);
    http.expectOne(request => request.method === 'GET'
      && request.url === `${environment.apiUrl}/incidencias`).flush(incidencias);
  }

  it('carga solo con GET y no emite PATCH legado al mostrar incidencias', () => {
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    cargarListados([{
      id_incidencia: 42, id_practica: 15, id_usuario: 9, usuario: 'Gestor', fecha: '2026-11-01T00:00:00Z',
      descripcion: 'Descripción', prioridad: 'MEDIA', estado: 'PENDIENTE', fecha_resolucion: null,
      alerta: false, estudiante: 'Estudiante', correo_estudiante: null, centro_practica: 'Centro'
    }]);
    fixture.detectChanges();

    expect(http.match(request => request.method === 'PATCH')).toEqual([]);
    const texto: string = fixture.nativeElement.textContent;
    expect(texto).toContain('Estado: PENDIENTE');
    expect(texto).not.toContain('Actualizar estado');
  });
  it('GESTOR centraliza el alta y solo enlaza prácticas autorizadas por el listado existente', () => {
    TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' }, roles: ['GESTOR'], perfil: null, practica_actual: null });
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges(); cargarListados(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('ion-textarea')).toBeNull();
    const navegar = spyOn(TestBed.inject(Router), 'navigate').and.returnValue(Promise.resolve(true));
    fixture.componentInstance.abrirRegistro();
    expect(navegar).toHaveBeenCalledWith(['/practicas', 15, 'incidencias', 'nueva'], {
      queryParams: { origen: 'incidencias', pendientes: '1', vista: 'incidencias' }
    });
    fixture.componentInstance.abrirDetalle(15);
    expect(navegar).toHaveBeenCalledWith(['/practicas', 15], {
      queryParams: { origen: 'incidencias', pendientes: '1', vista: 'incidencias' }
    });
    navegar.calls.reset();
    fixture.componentInstance.abrirDetalle(999);
    expect(navegar).not.toHaveBeenCalled();
    http.expectNone(r => r.method === 'POST');
  });

  function activarGestor(): void {
    TestBed.inject(AuthStore).setContexto({
      usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
      roles: ['GESTOR'], perfil: null, practica_actual: null
    });
  }

  it('Gestionar depende de la lectura de prácticas y su alcance, no del estado final ni de la longitud del nombre', () => {
    activarGestor();
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    http.expectOne(`${environment.apiUrl}/incidencias`).flush([
      incidencia, { ...incidencia, id_incidencia: 43, id_practica: 999 }
    ]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('[data-registro] ion-button').length).toBe(0);
    expect(fixture.nativeElement.querySelector('.compact-management-help')?.textContent).toContain('Se están consultando las prácticas');
    http.expectOne(`${environment.apiUrl}/practicas/gestion-estados`).flush(null, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('[data-registro] ion-button').length).toBe(0);
    expect(fixture.nativeElement.querySelector('.compact-management-help')?.textContent).toContain('No se pudieron cargar las prácticas');
    fixture.componentInstance.cargarPracticas();
    http.expectOne(`${environment.apiUrl}/practicas/gestion-estados`).flush([
      { ...practica, es_final: true, estado: 'FINALIZADA' }
    ]);
    fixture.detectChanges();
    const filas = (fixture.nativeElement as HTMLElement).querySelectorAll('[data-registro]');
    expect(filas[0].querySelector('ion-button')?.textContent?.trim()).toBe('Gestionar');
    expect(filas[1].querySelector('ion-button')).toBeNull();
    expect(filas[1].querySelector('.compact-management-help')?.textContent).toContain('Esta práctica no está incluida en tu consulta de gestión actual.');
    expect(filas[0].querySelector('.compact-management-help')).toBeNull();
    expect(fixture.componentInstance.puedeConsultar(15)).toBeTrue();
    expect(fixture.componentInstance.puedeConsultar(999)).toBeFalse();
    expect(fixture.componentInstance.puedeRegistrar()).toBeFalse();
    http.expectNone(request => request.method !== 'GET');
    fixture.destroy();
  });

  it('diferencia recibidos, filtrados y página sin nuevas consultas, también con búsqueda sin resultados', () => {
    activarGestor();
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    cargarListados(Array.from({ length: 60 }, (_, n) => ({ ...incidencia,
      id_incidencia: n + 1, estado: n < 40 ? 'PENDIENTE' : 'RESUELTA',
      estudiante: n < 30 ? 'Coincidencia sintética' : 'Otro estudiante'
    })));
    const component = fixture.componentInstance;
    component.busqueda = 'Coincidencia';
    fixture.detectChanges();
    const conteos = () => fixture.nativeElement.querySelector('.resumen-conteos')?.textContent as string;
    expect(conteos()).toContain('Disponibles en esta consulta: 60');
    expect(conteos()).toContain('Resultados de búsqueda y filtros: 30');
    expect(conteos()).toContain('En esta página: 25');
    component.paginaActual = 2; fixture.detectChanges();
    expect(conteos()).toContain('En esta página: 5');
    expect(fixture.nativeElement.querySelectorAll('[data-registro]').length).toBe(5);
    component.busqueda = 'sin coincidencias'; component.paginaActual = 1; fixture.detectChanges();
    expect(conteos()).toContain('Disponibles en esta consulta: 60');
    expect(conteos()).toContain('Resultados de búsqueda y filtros: 0');
    expect(conteos()).toContain('En esta página: 0');
    expect(fixture.nativeElement.textContent).toContain('No hay resultados con esta búsqueda.');
    component.busqueda = ''; component.soloPendientes = false; fixture.detectChanges();
    expect(conteos()).toContain('Resultados de búsqueda y filtros: 60');
    component.soloPendientes = true; fixture.detectChanges();
    expect(conteos()).toContain('Resultados de búsqueda y filtros: 40');
    http.expectNone(() => true);
    fixture.destroy();
  });

  for (const ancho of [320, 768, 1280]) {
    it(`presenta estados históricos y modernos, urgencia y filas extensas a ${ancho}px`, async () => {
      activarGestor();
      const fixture = TestBed.createComponent(Incidencias);
      fixture.detectChanges();
      const estados = ['ABIERTA', 'PENDIENTE', 'EN_REVISION', 'EN_ATENCION', 'RESUELTA', 'CERRADA'];
      cargarListados(estados.map((estado, n) => ({ ...incidencia, id_incidencia: n + 1, estado,
        prioridad: n === 0 ? 'ALTA' : n === 1 ? 'CRITICA' : 'MEDIA',
        estudiante: 'Estudiante con nombres y apellidos extensos para comprobar redistribución accesible'
      })));
      fixture.componentInstance.soloPendientes = false; fixture.detectChanges();
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const frame = await renderizarEnViewport(root, ancho);
      try {
        const filas = Array.from(root.querySelectorAll<HTMLElement>('[data-registro]'));
        expect(filas.length).toBe(6);
        expect(filas.filter(f => f.classList.contains('incident-pending')).length).toBe(2);
        expect(filas.filter(f => f.classList.contains('incident-attention')).length).toBe(2);
        expect(root.querySelectorAll('.priority-high').length).toBe(2);
        for (const [n, fila] of filas.entries()) {
          expect(fila.querySelector('.incident-state')!.textContent).toBe(estados[n]);
          expect(fila.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
          const accion = fila.querySelector<HTMLElement>('ion-button')!;
          expect(accion.textContent?.trim()).toBe('Gestionar');
          const nombreAccesible = accion.shadowRoot?.querySelector('button')?.getAttribute('aria-label') ?? accion.getAttribute('aria-label');
          expect(nombreAccesible).toContain('Historial y gestión de la incidencia');
          expect(nombreAccesible).toContain('Gestionar');
          expect(accion.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
          expect(accion.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
        }
        const ventana = frame.contentWindow!;
        const luminancia = (color: string): number => {
          const canales = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(c => {
            const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
          return canales[0] * 0.2126 + canales[1] * 0.7152 + canales[2] * 0.0722;
        };
        for (const nodo of root.querySelectorAll<HTMLElement>('.incident-pending .incident-state, .incident-attention .incident-state, .priority-high')) {
          const estilo = ventana.getComputedStyle(nodo);
          const valores = [luminancia(estilo.color), luminancia(estilo.backgroundColor)].sort((a, b) => a - b);
          expect((valores[1] + 0.05) / (valores[0] + 0.05)).withContext(nodo.textContent ?? '').toBeGreaterThanOrEqual(4.5);
        }
        expect(ventana.getComputedStyle(filas[0].querySelector('.incident-state')!).backgroundColor)
          .not.toBe(ventana.getComputedStyle(filas[2].querySelector('.incident-state')!).backgroundColor);
        expect(root.querySelector('ion-content')?.shadowRoot?.querySelector<HTMLElement>('.inner-scroll')?.scrollWidth ?? ancho).toBeLessThanOrEqual(ancho + 1);
        http.expectNone(() => true);
      } finally { fixture.destroy(); frame.remove(); }
    });
  }

  it('ADMINISTRADOR consulta sin escribir y conserva el registro como operación excepcional', () => {
    TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' }, roles: ['ADMINISTRADOR'], perfil: null, practica_actual: null });
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges(); cargarListados(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('h1').textContent).toBe('Supervisión de incidencias');
    expect((fixture.nativeElement.querySelector('app-operacion-academica details') as HTMLDetailsElement).open).toBeFalse();
    expect(fixture.nativeElement.querySelector('ion-textarea')).not.toBeNull();
    expect(fixture.componentInstance.puedeConsultar(15)).toBeTrue();
    http.expectNone(r => r.method !== 'GET');
  });

  it('registra con POST EP06 enviando solo tipo y descripcion', () => {
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    cargarListados();
    fixture.detectChanges();

    const componente = fixture.componentInstance;
    componente.tipo = 'SALUD';
    componente.descripcion = 'Ausencia por salud';
    componente.registrar();

    const alta = http.expectOne(`${environment.apiUrl}/practicas/15/incidencias`);
    expect(alta.request.method).toBe('POST');
    expect(alta.request.body).toEqual({ tipo: 'SALUD', descripcion: 'Ausencia por salud' });
    alta.flush({
      id_incidencia: 77, id_practica: 15, id_usuario: 9, tipo: 'SALUD',
      descripcion: 'Ausencia por salud', estado: 'PENDIENTE', fecha: '2026-11-02T00:00:00Z'
    });
    // Tras crear se recarga la lista legada, no se inserta la respuesta EP06.
    cargarListados();
  });

  it('no muestra códigos internos y usa las etiquetas de atención, incluido el registro', () => {
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    cargarListados([]);
    fixture.detectChanges();
    expect(codigosInternosVisibles(fixture.nativeElement)).toEqual([]);
    expect(fixture.nativeElement.querySelector('.module-label')?.textContent?.trim()).toBe('ATENCIÓN');
    expect(fixture.nativeElement.textContent).toContain('Registrar incidencia');
  });

  it('no registra incidencias con la práctica fuera de EN_CURSO y muestra el motivo', () => {
    const fixture = TestBed.createComponent(Incidencias);
    fixture.detectChanges();
    http.expectOne(request => request.method === 'GET'
      && request.url === `${environment.apiUrl}/practicas/gestion-estados`).flush([
      { id_practica: 16, estado: 'APROBADA', es_final: false, estudiante: 'Otro', centro_practica: 'Centro' }
    ]);
    http.expectOne(request => request.method === 'GET'
      && request.url === `${environment.apiUrl}/incidencias`).flush([]);
    fixture.detectChanges();

    const componente = fixture.componentInstance;
    componente.practicaSeleccionada = 16;
    componente.tipo = 'SALUD';
    componente.descripcion = 'Ausencia por salud';
    expect(componente.puedeRegistrar()).toBeFalse();
    componente.registrar();
    http.expectNone(`${environment.apiUrl}/practicas/16/incidencias`);
    expect(componente.error).toContain('Las incidencias se registran cuando la práctica está en curso.');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Las incidencias se registran cuando la práctica está en curso.');
  });
});
