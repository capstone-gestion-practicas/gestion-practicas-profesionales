import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { AuthStore } from '../../core/store/auth.store';
import { ActividadDetalle, EntregaConfirmada, Pagina, RevisionAcademica, VersionConfirmada } from './eai.models';
import { EaiRevision } from './eai-revision';
import { EaiService } from './eai.service';
import { renderizarEnViewport } from '../../shared/testing/renderizar-viewport';

const entrega: EntregaConfirmada = { id_actividad: 9, id_entrega: '00000000-0000-4000-8000-000000000001', id_documento: 4,
  version: 2, revision_config: 1, formato: 'PDF', nombre: 'avance.pdf', tamano: 3, confirmada: '2026-12-01T14:00:00Z', estado: 'CONFIRMADA' };
const actividad = { id_actividad: 9, id_practica: 7, id_estudiante: 21, titulo: 'Avance', instrucciones: 'Explica tu avance', apertura: '2026-01-01T12:00:00Z', plazo: '2030-01-01T12:00:00Z', estado: 'PUBLICADA' as const, revision_config: 1, creada: '2026-01-01T10:00:00Z', modificada: '2026-01-01T10:00:00Z' };
const detalle = (overrides: Partial<ActividadDetalle> = {}): ActividadDetalle => ({ actividad, entrega_vigente: entrega, revision_activa: null, resultado_vigente: null, ...overrides });
const revision = (overrides: Partial<RevisionAcademica> = {}): RevisionAcademica => ({ ...entrega, id_revision: '00000000-0000-4000-8000-000000000002', id_docente: 3, estado: 'EN_CURSO', resultado: null, observaciones: null, motivo: null, inicio: '2026-12-02T12:00:00Z', termino: null, ...overrides });
const pagina = <T>(items: T[], offset = 0, hay_mas = false): Pagina<T> => ({ items, offset, limit: 20, hay_mas });

describe('Documentos y revisión EAI (HTTP simulado)', () => {
  let fixture: ComponentFixture<EaiRevision>; let cmp: EaiRevision;
  let http: HttpTestingController; let api: EaiService; let auth: AuthStore;
  const base = `${environment.apiUrl}/practicas/7/entregas-academicas/9`;
  function sesion(id = 3, roles = ['DOCENTE']) {
    auth.setContexto({ usuario: { id_usuario: id, nombre: 'Docente', apellido: 'Sintético', correo: 'docente@example.test' }, roles, perfil: null, practica_actual: null });
  }
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [EaiRevision], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController); api = TestBed.inject(EaiService); auth = TestBed.inject(AuthStore); sesion();
  });
  afterEach(() => { fixture?.destroy(); http.verify(); });
  function montar(d = detalle(), estado = 'EN_CURSO') {
    fixture = TestBed.createComponent(EaiRevision); cmp = fixture.componentInstance;
    fixture.componentRef.setInput('idPractica', 7); fixture.componentRef.setInput('estadoPractica', estado); fixture.componentRef.setInput('detalle', d);
    cmp.actualizado.subscribe(value => fixture.componentRef.setInput('detalle', value));
    fixture.detectChanges();
  }
  function historial(d = detalle()) {
    http.expectOne(r => r.url === `${base}/versiones`).flush(pagina<VersionConfirmada>(d.entrega_vigente ? [{ ...d.entrega_vigente, revision: d.resultado_vigente ?? d.revision_activa }] : []));
    http.expectOne(r => r.url === `${base}/revisiones`).flush(pagina<RevisionAcademica>(d.resultado_vigente ? [d.resultado_vigente] : d.revision_activa ? [d.revision_activa] : []));
    fixture.detectChanges();
  }
  function actualizar(d: ActividadDetalle) {
    http.expectOne(base).flush(d); historial(d);
  }
  it('muestra ausencia de entrega sin habilitar revisión ni descarga', () => {
    const d = detalle({ entrega_vigente: null }); montar(d); historial(d);
    expect(cmp.puedeIniciar).toBeFalse(); expect(cmp.puedeResolver).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('todavía no tiene entregas confirmadas');
    cmp.iniciar(); http.expectNone(r => r.method === 'POST');
  });
  for (const resultado of ['APROBADO', 'CON_OBSERVACIONES'] as const) {
    it(`representa ${resultado} sin permitir revisar de nuevo la misma versión`, () => {
      const d = detalle({ resultado_vigente: revision({ estado: 'RESUELTA', resultado, observaciones: resultado === 'CON_OBSERVACIONES' ? 'Corregir' : null, termino: '2026-12-02T13:00:00Z' }) });
      montar(d); historial(d); expect(cmp.puedeIniciar).toBeFalse(); expect(cmp.puedeResolver).toBeFalse();
      expect(fixture.nativeElement.textContent).toContain(resultado === 'APROBADO' ? 'Aprobada' : 'Con observaciones');
    });
  }
  it('inicia exclusivamente sobre los tres identificadores vigentes, sin hash inventado ni doble POST', () => {
    montar(); historial(); cmp.iniciar(); cmp.iniciar();
    const req = http.expectOne(`${base}/revisiones/inicio`); const key = req.request.headers.get('Idempotency-Key')!;
    expect(req.request.body).toEqual({ id_entrega: entrega.id_entrega, id_documento: 4, version: 2 });
    expect(cmp.enviando).toBeTrue();
    req.flush(revision({ id_revision: key })); const d = detalle({ revision_activa: revision({ id_revision: key }) }); actualizar(d);
    expect(cmp.puedeResolver).toBeTrue(); expect(cmp.intento).toBeNull();
  });
  it('exige resultado, observaciones al observar y confirmación previa', () => {
    const d = detalle({ revision_activa: revision() }); montar(d); historial(d);
    cmp.revisarResolucion(); expect(cmp.confirmarResolucion).toBeFalse();
    cmp.form.patchValue({ resultado: 'CON_OBSERVACIONES', observaciones: '   ' }); cmp.revisarResolucion(); expect(cmp.form.invalid).toBeTrue();
    cmp.form.controls.observaciones.setValue('x'.repeat(2001)); expect(cmp.form.invalid).toBeTrue();
    cmp.form.controls.observaciones.setValue(' Completar evidencias '); cmp.resolver(); http.expectNone(r => r.method === 'POST');
    cmp.revisarResolucion(); fixture.detectChanges(); expect(fixture.nativeElement.textContent).toContain('Confirmar observaciones');
    cmp.resolver(); cmp.resolver();
    const req = http.expectOne(`${base}/revisiones/${revision().id_revision}/resolucion`);
    expect(req.request.body).toEqual({ resultado: 'CON_OBSERVACIONES', observaciones: 'Completar evidencias' });
    const resolved = revision({ estado: 'RESUELTA', resultado: 'CON_OBSERVACIONES', observaciones: 'Completar evidencias', termino: '2026-12-02T13:00:00Z' });
    req.flush(resolved); actualizar(detalle({ resultado_vigente: resolved })); expect(cmp.puedeResolver).toBeFalse();
  });
  it('aprobar no aprueba ni consulta InformeFinal o cierre', () => {
    const d = detalle({ revision_activa: revision() }); montar(d); historial(d);
    cmp.form.patchValue({ resultado: 'APROBADO' }); cmp.revisarResolucion(); cmp.resolver();
    const req = http.expectOne(`${base}/revisiones/${revision().id_revision}/resolucion`);
    expect(req.request.body).toEqual({ resultado: 'APROBADO', observaciones: null });
    const resolved = revision({ estado: 'RESUELTA', resultado: 'APROBADO', termino: '2026-12-02T13:00:00Z' }); req.flush(resolved);
    actualizar(detalle({ resultado_vigente: resolved }));
    http.expectNone(r => r.url.includes('informe-final') || r.url.includes('cerrar') || r.url.includes('evaluaciones'));
    expect(cmp.mensaje).toContain('solo a la actividad de seguimiento');
  });
  it('retiene la escritura incierta: GET no atribuye una resolución y POST se repite solo con la misma clave/payload', () => {
    const d = detalle({ revision_activa: revision() }); montar(d); historial(d);
    cmp.form.patchValue({ resultado: 'APROBADO' }); cmp.revisarResolucion(); cmp.resolver();
    const req = http.expectOne(`${base}/revisiones/${revision().id_revision}/resolucion`);
    const key = req.request.headers.get('Idempotency-Key'); const payload = req.request.body;
    req.flush({}, { status: 503, statusText: 'Unavailable' }); expect(cmp.intento?.incierto).toBeTrue();
    const resolved = revision({ estado: 'RESUELTA', resultado: 'APROBADO', termino: '2026-12-02T13:00:00Z' });
    cmp.actualizar(); actualizar(detalle({ resultado_vigente: resolved })); expect(cmp.intento).not.toBeNull();
    cmp.resolver(); http.expectNone(r => r.method === 'POST');
    cmp.repetir(); const retry = http.expectOne(`${base}/revisiones/${revision().id_revision}/resolucion`);
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key); expect(retry.request.body).toEqual(payload);
    retry.flush(resolved); actualizar(detalle({ resultado_vigente: resolved })); expect(cmp.intento).toBeNull();
  });
  it('recupera INICIAR por identidad exacta, no por un resultado parecido', () => {
    montar(); historial(); cmp.iniciar(); const req = http.expectOne(`${base}/revisiones/inicio`);
    const key = req.request.headers.get('Idempotency-Key')!; req.flush({}, { status: 503, statusText: 'Unavailable' });
    cmp.actualizar(); actualizar(detalle({ revision_activa: revision() })); expect(cmp.intento).not.toBeNull();
    cmp.actualizar(); actualizar(detalle({ revision_activa: revision({ id_revision: key }) })); expect(cmp.intento).toBeNull();
  });
  it('un 409 preserva observaciones y obliga a releer antes de resolver', () => {
    const d = detalle({ revision_activa: revision() }); montar(d); historial(d);
    cmp.form.patchValue({ resultado: 'CON_OBSERVACIONES', observaciones: 'Completar' }); cmp.revisarResolucion(); cmp.resolver();
    http.expectOne(`${base}/revisiones/${revision().id_revision}/resolucion`).flush({}, { status: 409, statusText: 'Conflict' });
    expect(cmp.form.controls.observaciones.value).toBe('Completar'); expect(cmp.errorOperacion).toContain('409');
    expect(cmp.puedeResolver).toBeFalse(); expect(cmp.intento).toBeNull();
    cmp.actualizar(); actualizar(d); expect(cmp.puedeResolver).toBeTrue();
  });
  it('una respuesta de otro documento conserva el bloqueo y no anuncia éxito', () => {
    montar(); historial(); cmp.iniciar(); const req = http.expectOne(`${base}/revisiones/inicio`);
    req.flush(revision({ id_revision: req.request.headers.get('Idempotency-Key')!, id_documento: 999 }));
    expect(cmp.intento).not.toBeNull(); expect(cmp.errorOperacion).toContain('identidad'); expect(cmp.mensaje).toBe('');
  });
  for (const status of [401, 403, 404]) {
    it(`${status}: retira acciones y datos sin presentar una lista vacía`, () => {
      montar(); http.expectOne(r => r.url === `${base}/versiones`).flush({}, { status, statusText: 'Denied' });
      expect(cmp.actual).toBeNull(); expect(cmp.puedeIniciar).toBeFalse(); expect(cmp.errorVersiones).toContain('acceso');
      // La otra lectura se cancela, no se mezcla con una respuesta autorizada anterior.
      http.expectOne(r => r.url === `${base}/revisiones`);
    });
  }
  it('conserva versiones y descarga cuando falla exclusivamente historial de revisiones', () => {
    montar(); http.expectOne(r => r.url === `${base}/versiones`).flush(pagina([{ ...entrega, revision: null }]));
    http.expectOne(r => r.url === `${base}/revisiones`).flush({}, { status: 503, statusText: 'Unavailable' });
    expect(cmp.versiones?.items.length).toBe(1); expect(cmp.revisiones).toBeNull(); expect(cmp.errorRevisiones).not.toBe('');
    cmp.cargarRevisiones(); http.expectOne(r => r.url === `${base}/revisiones`).flush(pagina([]));
    expect(cmp.errorRevisiones).toBe(''); http.expectNone(r => r.url === `${base}/versiones`);
  });
  it('pagina ambos historiales por separado y conserva Anterior en página posterior vacía', () => {
    montar(); historial(); cmp.versiones = pagina(Array.from({ length: 20 }, (_, i) => ({ ...entrega, version: i + 1, revision: null })), 0, true);
    cmp.paginar('versiones', 1); const req = http.expectOne(r => r.url === `${base}/versiones`);
    expect(req.request.params.get('offset')).toBe('20'); req.flush(pagina([], 20)); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Anterior'); expect(cmp.offsetRevisiones).toBe(0);
    cmp.paginar('versiones', -1); http.expectOne(r => r.url === `${base}/versiones`).flush(pagina([]));
  });
  it('descarga versión histórica sin iniciar revisión sobre ella y revoca la URL temporal', fakeAsync(() => {
    montar(); const antigua = { ...entrega, id_entrega: '00000000-0000-4000-8000-000000000003', id_documento: 2, version: 1, revision: null };
    http.expectOne(r => r.url === `${base}/versiones`).flush(pagina([antigua, { ...entrega, revision: null }]));
    http.expectOne(r => r.url === `${base}/revisiones`).flush(pagina([]));
    cmp.seleccionar(1); expect(cmp.puedeIniciar).toBeFalse(); cmp.iniciar(); http.expectNone(r => r.method === 'POST');
    const create = spyOn(URL, 'createObjectURL').and.returnValue('blob:sintetico'); const revoke = spyOn(URL, 'revokeObjectURL');
    const click = spyOn(HTMLAnchorElement.prototype, 'click'); cmp.descargar();
    http.expectOne(`${base}/versiones/1/archivo`).flush(new Blob(['abc']), { headers: { 'Content-Type': 'application/pdf' } });
    expect(create).toHaveBeenCalledTimes(1); expect(click).toHaveBeenCalledTimes(1); tick(1000); expect(revoke).toHaveBeenCalledWith('blob:sintetico');
  }));
  it('ignora archivos tardíos al cambiar de versión', () => {
    montar(); http.expectOne(r => r.url === `${base}/versiones`).flush(pagina([{ ...entrega, version: 1, revision: null }, { ...entrega, revision: null }]));
    http.expectOne(r => r.url === `${base}/revisiones`).flush(pagina([]));
    const create = spyOn(URL, 'createObjectURL'); cmp.descargar(); const req = http.expectOne(`${base}/versiones/2/archivo`);
    cmp.seleccionar(1); expect(req.cancelled).toBeTrue(); expect(create).not.toHaveBeenCalled();
  });
  it('un 409 de descarga invalida acciones sobre la versión obsoleta sin exponer bytes', () => {
    montar(); historial(); const create = spyOn(URL, 'createObjectURL');
    cmp.descargar(); http.expectOne(`${base}/versiones/2/archivo`).flush(new Blob(['conflicto']), { status: 409, statusText: 'Conflict' });
    expect(create).not.toHaveBeenCalled(); expect(cmp.errorArchivo).toContain('409'); expect(cmp.puedeIniciar).toBeFalse();
    cmp.actualizar(); actualizar(detalle()); expect(cmp.puedeIniciar).toBeTrue();
  });
  it('no resuelve una revisión de otro docente ni prácticas finalizadas ni gestión simultánea', () => {
    const d = detalle({ revision_activa: revision({ id_docente: 8 }) }); montar(d); historial(d); expect(cmp.puedeResolver).toBeFalse();
    fixture.componentRef.setInput('estadoPractica', 'FINALIZADA'); fixture.detectChanges(); expect(cmp.puedeIniciar).toBeFalse();
    fixture.componentRef.setInput('detalle', detalle()); fixture.componentRef.setInput('estadoPractica', 'EN_CURSO'); fixture.componentRef.setInput('gestionBloqueada', true); fixture.detectChanges(); historial(detalle());
    expect(cmp.puedeIniciar).toBeFalse();
  });
  it('limpia la resolución sin enviar cuando cambia la identidad del documento vigente', () => {
    const d = detalle({ revision_activa: revision() }); montar(d); historial(d);
    cmp.form.patchValue({ resultado: 'APROBADO', observaciones: 'Versión anterior' }); cmp.revisarResolucion();
    const nuevo = detalle({ entrega_vigente: { ...entrega, version: 3, id_documento: 7 } });
    fixture.componentRef.setInput('detalle', nuevo); fixture.detectChanges(); historial(nuevo);
    expect(cmp.form.controls.resultado.value).toBe(''); expect(cmp.confirmarResolucion).toBeFalse();
    cmp.resolver(); http.expectNone(r => r.method === 'POST');
  });
  it('cambio de actividad cancela lecturas previas y no mezcla historiales', () => {
    montar(); const oldVersions = http.expectOne(r => r.url === `${base}/versiones`); const oldReviews = http.expectOne(r => r.url === `${base}/revisiones`);
    fixture.componentRef.setInput('detalle', detalle({ actividad: { ...actividad, id_actividad: 10 }, entrega_vigente: null })); fixture.detectChanges();
    expect(oldVersions.cancelled).toBeTrue(); expect(oldReviews.cancelled).toBeTrue();
    http.expectOne(r => r.url.endsWith('/10/versiones')).flush(pagina([])); http.expectOne(r => r.url.endsWith('/10/revisiones')).flush(pagina([]));
    expect(cmp.vigente).toBeNull(); expect(cmp.versiones?.items.length).toBe(0);
  });
  it('identidad cambiada protege también la ventana previa al effect y retiene intento anterior como incierto', () => {
    montar(); historial(); cmp.iniciar(); const req = http.expectOne(`${base}/revisiones/inicio`); const intento = cmp.intento!;
    sesion(4); cmp.repetir(); http.expectNone(r => r.method === 'POST'); fixture.detectChanges();
    expect(req.cancelled).toBeTrue(); expect(intento.incierto).toBeTrue(); expect(cmp.mensaje).toBe('');
    http.expectOne(base).flush({}, { status: 403, statusText: 'Denied' });
    expect(cmp.actual).toBeNull(); expect(api.pendienteRevision(3, 7)).toBe(intento);
  });
  it('no consulta ni ofrece revisión sin Docente y admite cuentas multirrol', () => {
    sesion(3, ['ESTUDIANTE']); montar(); expect(cmp.puedeIniciar).toBeFalse(); http.expectNone(() => true);
    sesion(3, ['GESTOR', 'DOCENTE']); fixture.detectChanges(); actualizar(detalle()); expect(cmp.puedeIniciar).toBeTrue();
  });
  it('no ofrece autorrevisión cuando la cuenta multirrol identifica el perfil estudiante propio', () => {
    montar(); historial();
    auth.setContexto({ ...auth.contexto()!, perfil: { id_estudiante: 21, rut: '90.000.001-4', carrera: 'Carrera sintética', sede: 'Alameda' } });
    expect(cmp.puedeIniciar).toBeFalse(); cmp.iniciar(); http.expectNone(r => r.method === 'POST');
  });
  it('conserva un intento incierto al remontar, sin otro POST y con bloqueo de gestión', () => {
    montar(); historial(); cmp.iniciar(); const req = http.expectOne(`${base}/revisiones/inicio`); const intento = cmp.intento!;
    fixture.destroy(); expect(req.cancelled).toBeTrue(); expect(intento.incierto).toBeTrue();
    montar(); historial(); expect(cmp.intento).toBe(intento); expect(cmp.puedeIniciar).toBeFalse();
    expect(api.preparar(3, 7, { operacion: 'PUBLICAR', id: 9, datos: { revision_esperada: 1 } })).toBeNull();
    http.expectNone(r => r.method === 'POST');
  });
  it('no habilita resolución ni gestión obsoleta cuando falla GET tras un inicio confirmado', () => {
    montar(); historial(); const stale = spyOn(cmp.requiereActualizar, 'emit');
    cmp.iniciar(); const req = http.expectOne(`${base}/revisiones/inicio`);
    req.flush(revision({ id_revision: req.request.headers.get('Idempotency-Key')! }));
    http.expectOne(base).flush({}, { status: 503, statusText: 'Unavailable' });
    expect(stale).toHaveBeenCalledTimes(1); expect(cmp.mensaje).toContain('confirmada');
    expect(cmp.puedeIniciar).toBeFalse(); expect(cmp.puedeResolver).toBeFalse();
  });
  it('una resolución incierta no se descarta por un 409 posterior', () => {
    const d = detalle({ revision_activa: revision() }); montar(d); historial(d);
    cmp.form.patchValue({ resultado: 'APROBADO' }); cmp.revisarResolucion(); cmp.resolver();
    const path = `${base}/revisiones/${revision().id_revision}/resolucion`;
    http.expectOne(path).flush({}, { status: 503, statusText: 'Unavailable' }); const intento = cmp.intento;
    cmp.repetir(); http.expectOne(path).flush({}, { status: 409, statusText: 'Conflict' });
    expect(cmp.intento).toBe(intento); expect(cmp.intento?.incierto).toBeTrue();
    expect(cmp.errorOperacion).toContain('incierto');
  });
  for (const ancho of [320, 768, 1280]) {
    it(`renderiza datos extensos sin desborde y controles de 44 px a ${ancho}px`, async () => {
      const d = detalle({ entrega_vigente: { ...entrega, nombre: `${'a'.repeat(180)}.pdf` }, revision_activa: revision() });
      montar(d); historial(d); cmp.form.patchValue({ resultado: 'CON_OBSERVACIONES', observaciones: 'Descripción extensa '.repeat(80) }); fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const frame = await renderizarEnViewport(root, ancho);
      try {
        frame.contentDocument!.body.className = ''; // El Docente no recibe gestor-ui.
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(frame.contentDocument!.documentElement.scrollWidth).toBeLessThanOrEqual(ancho + 1);
        for (const b of Array.from(root.querySelectorAll('button, select, textarea'))) expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      } finally { document.body.append(root); frame.remove(); }
    });
  }
  it('ofrece etiquetas y foco accesibles en la confirmación', fakeAsync(() => {
    const d = detalle({ revision_activa: revision() }); montar(d); historial(d);
    cmp.form.patchValue({ resultado: 'APROBADO' }); cmp.revisarResolucion(); fixture.detectChanges(); tick();
    const root = fixture.nativeElement as HTMLElement;
    expect(document.activeElement).toBe(root.querySelector('[data-confirmar-resolucion]'));
    for (const label of Array.from(root.querySelectorAll<HTMLLabelElement>('label'))) expect(root.querySelector(`#${label.htmlFor}`)).not.toBeNull();
  }));
  it('confirma descarte de observaciones y avisa al salir del navegador', () => {
    const d = detalle({ revision_activa: revision() }); montar(d); historial(d);
    cmp.form.controls.observaciones.setValue('Borrador'); cmp.form.markAsDirty();
    const confirmar = spyOn(window, 'confirm').and.returnValue(false);
    expect(cmp.descartarResolucion()).toBeFalse(); expect(cmp.form.controls.observaciones.value).toBe('Borrador');
    const evento = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    cmp.protegerBorrador(evento); expect(evento.defaultPrevented).toBeTrue();
    confirmar.and.returnValue(true); expect(cmp.descartarResolucion()).toBeTrue(); expect(cmp.form.dirty).toBeFalse();
  });
});
