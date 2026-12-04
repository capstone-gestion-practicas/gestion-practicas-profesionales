import { errorNombreArchivoEai } from './eai-nombre-archivo';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { map, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Actividad, ActividadDetalle, EstadoActividad, Gestion, IntentoGestion, OperacionGestion, Pagina, ResumenActividad } from './eai.models';
import { ArchivoAcademico, EntregaConfirmada, IniciarRevision, IntentoRevision, OperacionRevision, RevisionAcademica, VersionConfirmada } from './eai.models';
import { EstadoIntentoEntrega, IntentoArchivo } from './eai.models';
import { FORMATOS_INFORME, errorArchivo } from '../informe-final/informe.service';

@Injectable({ providedIn: 'root' })
export class EaiService {
  private readonly http = inject(HttpClient);
  // Conserva el intento durante navegación SPA; nunca persiste contenido en disco.
  private readonly pendientes = new Map<string, IntentoGestion>();
  private readonly revisionesPendientes = signal<ReadonlyMap<string, IntentoRevision>>(new Map());
  private readonly archivosPendientes = signal<ReadonlyMap<string, IntentoArchivo>>(new Map());
  private scope(actor: number, practica: number) { return `${actor}:${practica}`; }
  private ruta(practica: number) { return `${environment.apiUrl}/practicas/${practica}/entregas-academicas`; }
  pendiente(actor: number, practica: number) { return this.pendientes.get(this.scope(actor, practica)) ?? null; }
  preparar(actor: number, practica: number, gestion: Gestion): IntentoGestion | null {
    if (this.pendiente(actor, practica) || this.pendienteRevision(actor, practica) || this.archivoPendiente(actor, practica)) return null;
    const intento = { actor, practica, gestion: structuredClone(gestion), clave: crypto.randomUUID(), incierto: false };
    this.pendientes.set(this.scope(actor, practica), intento);
    return intento;
  }
  terminar(intento: IntentoGestion): void {
    if (this.pendiente(intento.actor, intento.practica)?.clave === intento.clave) {
      this.pendientes.delete(this.scope(intento.actor, intento.practica));
    }
  }
  listar(practica: number, offset: number, estado: EstadoActividad | '') {
    let params = new HttpParams().set('limit', 20).set('offset', offset);
    if (estado) params = params.set('estado', estado);
    return this.http.get<Pagina<ResumenActividad>>(this.ruta(practica), { params });
  }
  consultar(practica: number, id: number) {
    return this.http.get<ActividadDetalle>(`${this.ruta(practica)}/${id}`);
  }
  ejecutar(intento: IntentoGestion) {
    const g = intento.gestion;
    const ruta = this.ruta(intento.practica);
    const options = { headers: { 'Idempotency-Key': intento.clave } };
    if (g.operacion === 'CREAR') return this.http.post<Actividad>(ruta, g.datos, options);
    if (g.operacion === 'CONFIGURAR') return this.http.patch<Actividad>(`${ruta}/${g.id}`, g.datos, options);
    const suffix = { PUBLICAR: 'publicacion', PRORROGAR: 'prorroga', CANCELAR: 'cancelacion' } as const;
    return this.http.post<Actividad>(`${ruta}/${g.id}/${suffix[g.operacion]}`, g.datos, options);
  }
  recuperar(intento: IntentoGestion) {
    return this.http.get<OperacionGestion>(`${this.ruta(intento.practica)}/${intento.gestion.id}/operaciones/${intento.clave}`);
  }
  pendienteRevision(actor: number, practica: number) {
    return this.revisionesPendientes().get(this.scope(actor, practica)) ?? null;
  }
  prepararRevision(actor: number, practica: number, actividad: number, entrega: IniciarRevision, operacion: OperacionRevision): IntentoRevision | null {
    if (this.pendiente(actor, practica) || this.pendienteRevision(actor, practica) || this.archivoPendiente(actor, practica)) return null;
    const intento = { actor, practica, actividad, entrega: structuredClone(entrega), operacion: structuredClone(operacion), clave: crypto.randomUUID(), incierto: false };
    this.revisionesPendientes.update(anteriores => new Map(anteriores).set(this.scope(actor, practica), intento));
    return intento;
  }
  terminarRevision(intento: IntentoRevision) {
    if (this.pendienteRevision(intento.actor, intento.practica)?.clave !== intento.clave) return;
    this.revisionesPendientes.update(anteriores => {
      const siguientes = new Map(anteriores); siguientes.delete(this.scope(intento.actor, intento.practica)); return siguientes;
    });
  }
  ejecutarRevision(intento: IntentoRevision) {
    const op = intento.operacion;
    const base = `${this.ruta(intento.practica)}/${intento.actividad}/revisiones`;
    const url = op.operacion === 'INICIAR' ? `${base}/inicio` : `${base}/${encodeURIComponent(op.revision)}/resolucion`;
    return this.http.post<RevisionAcademica>(url, op.datos, { headers: { 'Idempotency-Key': intento.clave } });
  }
  versiones(practica: number, actividad: number, offset: number) {
    return this.http.get<Pagina<VersionConfirmada>>(`${this.ruta(practica)}/${actividad}/versiones`, {
      params: new HttpParams().set('limit', 20).set('offset', offset)
    });
  }
  revisiones(practica: number, actividad: number, offset: number) {
    return this.http.get<Pagina<RevisionAcademica>>(`${this.ruta(practica)}/${actividad}/revisiones`, {
      params: new HttpParams().set('limit', 20).set('offset', offset)
    });
  }
  descargar(practica: number, actividad: number, version: EntregaConfirmada) {
    return this.http.get(`${this.ruta(practica)}/${actividad}/versiones/${version.version}/archivo`, {
      responseType: 'blob', observe: 'response'
    }).pipe(map(response => {
      const formato = FORMATOS_INFORME[version.formato];
      const mime = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
      if (!formato || mime !== formato.mime || !response.body || response.body.size !== version.tamano
        || response.body.size < 1 || response.body.size > 10485760) throw new HttpErrorResponse({ status: 502 });
      return { blob: response.body, nombre: `entrega-academica-${actividad}-v${version.version}${formato.extension}` } satisfies ArchivoAcademico;
    }));
  }
  archivoPendiente(actor: number, practica: number) { return this.archivosPendientes().get(this.scope(actor, practica)) ?? null; }
  prepararArchivo(actor: number, estudiante: number, practica: number, actividad: number, archivo: File, versionEsperada: number, revisionConfig: number): IntentoArchivo | null {
    if (this.pendiente(actor, practica) || this.pendienteRevision(actor, practica) || this.archivoPendiente(actor, practica)) return null;
    const intento: IntentoArchivo = { actor, estudiante, practica, actividad, archivo, nombre: archivo.name.normalize('NFC'),
      formato: archivo.name.toLowerCase().endsWith('.pdf') ? 'PDF' : 'DOCX', clave: crypto.randomUUID(), versionEsperada, revisionConfig,
      fase: 'ENVIANDO', incierto: false, ultimoError: null, confirmada: null };
    this.archivosPendientes.update(previos => new Map(previos).set(this.scope(actor, practica), intento));
    return intento;
  }
  terminarArchivo(intento: IntentoArchivo) {
    if (this.archivoPendiente(intento.actor, intento.practica)?.clave !== intento.clave) return;
    this.archivosPendientes.update(previos => {
      const siguientes = new Map(previos); siguientes.delete(this.scope(intento.actor, intento.practica)); return siguientes;
    });
  }
  entregarArchivo(intento: IntentoArchivo) {
    const error = errorArchivo(intento.archivo) ?? errorNombreArchivoEai(intento.nombre);
    if (error) return throwError(() => new HttpErrorResponse({ status: 422 }));
    return this.http.post<EntregaConfirmada>(`${this.ruta(intento.practica)}/${intento.actividad}/entregas`, intento.archivo, {
      headers: { 'Content-Type': FORMATOS_INFORME[intento.formato].mime, 'Idempotency-Key': intento.clave,
        'Version-Esperada': String(intento.versionEsperada), 'Revision-Configuracion': String(intento.revisionConfig),
        'Nombre-Archivo': encodeURIComponent(intento.nombre) }, observe: 'events', reportProgress: true
    });
  }
  consultarIntento(intento: IntentoArchivo) {
    return this.http.get<EstadoIntentoEntrega>(`${this.ruta(intento.practica)}/${intento.actividad}/entregas/${intento.clave}`);
  }
}
