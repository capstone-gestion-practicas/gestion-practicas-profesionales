import { contextoAvisoEai } from './eai-aviso-contexto';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, Injector, Input, OnChanges, OnDestroy, effect, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { AuthStore } from '../../core/store/auth.store';
import { muestraEspacioGestor } from '../../core/navigation/espacio-gestor';
import { formatearFechaHoraChile } from '../../core/utils/fechas';
import { ActividadDetalle, EstadoActividad, Pagina, ResumenActividad } from './eai.models';
import { detalleRevisionCoherente } from './eai-revision-identidad';
import { EaiRevision } from './eai-revision';
import { EaiService } from './eai.service';

@Component({
  selector: 'app-eai-consulta-gestor', standalone: true, imports: [EaiRevision],
  templateUrl: './eai-consulta-gestor.html', styleUrl: './eai-consulta-gestor.scss'
})
export class EaiConsultaGestor implements OnChanges, OnDestroy {
  @Input({ required: true }) idPractica!: number;
  @Input({ required: true }) estadoPractica!: string;
  private readonly auth = inject(AuthStore);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private subs = new Subscription();
  private consultaLista?: Subscription;
  private consultaDetalle?: Subscription;
  private generacion = 0;
  private revisionLista = 0;
  private revisionDetalle = 0;
  private firmaActual = '';
  private destruido = false;
  consultado = false;
  pagina: Pagina<ResumenActividad> | null = null;
  detalle: ActividadDetalle | null = null;
  seleccion: number | null = null;
  filtro: EstadoActividad | '' = '';
  offset = 0;
  cargando = false;
  cargandoDetalle = false;
  errorLista = '';
  errorDetalle = '';
  readonly fecha = formatearFechaHoraChile;

  readonly avisoContextual = contextoAvisoEai();
  private avisoAplicado = '';
  private contextoInicializado = false;
  abrirAvisoContextual(forzar = false): void {
    const ref = this.avisoContextual();
    if (!this.contextoInicializado || !ref || !this.autorizado || !Number.isSafeInteger(this.idPractica)) return;
    const firma = `${this.auth.contexto()?.usuario.id_usuario}:${this.idPractica}:${ref.actividad}:${ref.evento}`;
    if (!forzar && firma === this.avisoAplicado) return;

    this.consultado = true;
    const lecturaAnterior = this.revisionDetalle;
    this.seleccionar(ref.actividad);
    if (this.revisionDetalle !== lecturaAnterior) this.avisoAplicado = firma;
  }
  constructor() {
    effect(() => { this.avisoContextual(); this.auth.contexto(); this.abrirAvisoContextual(); });
    effect(() => { const firma = this.firma(); if (this.firmaActual && firma !== this.firmaActual) this.reiniciar(); });
  }
  private api() { return this.injector.get(EaiService); }
  private firma() { const c = this.auth.contexto(); return JSON.stringify([c?.usuario?.id_usuario, c?.roles, this.idPractica, sessionStorage.getItem('practicalink-workspace')]); }
  get autorizado() {
    const c = this.auth.contexto(); const actor = c?.usuario?.id_usuario;
    return !!actor && Number.isSafeInteger(actor) && actor > 0 && muestraEspacioGestor(c) && Number.isSafeInteger(this.idPractica) && this.idPractica > 0;
  }
  ngOnChanges() { this.contextoInicializado = true; if (this.firmaActual !== this.firma()) this.reiniciar(); }
  private reiniciar() {
    this.avisoAplicado = '';
    this.generacion++; this.subs.unsubscribe(); this.subs = new Subscription(); this.firmaActual = this.firma();
    this.pagina = null; this.detalle = null; this.seleccion = null; this.offset = 0; this.filtro = '';
    this.consultado = false; this.cargando = false; this.cargandoDetalle = false; this.errorLista = ''; this.errorDetalle = '';
    this.abrirAvisoContextual();
  }
  ngOnDestroy() { this.destruido = true; this.generacion++; this.subs.unsubscribe(); }
  private vigencia() { const firma = this.firma(); const g = this.generacion; return () => !this.destruido && this.autorizado && firma === this.firma() && g === this.generacion; }
  cargar() {
    if (!this.autorizado || this.destruido) return;
    const valido = this.vigencia(); const n = ++this.revisionLista; const offset = this.offset; const filtro = this.filtro;
    this.consultaLista?.unsubscribe(); this.cargando = true; this.errorLista = ''; this.consultado = true;
    this.consultaLista = this.api().listar(this.idPractica, offset, filtro).subscribe({
      next: pagina => {
        if (!valido() || n !== this.revisionLista) return;
        this.cargando = false;
        if (pagina.offset !== offset || pagina.items.some(a => a.id_practica !== this.idPractica || (filtro && a.estado !== filtro))) {
          this.errorLista = 'No se pudo confirmar el alcance de las actividades recibidas.'; this.pagina = null; return;
        }
        this.pagina = pagina;
      },
      error: (e: HttpErrorResponse) => { if (valido() && n === this.revisionLista) { this.cargando = false; this.errorLista = this.error(e); } }
    }); this.subs.add(this.consultaLista);
  }
  filtrar(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    if (!['', 'BORRADOR', 'PUBLICADA', 'CANCELADA'].includes(value)) return;
    this.filtro = value as EstadoActividad | ''; this.offset = 0; this.pagina = null; this.cargar();
  }
  paginar(delta: number) {
    if (this.cargando || (delta > 0 && !this.pagina?.hay_mas)) return;
    this.offset = Math.max(0, this.offset + delta * 20); this.pagina = null; this.cargar();
  }
  seleccionar(id: number) { if (!this.autorizado) return; this.seleccion = id; this.detalle = null; this.cargarDetalle(); }
  cargarDetalle() {
    if (!this.autorizado || this.seleccion === null) return;
    const valido = this.vigencia(); const n = ++this.revisionDetalle; const id = this.seleccion;
    this.consultaDetalle?.unsubscribe(); this.cargandoDetalle = true; this.errorDetalle = '';
    this.consultaDetalle = this.api().consultar(this.idPractica, id).subscribe({
      next: detalle => {
        if (!valido() || n !== this.revisionDetalle) return;
        this.cargandoDetalle = false;
        if (detalle.actividad.id_actividad !== id || !detalleRevisionCoherente(detalle, this.idPractica)) {
          this.errorDetalle = 'El documento o la revisión no corresponde a esta actividad y práctica.'; this.detalle = null; return;
        }
        this.detalle = detalle;
        setTimeout(() => { if (valido() && n === this.revisionDetalle) this.host.nativeElement.querySelector<HTMLElement>('[data-titulo-consulta]')?.focus(); });
      },
      error: (e: HttpErrorResponse) => { if (valido() && n === this.revisionDetalle) { this.cargandoDetalle = false; this.errorDetalle = this.error(e); } }
    }); this.subs.add(this.consultaDetalle);
  }
  actualizar(detalle: ActividadDetalle) {
    if (!this.autorizado || detalle.actividad.id_actividad !== this.seleccion || !detalleRevisionCoherente(detalle, this.idPractica)) return;
    this.revisionDetalle++; this.consultaDetalle?.unsubscribe(); this.cargandoDetalle = false;
    this.detalle = detalle; this.errorDetalle = ''; this.cargar();
  }
  denegar() { this.invalidarAcceso(); this.errorDetalle = 'No se pudo confirmar el acceso vigente a las entregas de esta práctica.'; }
  obsoleto() { this.errorDetalle = 'La información cambió. Actualiza el detalle antes de continuar.'; }
  estado(estado: EstadoActividad) { return { BORRADOR: 'Borrador', PUBLICADA: 'Publicada', CANCELADA: 'Cancelada' }[estado]; }
  resumen(a: ResumenActividad) {
    return a.resultado_vigente?.resultado === 'APROBADO' ? 'Seguimiento aprobado'
      : a.resultado_vigente?.resultado === 'CON_OBSERVACIONES' ? 'Con observaciones' : a.revision_activa ? 'En revisión'
      : a.entrega_vigente ? 'Entrega confirmada · pendiente de revisión' : 'Sin entrega';
  }
  private invalidarAcceso() {
    this.generacion++; this.subs.unsubscribe(); this.subs = new Subscription();
    this.pagina = null; this.detalle = null; this.cargando = false; this.cargandoDetalle = false;
  }
  private error(e: HttpErrorResponse) {
    if ([401, 403, 404].includes(e.status)) { this.invalidarAcceso(); return 'No se pudo confirmar el acceso. La práctica o sus asignaciones pueden haber cambiado.'; }
    return e.status === 409 ? 'La información cambió (409). Reintenta la consulta.' : 'No fue posible consultar las entregas académicas. Puedes reintentar la lectura.';
  }
}
