import { Component, Type, ViewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, HttpErrorResponse } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, throwError } from 'rxjs';
import { AuthStore } from '../../core/store/auth.store';
import { EaiService } from './eai.service';
import { EaiConsultaGestor } from './eai-consulta-gestor';
import { EaiDocente } from './eai-docente';
import { EaiEstudiante } from './eai-estudiante';
import { ActividadDetalle } from './eai.models';

@Component({ standalone: true, imports: [EaiConsultaGestor], template: '<app-eai-consulta-gestor [idPractica]="7" estadoPractica="EN_CURSO" />' })
class GestorHost { @ViewChild(EaiConsultaGestor) panel!: EaiConsultaGestor; }
@Component({ standalone: true, imports: [EaiDocente], template: '<app-eai-docente [idPractica]="7" estadoPractica="EN_CURSO" />' })
class DocenteHost { @ViewChild(EaiDocente) panel!: EaiDocente; }
@Component({ standalone: true, imports: [EaiEstudiante], template: '<app-eai-estudiante [idPractica]="7" estadoPractica="EN_CURSO" />' })
class EstudianteHost { @ViewChild(EaiEstudiante) panel!: EaiEstudiante; }
const detalle = (id = 9): ActividadDetalle => ({ actividad: { id_actividad: id, id_practica: 7, id_estudiante: 21,
  titulo: 'Actividad sintética', instrucciones: 'Consulta vigente', estado: 'PUBLICADA', revision_config: 2,
  apertura: '2026-01-01T12:00:00Z', plazo: '2030-01-01T12:00:00Z', creada: '2026-01-01T12:00:00Z', modificada: '2026-01-01T12:00:00Z' },
  entrega_vigente: null, revision_activa: null, resultado_vigente: null });

// Router real; API simulada. Los guards y autorizacion SQL se prueban por separado.
for (const caso of [ { rol: 'GESTOR', host: GestorHost }, { rol: 'DOCENTE', host: DocenteHost }, { rol: 'ESTUDIANTE', host: EstudianteHost } ]) {
  describe(`Contexto EAI en panel ${caso.rol} con Router real`, () => {
    let api: jasmine.SpyObj<EaiService>; let auth: AuthStore; let harness: RouterTestingHarness;
    let host: GestorHost | DocenteHost | EstudianteHost;
    const ruta = (id = 9, ev = 10) => `/destino?actividad_academica=${id}&evento_academico=${ev}`;
    async function abrir(url = ruta()) {
      host = await harness.navigateByUrl(url, caso.host as Type<GestorHost | DocenteHost | EstudianteHost>);
      harness.detectChanges(); await harness.fixture.whenStable(); harness.detectChanges();
    }
    beforeEach(async () => {
      sessionStorage.setItem('practicalink-workspace', 'GESTOR');
      api = jasmine.createSpyObj<EaiService>('EAI', ['listar', 'consultar', 'versiones', 'revisiones', 'pendiente', 'pendienteRevision', 'archivoPendiente']);
      api.listar.and.returnValue(of({ items: [], offset: 0, limit: 20, hay_mas: false }));
      api.consultar.and.returnValue(of(detalle()));
      api.versiones.and.returnValue(of({ items: [], offset: 0, limit: 20, hay_mas: false }));
      api.revisiones.and.returnValue(of({ items: [], offset: 0, limit: 20, hay_mas: false }));
      api.pendiente.and.returnValue(null); api.pendienteRevision.and.returnValue(null); api.archivoPendiente.and.returnValue(null);
      await TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'destino', component: caso.host }]),
        provideHttpClient(), provideHttpClientTesting(), { provide: EaiService, useValue: api }] }).compileComponents();
      auth = TestBed.inject(AuthStore);
      auth.setContexto({ usuario: { id_usuario: 5, nombre: 'Cuenta', apellido: 'Sintética', correo: 'test@example.invalid' }, roles: [caso.rol],
        perfil: { id_estudiante: 21, rut: '90000001-4', carrera: 'Sintética', sede: 'Alameda' },
        practica_actual: { id_practica: 7, estado: { id_estado: 4, nombre: 'EN_CURSO', es_final: false }, centro_practica: { id_centro: 1, nombre: 'Centro' },
          fecha_inicio: null, fecha_termino: null, horas: null, horas_semanales: null, cargo_funcion: null } });
      harness = await RouterTestingHarness.create();
    });
    afterEach(() => { harness?.fixture.destroy(); sessionStorage.removeItem('practicalink-workspace'); });
    it('selecciona actividad autorizada fuera de la página sin inventar filas ni totales', async () => {
      await abrir(); expect(api.consultar).toHaveBeenCalledOnceWith(7, 9);
      expect(host.panel.seleccion).toBe(9); expect(host.panel.detalle?.actividad.id_actividad).toBe(9);
      expect(host.panel.pagina?.items ?? []).toEqual([]);
      expect(harness.routeNativeElement?.textContent).toContain('evento #10');
    });
    it('otro evento de la misma actividad relee estado vigente una sola vez', async () => {
      await abrir(); await abrir(ruta(9, 12)); expect(api.consultar).toHaveBeenCalledTimes(2);
      expect(host.panel.seleccion).toBe(9);
    });
    it('parámetros inválidos o incompletos no consultan una actividad', async () => {
      await abrir('/destino?actividad_academica=https://ajeno.invalid&evento_academico=10');
      expect(api.consultar).not.toHaveBeenCalled(); expect(host.panel.seleccion).toBeNull();
    });
    it('cambio de referencia cancela respuesta tardía sin recrear el panel', async () => {
      const anterior = new Subject<ActividadDetalle>(); const actual = new Subject<ActividadDetalle>();
      api.consultar.and.returnValues(anterior, actual); await abrir(); const panel = host.panel;
      await abrir(ruta(11, 12)); expect(host.panel).toBe(panel); expect(api.consultar).toHaveBeenCalledTimes(2);
      actual.next(detalle(11)); anterior.next(detalle()); harness.detectChanges();
      expect(host.panel.detalle?.actividad.id_actividad).toBe(11);
      expect(host.panel.seleccion).toBe(11);
    });
    for (const status of [401, 403, 404]) it(`acceso ${status} no muestra detalle anterior ni concede gestión`, async () => {
      api.consultar.and.returnValue(throwError(() => new HttpErrorResponse({ status })));
      await abrir(); expect(host.panel.detalle).toBeNull(); expect(host.panel.errorDetalle).toContain('acceso');
    });
    it('consulta por aviso no escribe ni reabre una actividad cancelada', async () => {
      api.consultar.and.returnValue(of({ ...detalle(), actividad: { ...detalle().actividad, estado: 'CANCELADA' } }));
      await abrir(); expect(host.panel.detalle?.actividad.estado).toBe('CANCELADA');
      expect(api.consultar).toHaveBeenCalledTimes(1);
    });
    it('cambiar identidad invalida respuestas pendientes de la sesión anterior', async () => {
      const anterior = new Subject<ActividadDetalle>(); api.consultar.and.returnValue(anterior); await abrir();
      auth.limpiar(); harness.detectChanges(); anterior.next(detalle()); harness.detectChanges();
      expect(host.panel.detalle).toBeNull();
    });
    if (caso.rol !== 'GESTOR') it('un aviso nuevo no descarta borradores sin confirmación ni repite escrituras', async () => {
      await abrir(); spyOn(window, 'confirm').and.returnValue(false);
      if (host.panel instanceof EaiDocente) { host.panel.form.controls.titulo.setValue('Borrador conservado'); host.panel.form.markAsDirty(); }
      if (host.panel instanceof EaiEstudiante) host.panel.archivo = new File(['x'], 'borrador.pdf', { type: 'application/pdf' });
      await abrir(ruta(11, 12)); expect(host.panel.seleccion).toBe(9); expect(api.consultar).toHaveBeenCalledTimes(1);
      if (host.panel instanceof EaiDocente) expect(host.panel.form.controls.titulo.value).toBe('Borrador conservado');
      if (host.panel instanceof EaiEstudiante) expect(host.panel.archivo?.name).toBe('borrador.pdf');
    });
  });
}
