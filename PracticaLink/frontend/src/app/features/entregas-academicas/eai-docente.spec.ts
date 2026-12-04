import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { AuthStore } from '../../core/store/auth.store';
import { EaiDocente } from './eai-docente';
import { EaiService } from './eai.service';
import { Actividad, ActividadDetalle, Gestion, IntentoGestion, Pagina, ResumenActividad } from './eai.models';

export const actividadEai: Actividad = {
  id_actividad: 9, id_practica: 7, id_estudiante: 21, titulo: 'Avance individual', instrucciones: 'Explica tu avance',
  apertura: '2030-07-01T14:00:00Z', plazo: '2030-07-30T14:00:00Z', estado: 'BORRADOR',
  revision_config: 1, creada: '2026-12-01T14:00:00Z', modificada: '2026-12-01T14:00:00Z'
};
export const detalleEai = (a: Actividad = actividadEai): ActividadDetalle => ({ actividad: a, entrega_vigente: null, revision_activa: null, resultado_vigente: null });
export const resumenEai: ResumenActividad = { ...actividadEai, entrega_vigente: null, revision_activa: null, resultado_vigente: null };

describe('Gestión individual EAI del Docente', () => {
  let fixture: ComponentFixture<EaiDocente>; let cmp: EaiDocente; let store: AuthStore;
  let api: jasmine.SpyObj<EaiService>; let pendiente: IntentoGestion | null;
  const pagina = (items = [resumenEai], offset = 0, hay_mas = false): Pagina<ResumenActividad> => ({ items, limit: 20, offset, hay_mas });
  function sesion(id = 3, roles = ['DOCENTE']) {
    store.setContexto({ usuario: { id_usuario: id, nombre: 'Docente', apellido: 'Sintético', correo: 'docente@example.test' }, roles, perfil: null, practica_actual: null });
  }
  beforeEach(async () => {
    pendiente = null;
    api = jasmine.createSpyObj<EaiService>('EaiService', ['listar', 'consultar', 'ejecutar', 'recuperar', 'preparar', 'pendiente', 'terminar', 'pendienteRevision', 'archivoPendiente', 'versiones', 'revisiones']);
    api.pendienteRevision.and.returnValue(null);
    api.archivoPendiente.and.returnValue(null);
    api.versiones.and.returnValue(of({ items: [], limit: 20, offset: 0, hay_mas: false }));
    api.revisiones.and.returnValue(of({ items: [], limit: 20, offset: 0, hay_mas: false }));
    api.listar.and.returnValue(of(pagina())); api.consultar.and.returnValue(of(detalleEai()));
    api.pendiente.and.callFake((actor: number, practica: number) => pendiente?.actor === actor && pendiente.practica === practica ? pendiente : null);
    api.preparar.and.callFake((actor: number, practica: number, gestion: Gestion) => {
      if (pendiente) return null;
      pendiente = { actor, practica, gestion, clave: crypto.randomUUID(), incierto: false }; return pendiente;
    });
    api.terminar.and.callFake(() => { pendiente = null; });
    await TestBed.configureTestingModule({ imports: [EaiDocente], providers: [
      provideHttpClient(), provideHttpClientTesting(), { provide: EaiService, useValue: api }
    ] }).compileComponents();
    store = TestBed.inject(AuthStore); sesion();
    fixture = TestBed.createComponent(EaiDocente); cmp = fixture.componentInstance;
    fixture.componentRef.setInput('idPractica', 7); fixture.componentRef.setInput('estadoPractica', 'EN_CURSO');
    fixture.detectChanges();
  });
  afterEach(() => fixture.destroy());
  function seleccionar(a: Actividad = actividadEai) {
    api.consultar.and.returnValue(of(detalleEai(a))); cmp.seleccionar(9); fixture.detectChanges();
  }
  function crear() {
    cmp.abrir('CREAR');
    cmp.form.patchValue({ titulo: ' Avance ', instrucciones: ' Explica ', apertura: '2030-07-01T10:00', plazo: '2030-07-30T10:00' });
  }
  it('carga solo una página, muestra publicación y no consulta detalle por fila', () => {
    expect(api.listar).toHaveBeenCalledOnceWith(7, 0, '');
    expect(api.consultar).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Borrador');
    expect(fixture.nativeElement.textContent).toContain('No representa el total');
  });
  it('solo permite consultar cuando la práctica está finalizada', () => {
    fixture.componentRef.setInput('estadoPractica', 'FINALIZADA'); fixture.detectChanges();
    seleccionar();
    expect(cmp.puedeGestionar).toBeFalse(); expect(cmp.editable).toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain('Crear borrador');
    cmp.abrir('CREAR'); expect(cmp.modo).toBeNull();
  });
  it('no consulta ni ofrece gestión sin Docente; conserva cuentas multirrol', () => {
    sesion(3, ['GESTOR']); fixture.detectChanges();
    expect(cmp.pagina).toBeNull(); expect(cmp.puedeGestionar).toBeFalse();
    sesion(3, ['GESTOR', 'DOCENTE']); fixture.detectChanges();
    expect(cmp.pagina?.items.length).toBe(1); expect(cmp.puedeGestionar).toBeTrue();
  });
  it('filtra y pagina remotamente; permite Anterior en página posterior vacía', () => {
    api.listar.and.returnValue(of(pagina([], 20)));
    cmp.pagina = pagina([resumenEai], 0, true); cmp.paginar(1); fixture.detectChanges();
    expect(api.listar).toHaveBeenCalledWith(7, 20, '');
    expect(fixture.nativeElement.textContent).toContain('Anterior');
    cmp.paginar(-1); expect(cmp.offset).toBe(0);
    const select = fixture.nativeElement.querySelector('#eai-filtro') as HTMLSelectElement;
    select.value = 'PUBLICADA'; select.dispatchEvent(new Event('change'));
    expect(api.listar).toHaveBeenCalledWith(7, 0, 'PUBLICADA');
  });
  it('distingue error de vacío y reintenta solo la lectura', () => {
    api.listar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    cmp.cargar(); fixture.detectChanges();
    expect(cmp.errorLista).toContain('Reintenta'); expect(cmp.pagina?.items.length).toBe(1);
    expect(api.ejecutar).not.toHaveBeenCalled();
  });
  it('valida contenido, longitudes y fechas antes de POST', () => {
    crear(); cmp.form.controls.titulo.setValue('  '); cmp.guardar();
    expect(api.ejecutar).not.toHaveBeenCalled();
    cmp.form.controls.titulo.setValue('x'.repeat(151)); cmp.guardar(); expect(cmp.form.invalid).toBeTrue();
    cmp.form.controls.titulo.setValue('Avance'); cmp.form.controls.apertura.setValue('2030-07-30T10:00'); cmp.guardar();
    expect(cmp.errorOperacion).toContain('Revisa apertura'); expect(api.ejecutar).not.toHaveBeenCalled();
  });
  it('serializa Santiago con UTC explícito y evita doble envío', () => {
    const response = new Subject<Actividad>(); api.ejecutar.and.returnValue(response);
    crear(); cmp.guardar(); cmp.guardar();
    expect(api.ejecutar).toHaveBeenCalledTimes(1); expect(cmp.guardando).toBeTrue();
    const intent = api.ejecutar.calls.mostRecent().args[0];
    expect(intent.gestion.datos).toEqual({ titulo: 'Avance', instrucciones: 'Explica', apertura: '2030-07-01T14:00:00.000Z', plazo: '2030-07-30T14:00:00.000Z' });
    response.next(actividadEai); fixture.detectChanges();
    expect(cmp.intento).toBeNull(); expect(cmp.mensaje).toContain('confirmada');
  });
  it('edita borradores con la revisión esperada', () => {
    seleccionar(); cmp.abrir('CONFIGURAR'); api.ejecutar.and.returnValue(of({ ...actividadEai, revision_config: 2 }));
    cmp.form.controls.titulo.setValue('Actualizado'); cmp.guardar();
    expect(api.ejecutar.calls.mostRecent().args[0].gestion).toEqual(jasmine.objectContaining({ operacion: 'CONFIGURAR', id: 9, datos: jasmine.objectContaining({ revision_esperada: 1, titulo: 'Actualizado' }) }));
  });
  it('requiere confirmación explícita para publicar y no escribe al abrir', () => {
    seleccionar(); cmp.abrir('PUBLICAR'); expect(api.ejecutar).not.toHaveBeenCalled();
    api.ejecutar.and.returnValue(of({ ...actividadEai, revision_config: 2, estado: 'PUBLICADA' }));
    cmp.guardar(); expect(api.ejecutar.calls.mostRecent().args[0].gestion.operacion).toBe('PUBLICAR');
  });
  it('prórroga solo amplía el plazo y exige motivo', () => {
    seleccionar({ ...actividadEai, estado: 'PUBLICADA' }); cmp.abrir('PRORROGAR'); cmp.guardar();
    expect(api.ejecutar).not.toHaveBeenCalled();
    cmp.form.controls.motivo.setValue('Más tiempo'); cmp.guardar(); expect(api.ejecutar).not.toHaveBeenCalled();
    cmp.form.controls.plazo.setValue('2030-08-01T10:00');
    api.ejecutar.and.returnValue(of({ ...actividadEai, revision_config: 2, estado: 'PUBLICADA', plazo: '2030-08-01T14:00:00Z' }));
    cmp.guardar(); expect(api.ejecutar.calls.mostRecent().args[0].gestion.operacion).toBe('PRORROGAR');
  });
  it('cancela solo con motivo y no ofrece reabrir', () => {
    seleccionar(); cmp.abrir('CANCELAR'); cmp.guardar(); expect(api.ejecutar).not.toHaveBeenCalled();
    cmp.form.controls.motivo.setValue('Cambio de planificación');
    api.ejecutar.and.returnValue(of({ ...actividadEai, revision_config: 2, estado: 'CANCELADA' }));
    cmp.guardar(); expect(api.ejecutar.calls.mostRecent().args[0].gestion.operacion).toBe('CANCELAR');
    seleccionar({ ...actividadEai, estado: 'CANCELADA' }); expect(cmp.editable).toBeFalse();
  });
  it('mantiene listado y formulario ante 409 sin repetir escritura', () => {
    seleccionar(); cmp.abrir('PUBLICAR'); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 409 })));
    cmp.guardar(); expect(cmp.pagina?.items.length).toBe(1); expect(cmp.errorOperacion).toContain('409');
    expect(cmp.errorDetalle).toContain('Actualiza'); expect(cmp.intento).toBeNull();
    cmp.guardar(); expect(api.ejecutar).toHaveBeenCalledTimes(1);
  });
  it('un 403 retira autorización visual y conserva un mensaje seguro', () => {
    seleccionar(); cmp.abrir('PUBLICAR'); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403, error: { detail: 'secreto no mostrar' } })));
    cmp.guardar(); expect(cmp.puedeGestionar).toBeFalse(); expect(cmp.errorOperacion).not.toContain('secreto');
  });
  it('POST incierto bloquea nuevos intentos y recupera por GET sin repetir POST', () => {
    seleccionar(); cmp.abrir('PUBLICAR'); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    cmp.guardar(); const intent = cmp.intento!;
    cmp.guardar(); expect(api.ejecutar).toHaveBeenCalledTimes(1);
    api.recuperar.and.returnValue(of({ operacion: 'PUBLICAR', id_actividad: 9, revision_config: 2, resultado: { ...actividadEai, revision_config: 2, estado: 'PUBLICADA' } }));
    cmp.recuperar(); expect(api.recuperar).toHaveBeenCalledOnceWith(intent); expect(api.ejecutar).toHaveBeenCalledTimes(1);
    expect(cmp.intento).toBeNull();
  });
  it('GET fallido preserva el intento; un 404 solo habilita reenvío explícito idéntico', () => {
    seleccionar(); cmp.abrir('PUBLICAR'); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    cmp.guardar(); const intent = cmp.intento;
    api.recuperar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503 }))); cmp.recuperar();
    expect(cmp.intento).toBe(intent); expect(cmp.permiteRepetir).toBeFalse();
    api.recuperar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 }))); cmp.recuperar();
    expect(cmp.permiteRepetir).toBeTrue(); cmp.repetir();
    expect(api.ejecutar.calls.mostRecent().args[0]).toBe(intent!); expect(api.preparar).toHaveBeenCalledTimes(1);
  });
  it('creación incierta conserva clave y payload sin inventar GET para id desconocido', () => {
    crear(); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    cmp.guardar(); const intent = cmp.intento; cmp.recuperar();
    expect(api.recuperar).not.toHaveBeenCalled(); expect(api.ejecutar).toHaveBeenCalledTimes(1);
    cmp.repetir(); expect(api.ejecutar.calls.mostRecent().args[0]).toBe(intent!);
  });
  it('no descarta la incertidumbre original si un reenvío devuelve 409 o 403', () => {
    crear(); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 }))); cmp.guardar();
    const intent = cmp.intento; cmp.recuperar();
    api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 409 }))); cmp.repetir();
    expect(cmp.intento).toBe(intent); expect(api.terminar).not.toHaveBeenCalled();
    cmp.recuperar(); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))); cmp.repetir();
    expect(cmp.intento).toBe(intent); expect(cmp.puedeGestionar).toBeFalse();
  });
  it('ignora lecturas obsoletas de otra selección y otra identidad', () => {
    const vieja = new Subject<ActividadDetalle>(); api.consultar.and.returnValue(vieja); cmp.seleccionar(9);
    api.consultar.and.returnValue(of(detalleEai({ ...actividadEai, id_actividad: 10 }))); cmp.seleccionar(10);
    vieja.next(detalleEai()); expect(cmp.detalle?.actividad.id_actividad).toBe(10);
    const escritura = new Subject<Actividad>(); crear(); api.ejecutar.and.returnValue(escritura); cmp.guardar();
    sesion(4); fixture.detectChanges(); escritura.next(actividadEai);
    expect(cmp.mensaje).toBe(''); expect(cmp.detalle).toBeNull();
  });
  it('no envía ni recupera con otra identidad antes de ejecutarse el effect de AuthStore', () => {
    crear(); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 }))); cmp.guardar();
    cmp.recuperar(); expect(cmp.permiteRepetir).toBeTrue();
    sesion(4); // Sin detectChanges: se protege también esta ventana síncrona.
    cmp.repetir(); cmp.recuperar();
    expect(api.ejecutar).toHaveBeenCalledTimes(1); expect(api.recuperar).not.toHaveBeenCalled();
    expect(cmp.puedeGestionar).toBeFalse();
  });
  it('no acepta resultado de recuperación de otra operación', () => {
    seleccionar(); cmp.abrir('PUBLICAR'); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 }))); cmp.guardar();
    api.recuperar.and.returnValue(of({ operacion: 'CANCELAR', id_actividad: 9, revision_config: 2, resultado: { ...actividadEai, revision_config: 2 } }));
    cmp.recuperar(); expect(cmp.intento).not.toBeNull(); expect(cmp.errorOperacion).toContain('identidad');
  });
  it('restaura el intento tras remontar la misma práctica, sin reenviar', () => {
    crear(); api.ejecutar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    cmp.guardar(); const intento = cmp.intento;
    fixture.destroy(); fixture = TestBed.createComponent(EaiDocente); cmp = fixture.componentInstance;
    fixture.componentRef.setInput('idPractica', 7); fixture.componentRef.setInput('estadoPractica', 'EN_CURSO'); fixture.detectChanges();
    expect(cmp.intento).toBe(intento); expect(api.ejecutar).toHaveBeenCalledTimes(1);
  });
  it('rechaza una confirmación de otra práctica sin anunciar éxito', () => {
    crear(); api.ejecutar.and.returnValue(of({ ...actividadEai, id_practica: 8 })); cmp.guardar();
    expect(cmp.intento).not.toBeNull(); expect(cmp.mensaje).toBe('');
  });
  it('una aprobación vigente cierra visualmente las operaciones de gestión', () => {
    api.consultar.and.returnValue(of({ ...detalleEai(), resultado_vigente: {
      id_revision: 'sintetica', id_actividad: 9, id_entrega: 'sintetica', id_documento: 1,
      version: 1, id_docente: 3, estado: 'RESUELTA', resultado: 'APROBADO', observaciones: null,
      motivo: null, inicio: '2026-12-01T14:00:00Z', termino: '2026-12-01T15:00:00Z'
    } }));
    cmp.seleccionar(9); fixture.detectChanges();
    expect(cmp.editable).toBeFalse(); expect(fixture.nativeElement.textContent).toContain('Aprobada · cerrada');
  });
  it('exige elegir offset para una hora repetida antes de enviar', () => {
    crear(); cmp.form.controls.apertura.setValue('2030-04-06T23:30');
    // Se usa la transición conocida 2026 para comprobar la disambiguación, sin depender de la zona local.
    cmp.form.controls.apertura.setValue('2026-04-04T23:30'); cmp.guardar();
    expect(api.ejecutar).not.toHaveBeenCalled();
    cmp.form.controls.aperturaInstante.setValue('2026-04-05T03:30:00.000Z');
    api.ejecutar.and.returnValue(of(actividadEai)); cmp.guardar();
    expect(api.ejecutar.calls.mostRecent().args[0].gestion.datos).toEqual(jasmine.objectContaining({ apertura: '2026-04-05T03:30:00.000Z' }));
  });
  it('asocia etiquetas y ofrece foco de teclado al abrir el formulario', fakeAsync(() => {
    cmp.abrir('CREAR'); fixture.detectChanges(); tick();
    const root = fixture.nativeElement as HTMLElement;
    expect(document.activeElement).toBe(root.querySelector('h3'));
    for (const label of Array.from(root.querySelectorAll<HTMLLabelElement>('label'))) {
      expect(root.querySelector(`#${label.htmlFor}`)).withContext(label.textContent ?? '').not.toBeNull();
    }
    expect(root.querySelector('button[type="submit"]')).not.toBeNull();
  }));
  it('confirma descarte y bloquea salida del navegador durante un intento', () => {
    crear(); cmp.form.markAsDirty(); spyOn(window, 'confirm').and.returnValue(false);
    cmp.cerrarFormulario(); expect(cmp.modo).toBe('CREAR');
    const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    cmp.protegerSalida(event); expect(event.defaultPrevented).toBeTrue();
  });
});
