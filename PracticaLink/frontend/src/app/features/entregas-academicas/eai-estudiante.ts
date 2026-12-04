import { errorNombreArchivoEai } from './eai-nombre-archivo';
import { contextoAvisoEai } from './eai-aviso-contexto';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { Component, ElementRef, HostListener, Injector, Input, OnChanges, OnDestroy, effect, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { AuthStore } from '../../core/store/auth.store';
import { formatearFechaHoraChile } from '../../core/utils/fechas';
import { errorArchivo, tamanoLegible } from '../informe-final/informe.service';
import { ActividadDetalle, EntregaConfirmada, EstadoIntentoEntrega, IntentoArchivo, Pagina, ResumenActividad } from './eai.models';
import { detalleRevisionCoherente, entregaCoherente } from './eai-revision-identidad';
import { EaiRevision } from './eai-revision';
import { EaiService } from './eai.service';

@Component({
  selector: 'app-eai-estudiante', standalone: true, imports: [EaiRevision],
  templateUrl: './eai-estudiante.html', styleUrl: './eai-estudiante.scss'
})
export class EaiEstudiante implements OnChanges, OnDestroy {
  @Input({ required: true }) idPractica!: number;
  @Input({ required: true }) estadoPractica!: string;
  private readonly auth = inject(AuthStore);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private subs = new Subscription();
  private consultaLista?: Subscription;
  private consultaDetalle?: Subscription;
  private consultaEstado?: Subscription;
  private envio?: Subscription;
  private generacion = 0;
  private secuenciaLista = 0;
  private secuenciaDetalle = 0;
  private secuenciaEstado = 0;
  private firmaCargada = '';
  private destruido = false;
  private enVuelo: IntentoArchivo | null = null;
  pagina: Pagina<ResumenActividad> | null = null;
  detalle: ActividadDetalle | null = null;
  seleccion: number | null = null;
  filtro: 'PUBLICADA' | 'CANCELADA' = 'PUBLICADA';
  offset = 0;
  cargandoLista = false;
  cargandoDetalle = false;
  ocupado = false;
  denegado = false;
  errorLista = '';
  errorDetalle = '';
  errorEnvio = '';
  mensaje = '';
  archivo: File | null = null;
  progreso: number | null = null;
  permiteReintento = false;
  estadoReserva: EstadoIntentoEntrega | null = null;
  readonly fecha = formatearFechaHoraChile;
  readonly tamano = tamanoLegible;

  readonly avisoContextual = contextoAvisoEai();
  private avisoAplicado = '';
  private contextoInicializado = false;
  abrirAvisoContextual(forzar = false): void {
    const ref = this.avisoContextual();
    if (!this.contextoInicializado || !ref || !this.autorizado || !Number.isSafeInteger(this.idPractica)) return;
    const firma = `${this.auth.contexto()?.usuario.id_usuario}:${this.idPractica}:${ref.actividad}:${ref.evento}`;
    if (!forzar && firma === this.avisoAplicado) return;
    if (this.bloqueado) return;

    const lecturaAnterior = this.secuenciaDetalle;
    this.seleccionar(ref.actividad);
    if (this.secuenciaDetalle !== lecturaAnterior) this.avisoAplicado = firma;
  }
  constructor() {
    effect(() => { this.avisoContextual(); this.auth.contexto(); this.abrirAvisoContextual(); });
    effect(() => {
      const firma = this.firma();
      if (this.firmaCargada && firma !== this.firmaCargada) this.reiniciar();
    });
  }
  private api() { return this.injector.get(EaiService); }
  private firma() {
    const c = this.auth.contexto();
    return JSON.stringify([c?.usuario.id_usuario, c?.roles, c?.perfil?.id_estudiante, c?.practica_actual?.id_practica, this.idPractica]);
  }
  get autorizado() {
    const c = this.auth.contexto();
    return !!c?.roles.includes('ESTUDIANTE') && !!c.perfil && Number.isSafeInteger(this.idPractica)
      && this.idPractica > 0 && c.practica_actual?.id_practica === this.idPractica;
  }
  get pendiente() {
    const c = this.auth.contexto();
    if (!this.autorizado || !c?.perfil) return null;
    const intento = this.api().archivoPendiente(c.usuario.id_usuario, this.idPractica);
    return intento?.estudiante === c.perfil.id_estudiante ? intento : null;
  }
  get bloqueado() { return this.ocupado || !!this.pendiente; }
  get coherente() {
    const c = this.auth.contexto();
    return this.autorizado && this.firmaCargada === this.firma() && !this.denegado && !this.errorDetalle && !this.cargandoDetalle
      && !!this.detalle && this.detalle.actividad.id_actividad === this.seleccion
      && this.detalle.actividad.id_estudiante === c?.perfil?.id_estudiante && detalleRevisionCoherente(this.detalle, this.idPractica);
  }
  get puedePreparar() {
    if (!this.coherente || this.bloqueado || this.estadoPractica !== 'EN_CURSO' || this.detalle?.actividad.estado !== 'PUBLICADA') return false;
    return !this.detalle.revision_activa && (!this.detalle.entrega_vigente || this.detalle.resultado_vigente?.resultado === 'CON_OBSERVACIONES');
  }
  situacionTemporal(apertura: string, plazo: string) {
    const ahora = Date.now();
    return ahora < Date.parse(apertura) ? 'Apertura futura según este dispositivo' : ahora >= Date.parse(plazo)
      ? 'Plazo vencido según este dispositivo' : 'Dentro del horario según este dispositivo';
  }
  resumen(item: ResumenActividad | ActividadDetalle) {
    if (item.resultado_vigente?.resultado === 'APROBADO') return 'Aprobada';
    if (item.resultado_vigente?.resultado === 'CON_OBSERVACIONES') return 'Con observaciones';
    return item.revision_activa ? 'En revisión' : item.entrega_vigente ? 'Entrega confirmada · pendiente de revisión' : 'Sin entrega';
  }
  ngOnChanges() { this.contextoInicializado = true; if (this.firmaCargada !== this.firma()) this.reiniciar(); }
  private reiniciar() {
    this.avisoAplicado = '';
    this.marcarInterrupcion(); this.generacion++; this.subs.unsubscribe(); this.subs = new Subscription();
    this.firmaCargada = this.firma(); this.pagina = null; this.detalle = null; this.seleccion = null;
    this.offset = 0; this.filtro = 'PUBLICADA'; this.archivo = null; this.estadoReserva = null;
    this.cargandoLista = false; this.cargandoDetalle = false; this.ocupado = false; this.denegado = false;
    this.errorLista = ''; this.errorDetalle = ''; this.errorEnvio = ''; this.mensaje = ''; this.progreso = null; this.permiteReintento = false;
    if (this.autorizado) {
      this.cargar(); const intento = this.pendiente;
      if (intento) { this.seleccion = intento.actividad; this.cargarDetalle(); }
      this.abrirAvisoContextual();
    }
  }
  ngOnDestroy() { this.marcarInterrupcion(); this.destruido = true; this.generacion++; this.subs.unsubscribe(); }
  private marcarInterrupcion() {
    if (this.enVuelo) { this.enVuelo.incierto = true; this.enVuelo.fase = 'PENDIENTE'; this.enVuelo = null; }
  }
  private vigencia() {
    const g = this.generacion; const firma = this.firma();
    return () => !this.destruido && this.autorizado && g === this.generacion && firma === this.firma();
  }
  @HostListener('window:beforeunload', ['$event']) protegerSalida(e: BeforeUnloadEvent) {
    if (this.bloqueado || this.archivo) { e.preventDefault(); e.returnValue = ''; }
  }
  cargar() {
    if (!this.autorizado || this.ocupado || this.destruido) return;
    const valido = this.vigencia(); const n = ++this.secuenciaLista; const offset = this.offset; const filtro = this.filtro;
    this.consultaLista?.unsubscribe(); this.cargandoLista = true; this.errorLista = '';
    this.consultaLista = this.api().listar(this.idPractica, offset, filtro).subscribe({
      next: page => {
        if (!valido() || n !== this.secuenciaLista) return;
        this.cargandoLista = false;
        if (page.offset !== offset || page.items.some(a => a.id_practica !== this.idPractica
          || a.id_estudiante !== this.auth.contexto()?.perfil?.id_estudiante || a.estado !== filtro)) {
          this.errorLista = 'No se pudo confirmar que las actividades correspondan a tu práctica y al filtro.'; this.pagina = null; return;
        }
        this.pagina = page;
      },
      error: (e: HttpErrorResponse) => { if (valido() && n === this.secuenciaLista) { this.cargandoLista = false; this.errorLista = this.error(e); } }
    }); this.subs.add(this.consultaLista);
  }
  filtrar(e: Event) {
    const value = (e.target as HTMLSelectElement).value;
    if (this.bloqueado || (value !== 'PUBLICADA' && value !== 'CANCELADA')) return;
    this.filtro = value; this.offset = 0; this.pagina = null; this.cargar();
  }
  paginar(delta: number) {
    if (this.bloqueado || this.cargandoLista || (delta > 0 && !this.pagina?.hay_mas)) return;
    this.offset = Math.max(0, this.offset + delta * 20); this.pagina = null; this.cargar();
  }
  seleccionar(id: number) {
    if (this.bloqueado || (this.archivo && !window.confirm('¿Descartar el archivo seleccionado sin enviar?'))) return;
    this.archivo = null; this.limpiarInputArchivo(); this.seleccion = id; this.detalle = null;
    this.mensaje = ''; this.errorEnvio = ''; this.permiteReintento = false; this.estadoReserva = null;
    this.cargarDetalle();
  }
  private detalleValido(d: ActividadDetalle) {
    return d.actividad.id_actividad === this.seleccion && d.actividad.id_estudiante === this.auth.contexto()?.perfil?.id_estudiante
      && d.actividad.estado !== 'BORRADOR' && detalleRevisionCoherente(d, this.idPractica);
  }
  cargarDetalle() {
    if (!this.autorizado || this.seleccion === null || this.ocupado) return;
    const valido = this.vigencia(); const n = ++this.secuenciaDetalle; const id = this.seleccion;
    this.consultaDetalle?.unsubscribe(); this.cargandoDetalle = true; this.errorDetalle = '';
    this.consultaDetalle = this.api().consultar(this.idPractica, id).subscribe({
      next: d => {
        if (!valido() || n !== this.secuenciaDetalle) return;
        this.cargandoDetalle = false;
        if (!this.detalleValido(d)) { this.errorDetalle = 'No se pudo confirmar la identidad de la actividad.'; this.detalle = null; return; }
        this.aplicarDetalle(d); this.denegado = false; this.enfocar('[data-titulo-actividad]');
        const intento = this.pendiente;
        if (intento?.fase === 'CONFIRMADA' && intento.confirmada) {
          const e = d.entrega_vigente;
          if (!e || e.version < intento.confirmada.version || (e.version === intento.confirmada.version
            && (e.id_entrega !== intento.clave || e.id_documento !== intento.confirmada.id_documento))) {
            this.errorDetalle = 'La entrega fue confirmada, pero aún no se puede relacionar con la versión consultada. Reintenta solo la lectura.'; return;
          }
          this.mensaje = `Tu versión ${intento.confirmada.version} fue confirmada. Se muestra la versión vigente ${e.version}.`;
          this.api().terminarArchivo(intento); this.archivo = null; this.limpiarInputArchivo(); this.estadoReserva = null;
          this.cargar(); this.enfocar('[data-resultado-entrega]');
        }
      },
      error: (e: HttpErrorResponse) => { if (valido() && n === this.secuenciaDetalle) { this.cargandoDetalle = false; this.errorDetalle = this.error(e); } }
    }); this.subs.add(this.consultaDetalle);
  }
  actualizarConsulta(d: ActividadDetalle) {
    if (!this.detalleValido(d) || !this.autorizado) return;
    this.aplicarDetalle(d); this.errorDetalle = ''; this.cargar();
  }
  private aplicarDetalle(d: ActividadDetalle) {
    const anterior = this.detalle;
    if (anterior && this.archivo && !this.pendiente && (anterior.actividad.revision_config !== d.actividad.revision_config
      || anterior.entrega_vigente?.id_entrega !== d.entrega_vigente?.id_entrega
      || anterior.revision_activa?.id_revision !== d.revision_activa?.id_revision
      || anterior.resultado_vigente?.id_revision !== d.resultado_vigente?.id_revision)) {
      if (this.ocupado && !this.enVuelo) {
        this.secuenciaDetalle++; this.consultaDetalle?.unsubscribe(); this.ocupado = false;
      }
      this.archivo = null; this.limpiarInputArchivo();
      this.errorEnvio = 'La programación o la revisión cambió. Revisa la actividad y vuelve a seleccionar el archivo antes de entregar.';
    }
    this.detalle = d;
  }
  invalidarDetalle() { this.errorDetalle = 'La información cambió. Actualiza la actividad antes de entregar.'; }
  denegar() { this.retirarAcceso(); this.errorDetalle = 'No se pudo confirmar el acceso a esta actividad.'; }
  elegirArchivo(event: Event) {
    if (this.bloqueado || !this.puedePreparar) return;
    const input = event.target as HTMLInputElement; const file = input.files?.[0] ?? null;
    this.archivo = null; this.errorEnvio = ''; this.mensaje = '';
    if (!file) return;
    const error = errorArchivo(file) ?? errorNombreArchivoEai(file.name);
    if (error) { this.errorEnvio = error; input.value = ''; return; }
    this.archivo = file;
  }
  entregar() {
    if (!this.puedePreparar || !this.archivo || !this.detalle || this.seleccion === null) return;
    const archivo = this.archivo; const anterior = this.detalle; const valido = this.vigencia(); const n = ++this.secuenciaDetalle;
    this.ocupado = true; this.errorEnvio = ''; this.mensaje = ''; this.permiteReintento = false;
    this.consultaDetalle?.unsubscribe();
    this.consultaDetalle = this.api().consultar(this.idPractica, this.seleccion).subscribe({
      next: actual => {
        if (!valido() || n !== this.secuenciaDetalle) return;
        this.ocupado = false;
        if (!this.detalleValido(actual)) { this.errorDetalle = 'No se pudo confirmar la actividad antes de entregar.'; return; }
        this.detalle = actual;
        if (actual.actividad.revision_config !== anterior.actividad.revision_config
          || actual.entrega_vigente?.id_entrega !== anterior.entrega_vigente?.id_entrega
          || actual.revision_activa?.id_revision !== anterior.revision_activa?.id_revision
          || actual.resultado_vigente?.id_revision !== anterior.resultado_vigente?.id_revision || !this.puedePreparar) {
          this.errorEnvio = 'La programación o la revisión cambió. Revisa la información actual antes de intentar entregar.'; return;
        }
        const c = this.auth.contexto()!;
        const intento = this.api().prepararArchivo(c.usuario.id_usuario, c.perfil!.id_estudiante, this.idPractica, actual.actividad.id_actividad,
          archivo, actual.entrega_vigente?.version ?? 0, actual.actividad.revision_config);
        if (!intento) { this.errorEnvio = 'Existe otra operación pendiente. Recupera su estado antes de enviar.'; return; }
        this.enviar(intento);
      },
      error: (e: HttpErrorResponse) => { if (valido() && n === this.secuenciaDetalle) { this.ocupado = false; this.errorEnvio = this.error(e); } }
    }); this.subs.add(this.consultaDetalle);
  }
  private intentoVigente(i: IntentoArchivo) {
    const c = this.auth.contexto();
    return this.autorizado && this.firmaCargada === this.firma() && i.actor === c?.usuario.id_usuario
      && i.estudiante === c?.perfil?.id_estudiante && i.practica === this.idPractica && i.actividad === this.seleccion;
  }
  private enviar(i: IntentoArchivo) {
    if (this.ocupado || !this.intentoVigente(i) || i.fase === 'CONFIRMADA') return;
    this.ocupado = true; this.enVuelo = i; i.fase = 'ENVIANDO'; this.permiteReintento = false; this.errorEnvio = ''; this.progreso = null;
    const valido = this.vigencia();
    this.envio = this.api().entregarArchivo(i).subscribe({
      next: event => {
        if (!valido()) return;
        if (event.type === HttpEventType.UploadProgress) this.progreso = event.total ? Math.min(100, Math.round(event.loaded * 100 / event.total)) : null;
        if (event.type === HttpEventType.Response) {
          this.enVuelo = null; this.ocupado = false;
          if (!event.body || !this.confirmacionValida(event.body, i)) { i.incierto = true; i.fase = 'PENDIENTE'; this.errorEnvio = 'No se pudo confirmar la identidad de la respuesta. Consulta el intento antes de reenviar.'; return; }
          this.confirmar(event.body, i);
        }
      },
      error: (e: HttpErrorResponse) => {
        if (!valido()) return;
        this.enVuelo = null; this.ocupado = false; i.fase = 'PENDIENTE'; i.ultimoError = e.status;
        if (![400, 401, 403, 404, 409, 413, 415, 422].includes(e.status)) i.incierto = true;
        this.errorEnvio = `${this.error(e)} Consulta el estado del intento antes de reenviar o cambiar el archivo.`;
      }
    }); this.subs.add(this.envio);
  }
  private confirmacionValida(e: EntregaConfirmada, i: IntentoArchivo) {
    return entregaCoherente(e, i.actividad) && e.id_entrega === i.clave && e.version === i.versionEsperada + 1
      && e.revision_config === i.revisionConfig && e.formato === i.formato && e.nombre === i.nombre && e.tamano === i.archivo.size;
  }
  private confirmar(e: EntregaConfirmada, i: IntentoArchivo) {
    i.confirmada = e; i.fase = 'CONFIRMADA'; this.permiteReintento = false; this.errorEnvio = '';
    this.mensaje = `Versión ${e.version} confirmada. Actualizando el estado de la actividad…`;
    this.cargarDetalle();
  }
  recuperar() {
    const i = this.pendiente;
    if (!i || !this.intentoVigente(i) || this.ocupado) return;
    if (i.fase === 'CONFIRMADA') { this.cargarDetalle(); return; }
    const valido = this.vigencia(); const n = ++this.secuenciaEstado;
    this.consultaEstado?.unsubscribe(); this.ocupado = true; this.permiteReintento = false; this.errorEnvio = '';
    this.consultaEstado = this.api().consultarIntento(i).subscribe({
      next: estado => {
        if (!valido() || n !== this.secuenciaEstado) return;
        this.ocupado = false;
        if (estado.id_entrega !== i.clave || estado.id_actividad !== i.actividad || !['CONFIRMADA', 'RESERVADA', 'CANCELADA'].includes(estado.estado)
          || (estado.estado === 'CONFIRMADA' ? !estado.confirmada || !estado.entrega || !this.confirmacionValida(estado.entrega, i) : !!estado.entrega || !!estado.confirmada)) {
          this.errorEnvio = 'El estado consultado no corresponde al intento original. Se mantiene el bloqueo.'; return;
        }
        this.estadoReserva = estado;
        if (estado.estado === 'CONFIRMADA' && estado.entrega) this.confirmar(estado.entrega, i);
        else if (estado.estado === 'CANCELADA') this.liberar(i, 'El intento quedó cancelado. Selecciona un archivo válido y revisa la actividad antes de realizar una nueva entrega.');
        else { i.fase = 'PENDIENTE'; this.permiteReintento = true; this.errorEnvio = 'Reserva pendiente. Puedes reintentar explícitamente los mismos bytes y clave. El servidor revalidará el plazo al confirmar.'; }
      },
      error: (e: HttpErrorResponse) => {
        if (!valido() || n !== this.secuenciaEstado) return;
        this.ocupado = false;
        if (e.status === 404 && !i.incierto && [400, 409, 413, 415, 422].includes(i.ultimoError ?? 0)) {
          this.liberar(i, 'La entrega fue rechazada y no hay una reserva disponible para ese intento. Revisa la actividad y selecciona un archivo válido.');
        } else if (e.status === 404) {
          this.permiteReintento = true; this.errorEnvio = 'No se encontró el intento. Esto no confirma que una escritura incierta haya fallado; solo puedes repetir el mismo envío y clave.';
        } else this.errorEnvio = `${this.error(e)} Se conserva el intento original.`;
      }
    }); this.subs.add(this.consultaEstado);
  }
  repetir() { const i = this.pendiente; if (i && this.permiteReintento && !this.denegado) this.enviar(i); }
  private liberar(i: IntentoArchivo, mensaje: string) {
    this.api().terminarArchivo(i); this.permiteReintento = false; this.archivo = null; this.limpiarInputArchivo();
    this.estadoReserva = null; this.errorEnvio = mensaje; this.cargarDetalle();
  }
  private error(e: HttpErrorResponse) {
    if ([401, 403, 404].includes(e.status)) {
      this.retirarAcceso();
      return 'No se pudo confirmar el acceso. Revisa tu sesión y vuelve a consultar.';
    }
    if (e.status === 409) { this.invalidarDetalle(); return 'La versión, el estado o el plazo cambió (409). Actualiza la actividad.'; }
    return e.status === 413 ? 'El archivo supera el máximo de 10 MiB.' : e.status === 415 ? 'Solo se admiten PDF y DOCX.'
      : e.status === 422 || e.status === 400 ? 'El archivo o sus datos no fueron aceptados. Revisa el formato y su contenido.'
      : 'No fue posible completar la operación. El servicio no está disponible; puedes reintentar la consulta.';
  }
  private retirarAcceso() {
    this.marcarInterrupcion(); this.generacion++; this.subs.unsubscribe(); this.subs = new Subscription();
    this.pagina = null; this.detalle = null; this.archivo = null; this.denegado = true;
    this.cargandoLista = false; this.cargandoDetalle = false; this.ocupado = false;
  }
  private limpiarInputArchivo() { const input = this.host.nativeElement.querySelector<HTMLInputElement>('input[type=file]'); if (input) input.value = ''; }
  private enfocar(selector: string) { const valido = this.vigencia(); setTimeout(() => { if (valido()) this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(); }); }
}
