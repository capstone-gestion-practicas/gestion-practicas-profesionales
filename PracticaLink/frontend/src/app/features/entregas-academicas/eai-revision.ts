import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, HostListener, Input, OnChanges, OnDestroy, effect, inject, output } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Subscription } from 'rxjs';
import { AuthStore } from '../../core/store/auth.store';
import { muestraEspacioGestor } from '../../core/navigation/espacio-gestor';
import { formatearFechaHoraChile } from '../../core/utils/fechas';
import { tamanoLegible } from '../informe-final/informe.service';
import { ActividadDetalle, EntregaConfirmada, IntentoRevision, OperacionRevision, Pagina, RevisionAcademica, VersionConfirmada } from './eai.models';
import { detalleRevisionCoherente, entregaCoherente, mismaEntrega, revisionCoherente } from './eai-revision-identidad';
import { EaiService } from './eai.service';

@Component({
  selector: 'app-eai-revision', standalone: true, imports: [ReactiveFormsModule],
  templateUrl: './eai-revision.html', styleUrl: './eai-revision.scss'
})
export class EaiRevision implements OnChanges, OnDestroy {
  @Input({ required: true }) idPractica!: number;
  @Input({ required: true }) estadoPractica!: string;
  @Input({ required: true }) detalle!: ActividadDetalle;
  @Input() gestionBloqueada = false;
  @Input() estudiante = false;
  @Input() gestor = false;
  readonly actualizado = output<ActividadDetalle>();
  readonly requiereActualizar = output<void>();
  readonly accesoDenegado = output<void>();
  private readonly api = inject(EaiService);
  private readonly auth = inject(AuthStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private subs = new Subscription();
  private consultaVersiones?: Subscription;
  private consultaRevisiones?: Subscription;
  private consultaDetalle?: Subscription;
  private consultaArchivo?: Subscription;
  private generacion = 0;
  private revisionVersiones = 0;
  private revisionRevisiones = 0;
  private revisionDetalle = 0;
  private revisionArchivo = 0;
  private identidad = '';
  private sesion = '';
  private intentoEnVuelo: IntentoRevision | null = null;
  private destruido = false;
  actual: ActividadDetalle | null = null;
  versiones: Pagina<VersionConfirmada> | null = null;
  revisiones: Pagina<RevisionAcademica> | null = null;
  offsetVersiones = 0;
  offsetRevisiones = 0;
  versionSeleccionada: number | null = null;
  cargandoVersiones = false;
  cargandoRevisiones = false;
  cargandoDetalle = false;
  descargando = false;
  enviando = false;
  denegado = false;
  errorVersiones = '';
  errorRevisiones = '';
  errorDetalle = '';
  errorArchivo = '';
  errorOperacion = '';
  mensaje = '';
  confirmarResolucion = false;
  readonly fecha = formatearFechaHoraChile;
  readonly tamano = tamanoLegible;
  readonly form = new FormGroup({
    resultado: new FormControl<'' | 'APROBADO' | 'CON_OBSERVACIONES'>('', { nonNullable: true, validators: Validators.required }),
    observaciones: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(2000), Validators.pattern(/^[^\x00]*$/)] })
  }, { validators: control => control.get('resultado')?.value === 'CON_OBSERVACIONES'
    && !(control.get('observaciones')?.value as string).trim() ? { observacionesObligatorias: true } : null });
  private readonly cambiosFormulario = this.form.valueChanges.subscribe(() => { this.confirmarResolucion = false; });

  constructor() {
    effect(() => {
      const firma = this.firma();
      if (this.identidad && firma !== this.identidad) this.reiniciar();
    });
  }
  private firma() {
    const c = this.auth.contexto();
    return `${c?.usuario.id_usuario}:${c?.roles.join(',')}:${this.idPractica}:${this.detalle?.actividad.id_actividad}:${this.estudiante ? `alumno:${c?.perfil?.id_estudiante}:${c?.practica_actual?.id_practica}` : this.gestor ? `gestor:${sessionStorage.getItem('practicalink-workspace')}` : 'docente'}`;
  }
  get docente() { return !this.estudiante && !this.gestor && (this.auth.contexto()?.roles.includes('DOCENTE') ?? false); }
  get autorizadoLectura() {
    const c = this.auth.contexto();
    if (this.gestor) return !this.estudiante && muestraEspacioGestor(c);
    return this.estudiante ? !!c?.roles.includes('ESTUDIANTE') && !!c.perfil
      && c.practica_actual?.id_practica === this.idPractica && this.detalle?.actividad.id_estudiante === c.perfil.id_estudiante
      && this.detalle.actividad.estado !== 'BORRADOR' : this.docente;
  }
  get intento() {
    if (this.estudiante || this.gestor) return null;
    const actor = this.auth.contexto()?.usuario.id_usuario;
    return actor ? this.api.pendienteRevision(actor, this.idPractica) : null;
  }
  get vigente() { return this.actual?.entrega_vigente ?? null; }
  get seleccionada(): EntregaConfirmada | null {
    return this.versionSeleccionada === this.vigente?.version ? this.vigente :
      this.versiones?.items.find(v => v.version === this.versionSeleccionada) ?? null;
  }
  get coherente() {
    return this.autorizadoLectura && this.identidad === this.firma() && !this.denegado && !this.errorDetalle && !this.cargandoDetalle
      && !!this.actual && detalleRevisionCoherente(this.actual, this.idPractica)
      && (!this.estudiante || (this.actual.actividad.id_estudiante === this.auth.contexto()?.perfil?.id_estudiante && this.actual.actividad.estado !== 'BORRADOR'))
      && this.referencia(this.actual) === this.referencia(this.detalle);
  }
  private get gestionPermitida() {
    const actor = this.auth.contexto()?.usuario.id_usuario;
    return this.docente && this.coherente && this.estadoPractica === 'EN_CURSO' && this.actual?.actividad.estado === 'PUBLICADA'
      && this.auth.contexto()?.perfil?.id_estudiante !== this.actual?.actividad.id_estudiante
      && !this.gestionBloqueada && !this.enviando && !this.intento && !!actor && !this.api.pendiente(actor, this.idPractica)
      && !this.api.archivoPendiente(actor, this.idPractica);
  }
  get puedeIniciar() {
    return this.gestionPermitida && !!this.vigente && this.versionSeleccionada === this.vigente.version
      && !this.actual?.revision_activa && !this.actual?.resultado_vigente;
  }
  get puedeResolver() {
    return this.gestionPermitida && !!this.vigente && this.versionSeleccionada === this.vigente.version
      && this.actual?.revision_activa?.id_docente === this.auth.contexto()?.usuario.id_usuario;
  }
  ngOnChanges() {
    if (this.identidad !== this.firma()) this.reiniciar();
    else if (!this.enviando) {
      const cambio = !!this.actual && this.referencia(this.actual) !== this.referencia(this.detalle);
      this.cambiarDocumento(this.detalle); this.actual = this.detalle;
      if (cambio && this.autorizadoLectura) { this.cargarVersiones(); this.cargarRevisiones(); }
    }
  }
  private referencia(d: ActividadDetalle) {
    return JSON.stringify([d.entrega_vigente?.id_entrega, d.entrega_vigente?.id_documento, d.entrega_vigente?.version,
      d.revision_activa?.id_revision, d.resultado_vigente?.id_revision, d.resultado_vigente?.resultado]);
  }
  private cambiarDocumento(detalle: ActividadDetalle) {
    if (this.actual && this.referencia(this.actual) !== this.referencia(detalle)) {
      this.form.reset(); this.confirmarResolucion = false;
      this.consultaArchivo?.unsubscribe(); this.revisionArchivo++; this.descargando = false;
      this.versionSeleccionada = detalle.entrega_vigente?.version ?? null;
    }
  }
  private reiniciar() {
    if (this.intentoEnVuelo) this.intentoEnVuelo.incierto = true;
    this.intentoEnVuelo = null;
    const c = this.auth.contexto(); const sesion = JSON.stringify([c?.usuario.id_usuario, c?.roles,
      this.estudiante ? [c?.perfil?.id_estudiante, c?.practica_actual?.id_practica] : null]);
    const cambioSesion = !!this.sesion && this.sesion !== sesion; this.sesion = sesion;
    this.generacion++; this.subs.unsubscribe(); this.subs = new Subscription();
    this.identidad = this.firma(); this.actual = cambioSesion ? null : this.detalle ?? null;
    this.versiones = null; this.revisiones = null; this.offsetVersiones = 0; this.offsetRevisiones = 0;
    this.versionSeleccionada = this.vigente?.version ?? null;
    this.cargandoVersiones = false; this.cargandoRevisiones = false; this.cargandoDetalle = false;
    this.descargando = false; this.enviando = false; this.denegado = false;
    this.errorVersiones = ''; this.errorRevisiones = ''; this.errorDetalle = ''; this.errorArchivo = '';
    this.errorOperacion = ''; this.mensaje = ''; this.form.reset(); this.confirmarResolucion = false;
    if (this.autorizadoLectura && this.actual) { this.cargarVersiones(); this.cargarRevisiones(); }
    else if (this.autorizadoLectura && cambioSesion) this.actualizar();
  }
  ngOnDestroy() {
    if (this.intentoEnVuelo) this.intentoEnVuelo.incierto = true;
    this.destruido = true; this.generacion++; this.subs.unsubscribe(); this.cambiosFormulario.unsubscribe();
  }
  @HostListener('window:beforeunload', ['$event']) protegerBorrador(event: BeforeUnloadEvent) {
    if (this.form.dirty || this.intento) { event.preventDefault(); event.returnValue = ''; }
  }
  descartarResolucion(): boolean {
    if (this.enviando || this.intento) return false;
    if (this.form.dirty && !window.confirm('¿Descartar la resolución sin enviar de esta actividad?')) return false;
    this.form.reset(); this.confirmarResolucion = false; return true;
  }
  private vigencia() {
    const firma = this.firma(); const g = this.generacion;
    return () => !this.destruido && this.autorizadoLectura && firma === this.firma() && g === this.generacion;
  }
  cargarVersiones() {
    if (!this.autorizadoLectura || !this.actual || this.enviando) return;
    const valido = this.vigencia(); const n = ++this.revisionVersiones; const offset = this.offsetVersiones;
    this.consultaVersiones?.unsubscribe(); this.cargandoVersiones = true; this.errorVersiones = '';
    this.consultaVersiones = this.api.versiones(this.idPractica, this.actual.actividad.id_actividad, offset).subscribe({
      next: page => {
        if (!valido() || n !== this.revisionVersiones) return;
        this.cargandoVersiones = false;
        if (page.offset !== offset || page.items.some(v => !entregaCoherente(v, this.actual!.actividad.id_actividad)
          || (v.revision && (!mismaEntrega(v.revision, v) || !revisionCoherente(v.revision))))) {
          this.errorVersiones = 'No se pudo confirmar la identidad de las versiones.'; return;
        }
        this.versiones = page;
      },
      error: (e: HttpErrorResponse) => { if (valido() && n === this.revisionVersiones) { this.cargandoVersiones = false; this.errorVersiones = this.error(e); } }
    }); this.subs.add(this.consultaVersiones);
  }
  cargarRevisiones() {
    if (!this.autorizadoLectura || !this.actual || this.enviando) return;
    const valido = this.vigencia(); const n = ++this.revisionRevisiones; const offset = this.offsetRevisiones;
    this.consultaRevisiones?.unsubscribe(); this.cargandoRevisiones = true; this.errorRevisiones = '';
    this.consultaRevisiones = this.api.revisiones(this.idPractica, this.actual.actividad.id_actividad, offset).subscribe({
      next: page => {
        if (!valido() || n !== this.revisionRevisiones) return;
        this.cargandoRevisiones = false;
        if (page.offset !== offset || page.items.some(r => r.id_actividad !== this.actual!.actividad.id_actividad || !revisionCoherente(r))) {
          this.errorRevisiones = 'No se pudo confirmar la identidad de las revisiones.'; return;
        }
        this.revisiones = page;
      },
      error: (e: HttpErrorResponse) => { if (valido() && n === this.revisionRevisiones) { this.cargandoRevisiones = false; this.errorRevisiones = this.error(e); } }
    }); this.subs.add(this.consultaRevisiones);
  }
  paginar(tipo: 'versiones' | 'revisiones', delta: number) {
    if (this.enviando) return;
    if (tipo === 'versiones') {
      if (this.cargandoVersiones || (delta > 0 && !this.versiones?.hay_mas)) return;
      this.offsetVersiones = Math.max(0, this.offsetVersiones + delta * 20); this.versiones = null; this.cargarVersiones();
    } else {
      if (this.cargandoRevisiones || (delta > 0 && !this.revisiones?.hay_mas)) return;
      this.offsetRevisiones = Math.max(0, this.offsetRevisiones + delta * 20); this.revisiones = null; this.cargarRevisiones();
    }
  }
  seleccionar(version: number) {
    if (this.enviando || this.intento || !this.coherente) return;
    if (version !== this.vigente?.version && !this.versiones?.items.some(v => v.version === version)) return;
    if (!this.descartarResolucion()) return;
    this.consultaArchivo?.unsubscribe(); this.revisionArchivo++; this.descargando = false; this.errorArchivo = '';
    this.versionSeleccionada = version; this.form.reset(); this.confirmarResolucion = false;
  }
  descargar() {
    const version = this.seleccionada;
    if (!this.coherente || !version || this.descargando || !this.actual) return;
    const valido = this.vigencia(); const n = ++this.revisionArchivo;
    this.descargando = true; this.errorArchivo = '';
    this.consultaArchivo = this.api.descargar(this.idPractica, this.actual.actividad.id_actividad, version).subscribe({
      next: archivo => {
        if (!valido() || n !== this.revisionArchivo) return;
        const url = URL.createObjectURL(archivo.blob); const link = document.createElement('a');
        link.href = url; link.download = archivo.nombre;
        try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
        this.descargando = false;
      },
      error: (e: HttpErrorResponse) => { if (valido() && n === this.revisionArchivo) { this.descargando = false; this.errorArchivo = this.error(e); } }
    }); this.subs.add(this.consultaArchivo);
  }
  iniciar() {
    if (!this.puedeIniciar || !this.vigente) return;
    const { id_entrega, id_documento, version } = this.vigente;
    this.preparar({ operacion: 'INICIAR', datos: { id_entrega, id_documento, version } });
  }
  revisarResolucion() {
    if (!this.puedeResolver) return;
    this.form.markAllAsTouched();
    if (this.form.invalid) { this.enfocar('textarea'); return; }
    this.confirmarResolucion = true; this.enfocar('[data-confirmar-resolucion]');
  }
  resolver() {
    if (!this.puedeResolver || !this.confirmarResolucion || this.form.invalid || !this.actual?.revision_activa) return;
    const resultado = this.form.controls.resultado.value;
    if (!resultado) return;
    this.preparar({ operacion: 'RESOLVER', revision: this.actual.revision_activa.id_revision,
      datos: { resultado, observaciones: this.form.controls.observaciones.value.trim() || null } });
  }
  private preparar(operacion: OperacionRevision) {
    if (!this.vigente || !this.actual) return;
    const { id_entrega, id_documento, version } = this.vigente;
    const intento = this.api.prepararRevision(this.auth.contexto()!.usuario.id_usuario, this.idPractica,
      this.actual.actividad.id_actividad, { id_entrega, id_documento, version }, operacion);
    if (intento) this.enviar(intento);
  }
  private intentoVigente(intento: IntentoRevision) {
    return this.identidad === this.firma() && intento.actor === this.auth.contexto()?.usuario.id_usuario
      && intento.practica === this.idPractica && intento.actividad === this.actual?.actividad.id_actividad && this.docente;
  }
  private enviar(intento: IntentoRevision) {
    if (!this.intentoVigente(intento) || this.enviando) return;
    const valido = this.vigencia(); this.enviando = true; this.intentoEnVuelo = intento; this.errorOperacion = ''; this.mensaje = '';
    this.subs.add(this.api.ejecutarRevision(intento).subscribe({
      next: result => { if (valido()) this.confirmar(result, intento); },
      error: (e: HttpErrorResponse) => {
        if (!valido()) return;
        this.enviando = false; this.intentoEnVuelo = null;
        if ([400, 401, 403, 404, 409, 422].includes(e.status) && !intento.incierto) {
          this.api.terminarRevision(intento); this.errorOperacion = this.error(e);
          if (e.status === 409) this.errorDetalle = 'Actualiza la actividad antes de revisar otra versión o resolver.';
        } else {
          intento.incierto = true;
          if ([401, 403, 404].includes(e.status)) this.error(e);
          this.errorOperacion = 'Resultado incierto. Se conserva el intento original; no se enviará otra resolución ni se inferirá éxito del historial.';
        }
        this.enfocar('[data-error-revision]');
      }
    }));
  }
  repetir() { const intento = this.intento; if (intento) this.enviar(intento); }
  private confirmar(result: RevisionAcademica, intento: IntentoRevision) {
    this.intentoEnVuelo = null;
    const op = intento.operacion;
    if (!revisionCoherente(result) || !mismaEntrega(result, { ...intento.entrega, id_actividad: intento.actividad })
      || result.id_docente !== intento.actor
      || result.id_revision !== (op.operacion === 'INICIAR' ? intento.clave : op.revision)
      || (op.operacion === 'RESOLVER' && (result.estado !== 'RESUELTA' || result.resultado !== op.datos.resultado || result.observaciones !== op.datos.observaciones))) {
      intento.incierto = true; this.enviando = false; this.errorOperacion = 'No se pudo confirmar la identidad y el resultado de la revisión. Se conserva el bloqueo.'; return;
    }
    this.requiereActualizar.emit();
    this.api.terminarRevision(intento); this.enviando = false; this.form.reset(); this.confirmarResolucion = false;
    this.mensaje = 'Operación de revisión confirmada. Esta aprobación corresponde solo a la actividad de seguimiento.';
    this.actualizar(); this.enfocar('[data-resultado-revision]');
  }
  actualizar() {
    if (!this.autorizadoLectura || !this.detalle || this.enviando || this.identidad !== this.firma()) return;
    const valido = this.vigencia(); const n = ++this.revisionDetalle; const actividad = this.detalle.actividad.id_actividad;
    this.consultaDetalle?.unsubscribe(); this.cargandoDetalle = true; this.errorDetalle = '';
    this.consultaDetalle = this.api.consultar(this.idPractica, actividad).subscribe({
      next: detalle => {
        if (!valido() || n !== this.revisionDetalle) return;
        this.cargandoDetalle = false;
        if (detalle.actividad.id_actividad !== actividad || !detalleRevisionCoherente(detalle, this.idPractica)
          || (this.estudiante && (detalle.actividad.id_estudiante !== this.auth.contexto()?.perfil?.id_estudiante || detalle.actividad.estado === 'BORRADOR'))) {
          this.errorDetalle = 'El documento y la revisión no corresponden a la misma versión confirmada.'; return;
        }
        this.cambiarDocumento(detalle);
        this.denegado = false; this.actual = detalle; this.versionSeleccionada = detalle.entrega_vigente?.version ?? null;
        const intento = this.intento;
        // Solo INICIAR tiene un identificador público igual a la clave de idempotencia.
        const revision = detalle.revision_activa ?? detalle.resultado_vigente;
        if (intento?.operacion.operacion === 'INICIAR' && revision?.id_revision === intento.clave) this.confirmarDesdeLectura(revision, intento);
        this.actualizado.emit(detalle); this.cargarVersiones(); this.cargarRevisiones();
      },
      error: (e: HttpErrorResponse) => { if (valido() && n === this.revisionDetalle) { this.cargandoDetalle = false; this.errorDetalle = this.error(e); } }
    }); this.subs.add(this.consultaDetalle);
  }
  private confirmarDesdeLectura(revision: RevisionAcademica, intento: IntentoRevision) {
    if (mismaEntrega(revision, { ...intento.entrega, id_actividad: intento.actividad }) && revision.id_docente === intento.actor && revisionCoherente(revision)) {
      this.api.terminarRevision(intento); this.mensaje = 'Inicio de revisión confirmado mediante su identificador exacto.'; this.errorOperacion = '';
    }
  }
  etiqueta(r: RevisionAcademica) {
    return r.estado === 'INTERRUMPIDA' ? 'Revisión interrumpida' : r.estado === 'EN_CURSO' ? 'En revisión'
      : r.resultado === 'APROBADO' ? 'Aprobada' : 'Con observaciones';
  }
  private error(e: HttpErrorResponse) {
    if ([401, 403, 404].includes(e.status)) {
      if (this.intentoEnVuelo) this.intentoEnVuelo.incierto = true;
      this.intentoEnVuelo = null;
      this.generacion++; this.subs.unsubscribe(); this.subs = new Subscription();
      this.enviando = false; this.descargando = false; this.cargandoDetalle = false;
      this.cargandoVersiones = false; this.cargandoRevisiones = false;
      this.denegado = true; this.actual = null; this.versiones = null; this.revisiones = null;
      this.accesoDenegado.emit();
      return 'No se pudo confirmar el acceso. La sesión, la práctica o la asignación pueden haber cambiado.';
    }
    if (e.status === 409) {
      this.errorDetalle = 'Cambió el documento o la revisión. Actualiza el detalle antes de continuar.';
      this.requiereActualizar.emit();
    }
    return e.status === 409 ? 'Conflicto (409): cambió la versión o el estado de la revisión. No se repetirá automáticamente.'
      : e.status === 400 || e.status === 422 ? 'Revisa el resultado y las observaciones. Los datos no fueron aceptados.'
      : 'No fue posible completar la consulta (servicio o documento no disponible). Puedes reintentar.';
  }
  private enfocar(selector: string) {
    const valido = this.vigencia();
    setTimeout(() => { if (valido()) this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(); });
  }
}
