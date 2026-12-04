import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { environment } from '../../../environments/environment';
import { AuthStore } from '../../core/store/auth.store';
import { renderizarEnViewport } from '../../shared/testing/renderizar-viewport';
import { ActividadDetalle, EntregaConfirmada, RevisionAcademica } from './eai.models';
import { EaiConsultaGestor } from './eai-consulta-gestor';
import { EaiRevision } from './eai-revision';

const actividad = { id_actividad: 9, id_practica: 7, id_estudiante: 21, titulo: 'Seguimiento académico', instrucciones: 'Entrega tus evidencias',
  apertura: '2026-01-01T12:00:00Z', plazo: '2030-01-01T12:00:00Z', estado: 'PUBLICADA' as const,
  revision_config: 1, creada: '2026-01-01T10:00:00Z', modificada: '2026-01-01T10:00:00Z' };
const entrega: EntregaConfirmada = { id_entrega: '00000000-0000-4000-8000-000000000001', id_actividad: 9, id_documento: 4, version: 1,
  revision_config: 1, formato: 'PDF', nombre: 'avance.pdf', tamano: 3, confirmada: '2026-12-01T12:00:00Z', estado: 'CONFIRMADA' };
const revision: RevisionAcademica = { id_revision: '00000000-0000-4000-8000-000000000002', id_actividad: 9, id_entrega: entrega.id_entrega,
  id_documento: 4, version: 1, id_docente: 10, estado: 'RESUELTA', resultado: 'APROBADO', observaciones: null, motivo: null,
  inicio: '2026-12-01T13:00:00Z', termino: '2026-12-01T14:00:00Z' };
const detalle = (c: Partial<ActividadDetalle> = {}): ActividadDetalle => ({ actividad, entrega_vigente: entrega, revision_activa: null, resultado_vigente: revision, ...c });
const resumen = (d = detalle()) => ({ ...d.actividad, entrega_vigente: d.entrega_vigente, revision_activa: d.revision_activa, resultado_vigente: d.resultado_vigente });
const pagina = <T>(items: T[], offset = 0, hay_mas = false) => ({ items, limit: 20, offset, hay_mas });

describe('Consulta EAI del Gestor (HTTP simulado)', () => {
  let fixture: ComponentFixture<EaiConsultaGestor>; let cmp: EaiConsultaGestor; let http: HttpTestingController; let auth: AuthStore; let espacio: string | null;
  const base = `${environment.apiUrl}/practicas/7/entregas-academicas`; const item = `${base}/9`;
  function sesion(id = 10, roles = ['GESTOR']) {
    auth.setContexto({ usuario: { id_usuario: id, nombre: 'Gestor', apellido: 'Sintético', correo: 'gestor@example.test' }, roles, perfil: null, practica_actual: null });
  }
  beforeEach(async () => {
    espacio = sessionStorage.getItem('practicalink-workspace'); sessionStorage.setItem('practicalink-workspace', 'GESTOR');
    await TestBed.configureTestingModule({ imports: [EaiConsultaGestor], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController); auth = TestBed.inject(AuthStore); sesion();
    fixture = TestBed.createComponent(EaiConsultaGestor); cmp = fixture.componentInstance;
    fixture.componentRef.setInput('idPractica', 7); fixture.componentRef.setInput('estadoPractica', 'EN_CURSO'); fixture.detectChanges();
  });
  afterEach(() => {
    fixture.destroy(); http.verify(); if (espacio === null) sessionStorage.removeItem('practicalink-workspace'); else sessionStorage.setItem('practicalink-workspace', espacio);
  });
  function listar(d = detalle()) { cmp.cargar(); const req = http.expectOne(r => r.url === base); expect(req.request.method).toBe('GET'); req.flush(pagina([resumen(d)])); fixture.detectChanges(); }
  function historiales(d: ActividadDetalle) {
    fixture.detectChanges();
    for (const req of http.match(r => r.url === `${item}/versiones`)) req.flush(pagina(d.entrega_vigente ? [{ ...d.entrega_vigente, revision: d.resultado_vigente ?? d.revision_activa }] : []));
    for (const req of http.match(r => r.url === `${item}/revisiones`)) req.flush(pagina(d.resultado_vigente ? [d.resultado_vigente] : d.revision_activa ? [d.revision_activa] : []));
    fixture.detectChanges();
  }
  function seleccionar(d = detalle()) { cmp.seleccionar(9); http.expectOne(item).flush(d); historiales(d); }
  const panel = () => fixture.debugElement.query(By.directive(EaiRevision)).componentInstance as EaiRevision;

  it('se integra sin consultas automáticas ni confundir los contactos del Gestor', () => {
    http.expectNone(() => true); expect(fixture.nativeElement.textContent).toContain('Seguimientos de contacto');
    listar(); expect(cmp.pagina?.items.length).toBe(1); expect(fixture.nativeElement.textContent).toContain('no es un total global');
    http.expectNone(r => r.url === item);
  });
  it('consulta entrega, documentos e historial sin habilitar programación o aprobación', () => {
    listar(); seleccionar(); const p = panel();
    expect(p.gestor).toBeTrue(); expect(p.docente).toBeFalse(); expect(p.puedeIniciar).toBeFalse(); expect(p.puedeResolver).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('Documento #4'); expect(fixture.nativeElement.textContent).toContain('Aprobada');
    expect(fixture.nativeElement.textContent).not.toContain('Crear borrador'); expect(fixture.nativeElement.textContent).not.toContain('Revisar resolución');
    p.iniciar(); p.revisarResolucion(); p.resolver(); p.repetir(); http.expectNone(r => r.method !== 'GET');
  });
  it('una cuenta GESTOR + DOCENTE sigue siendo solo consulta en este modo', () => {
    sesion(10, ['GESTOR', 'DOCENTE']); fixture.detectChanges(); listar();
    seleccionar(detalle({ resultado_vigente: null, revision_activa: { ...revision, estado: 'EN_CURSO', resultado: null, termino: null } }));
    const p = panel(); p.form.patchValue({ resultado: 'APROBADO' }); p.revisarResolucion(); p.resolver(); p.iniciar(); p.repetir();
    expect(p.puedeResolver).toBeFalse(); expect(p.intento).toBeNull(); http.expectNone(r => r.method !== 'GET');
  });
  for (const roles of [['ADMINISTRADOR'], ['DOCENTE'], ['ESTUDIANTE']]) {
    it(`no ofrece consulta Gestor a ${roles.join(',')}`, () => {
      sesion(10, roles); fixture.detectChanges(); cmp.cargar(); expect(cmp.autorizado).toBeFalse(); http.expectNone(() => true);
    });
  }
  it('GESTOR + ADMINISTRADOR en espacio ADMINISTRADOR no consulta ni muestra datos', () => {
    sesion(10, ['GESTOR', 'ADMINISTRADOR']); sessionStorage.setItem('practicalink-workspace', 'ADMINISTRADOR'); fixture.detectChanges();
    cmp.cargar(); expect(cmp.autorizado).toBeFalse(); expect(cmp.pagina).toBeNull(); http.expectNone(() => true);
  });
  it('rechaza un listado o detalle de otra práctica', () => {
    cmp.cargar(); http.expectOne(r => r.url === base).flush(pagina([resumen(detalle({ actividad: { ...actividad, id_practica: 99 } }))]));
    expect(cmp.errorLista).toContain('alcance'); expect(cmp.pagina).toBeNull();
    cmp.seleccionar(9); http.expectOne(item).flush(detalle({ actividad: { ...actividad, id_practica: 99 } }));
    expect(cmp.detalle).toBeNull(); expect(cmp.errorDetalle).toContain('práctica');
  });
  it('no vincula una revisión a un documento/version diferente', () => {
    listar(); cmp.seleccionar(9); http.expectOne(item).flush(detalle({ resultado_vigente: { ...revision, id_documento: 99 } }));
    expect(cmp.detalle).toBeNull(); http.expectNone(r => r.url.includes('/versiones'));
  });
  it('filtros y paginación son remotos y permiten volver de una página vacía', () => {
    listar(); cmp.pagina = pagina(Array.from({ length: 20 }, (_, i) => ({ ...resumen(), id_actividad: i + 1 })), 0, true);
    cmp.paginar(1); const req = http.expectOne(r => r.url === base); expect(req.request.params.get('offset')).toBe('20'); req.flush(pagina([], 20)); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Anterior'); cmp.paginar(-1); http.expectOne(r => r.url === base).flush(pagina([]));
    const select = fixture.nativeElement.querySelector('select') as HTMLSelectElement; select.value = 'BORRADOR'; select.dispatchEvent(new Event('change'));
    const filtro = http.expectOne(r => r.url === base); expect(filtro.request.params.get('estado')).toBe('BORRADOR'); filtro.flush(pagina([{ ...resumen(), estado: 'BORRADOR' }]));
  });
  for (const status of [401, 403, 404]) {
    it(`${status} retira los datos anteriores sin mostrar un vacío engañoso`, () => {
      listar(); cmp.seleccionar(9); http.expectOne(item).flush({}, { status, statusText: 'Denied' }); fixture.detectChanges();
      expect(cmp.detalle).toBeNull(); expect(cmp.pagina).toBeNull(); expect(cmp.errorDetalle).toContain('acceso');
      expect(fixture.nativeElement.textContent).not.toContain('No hay actividades');
    });
  }
  it('error 503 de listado conserva la última lectura y permite reintentar sin escrituras', () => {
    listar(); cmp.cargar(); http.expectOne(r => r.url === base).flush({}, { status: 503, statusText: 'Unavailable' });
    expect(cmp.pagina?.items.length).toBe(1); expect(cmp.errorLista).not.toBe(''); cmp.cargar(); http.expectOne(r => r.url === base).flush(pagina([]));
    expect(cmp.errorLista).toBe(''); http.expectNone(r => r.method !== 'GET');
  });
  it('fallo parcial de revisiones conserva versiones y descarga autorizada', fakeAsync(() => {
    listar(); cmp.seleccionar(9); http.expectOne(item).flush(detalle()); fixture.detectChanges();
    http.expectOne(r => r.url === `${item}/versiones`).flush(pagina([{ ...entrega, revision }]));
    http.expectOne(r => r.url === `${item}/revisiones`).flush({}, { status: 503, statusText: 'Unavailable' });
    const p = panel(); expect(p.versiones?.items.length).toBe(1); expect(p.errorRevisiones).not.toBe('');
    const create = spyOn(URL, 'createObjectURL').and.returnValue('blob:sintetico'); const revoke = spyOn(URL, 'revokeObjectURL'); spyOn(HTMLAnchorElement.prototype, 'click');
    p.descargar(); http.expectOne(`${item}/versiones/1/archivo`).flush(new Blob(['abc']), { headers: { 'Content-Type': 'application/pdf' } });
    expect(create).toHaveBeenCalledTimes(1); tick(1000); expect(revoke).toHaveBeenCalledWith('blob:sintetico');
  }));
  it('descarga 403 por cambio de asignación retira también el contexto del Gestor', () => {
    listar(); seleccionar(); const create = spyOn(URL, 'createObjectURL'); panel().descargar();
    http.expectOne(`${item}/versiones/1/archivo`).flush(new Blob([]), { status: 403, statusText: 'Denied' }); fixture.detectChanges();
    expect(create).not.toHaveBeenCalled(); expect(cmp.detalle).toBeNull(); expect(cmp.pagina).toBeNull(); expect(cmp.errorDetalle).toContain('acceso');
  });
  it('historiales conservan paginación independiente y Anterior', () => {
    listar(); seleccionar(); const p = panel(); p.revisiones = pagina(Array.from({ length: 20 }, (_, i) => ({ ...revision, id_revision: `historica-${i}` })), 0, true);
    p.paginar('revisiones', 1); const req = http.expectOne(r => r.url === `${item}/revisiones`);
    expect(req.request.params.get('offset')).toBe('20'); req.flush(pagina([], 20)); fixture.detectChanges();
    expect(p.offsetVersiones).toBe(0); expect(fixture.nativeElement.textContent).toContain('Página 2');
  });
  it('puede consultar prácticas finalizadas sin ofrecer acciones de cierre adicionales', () => {
    fixture.componentRef.setInput('estadoPractica', 'FINALIZADA'); fixture.detectChanges(); listar(); seleccionar();
    expect(panel().puedeIniciar).toBeFalse(); expect(panel().puedeResolver).toBeFalse();
    http.expectNone(r => r.url.includes('cerrar') || r.url.includes('informe-final') || r.method !== 'GET');
  });
  it('ignora respuestas tardías al cambiar actividad o práctica', () => {
    listar(); cmp.seleccionar(9); const vieja = http.expectOne(item); cmp.seleccionar(10); expect(vieja.cancelled).toBeTrue();
    const segunda = http.expectOne(`${base}/10`); fixture.componentRef.setInput('idPractica', 8); fixture.detectChanges();
    expect(segunda.cancelled).toBeTrue(); expect(cmp.detalle).toBeNull(); expect(cmp.consultado).toBeFalse(); http.expectNone(() => true);
  });
  it('cambiar de sesión cancela lecturas y exige una consulta nueva', () => {
    cmp.cargar(); const vieja = http.expectOne(r => r.url === base); sesion(11); fixture.detectChanges();
    expect(vieja.cancelled).toBeTrue(); expect(cmp.pagina).toBeNull(); expect(cmp.consultado).toBeFalse();
  });
  it('sin identidad autenticada no consulta ni conserva información anterior', () => {
    listar(); auth.limpiar(); fixture.detectChanges(); cmp.cargar();
    expect(cmp.autorizado).toBeFalse(); expect(cmp.pagina).toBeNull(); http.expectNone(() => true);
  });
  it('una actualización reciente invalida una lectura anterior del mismo detalle', () => {
    listar(); seleccionar(); cmp.cargarDetalle(); const vieja = http.expectOne(item);
    cmp.actualizar(detalle({ actividad: { ...actividad, revision_config: 2 } })); expect(vieja.cancelled).toBeTrue();
    http.expectOne(r => r.url === base).flush(pagina([resumen()])); expect(cmp.detalle?.actividad.revision_config).toBe(2);
  });
  it('mantiene etiquetas y foco accesibles al seleccionar una actividad', fakeAsync(() => {
    listar(); seleccionar(); tick(); const root = fixture.nativeElement as HTMLElement;
    expect(document.activeElement).toBe(root.querySelector('[data-titulo-consulta]'));
    for (const label of Array.from(root.querySelectorAll<HTMLLabelElement>('label'))) expect(root.querySelector(`#${label.htmlFor}`)).not.toBeNull();
  }));
  for (const ancho of [320, 768, 1280]) {
    it(`consulta extensa sin desborde a ${ancho}px y controles de 44 px`, async () => {
      listar(); seleccionar(detalle({ actividad: { ...actividad, titulo: 'Título extenso '.repeat(10), instrucciones: 'Información de la actividad '.repeat(60) } }));
      const root = fixture.nativeElement as HTMLElement; const frame = await renderizarEnViewport(root, ancho);
      try {
        expect(frame.contentDocument!.documentElement.scrollWidth).toBeLessThanOrEqual(ancho + 1);
        for (const b of Array.from(root.querySelectorAll('button, select'))) expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      } finally { document.body.append(root); frame.remove(); }
    });
  }
});
