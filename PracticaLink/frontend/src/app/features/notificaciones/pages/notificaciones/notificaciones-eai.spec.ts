import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { of, Subject } from 'rxjs';
import { AuthStore } from '../../../../core/store/auth.store';
import { ESPACIO_PAGINA } from '../../../../core/navigation/espacio-pagina.token';
import { Notificaciones } from './notificaciones';
import { NotificacionService } from '../../services/notificacion.service';
import { Notificacion } from '../../models/notificacion.models';

const item = (tipo = 'ENTREGA_ACADEMICA_PUBLICADA'): Notificacion => ({ id_notificacion: 1, id_practica: 7,
  id_actividad_academica: 9, id_evento_academico: 10, tipo, titulo: 'Actividad', mensaje: 'No acredita cierre',
  fecha_creacion: '2026-12-03T12:00:00Z', fecha_leida: '2026-12-03T13:00:00Z' });
describe('Avisos persistidos EAI · roles y navegación (HTTP simulado)', () => {
  let fixture: ComponentFixture<Notificaciones>; let cmp: Notificaciones; let auth: AuthStore;
  let navegar: jasmine.Spy; let marcar: jasmine.Spy;
  async function crear(roles: string[], espacio: 'estudiante' | 'docente' | null, aviso = item(), workspace?: string) {
    if (workspace) sessionStorage.setItem('practicalink-workspace', workspace);
    marcar = jasmine.createSpy('marcarLeida').and.returnValue(of(undefined));
    await TestBed.configureTestingModule({ imports: [Notificaciones], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), provideIonicAngular(),
      { provide: ESPACIO_PAGINA, useValue: espacio }, { provide: NotificacionService, useValue: {
        noLeidas: signal(1), estadoRegistroPush: signal('inactivo'), marcarLeida: marcar,
        listar: () => of({ notificaciones: [aviso], no_leidas: 1 }) } }]
    }).compileComponents();
    auth = TestBed.inject(AuthStore);
    auth.setContexto({ usuario: { id_usuario: 5, nombre: 'Cuenta', apellido: 'Sintética', correo: 'test@example.invalid' }, roles,
      perfil: { id_estudiante: 21, rut: '90000001-4', carrera: 'Sintética', sede: 'Alameda' },
      practica_actual: { id_practica: 7, estado: { id_estado: 4, nombre: 'EN_CURSO', es_final: false }, centro_practica: { id_centro: 1, nombre: 'Centro' },
        fecha_inicio: null, fecha_termino: null, horas: null, horas_semanales: null, cargo_funcion: null } });
    navegar = spyOn(TestBed.inject(Router), 'navigate').and.returnValue(Promise.resolve(true));
    fixture = TestBed.createComponent(Notificaciones); cmp = fixture.componentInstance; fixture.detectChanges();
  }
  afterEach(() => { fixture?.destroy(); sessionStorage.removeItem('practicalink-workspace'); });
  for (const caso of [
    { roles: ['ESTUDIANTE'], espacio: 'estudiante' as const, tipo: 'ENTREGA_ACADEMICA_PUBLICADA', ruta: ['/estudiante/mi-practica'] },
    { roles: ['ESTUDIANTE', 'DOCENTE'], espacio: 'estudiante' as const, tipo: 'ENTREGA_ACADEMICA_REVISADA', ruta: ['/estudiante/mi-practica'] },
    { roles: ['DOCENTE', 'GESTOR'], espacio: 'docente' as const, tipo: 'ENTREGA_ACADEMICA_ENTREGADA', ruta: ['/docente/practicas', 7] },
    { roles: ['GESTOR'], espacio: null, tipo: 'ENTREGA_ACADEMICA_REVISADA', ruta: ['/practicas', 7] }
  ]) it(`destino enumerado ${caso.roles} / ${caso.espacio}`, async () => {
    const aviso = item(caso.tipo); await crear(caso.roles, caso.espacio, aviso); cmp.abrir(aviso);
    expect(navegar).toHaveBeenCalledOnceWith(caso.ruta, { queryParams: { actividad_academica: 9, evento_academico: 10,
      ...(caso.espacio === null ? { origen: 'notificaciones', filtro_notificaciones: 'todas' } : {}) } });
    expect(marcar).not.toHaveBeenCalled();
    expect(cmp.ayudaAcademica(aviso)).toContain('no acredita');
  });
  it('no ofrece acción para estudiante con otra práctica histórica', async () => {
    const aviso = { ...item(), id_practica: 99 }; await crear(['ESTUDIANTE'], 'estudiante', aviso);
    expect(cmp.accionDe(aviso)).toBeNull(); cmp.abrir(aviso); expect(navegar).not.toHaveBeenCalled(); expect(marcar).not.toHaveBeenCalled();
  });
  it('no concede acceso por referencias o espacio incorrectos', async () => {
    await crear(['GESTOR'], 'docente'); expect(cmp.accionDe(item('ENTREGA_ACADEMICA_ENTREGADA'))).toBeNull();
    expect(cmp.accionDe({ ...item(), id_evento_academico: null })).toBeNull();
  });
  it('Administrador no recibe una acción EAI implícita', async () => {
    await crear(['GESTOR', 'ADMINISTRADOR'], null, item(), 'ADMINISTRADOR'); expect(cmp.accionDe(item())).toBeNull();
  });
  it('deduplica lectura en curso y descarta su navegación al cambiar identidad', async () => {
    const aviso = { ...item(), fecha_leida: null }; await crear(['ESTUDIANTE'], 'estudiante', aviso);
    const respuesta = new Subject<void>(); marcar.and.returnValue(respuesta); cmp.abrir(aviso); cmp.abrir(aviso);
    expect(marcar).toHaveBeenCalledTimes(1);
    auth.limpiar(); respuesta.next();
    expect(navegar).not.toHaveBeenCalled(); expect(aviso.fecha_leida).toBeNull();
  });
  it('fallo de lectura conserva no leída y permite consultar con aviso seguro', async () => {
    const aviso = { ...item(), fecha_leida: null }; await crear(['ESTUDIANTE'], 'estudiante', aviso);
    const respuesta = new Subject<void>(); marcar.and.returnValue(respuesta); cmp.abrir(aviso); respuesta.error(new Error('sintético'));
    expect(aviso.fecha_leida).toBeNull(); expect(cmp.errorLectura).toContain('No fue posible'); expect(navegar).toHaveBeenCalledTimes(1);
  });
});
