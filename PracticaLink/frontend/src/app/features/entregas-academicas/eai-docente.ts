import { contextoAvisoEai } from './eai-aviso-contexto';
import { Component, ElementRef, HostListener, Injector, Input, OnChanges, OnDestroy, ViewChild, effect, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Subscription } from 'rxjs';
import { AuthStore } from '../../core/store/auth.store';
import { formatearFechaHoraChile } from '../../core/utils/fechas';
import { Actividad, ActividadDetalle, EstadoActividad, Gestion, IntentoGestion, Pagina, ResumenActividad } from './eai.models';
import { fechaLocalSantiago, instantesSantiago, offsetSantiago } from './eai-fechas';
import { EaiService } from './eai.service';
import { EaiRevision } from './eai-revision';

type Modo = 'CREAR' | 'CONFIGURAR' | 'PUBLICAR' | 'PRORROGAR' | 'CANCELAR';
const texto = (max: number) => [Validators.required, Validators.maxLength(max), Validators.pattern(/^(?![\s\S]*\x00)[\s\S]*\S[\s\S]*$/)];

@Component({
  selector: 'app-eai-docente', standalone: true, imports: [ReactiveFormsModule, EaiRevision],
  templateUrl: './eai-docente.html', styleUrl: './eai-docente.scss'
})
export class EaiDocente implements OnChanges, OnDestroy {
  @Input({ required: true }) idPractica!: number;
  @Input({ required: true }) estadoPractica!: string;
  @ViewChild(EaiRevision) private revisionPanel?: EaiRevision;
  private readonly auth = inject(AuthStore);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private subscriptions = new Subscription();
  private generacion = 0;
  private lecturaLista = 0;
  private lecturaDetalle = 0;
  private filtroPagina: EstadoActividad | '' = '';
  private consultaLista?: Subscription;
  private consultaDetalle?: Subscription;
  private identidad = this.firma();
  private destruido = false;
  pagina: Pagina<ResumenActividad> | null = null;
  detalle: ActividadDetalle | null = null;
  seleccion: number | null = null;
  filtro: EstadoActividad | '' = '';
  offset = 0;
  cargando = false;
  cargandoDetalle = false;
  guardando = false;
  denegado = false;
  errorLista = '';
  errorDetalle = '';
  errorOperacion = '';
  mensaje = '';
  modo: Modo | null = null;
  intento: IntentoGestion | null = null;
  permiteRepetir = false;
  readonly fecha = formatearFechaHoraChile;
  readonly offsetFecha = offsetSantiago;
  readonly form = new FormGroup({
    titulo: new FormControl('', { nonNullable: true }),
    instrucciones: new FormControl('', { nonNullable: true }),
    apertura: new FormControl('', { nonNullable: true }),
    aperturaInstante: new FormControl('', { nonNullable: true }),
    plazo: new FormControl('', { nonNullable: true }),
    plazoInstante: new FormControl('', { nonNullable: true }),
    motivo: new FormControl('', { nonNullable: true })
  });

  readonly avisoContextual = contextoAvisoEai();
  private avisoAplicado = '';
  private contextoInicializado = false;
  abrirAvisoContextual(forzar = false): void {
    const ref = this.avisoContextual();
    if (!this.contextoInicializado || !ref || !this.auth.contexto()?.roles.includes('DOCENTE') || !Number.isSafeInteger(this.idPractica)) return;
    const firma = `${this.auth.contexto()?.usuario.id_usuario}:${this.idPractica}:${ref.actividad}:${ref.evento}`;
    if (!forzar && firma === this.avisoAplicado) return;
    if (this.bloqueado) return;

    const lecturaAnterior = this.lecturaDetalle;
    this.seleccionar(ref.actividad);
    if (this.lecturaDetalle !== lecturaAnterior) this.avisoAplicado = firma;
  }
  constructor() {
    effect(() => { this.avisoContextual(); this.auth.contexto(); this.abrirAvisoContextual(); });
    effect(() => {
      const firma = this.firma();
      if (firma !== this.identidad) { this.identidad = firma; this.ngOnChanges(); }
    });
  }
  private firma() {
    const contexto = this.auth.contexto();
    return `${contexto?.usuario.id_usuario}:${contexto?.roles.join(',')}`;
  }
  get docente() { return this.auth.contexto()?.roles.includes('DOCENTE') ?? false; }
  get puedeGestionar() { return this.docente && this.identidad === this.firma() && this.estadoPractica === 'EN_CURSO' && !this.denegado; }
  get revisionPendiente() {
    const actor = this.auth.contexto()?.usuario.id_usuario;
    return this.docente && actor && this.idPractica ? this.api().pendienteRevision(actor, this.idPractica) : null;
  }
  get bloqueado() {
    const actor = this.auth.contexto()?.usuario.id_usuario;
    return this.guardando || this.intento !== null || !!this.revisionPendiente
      || (!!actor && this.docente && !!this.api().archivoPendiente(actor, this.idPractica));
  }
  get paginaVisible() { return this.pagina?.offset === this.offset && this.filtroPagina === this.filtro ? this.pagina : null; }
  get editable() {
    return this.puedeGestionar && !!this.detalle && !this.cargandoDetalle && !this.errorDetalle
      && this.detalle.actividad.estado !== 'CANCELADA'
      && this.detalle.resultado_vigente?.resultado !== 'APROBADO';
  }
  private api() { return this.injector.get(EaiService); }
  private vigencia() {
    const g = this.generacion; const identidad = this.firma();
    return () => !this.destruido && g === this.generacion && identidad === this.firma() && this.docente;
  }

  ngOnChanges(): void {
    this.contextoInicializado = true; this.avisoAplicado = '';
    if (this.guardando && this.intento) this.intento.incierto = true;
    this.generacion++;
    this.subscriptions.unsubscribe(); this.subscriptions = new Subscription();
    this.pagina = null; this.detalle = null; this.seleccion = null; this.offset = 0; this.filtro = '';
    this.cargando = false; this.cargandoDetalle = false; this.guardando = false; this.denegado = false;
    this.errorLista = ''; this.errorDetalle = ''; this.errorOperacion = ''; this.mensaje = '';
    this.modo = null; this.form.reset(); this.intento = null; this.permiteRepetir = false;
    if (this.docente && Number.isSafeInteger(this.idPractica) && this.idPractica > 0) {
      this.intento = this.api().pendiente(this.auth.contexto()!.usuario.id_usuario, this.idPractica);
      if (this.intento) this.errorOperacion = 'Hay una operación sin confirmar. Recupera su resultado antes de realizar otra.';
      this.cargar();
      const revision = this.revisionPendiente;
      if (revision) { this.seleccion = revision.actividad; this.cargarDetalle(); }
      this.abrirAvisoContextual();
    }
  }
  ngOnDestroy(): void {
    if (this.guardando && this.intento) this.intento.incierto = true;
    this.destruido = true; this.generacion++; this.subscriptions.unsubscribe();
  }
  @HostListener('window:beforeunload', ['$event']) protegerSalida(event: BeforeUnloadEvent) {
    if (this.bloqueado || this.form.dirty) { event.preventDefault(); event.returnValue = ''; }
  }

  cargar(): void {
    if (!this.docente || this.guardando || this.destruido) return;
    const vigente = this.vigencia(); const lectura = ++this.lecturaLista;
    this.consultaLista?.unsubscribe(); this.cargando = true; this.errorLista = '';
    this.consultaLista = this.api().listar(this.idPractica, this.offset, this.filtro).subscribe({
      next: pagina => {
        if (!vigente() || lectura !== this.lecturaLista) return;
        this.pagina = pagina; this.filtroPagina = this.filtro; this.cargando = false;
      },
      error: (e: HttpErrorResponse) => {
        if (!vigente() || lectura !== this.lecturaLista) return;
        this.errorLista = this.errorLectura(e); this.cargando = false;
      }
    });
    this.subscriptions.add(this.consultaLista);
  }
  filtrar(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    if (!['', 'BORRADOR', 'PUBLICADA', 'CANCELADA'].includes(value) || this.bloqueado) return;
    this.filtro = value as EstadoActividad | ''; this.offset = 0; this.cargar();
  }
  paginar(delta: number) {
    if (this.cargando || this.bloqueado || (delta > 0 && !this.pagina?.hay_mas)) return;
    this.offset = Math.max(0, this.offset + delta * 20); this.cargar();
  }
  seleccionar(id: number) {
    if (this.bloqueado || !this.descartar()) return;
    this.seleccion = id; this.modo = null; this.form.reset(); this.detalle = null;
    this.cargarDetalle();
  }
  cargarDetalle(): void {
    if (this.seleccion === null || this.guardando || !this.docente) return;
    const vigente = this.vigencia(); const lectura = ++this.lecturaDetalle;
    const id = this.seleccion;
    this.consultaDetalle?.unsubscribe(); this.cargandoDetalle = true; this.errorDetalle = '';
    this.consultaDetalle = this.api().consultar(this.idPractica, id).subscribe({
      next: detalle => {
        if (!vigente() || lectura !== this.lecturaDetalle) return;
        if (detalle.actividad.id_practica !== this.idPractica || detalle.actividad.id_actividad !== id) {
          this.errorDetalle = 'No se pudo confirmar la relación de la actividad con esta práctica.';
          this.detalle = null;
        } else {
          this.detalle = detalle;
          this.enfocar('[data-detalle-titulo]');
        }
        this.cargandoDetalle = false;
      },
      error: (e: HttpErrorResponse) => {
        if (!vigente() || lectura !== this.lecturaDetalle) return;
        this.errorDetalle = this.errorLectura(e); this.cargandoDetalle = false;
      }
    });
    this.subscriptions.add(this.consultaDetalle);
  }
  resumen(item: ResumenActividad | ActividadDetalle): string {
    if (item.resultado_vigente?.resultado === 'APROBADO') return 'Aprobada · cerrada';
    if (item.resultado_vigente?.resultado === 'CON_OBSERVACIONES') return 'Con observaciones';
    if (item.revision_activa) return 'Revisión en curso';
    return item.entrega_vigente ? 'Entrega pendiente de revisión' : 'Sin entrega';
  }
  actualizarRevision(detalle: ActividadDetalle): void {
    if (!this.docente || detalle.actividad.id_practica !== this.idPractica || detalle.actividad.id_actividad !== this.seleccion) return;
    this.errorDetalle = ''; this.detalle = detalle; this.cargar();
  }
  marcarRevisionObsoleta() { this.errorDetalle = 'La revisión cambió. Actualiza el detalle antes de gestionar la actividad.'; }
  denegarRevision() { this.retirarAcceso(); this.errorDetalle = 'No se pudo confirmar el acceso a la actividad. Reintenta la consulta del detalle.'; }
  estado(estado: EstadoActividad) {
    return { BORRADOR: 'Borrador', PUBLICADA: 'Publicada', CANCELADA: 'Cancelada' }[estado];
  }
  abrir(modo: Modo): void {
    if (this.bloqueado || !this.puedeGestionar || (modo !== 'CREAR' && !this.editable) || !this.descartar()) return;
    const actividad = this.detalle?.actividad;
    if ((modo === 'CONFIGURAR' || modo === 'PUBLICAR') && actividad?.estado !== 'BORRADOR') return;
    if (modo === 'PRORROGAR' && actividad?.estado !== 'PUBLICADA') return;
    this.modo = modo; this.errorOperacion = ''; this.mensaje = '';
    this.form.reset();
    for (const control of Object.values(this.form.controls)) control.clearValidators();
    if (modo === 'CREAR' || modo === 'CONFIGURAR') {
      this.form.controls.titulo.setValidators(texto(150));
      this.form.controls.instrucciones.setValidators(texto(2000));
      this.form.controls.apertura.setValidators(Validators.required);
    }
    if (modo === 'CREAR' || modo === 'CONFIGURAR' || modo === 'PRORROGAR') this.form.controls.plazo.setValidators(Validators.required);
    if (modo === 'CANCELAR' || modo === 'PRORROGAR') this.form.controls.motivo.setValidators(texto(2000));
    if (actividad && modo !== 'CREAR') {
      this.form.patchValue({ titulo: actividad.titulo, instrucciones: actividad.instrucciones,
        apertura: fechaLocalSantiago(actividad.apertura), aperturaInstante: new Date(actividad.apertura).toISOString(),
        plazo: fechaLocalSantiago(actividad.plazo), plazoInstante: new Date(actividad.plazo).toISOString() });
    }
    for (const control of Object.values(this.form.controls)) control.updateValueAndValidity();
    this.enfocar('form h3');
  }
  cerrarFormulario() {
    if (!this.bloqueado && this.descartar()) { this.modo = null; this.form.reset(); this.enfocar('[data-gestion]'); }
  }
  private descartar() {
    return (!this.form.dirty || window.confirm('¿Descartar los cambios sin guardar de esta actividad?'))
      && (this.revisionPanel?.descartarResolucion() ?? true);
  }
  candidatos(campo: 'apertura' | 'plazo') { return instantesSantiago(this.form.controls[campo].value); }
  instante(campo: 'apertura' | 'plazo'): string | null {
    const opciones = this.candidatos(campo);
    if (opciones.length === 1) return opciones[0];
    const elegido = this.form.controls[campo === 'apertura' ? 'aperturaInstante' : 'plazoInstante'].value;
    return opciones.includes(elegido) ? elegido : null;
  }
  guardar(): void {
    if (this.bloqueado || !this.modo || !this.puedeGestionar || (this.modo !== 'CREAR' && !this.editable)) return;
    this.form.markAllAsTouched(); this.errorOperacion = '';
    if (this.form.invalid) { this.enfocar('input.ng-invalid,textarea.ng-invalid'); return; }
    const v = this.form.getRawValue(); const a = this.detalle?.actividad;
    const apertura = this.instante('apertura'); const plazo = this.instante('plazo');
    const configurando = this.modo === 'CREAR' || this.modo === 'CONFIGURAR';
    if ((configurando && (!apertura || !plazo || apertura >= plazo))
      || (this.modo === 'PRORROGAR' && (!plazo || !a || Date.parse(plazo) <= Date.parse(a.plazo) || Date.parse(plazo) <= Date.now()))
      || (this.modo === 'PUBLICAR' && a && Date.parse(a.plazo) <= Date.now())) {
      this.errorOperacion = 'Revisa apertura y plazo en America/Santiago. El plazo debe ser posterior a la apertura y, al publicar o prorrogar, estar vigente. Una hora ambigua requiere elegir su offset.';
      this.enfocar('[data-error-operacion]'); return;
    }
    let gestion: Gestion;
    const datos = { titulo: v.titulo.trim(), instrucciones: v.instrucciones.trim(), apertura: apertura!, plazo: plazo! };
    if (this.modo === 'CREAR') gestion = { operacion: 'CREAR', id: null, datos };
    else {
      if (!a) return;
      const revision_esperada = a.revision_config;
      if (this.modo === 'CONFIGURAR') gestion = { operacion: 'CONFIGURAR', id: a.id_actividad, datos: { ...datos, revision_esperada } };
      else if (this.modo === 'PRORROGAR') gestion = { operacion: 'PRORROGAR', id: a.id_actividad, datos: { revision_esperada, plazo: plazo!, motivo: v.motivo.trim() } };
      else if (this.modo === 'CANCELAR') gestion = { operacion: 'CANCELAR', id: a.id_actividad, datos: { revision_esperada, motivo: v.motivo.trim() } };
      else gestion = { operacion: 'PUBLICAR', id: a.id_actividad, datos: { revision_esperada } };
    }
    this.intento = this.api().preparar(this.auth.contexto()!.usuario.id_usuario, this.idPractica, gestion);
    if (this.intento) this.enviar();
  }
  private enviar() {
    if (!this.intento || this.guardando || !this.docente || !this.intentoVigente()) return;
    const intento = this.intento; const vigente = this.vigencia();
    this.guardando = true; this.errorOperacion = ''; this.permiteRepetir = false;
    this.subscriptions.add(this.api().ejecutar(intento).subscribe({
      next: actividad => { if (vigente()) this.confirmar(actividad, intento); },
      error: (e: HttpErrorResponse) => {
        if (!vigente()) return;
        this.guardando = false;
        if ([400, 401, 403, 404, 409, 422].includes(e.status) && !intento.incierto) {
          this.api().terminar(intento); this.intento = null;
          if (e.status === 403 || e.status === 404 || e.status === 401) this.retirarAcceso();
          if (e.status === 409) this.errorDetalle = 'La actividad cambió. Actualiza su detalle antes de intentar otra operación.';
          this.errorOperacion = e.status === 409 ? 'Conflicto de versión o estado (409). No se repetirá la operación automáticamente.'
            : e.status === 400 || e.status === 422 ? 'Los datos no fueron aceptados. Revisa los campos y las fechas.'
            : 'No tienes acceso vigente a esta operación. Actualiza la página o revisa tu sesión.';
        } else {
          intento.incierto = true;
          if ([401, 403, 404].includes(e.status)) this.retirarAcceso();
          this.errorOperacion = 'No se conoce el resultado de la operación original. Se mantiene el bloqueo aunque falle el reintento. Recupera el resultado antes de continuar.';
        }
        this.enfocar('[data-error-operacion]');
      }
    }));
  }
  recuperar(): void {
    if (!this.intento || this.guardando || !this.docente || !this.intentoVigente()) return;
    if (this.intento.gestion.id === null) {
      this.permiteRepetir = true;
      this.errorOperacion = 'La creación no tiene un identificador confirmado. Puedes recuperar mediante el mismo envío y clave; no se creará un intento nuevo.';
      return;
    }
    const intento = this.intento; const vigente = this.vigencia();
    this.guardando = true; this.permiteRepetir = false;
    this.subscriptions.add(this.api().recuperar(intento).subscribe({
      next: result => {
        if (!vigente()) return;
        if (result.operacion !== intento.gestion.operacion || result.id_actividad !== intento.gestion.id
          || result.revision_config !== result.resultado.revision_config) {
          this.guardando = false; this.errorOperacion = 'No se pudo confirmar la identidad del resultado. Se mantiene el bloqueo.'; return;
        }
        this.confirmar(result.resultado, intento);
      },
      error: (e: HttpErrorResponse) => {
        if (!vigente()) return;
        this.guardando = false;
        this.permiteRepetir = e.status === 404;
        this.errorOperacion = e.status === 404 ? 'La consulta no encontró este resultado. Puedes reintentar exclusivamente el mismo envío y clave.'
          : 'No fue posible recuperar el resultado. Se mantiene el intento pendiente, sin repetir la escritura.';
      }
    }));
  }
  repetir(): void { if (this.permiteRepetir && !this.guardando) this.enviar(); }
  private intentoVigente() {
    return this.intento?.actor === this.auth.contexto()?.usuario.id_usuario && this.intento?.practica === this.idPractica
      && this.identidad === this.firma();
  }
  private confirmar(actividad: Actividad, intento: IntentoGestion) {
    const g = intento.gestion;
    const version = g.operacion === 'CREAR' ? 1 : g.datos.revision_esperada + 1;
    const estado = g.operacion === 'CREAR' ? 'BORRADOR' : g.operacion === 'PUBLICAR' ? 'PUBLICADA'
      : g.operacion === 'CANCELAR' ? 'CANCELADA' : null;
    if (actividad.id_practica !== intento.practica || !Number.isSafeInteger(actividad.id_actividad)
      || actividad.id_actividad <= 0 || (g.id !== null && g.id !== actividad.id_actividad)
      || actividad.revision_config !== version || (estado && actividad.estado !== estado)) {
      intento.incierto = true;
      this.guardando = false; this.errorOperacion = 'La respuesta no permite confirmar la operación. Recupera su resultado.'; return;
    }
    this.api().terminar(intento); this.intento = null; this.guardando = false; this.permiteRepetir = false;
    this.modo = null; this.form.reset(); this.errorOperacion = '';
    this.mensaje = 'Operación confirmada. La programación y su motivo quedan registrados en el historial académico.';
    this.seleccion = actividad.id_actividad; this.detalle = null;
    this.cargar(); this.cargarDetalle(); this.enfocar('[data-resultado]');
  }
  private errorLectura(e: HttpErrorResponse) {
    if ([401, 403, 404].includes(e.status)) {
      this.retirarAcceso();
      return 'No se pudo confirmar el acceso a esta práctica. Puede haber cambiado la asignación o tu sesión.';
    }
    return 'No fue posible consultar las actividades. Reintenta la lectura.';
  }
  private retirarAcceso() {
    this.denegado = true; this.pagina = null; this.detalle = null;
    this.modo = null; this.form.reset();
  }
  private enfocar(selector: string) {
    const vigente = this.vigencia();
    setTimeout(() => { if (vigente()) this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(); });
  }
}
