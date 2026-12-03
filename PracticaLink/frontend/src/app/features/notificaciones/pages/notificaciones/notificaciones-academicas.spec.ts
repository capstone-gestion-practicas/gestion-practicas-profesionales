import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter, Router } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { Subject, of, throwError } from 'rxjs';
import { ContextoUsuarioResponse } from '../../../../core/models/auth.models';
import { AuthStore } from '../../../../core/store/auth.store';
import { ESPACIO_PAGINA } from '../../../../core/navigation/espacio-pagina.token';
import { Notificacion } from '../../models/notificacion.models';
import { NotificacionService } from '../../services/notificacion.service';
import { Notificaciones } from './notificaciones';
import { presentarNotificacion } from './presentacion-notificacion';

const contexto: ContextoUsuarioResponse = {
  usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
  roles: ['GESTOR'], perfil: { id_estudiante: 3, rut: '90.000.001-4', carrera: 'Carrera sintética', sede: 'Alameda' },
  practica_actual: { id_practica: 15, estado: { id_estado: 4, nombre: 'EN_CURSO', es_final: false },
    centro_practica: { id_centro: 2, nombre: 'Centro sintético' }, fecha_inicio: null,
    fecha_termino: '2020-01-01', horas: null, horas_semanales: null, cargo_funcion: null }
};
const aviso = (tipo = 'INFORME_FINAL_EVALUADO', mensaje = 'Resultado registrado'): Notificacion => ({
  id_notificacion: 10, id_practica: 15, tipo, titulo: 'Informe final evaluado', mensaje,
  fecha_creacion: '2026-12-01T12:00:00Z', fecha_leida: '2026-12-01T13:00:00Z'
});

describe('Notificaciones académicas · presentación y destinos por contexto', () => {
  let fixture: ComponentFixture<Notificaciones>;
  let pagina: Notificaciones;
  let store: AuthStore;
  let navegar: jasmine.Spy;
  let marcar: jasmine.Spy;
  let noLeidas: ReturnType<typeof signal<number>>;
  let http: HttpTestingController;

  async function crear(roles: string[], espacio: 'estudiante' | 'docente' | null = null,
    item = aviso(), workspace?: string): Promise<void> {
    if (workspace) sessionStorage.setItem('practicalink-workspace', workspace);
    noLeidas = signal(item.fecha_leida ? 0 : 1);
    marcar = jasmine.createSpy('marcarLeida').and.returnValue(of(undefined));
    await TestBed.configureTestingModule({ imports: [Notificaciones], providers: [
      provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideIonicAngular(),
      { provide: ESPACIO_PAGINA, useValue: espacio },
      { provide: NotificacionService, useValue: { noLeidas, estadoRegistroPush: signal('inactivo'),
        listar: jasmine.createSpy('listar').and.returnValue(of({ notificaciones: [item], no_leidas: noLeidas() })),
        marcarLeida: marcar } }
    ] }).compileComponents();
    store = TestBed.inject(AuthStore); store.setContexto({ ...contexto, roles });
    navegar = spyOn(TestBed.inject(Router), 'navigate').and.returnValue(Promise.resolve(true));
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Notificaciones); pagina = fixture.componentInstance;
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
  }
  afterEach(() => {
    fixture?.destroy(); http?.verify(); sessionStorage.removeItem('practicalink-workspace');
  });

  const casos: { roles: string[]; espacio: 'estudiante' | 'docente' | null; tipo: string;
    comandos: unknown[] | null; workspace?: string }[] = [
    { roles: ['DOCENTE'], espacio: 'docente', tipo: 'INFORME_FINAL_ENTREGADO', comandos: ['/docente/practicas', 15] },
    { roles: ['GESTOR'], espacio: null, tipo: 'INFORME_FINAL_ENTREGADO', comandos: null },
    { roles: ['ESTUDIANTE'], espacio: 'estudiante', tipo: 'INFORME_FINAL_ENTREGADO', comandos: null },
    { roles: ['GESTOR'], espacio: null, tipo: 'INFORME_FINAL_EVALUADO', comandos: ['/practicas', 15] },
    { roles: ['ESTUDIANTE'], espacio: 'estudiante', tipo: 'INFORME_FINAL_EVALUADO', comandos: ['/estudiante/mi-practica'] },
    { roles: ['ESTUDIANTE'], espacio: null, tipo: 'INFORME_FINAL_EVALUADO', comandos: ['/estudiante/mi-practica'] },
    { roles: ['ESTUDIANTE', 'GESTOR'], espacio: 'estudiante', tipo: 'INFORME_FINAL_EVALUADO', comandos: ['/estudiante/mi-practica'] },
    { roles: ['ESTUDIANTE', 'GESTOR'], espacio: null, tipo: 'INFORME_FINAL_EVALUADO', comandos: ['/practicas', 15] },
    { roles: ['DOCENTE', 'GESTOR'], espacio: 'docente', tipo: 'INFORME_FINAL_ENTREGADO', comandos: ['/docente/practicas', 15] },
    { roles: ['ESTUDIANTE', 'ADMINISTRADOR'], espacio: 'estudiante', tipo: 'INFORME_FINAL_EVALUADO', comandos: ['/estudiante/mi-practica'] },
    { roles: ['ADMINISTRADOR'], espacio: null, tipo: 'INFORME_FINAL_EVALUADO', comandos: null },
    { roles: ['GESTOR', 'ADMINISTRADOR'], espacio: null, tipo: 'INFORME_FINAL_EVALUADO', workspace: 'GESTOR', comandos: ['/practicas', 15] },
    { roles: ['GESTOR', 'ADMINISTRADOR'], espacio: null, tipo: 'INFORME_FINAL_EVALUADO', workspace: 'ADMINISTRADOR', comandos: null },
    { roles: ['GESTOR'], espacio: 'estudiante', tipo: 'INFORME_FINAL_EVALUADO', comandos: null },
    { roles: ['ESTUDIANTE'], espacio: 'docente', tipo: 'INFORME_FINAL_ENTREGADO', comandos: null },
    { roles: ['DOCENTE'], espacio: null, tipo: 'INFORME_FINAL_EVALUADO', comandos: null }
  ];
  for (const caso of casos) {
    it(`${caso.roles.join('+')} / ${caso.espacio ?? caso.workspace ?? 'gestión'} / ${caso.tipo}`, async () => {
      const item = aviso(caso.tipo); await crear(caso.roles, caso.espacio, item, caso.workspace);
      expect(pagina.accionDe(item)?.comandos ?? null).toEqual(caso.comandos);
      pagina.abrir(item);
      if (!caso.comandos) expect(navegar).not.toHaveBeenCalled();
      else expect(navegar.calls.mostRecent().args[0]).toEqual(caso.comandos);
      http.expectNone(() => true); expect(marcar).not.toHaveBeenCalled();
    });
  }

  for (const mensaje of ['APROBADO', 'CON_OBSERVACIONES', 'Resultado cambiado', 'https://example.invalid/APROBADO']) {
    it(`no interpreta el mensaje como permiso de cierre: ${mensaje}`, async () => {
      const item = aviso('INFORME_FINAL_EVALUADO', mensaje); await crear(['GESTOR'], null, item);
      const accion = pagina.accionDe(item);
      expect(accion?.etiqueta).toBe('Consultar evaluación');
      expect(fixture.nativeElement.querySelector('app-cierre-practica')).toBeNull();
      expect(fixture.nativeElement.querySelector('.btn-accion')?.textContent).not.toMatch(/Finalizar|lista para cierre/);
      expect(pagina.ayudaAcademica(item)).toContain('requisitos actuales');
      http.expectNone(() => true);
    });
  }

  it('presenta la entrega al Gestor como informativa y sin acción', async () => {
    const item = aviso('INFORME_FINAL_ENTREGADO'); await crear(['GESTOR'], null, item);
    expect(fixture.nativeElement.querySelector('.btn-accion')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Aviso informativo');
    expect(presentarNotificacion(item.tipo).etiqueta).toBe('Informe final');
  });

  it('explica corrección y reenvío sin dar por observado un resultado desconocido', async () => {
    await crear(['ESTUDIANTE'], 'estudiante');
    expect(fixture.nativeElement.textContent).toContain('Si tiene observaciones');
    expect(fixture.nativeElement.querySelector('ion-card')?.button).toBeFalse();
    expect(pagina.accionDe(aviso())?.etiqueta).toBe('Revisar informe');
  });

  it('conserva el filtro enumerado del Gestor al navegar al detalle', async () => {
    const item = { ...aviso(), fecha_leida: null };
    await crear(['GESTOR'], null, item); pagina.filtro = 'no_leidas';
    fixture.detectChanges();
    const enlace = fixture.nativeElement.querySelector('a.btn-accion') as HTMLAnchorElement;
    expect(enlace.getAttribute('href')).toContain('filtro_notificaciones=no_leidas');
    const descripcion = enlace.getAttribute('aria-describedby');
    expect(fixture.nativeElement.querySelector(`#${descripcion}`)?.textContent).toContain('evaluación vigente');
    pagina.abrir(item);
    expect(navegar).toHaveBeenCalledOnceWith(['/practicas', 15], {
      queryParams: { origen: 'notificaciones', filtro_notificaciones: 'no_leidas' }
    });
  });

  for (const id of [null, 0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    it(`no construye destinos con ID inválido ${String(id)}`, async () => {
      const item = { ...aviso(), id_practica: id }; await crear(['GESTOR'], null, item);
      expect(pagina.accionDe(item)).toBeNull(); pagina.abrir(item); expect(navegar).not.toHaveBeenCalled();
    });
  }

  it('no dirige al estudiante a otra práctica ni a una URL contenida en el aviso', async () => {
    const item = { ...aviso(), id_practica: 16, mensaje: '/practicas/16?retorno=https://example.invalid' };
    await crear(['ESTUDIANTE'], 'estudiante', item);
    expect(pagina.accionDe(item)).toBeNull(); pagina.abrir(item);
    expect(navegar).not.toHaveBeenCalled(); expect(pagina.ayudaAcademica(item)).toContain('no está disponible');
  });

  it('sin sesión no abre ni marca notificaciones', async () => {
    await crear(['GESTOR']); store.limpiar(); pagina.abrir({ ...aviso(), fecha_leida: null });
    expect(navegar).not.toHaveBeenCalled(); expect(marcar).not.toHaveBeenCalled();
  });

  it('doble apertura comparte una lectura y no duplica avisos ni navegación', async () => {
    const item = { ...aviso(), fecha_leida: null }; await crear(['ESTUDIANTE'], 'estudiante', item);
    const pendiente = new Subject<void>(); marcar.and.returnValue(pendiente);
    pagina.abrir(item); pagina.abrir(item); expect(marcar).toHaveBeenCalledTimes(1);
    pendiente.next(); pendiente.complete();
    expect(navegar).toHaveBeenCalledOnceWith(['/estudiante/mi-practica']);
    expect(pagina.notificaciones.length).toBe(1); expect(noLeidas()).toBe(0);
    expect(TestBed.inject(NotificacionService).listar).toHaveBeenCalledTimes(1);
    http.expectNone(() => true);
  });

  it('un fallo de lectura conserva el aviso sin leer y permite navegar sin repetir escrituras', async () => {
    const item = { ...aviso(), fecha_leida: null }; await crear(['ESTUDIANTE'], 'estudiante', item);
    marcar.and.returnValue(throwError(() => new Error('Fallo simulado')));
    pagina.abrir(item); fixture.detectChanges();
    expect(item.fecha_leida).toBeNull(); expect(noLeidas()).toBe(1);
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain('No fue posible marcar');
    expect(navegar).toHaveBeenCalledOnceWith(['/estudiante/mi-practica']);
  });

  for (const destruida of [false, true]) {
    it(`ignora respuestas tardías después de ${destruida ? 'destruir la página' : 'cambiar la cuenta'}`, async () => {
      const item = { ...aviso(), fecha_leida: null }; await crear(['GESTOR'], null, item);
      const pendiente = new Subject<void>(); marcar.and.returnValue(pendiente); pagina.abrir(item);
      if (destruida) fixture.destroy();
      else store.setContexto({ ...contexto, usuario: { ...contexto.usuario, id_usuario: 2 } });
      pendiente.next(); pendiente.complete();
      expect(navegar).not.toHaveBeenCalled(); expect(item.fecha_leida).toBeNull(); expect(noLeidas()).toBe(1);
    });
  }
});
