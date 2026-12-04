import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { EaiService } from './eai.service';
import { Gestion } from './eai.models';
import { EntregaConfirmada, OperacionRevision } from './eai.models';

describe('Contrato HTTP de gestión EAI', () => {
  let api: EaiService; let http: HttpTestingController;
  const base = `${environment.apiUrl}/practicas/7/entregas-academicas`;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(EaiService); http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());
  it('pagina y filtra remotamente sin parámetros inventados', () => {
    api.listar(7, 40, 'PUBLICADA').subscribe();
    const req = http.expectOne(r => r.url === base);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.keys()).toEqual(['limit', 'offset', 'estado']);
    expect(req.request.params.get('offset')).toBe('40');
    expect(req.request.params.get('estado')).toBe('PUBLICADA');
    req.flush({ items: [], limit: 20, offset: 40, hay_mas: false });
  });
  const payload = { titulo: 'Actividad', instrucciones: 'Documento de avance', apertura: '2027-01-01T10:00:00Z', plazo: '2027-02-01T10:00:00Z' };
  const casos: [Gestion, string, string][] = [
    [{ operacion: 'CREAR', id: null, datos: payload }, '', 'POST'],
    [{ operacion: 'CONFIGURAR', id: 9, datos: { ...payload, revision_esperada: 2 } }, '/9', 'PATCH'],
    [{ operacion: 'PUBLICAR', id: 9, datos: { revision_esperada: 2 } }, '/9/publicacion', 'POST'],
    [{ operacion: 'PRORROGAR', id: 9, datos: { revision_esperada: 2, plazo: payload.plazo, motivo: 'Extensión' } }, '/9/prorroga', 'POST'],
    [{ operacion: 'CANCELAR', id: 9, datos: { revision_esperada: 2, motivo: 'No corresponde' } }, '/9/cancelacion', 'POST']
  ];
  for (const [gestion, suffix, method] of casos) {
    it(`envía ${gestion.operacion} con el contrato y clave estables`, () => {
      const intento = api.preparar(3, 7, gestion)!;
      expect(api.preparar(3, 7, gestion)).toBeNull();
      for (let i = 0; i < 2; i++) {
        api.ejecutar(intento).subscribe();
        const req = http.expectOne(base + suffix);
        expect(req.request.method).toBe(method);
        expect(req.request.body).toEqual(gestion.datos);
        expect(req.request.headers.get('Idempotency-Key')).toBe(intento.clave);
        req.flush({});
      }
      expect(api.pendiente(4, 7)).toBeNull();
      expect(api.pendiente(3, 8)).toBeNull();
      api.terminar(intento); expect(api.pendiente(3, 7)).toBeNull();
    });
  }
  it('recupera por GET con práctica, actividad y clave sin ejecutar escrituras', () => {
    const intento = api.preparar(3, 7, { operacion: 'PUBLICAR', id: 9, datos: { revision_esperada: 1 } })!;
    api.recuperar(intento).subscribe();
    const req = http.expectOne(`${base}/9/operaciones/${intento.clave}`);
    expect(req.request.method).toBe('GET'); req.flush({});
  });
  for (const tipo of ['versiones', 'revisiones'] as const) {
    it(`consulta ${tipo} con paginación remota y sin total inventado`, () => {
      if (tipo === 'versiones') api.versiones(7, 9, 40).subscribe();
      else api.revisiones(7, 9, 40).subscribe();
      const req = http.expectOne(r => r.url === `${base}/9/${tipo}`);
      expect(req.request.method).toBe('GET'); expect(req.request.params.get('limit')).toBe('20');
      expect(req.request.params.get('offset')).toBe('40'); req.flush({ items: [], offset: 40, limit: 20, hay_mas: false });
    });
  }
  const entrega = { id_entrega: '00000000-0000-4000-8000-000000000001', id_documento: 4, version: 2 };
  for (const operacion of [
    { operacion: 'INICIAR', datos: entrega },
    { operacion: 'RESOLVER', revision: '00000000-0000-4000-8000-000000000002', datos: { resultado: 'CON_OBSERVACIONES', observaciones: 'Completar' } }
  ] satisfies OperacionRevision[]) {
    it(`${operacion.operacion}: conserva clave, documento y payload sin agregar hash ni identidad`, () => {
      const intento = api.prepararRevision(3, 7, 9, entrega, operacion)!;
      expect(api.preparar(3, 7, { operacion: 'PUBLICAR', id: 9, datos: { revision_esperada: 1 } })).toBeNull();
      expect(api.prepararRevision(3, 7, 9, entrega, operacion)).toBeNull();
      for (let i = 0; i < 2; i++) {
        api.ejecutarRevision(intento).subscribe();
        const path = operacion.operacion === 'INICIAR' ? 'inicio' : `${operacion.revision}/resolucion`;
        const req = http.expectOne(`${base}/9/revisiones/${path}`);
        expect(req.request.method).toBe('POST'); expect(req.request.body).toEqual(operacion.datos);
        expect(req.request.headers.get('Idempotency-Key')).toBe(intento.clave); req.flush({});
      }
      expect(api.pendienteRevision(4, 7)).toBeNull(); expect(api.pendienteRevision(3, 8)).toBeNull();
      api.terminarRevision(intento); expect(api.pendienteRevision(3, 7)).toBeNull();
    });
  }
  it('no permite iniciar revisión mientras hay gestión pendiente', () => {
    api.preparar(3, 7, { operacion: 'CREAR', id: null, datos: payload });
    expect(api.prepararRevision(3, 7, 9, entrega, { operacion: 'INICIAR', datos: entrega })).toBeNull();
  });
  for (const formato of ['PDF', 'DOCX'] as const) {
    it(`descarga ${formato} por API privada sin usar URLs o nombres del servidor`, () => {
      const doc: EntregaConfirmada = { ...entrega, id_actividad: 9, revision_config: 1, formato, nombre: '../no-confiar', tamano: 3, confirmada: '2026-12-01T10:00:00Z', estado: 'CONFIRMADA' };
      let nombre = '';
      api.descargar(7, 9, doc).subscribe(archivo => { nombre = archivo.nombre; });
      const req = http.expectOne(`${base}/9/versiones/2/archivo`);
      expect(req.request.method).toBe('GET');
      req.flush(new Blob(['abc']), { headers: { 'Content-Type': formato === 'PDF' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Content-Disposition': 'attachment; filename="evil.html"' } });
      expect(nombre).toBe(`entrega-academica-9-v2.${formato.toLowerCase()}`);
    });
  }
  for (const [mime, size] of [['text/html', 3], ['application/pdf', 2]] as const) {
    it(`rechaza descarga incoherente: ${mime}, ${size}`, () => {
      const doc: EntregaConfirmada = { ...entrega, id_actividad: 9, revision_config: 1, formato: 'PDF', nombre: 'a.pdf', tamano: 3, confirmada: '2026-12-01T10:00:00Z', estado: 'CONFIRMADA' };
      let error = 0; api.descargar(7, 9, doc).subscribe({ error: (e: { status: number }) => { error = e.status; } });
      http.expectOne(`${base}/9/versiones/2/archivo`).flush(new Blob(['a'.repeat(size)]), { headers: { 'Content-Type': mime } });
      expect(error).toBe(502);
    });
  }
  for (const [nombre, mime] of [['avance.pdf', 'application/pdf'], ['avance.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'], ['avance.pdf', ''], ['á'.repeat(40) + '.pdf', 'application/pdf'], ['a\u0301'.repeat(196) + '.pdf', 'application/pdf'], ['😀'.repeat(195) + '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'], ['literal%2F+100%.pdf', 'application/pdf']] as const) {
    it(`sube binario ${nombre}/${mime} con cabeceras reales y misma clave`, () => {
      const file = new File(['abc'], nombre, { type: mime });
      const intento = api.prepararArchivo(3, 21, 7, 9, file, 2, 4)!;
      expect(api.prepararArchivo(3, 21, 7, 9, file, 2, 4)).toBeNull();
      expect(api.prepararRevision(3, 7, 9, entrega, { operacion: 'INICIAR', datos: entrega })).toBeNull();
      expect(api.preparar(3, 7, { operacion: 'PUBLICAR', id: 9, datos: { revision_esperada: 1 } })).toBeNull();
      for (let i = 0; i < 2; i++) {
        api.entregarArchivo(intento).subscribe(); const req = http.expectOne(`${base}/9/entregas`);
        expect(req.request.body).toBe(file); expect(req.request.method).toBe('POST');
        expect(req.request.headers.get('Idempotency-Key')).toBe(intento.clave);
        expect(req.request.headers.get('Version-Esperada')).toBe('2'); expect(req.request.headers.get('Revision-Configuracion')).toBe('4');
        expect(req.request.headers.get('Nombre-Archivo')).toBe(encodeURIComponent(nombre.normalize('NFC'))); expect(req.request.headers.get('Content-Type')).toBe(mime || 'application/pdf'); req.flush({});
      }
      api.consultarIntento(intento).subscribe(); const get = http.expectOne(`${base}/9/entregas/${intento.clave}`);
      expect(get.request.method).toBe('GET'); get.flush({}); api.terminarArchivo(intento); expect(api.archivoPendiente(3, 7)).toBeNull();
    });
  }
});
