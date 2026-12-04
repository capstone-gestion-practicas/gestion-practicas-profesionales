import { HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { AuthStore } from '../../core/store/auth.store';
import { renderizarEnViewport } from '../../shared/testing/renderizar-viewport';
import { ActividadDetalle, EntregaConfirmada, RevisionAcademica, ResumenActividad } from './eai.models';
import { EaiEstudiante } from './eai-estudiante';
import { EaiService } from './eai.service';
import { By } from '@angular/platform-browser';
import { EaiRevision } from './eai-revision';

const actividad = { id_actividad: 9, id_practica: 7, id_estudiante: 21, titulo: 'Actividad individual', instrucciones: 'Explica tu avance',
  apertura: '2000-01-01T12:00:00Z', plazo: '2099-12-01T12:00:00Z', estado: 'PUBLICADA' as const, revision_config: 1,
  creada: '2000-01-01T10:00:00Z', modificada: '2000-01-01T10:00:00Z' };
const entrega: EntregaConfirmada = { id_entrega: '00000000-0000-4000-8000-000000000001', id_actividad: 9, id_documento: 4, version: 1,
  revision_config: 1, formato: 'PDF', nombre: 'avance.pdf', tamano: 3, confirmada: '2026-12-01T12:00:00Z', estado: 'CONFIRMADA' };
const observada: RevisionAcademica = { id_revision: '00000000-0000-4000-8000-000000000002', id_actividad: 9, id_entrega: entrega.id_entrega,
  id_documento: 4, version: 1, id_docente: 8, estado: 'RESUELTA', resultado: 'CON_OBSERVACIONES', observaciones: 'Agrega evidencias', motivo: null,
  inicio: '2026-12-01T13:00:00Z', termino: '2026-12-01T14:00:00Z' };
const detalle = (c: Partial<ActividadDetalle> = {}): ActividadDetalle => ({ actividad, entrega_vigente: null, revision_activa: null, resultado_vigente: null, ...c });
const resumen = (d = detalle()): ResumenActividad => ({ ...d.actividad, entrega_vigente: d.entrega_vigente, revision_activa: d.revision_activa, resultado_vigente: d.resultado_vigente });
const pagina = <T>(items: T[], offset = 0, hay_mas = false) => ({ items, limit: 20, offset, hay_mas });

describe('EAI Estudiante: integración HTTP simulada', () => {
  let fixture: ComponentFixture<EaiEstudiante>; let cmp: EaiEstudiante; let http: HttpTestingController; let auth: AuthStore; let api: EaiService;
  const base = `${environment.apiUrl}/practicas/7/entregas-academicas`; const item = `${base}/9`;
  function sesion(id = 5, practica = 7, roles = ['ESTUDIANTE']) {
    auth.setContexto({ usuario: { id_usuario: id, nombre: 'Estudiante', apellido: 'Sintético', correo: 'estudiante@example.test' }, roles,
      perfil: { id_estudiante: 21, rut: '90.000.001-4', carrera: 'Carrera sintética', sede: 'Alameda' },
      practica_actual: { id_practica: practica, estado: { id_estado: 4, nombre: 'EN_CURSO', es_final: false }, centro_practica: { id_centro: 1, nombre: 'Centro sintético' }, fecha_inicio: null, fecha_termino: null, horas: null, horas_semanales: null, cargo_funcion: null } });
  }
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [EaiEstudiante], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    auth = TestBed.inject(AuthStore); api = TestBed.inject(EaiService); http = TestBed.inject(HttpTestingController); sesion();
  });
  afterEach(() => { fixture?.destroy(); http.verify(); });
  function montar(items = [resumen()]) {
    fixture = TestBed.createComponent(EaiEstudiante); cmp = fixture.componentInstance;
    fixture.componentRef.setInput('idPractica', 7); fixture.componentRef.setInput('estadoPractica', 'EN_CURSO'); fixture.detectChanges();
    const req = http.expectOne(r => r.url === base); expect(req.request.params.get('estado')).toBe('PUBLICADA'); req.flush(pagina(items)); fixture.detectChanges();
  }
  function historiales(d: ActividadDetalle) {
    fixture.detectChanges();
    for (const req of http.match(r => r.url === `${item}/versiones`)) req.flush(pagina(d.entrega_vigente ? [{ ...d.entrega_vigente, revision: d.resultado_vigente ?? d.revision_activa }] : []));
    for (const req of http.match(r => r.url === `${item}/revisiones`)) req.flush(pagina(d.resultado_vigente ? [d.resultado_vigente] : d.revision_activa ? [d.revision_activa] : []));
    fixture.detectChanges();
  }
  function seleccionar(d = detalle()) { cmp.seleccionar(9); http.expectOne(item).flush(d); historiales(d); }
  function elegir(file = new File(['abc'], 'avance.pdf', { type: 'application/pdf' })) {
    const input = fixture.nativeElement.querySelector('#eai-estudiante-archivo') as HTMLInputElement;
    expect(input).not.toBeNull(); const transfer = new DataTransfer(); transfer.items.add(file); input.files = transfer.files;
    input.dispatchEvent(new Event('change')); fixture.detectChanges(); return file;
  }
  function comenzar(d = detalle(), file?: File) {
    const archivo = elegir(file); cmp.entregar(); const consulta = http.expectOne(item); expect(consulta.request.method).toBe('GET'); consulta.flush(d);
    return { req: http.expectOne(`${item}/entregas`), archivo };
  }
  function confirmada(archivo: File) {
    const i = cmp.pendiente!;
    return { ...entrega, id_entrega: i.clave, version: i.versionEsperada + 1, revision_config: i.revisionConfig, nombre: archivo.name.normalize('NFC'), formato: i.formato, tamano: archivo.size };
  }
  function refrescar(d: ActividadDetalle) {
    http.expectOne(item).flush(d);
    for (const req of http.match(r => r.url === base)) req.flush(pagina([resumen(d)])); historiales(d);
  }
  it('distingue vacío real sin consultas por fila ni aprobación de InformeFinal', () => {
    montar([]); expect(fixture.nativeElement.textContent).toContain('No hay actividades'); http.expectNone(() => true);
    expect(cmp.pagina?.items.length).toBe(0); expect(cmp.errorLista).toBe('');
  });
  it('un error de listado permite reintentar y no se presenta como cero resultados', () => {
    montar(); cmp.cargar(); http.expectOne(r => r.url === base).flush({}, { status: 503, statusText: 'Unavailable' }); fixture.detectChanges();
    expect(cmp.errorLista).not.toBe(''); expect(cmp.pagina?.items.length).toBe(1); expect(fixture.nativeElement.textContent).not.toContain('No hay actividades');
    cmp.cargar(); http.expectOne(r => r.url === base).flush(pagina([])); expect(cmp.errorLista).toBe('');
  });
  for (const tipo of ['futura', 'abierta', 'vencida'] as const) {
    it(`actividad ${tipo}: horario Santiago orientativo, decisión temporal del servidor y ningún POST automático`, () => {
      montar(); const a = { ...actividad, apertura: tipo === 'futura' ? '2099-01-01T12:00:00Z' : actividad.apertura, plazo: tipo === 'vencida' ? '2001-01-01T12:00:00Z' : actividad.plazo };
      seleccionar(detalle({ actividad: a })); expect(cmp.puedePreparar).toBeTrue();
      const text = fixture.nativeElement.textContent as string; expect(text).toContain(tipo === 'futura' ? 'Apertura futura' : tipo === 'vencida' ? 'Plazo vencido' : 'Dentro del horario');
      expect(text).toContain('servidor comprueba'); http.expectNone(r => r.method === 'POST');
    });
  }
  it('consulta canceladas remotamente y bloquea entregas', () => {
    montar(); const select = fixture.nativeElement.querySelector('#eai-estudiante-filtro') as HTMLSelectElement; select.value = 'CANCELADA'; select.dispatchEvent(new Event('change'));
    const req = http.expectOne(r => r.url === base); expect(req.request.params.get('estado')).toBe('CANCELADA');
    const d = detalle({ actividad: { ...actividad, estado: 'CANCELADA' } }); req.flush(pagina([resumen(d)])); seleccionar(d);
    expect(cmp.puedePreparar).toBeFalse(); expect(fixture.nativeElement.textContent).toContain('no admite entregas');
  });
  it('paginación remota conserva Anterior si una página posterior queda vacía', () => {
    montar(); cmp.pagina = pagina(Array.from({ length: 20 }, (_, i) => ({ ...resumen(), id_actividad: i + 1 })), 0, true); cmp.paginar(1);
    const req = http.expectOne(r => r.url === base); expect(req.request.params.get('offset')).toBe('20'); req.flush(pagina([], 20)); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Anterior'); cmp.paginar(-1); http.expectOne(r => r.url === base).flush(pagina([]));
  });
  for (const [name, mime] of [['avance.pdf', 'application/pdf'], ['avance.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']] as const) {
    it(`primera entrega ${name}: binario, versión esperada cero, confirmación y lectura sin duplicados`, () => {
      montar(); seleccionar(); const file = new File(['abc'], name, { type: mime });
      const { req } = comenzar(detalle(), file); cmp.entregar(); expect(req.request.body).toBe(file); expect(req.request.headers.get('Version-Esperada')).toBe('0');
      req.event({ type: HttpEventType.UploadProgress, loaded: 3, total: 3 }); expect(cmp.progreso).toBe(100); expect(cmp.pendiente?.fase).toBe('ENVIANDO');
      const e = confirmada(file); req.flush(e); expect(cmp.pendiente?.fase).toBe('CONFIRMADA'); refrescar(detalle({ entrega_vigente: e }));
      expect(cmp.pendiente).toBeNull(); expect(cmp.puedePreparar).toBeFalse(); expect(cmp.mensaje).toContain('fue confirmada');
      http.expectNone(r => r.url.includes('informe-final') || r.method === 'POST');
    });
  }
  it('rechaza selección vacía, MIME falso, extensión inválida, nombre inseguro y tamaño mayor a 10 MiB', () => {
    montar(); seleccionar();
    for (const file of [new File([], 'v.pdf', { type: 'application/pdf' }), new File(['abc'], 'v.pdf', { type: 'text/html' }),
      new File(['abc'], 'v.exe'), new File(['abc'], '../v.pdf', { type: 'application/pdf' }), new File(['abc'], `${'á'.repeat(197)}.pdf`, { type: 'application/pdf' }), new File([new Uint8Array(10485761)], 'v.pdf', { type: 'application/pdf' })]) {
      elegir(file); expect(cmp.archivo).toBeNull(); expect(cmp.errorEnvio).not.toBe('');
    }
    cmp.entregar(); http.expectNone(r => r.method === 'POST');
  });
  it('selecciona nombres Unicode largos válidos, mide NFC y mantiene bytes y borrador', () => {
    montar(); seleccionar();
    for (const nombre of ['á'.repeat(40) + '.pdf', '😀'.repeat(196) + '.pdf', 'a\u0301'.repeat(196) + '.pdf']) {
      const file = new File(['abc'], nombre, { type: 'application/pdf' }); elegir(file);
      expect(cmp.archivo).toBe(file); expect(cmp.errorEnvio).toBe('');
    }
    http.expectNone(r => r.method === 'POST');
  });
  it('un archivo de exactamente 10 MiB supera el chequeo cliente sin afirmar validación estructural', () => {
    montar(); seleccionar(); const file = new File([new Uint8Array(10485760)], 'v.pdf', { type: 'application/pdf' }); elegir(file);
    expect(cmp.archivo).toBe(file); expect(cmp.errorEnvio).toBe('');
  });
  it('permite reenviar solo después de observaciones y conserva la versión esperada', () => {
    montar(); const d = detalle({ entrega_vigente: entrega, resultado_vigente: observada }); seleccionar(d);
    expect(fixture.nativeElement.textContent).toContain('Agrega evidencias'); const { req, archivo } = comenzar(d);
    expect(req.request.headers.get('Version-Esperada')).toBe('1'); const e = confirmada(archivo); req.flush(e); refrescar(detalle({ entrega_vigente: e }));
    expect(cmp.detalle?.entrega_vigente?.version).toBe(2); expect(cmp.puedePreparar).toBeFalse();
  });
  for (const estado of ['pendiente', 'enRevision', 'aprobada']) {
    it(`${estado}: no permite sustitución ni nueva versión`, () => {
      montar(); const d = detalle({ entrega_vigente: entrega,
        revision_activa: estado === 'enRevision' ? { ...observada, estado: 'EN_CURSO', resultado: null, observaciones: null, termino: null } : null,
        resultado_vigente: estado === 'aprobada' ? { ...observada, resultado: 'APROBADO', observaciones: null } : null });
      seleccionar(d); expect(cmp.puedePreparar).toBeFalse(); cmp.entregar(); http.expectNone(r => r.method === 'POST');
    });
  }
  it('relee antes del POST y no entrega con una programación obsoleta', () => {
    montar(); seleccionar(); elegir(); cmp.entregar(); http.expectOne(item).flush(detalle({ actividad: { ...actividad, revision_config: 2, instrucciones: 'Cambió' } }));
    expect(cmp.errorEnvio).toContain('cambió'); expect(cmp.archivo).not.toBeNull(); http.expectNone(r => r.method === 'POST');
  });
  it('POST confirmado + GET fallido: recupera solo GET, sin repetir la subida', () => {
    montar(); seleccionar(); const { req, archivo } = comenzar(); const e = confirmada(archivo); req.flush(e);
    http.expectOne(item).flush({}, { status: 503, statusText: 'Unavailable' }); expect(cmp.pendiente?.fase).toBe('CONFIRMADA');
    cmp.repetir(); http.expectNone(r => r.method === 'POST'); cmp.recuperar(); refrescar(detalle({ entrega_vigente: e }));
    expect(cmp.pendiente).toBeNull();
  });
  it('POST incierto: consulta RESERVADA y repite solo mismos bytes, clave y cabeceras', () => {
    montar(); seleccionar(); const { req, archivo } = comenzar(); const key = req.request.headers.get('Idempotency-Key')!;
    req.flush({}, { status: 503, statusText: 'Unavailable' }); cmp.repetir(); http.expectNone(r => r.method === 'POST');
    cmp.recuperar(); http.expectOne(`${item}/entregas/${key}`).flush({ id_entrega: key, id_actividad: 9, estado: 'RESERVADA', vence: '2099-01-01T10:00:00Z', confirmada: null, entrega: null });
    expect(cmp.permiteReintento).toBeTrue(); cmp.repetir(); const retry = http.expectOne(`${item}/entregas`);
    expect(retry.request.body).toBe(archivo); expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    const e = confirmada(archivo); retry.flush(e); refrescar(detalle({ entrega_vigente: e }));
  });
  it('recupera confirmación por GET del intento sin otro POST', () => {
    montar(); seleccionar(); const { req, archivo } = comenzar(); const e = confirmada(archivo); req.flush({}, { status: 503, statusText: 'Unavailable' });
    cmp.recuperar(); http.expectOne(`${item}/entregas/${e.id_entrega}`).flush({ id_entrega: e.id_entrega, id_actividad: 9, estado: 'CONFIRMADA', vence: '2099-01-01T10:00:00Z', confirmada: e.confirmada, entrega: e });
    refrescar(detalle({ entrega_vigente: e })); expect(cmp.pendiente).toBeNull(); http.expectNone(r => r.method === 'POST');
  });
  it('GET 404 tras escritura incierta no habilita otro archivo ni otra clave', () => {
    montar(); seleccionar(); const { req } = comenzar(); const intento = cmp.pendiente!; req.flush({}, { status: 503, statusText: 'Unavailable' });
    cmp.recuperar(); http.expectOne(`${item}/entregas/${intento.clave}`).flush({}, { status: 404, statusText: 'Not Found' });
    expect(cmp.pendiente).toBe(intento); expect(cmp.permiteReintento).toBeTrue(); expect(cmp.puedePreparar).toBeFalse();
  });
  it('GET fallido conserva el intento y no repite escrituras', () => {
    montar(); seleccionar(); const { req } = comenzar(); const intento = cmp.pendiente!; req.flush({}, { status: 503, statusText: 'Unavailable' });
    cmp.recuperar(); http.expectOne(`${item}/entregas/${intento.clave}`).flush({}, { status: 503, statusText: 'Unavailable' });
    expect(cmp.pendiente).toBe(intento); expect(cmp.permiteReintento).toBeFalse(); http.expectNone(r => r.method === 'POST');
  });
  it('una reserva con vencimiento pasado según el navegador no habilita otra clave', () => {
    montar(); seleccionar(); const { req } = comenzar(); const intento = cmp.pendiente!; req.flush({}, { status: 503, statusText: 'Unavailable' });
    cmp.recuperar(); http.expectOne(`${item}/entregas/${intento.clave}`).flush({ id_entrega: intento.clave, id_actividad: 9, estado: 'RESERVADA', vence: '2000-01-01T10:00:00Z', confirmada: null, entrega: null });
    expect(cmp.pendiente).toBe(intento); expect(cmp.puedePreparar).toBeFalse();
    expect(api.prepararArchivo(5, 21, 7, 9, intento.archivo, 0, 1)).toBeNull();
  });
  it('rechazo definitivo sin reserva libera solo después de consultar el intento', () => {
    montar(); seleccionar(); const { req } = comenzar(); const intento = cmp.pendiente!; req.flush({}, { status: 413, statusText: 'Too Large' });
    expect(cmp.puedePreparar).toBeFalse(); cmp.recuperar(); http.expectOne(`${item}/entregas/${intento.clave}`).flush({}, { status: 404, statusText: 'Not Found' });
    refrescar(detalle()); expect(cmp.pendiente).toBeNull(); expect(cmp.puedePreparar).toBeTrue();
  });
  it('una actualización de programación invalida la selección anterior con explicación', () => {
    montar(); seleccionar(); elegir(); cmp.cargarDetalle(); refrescar(detalle({ actividad: { ...actividad, revision_config: 2 } }));
    expect(cmp.archivo).toBeNull(); expect(cmp.errorEnvio).toContain('vuelve a seleccionar');
  });
  it('una comprobación anterior no sobrescribe una actualización más reciente ni dispara POST', () => {
    montar(); seleccionar(); elegir(); cmp.entregar(); const comprobacion = http.expectOne(item);
    cmp.actualizarConsulta(detalle({ actividad: { ...actividad, revision_config: 2 } }));
    expect(comprobacion.cancelled).toBeTrue(); expect(cmp.detalle?.actividad.revision_config).toBe(2);
    http.expectOne(r => r.url === base).flush(pagina([resumen()]));
    expect(cmp.ocupado).toBeFalse(); expect(cmp.archivo).toBeNull(); http.expectNone(r => r.method === 'POST');
  });
  it('el panel reutilizado no acepta datos de otro estudiante en una lectura tardía', () => {
    montar(); seleccionar(); const panel = fixture.debugElement.query(By.directive(EaiRevision)).componentInstance as EaiRevision;
    panel.actualizar(); http.expectOne(item).flush(detalle({ actividad: { ...actividad, id_estudiante: 99 } })); fixture.detectChanges();
    expect(panel.coherente).toBeFalse(); expect(panel.errorDetalle).not.toBe(''); expect(cmp.detalle?.actividad.id_estudiante).toBe(21);
  });
  for (const status of [409, 413, 415, 422]) {
    it(`${status}: mensaje seguro y recuperación de reserva cancelada antes de permitir otro archivo`, () => {
      montar(); seleccionar(); const { req } = comenzar(); const i = cmp.pendiente!;
      req.flush({ detail: 'secreto no mostrar' }, { status, statusText: 'Rejected' }); expect(cmp.errorEnvio).not.toContain('secreto');
      cmp.recuperar(); http.expectOne(`${item}/entregas/${i.clave}`).flush({ id_entrega: i.clave, id_actividad: 9, estado: 'CANCELADA', vence: '2099-01-01T10:00:00Z', confirmada: null, entrega: null });
      refrescar(detalle()); expect(cmp.pendiente).toBeNull(); expect(cmp.archivo).toBeNull(); expect(cmp.puedePreparar).toBeTrue();
    });
  }
  for (const status of [401, 403, 404]) {
    it(`${status}: no muestra datos de otra práctica ni los interpreta como vacío`, () => {
      montar(); cmp.seleccionar(9); http.expectOne(item).flush({}, { status, statusText: 'Denied' }); fixture.detectChanges();
      expect(cmp.detalle).toBeNull(); expect(cmp.errorDetalle).toContain('acceso'); expect(cmp.pagina).toBeNull();
    });
  }
  it('no atribuye una confirmación de otro intento o documento a nuestra entrega', () => {
    montar(); seleccionar(); const { req } = comenzar(); req.flush(entrega); expect(cmp.pendiente).not.toBeNull(); expect(cmp.errorEnvio).toContain('identidad');
  });
  it('ignora lecturas de actividad anterior y cancela envío al cambiar sesión', () => {
    montar(); cmp.seleccionar(9); const vieja = http.expectOne(item); cmp.seleccionar(10);
    expect(vieja.cancelled).toBeTrue(); http.expectOne(`${base}/10`).flush({ ...detalle(), actividad: { ...actividad, id_actividad: 10 } }); fixture.detectChanges();
    http.expectOne(r => r.url === `${base}/10/versiones`).flush(pagina([])); http.expectOne(r => r.url === `${base}/10/revisiones`).flush(pagina([]));
    seleccionar(); const { req } = comenzar(); const i = cmp.pendiente!; sesion(6); cmp.repetir(); fixture.detectChanges();
    expect(req.cancelled).toBeTrue(); expect(i.incierto).toBeTrue(); expect(cmp.mensaje).toBe(''); expect(cmp.archivo).toBeNull();
    http.expectOne(r => r.url === base).flush(pagina([])); expect(api.archivoPendiente(5, 7)).toBe(i);
  });
  it('cambio de práctica invalida consultas antes de recibirlas', () => {
    montar(); cmp.seleccionar(9); const viejo = http.expectOne(item); sesion(5, 8); fixture.componentRef.setInput('idPractica', 8); fixture.detectChanges();
    expect(viejo.cancelled).toBeTrue(); http.expectOne(r => r.url === `${environment.apiUrl}/practicas/8/entregas-academicas`).flush(pagina([])); expect(cmp.detalle).toBeNull();
  });
  it('no consulta sin perfil/práctica propios y bloquea una práctica finalizada', () => {
    montar(); fixture.componentRef.setInput('estadoPractica', 'FINALIZADA'); seleccionar(); expect(cmp.puedePreparar).toBeFalse();
    auth.limpiar(); fixture.detectChanges(); expect(cmp.autorizado).toBeFalse(); expect(cmp.detalle).toBeNull(); http.expectNone(() => true);
  });
  it('conserva el intento al remontar la misma práctica, sin repetir POST', () => {
    montar(); seleccionar(); const { req } = comenzar(); const i = cmp.pendiente!; fixture.destroy(); expect(req.cancelled).toBeTrue();
    montar(); http.expectOne(item).flush(detalle()); historiales(detalle()); expect(cmp.pendiente).toBe(i); expect(i.incierto).toBeTrue();
    expect(cmp.permiteReintento).toBeFalse(); http.expectNone(r => r.method === 'POST');
  });
  it('cuenta multirrol en espacio Estudiante no obtiene controles de revisión Docente', () => {
    sesion(5, 7, ['ESTUDIANTE', 'DOCENTE']); montar(); const d = detalle({ entrega_vigente: entrega, revision_activa: { ...observada, id_docente: 5, estado: 'EN_CURSO', resultado: null, observaciones: null, termino: null } }); seleccionar(d);
    expect(fixture.nativeElement.textContent).not.toContain('Revisar resolución'); expect(fixture.nativeElement.textContent).not.toContain('Iniciar revisión de');
    http.expectNone(r => r.method === 'POST');
  });
  it('descarga una versión autorizada sin iniciar entrega o revisión', fakeAsync(() => {
    montar(); const d = detalle({ entrega_vigente: entrega }); seleccionar(d);
    const create = spyOn(URL, 'createObjectURL').and.returnValue('blob:sintetico'); const revoke = spyOn(URL, 'revokeObjectURL'); spyOn(HTMLAnchorElement.prototype, 'click');
    const button = Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).find(b => b.textContent?.includes('Descargar versión'))!; button.click();
    http.expectOne(`${item}/versiones/1/archivo`).flush(new Blob(['abc']), { headers: { 'Content-Type': 'application/pdf' } }); expect(create).toHaveBeenCalledTimes(1); tick(1000); expect(revoke).toHaveBeenCalled();
    http.expectNone(r => r.method === 'POST');
  }));
  for (const ancho of [320, 768, 1280]) {
    it(`renderiza nombres extensos sin desborde a ${ancho}px y conserva controles de 44 px`, async () => {
      montar(); seleccionar(detalle({ actividad: { ...actividad, titulo: 'Título extenso '.repeat(10), instrucciones: 'Información extensa '.repeat(80) } }));
      elegir(new File(['abc'], `${'a'.repeat(180)}.pdf`, { type: 'application/pdf' }));
      const root = fixture.nativeElement as HTMLElement; const frame = await renderizarEnViewport(root, ancho);
      try {
        frame.contentDocument!.body.className = ''; await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(frame.contentDocument!.documentElement.scrollWidth).toBeLessThanOrEqual(ancho + 1);
        for (const b of Array.from(root.querySelectorAll('button, input, select'))) expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      } finally { document.body.append(root); frame.remove(); }
    });
  }
});
