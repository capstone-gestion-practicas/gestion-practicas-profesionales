import { CommonModule } from '@angular/common';
import { SupervisionAdmin } from '../../features/administrador/supervision-admin';
import { muestraEspacioAdministrador } from '../../core/navigation/espacio-administrador';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { IonButton, IonCard, IonCardContent, IonContent, IonSpinner } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { formatearFechaCalendario, formatearFechaHoraChile } from '../../core/utils/fechas';
import { EstadoBadge, PRESENTACION_ESTADOS_PRACTICA, presentarEstado } from '../../shared/components/estado-badge/estado-badge';

import { PracticaIncidenciasPendientesItem, PracticaResumen } from '../../core/models/practica.models';
import { PracticaService } from '../../core/services/practica.service';
import { AuthStore } from '../../core/store/auth.store';
import { esEspacioGestorDedicado, muestraEspacioGestor } from '../../core/navigation/espacio-gestor';
import { PESTANAS_GESTION_PRACTICAS, PestanasGestor } from '../../features/gestor/pestanas/pestanas-gestor';

type EstadoResumen = 'inactivo' | 'cargando' | 'listo' | 'error';

@Component({
  selector: 'app-practicas-listado',
  standalone: true,
  imports: [CommonModule, SupervisionAdmin, EstadoBadge, FormsModule, IonButton, IonCard, IonCardContent, IonContent, IonSpinner, PestanasGestor],
  templateUrl: './practicas-listado.html',
  styleUrl: './practicas-listado.scss'
})
export class PracticasListado implements OnInit, OnDestroy {
  get espacioAdmin(): boolean { return muestraEspacioAdministrador(this.auth.contexto()); }
  get espacioGestor(): boolean { return muestraEspacioGestor(this.auth.contexto()); }
  readonly pestanas = PESTANAS_GESTION_PRACTICAS;
  rutBusqueda = '';
  estadoBusqueda = '';
  private estadoActivo: string | undefined;
  private readonly route = inject(ActivatedRoute, { optional: true });
  private parametros?: Subscription;
  private claveActual = '';
  readonly opcionesEstado = Object.entries(PRESENTACION_ESTADOS_PRACTICA)
    .map(([valor, presentacion]) => ({ valor, etiqueta: presentacion.etiqueta }));
  readonly formatearFechaCalendario = formatearFechaCalendario;
  private rutActivo: string | undefined;
  private consulta?: Subscription;
  items: PracticaResumen[] = [];
  readonly limit = 50;
  offset = 0;
  hayMas = false;
  cargando = false;
  error = '';
  errorConsulta = false;

  get filtroAplicado(): boolean { return this.rutActivo !== undefined; }
  get filtroEstadoAplicado(): boolean { return this.estadoActivo !== undefined; }
  get etiquetaEstadoAplicado(): string { return presentarEstado(this.estadoActivo).etiqueta; }
  get estadoFueraDeCatalogo(): boolean {
    return !!this.estadoBusqueda && !this.opcionesEstado.some(opcion => opcion.valor === this.estadoBusqueda);
  }

  // HU017: resumen independiente del listado. Se carga completo una vez (páginas de 100)
  // y se cruza por id_practica; no se emparejan páginas porque los criterios difieren.
  readonly limitResumen = 100;
  resumenEstado: EstadoResumen = 'inactivo';
  resumenError = '';
  private resumen = new Map<number, PracticaIncidenciasPendientesItem>();
  private suscripcionResumen?: Subscription;

  get puedeVerResumen(): boolean {
    return (this.auth.contexto()?.roles ?? []).some(rol => rol === 'GESTOR' || rol === 'ADMINISTRADOR');
  }

  reintentar(): void {
    if (this.errorConsulta) this.cargar();
  }

  reintentarResumen(): void {
    if (this.resumenEstado === 'error') this.cargarResumen();
  }

  constructor(private readonly practicas: PracticaService, private readonly router: Router,
              private readonly auth: AuthStore) {}

  ngOnInit(): void {
    if (this.route) {
      this.parametros = this.route.queryParamMap.subscribe(params => {
        const rut = params.get('rut') ?? '';
        const estado = (params.get('estado') ?? '').toUpperCase();
        const valorOffset = params.get('offset') ?? '0';
        const offset = /^\d+$/.test(valorOffset) && Number.isSafeInteger(Number(valorOffset))
          ? Math.floor(Number(valorOffset) / this.limit) * this.limit : 0;
        const clave = JSON.stringify([rut || undefined, estado || undefined, offset]);
        if (clave === this.claveActual) return;
        this.rutBusqueda = rut;
        this.estadoBusqueda = estado;
        this.aplicarFiltros(offset, false);
      });
    } else {
      this.cargar(0);
    }
    this.cargarResumen();
  }

  ngOnDestroy(): void {
    this.parametros?.unsubscribe();
    this.consulta?.unsubscribe();
    this.suscripcionResumen?.unsubscribe();
  }

  cargarResumen(): void {
    this.suscripcionResumen?.unsubscribe();
    if (!this.puedeVerResumen) { this.resumenEstado = 'inactivo'; return; }
    this.resumen = new Map();
    this.resumenError = '';
    this.resumenEstado = 'cargando';
    this.pedirPaginaResumen(0, []);
  }

  pendientesDe(idPractica: number): number { return this.resumen.get(idPractica)?.pendientes ?? 0; }
  enGestionDe(idPractica: number): number { return this.resumen.get(idPractica)?.en_atencion ?? 0; }
  fechaPendienteDe(idPractica: number): string | null {
    return this.resumen.get(idPractica)?.fecha_pendiente_antigua ?? null;
  }

  // Un id fuera del rango seguro de JavaScript no puede cruzarse con precisión.
  identificadorSeguro(idPractica: number): boolean {
    return Number.isSafeInteger(idPractica) && idPractica > 0;
  }

  private pedirPaginaResumen(offset: number, acumulado: PracticaIncidenciasPendientesItem[]): void {
    this.suscripcionResumen = this.practicas.obtenerResumenIncidenciasPendientes(this.limitResumen, offset).subscribe({
      next: pagina => {
        if (!this.paginaResumenValida(pagina, offset)) { this.fallarResumen(0); return; }
        const todos = [...acumulado, ...pagina.items];
        if (pagina.hay_mas) { this.pedirPaginaResumen(offset + this.limitResumen, todos); return; }
        const mapa = new Map(todos.map(item => [item.id_practica, item] as const));
        if (mapa.size !== todos.length) { this.fallarResumen(0); return; }
        this.resumen = mapa;
        this.resumenEstado = 'listo';
      },
      error: (error: HttpErrorResponse) => this.fallarResumen(error.status)
    });
  }

  private paginaResumenValida(pagina: { items: PracticaIncidenciasPendientesItem[]; limit: number;
      offset: number; hay_mas: boolean }, offset: number): boolean {
    if (!pagina || !Array.isArray(pagina.items) || pagina.limit !== this.limitResumen
        || pagina.offset !== offset || pagina.items.length > this.limitResumen
        || (pagina.hay_mas && pagina.items.length !== this.limitResumen)) {
      return false;
    }
    return pagina.items.every(item =>
      Number.isSafeInteger(item.id_practica) && item.id_practica > 0
      && Number.isSafeInteger(item.pendientes) && item.pendientes >= 0
      && Number.isSafeInteger(item.en_atencion) && item.en_atencion >= 0
      && (item.pendientes + item.en_atencion) > 0
      && (item.pendientes > 0
        ? typeof item.fecha_pendiente_antigua === 'string'
          && Number.isFinite(Date.parse(item.fecha_pendiente_antigua))
        : item.fecha_pendiente_antigua === null));
  }

  private fallarResumen(status: number): void {
    this.resumenEstado = 'error';
    this.resumen = new Map();
    this.resumenError = status === 401 || status === 403
      ? 'No tienes autorización para consultar incidencias pendientes.'
      : 'No fue posible cargar las incidencias pendientes. Intenta nuevamente.';
  }

  buscar(): void {
    this.aplicarFiltros(0, true);
  }

  aplicarEstado(): void {
    this.buscar();
  }

  private aplicarFiltros(offset: number, sincronizar: boolean): void {
    const clave = JSON.stringify([this.rutBusqueda.trim() || undefined,
      this.estadoBusqueda.toUpperCase() || undefined, offset]);
    if (this.cargando && clave === this.claveActual) return;
    this.consulta?.unsubscribe();
    this.items = [];
    this.hayMas = false;
    this.cargando = false;
    this.errorConsulta = false;
    const rut = this.rutBusqueda.trim();
    if (rut && !/^[0-9]{7,8}-[0-9Kk]$/.test(rut)) {
      this.offset = 0;
      this.rutActivo = undefined;
      this.claveActual = '';
      this.error = 'Ingresa el RUT sin puntos, con guion y dígito verificador.';
      return;
    }
    this.rutActivo = rut || undefined;
    if (this.estadoBusqueda && !/^[A-Za-z_]{1,50}$/.test(this.estadoBusqueda)) {
      this.claveActual = '';
      this.error = 'El estado no es válido.';
      return;
    }
    this.estadoActivo = this.estadoBusqueda.toUpperCase() || undefined;
    this.cargar(offset);
    if (sincronizar) this.sincronizarUrl();
  }

  limpiar(): void {
    this.rutBusqueda = '';
    this.rutActivo = undefined;
    this.estadoBusqueda = '';
    this.estadoActivo = undefined;
    this.cargar(0);
    this.sincronizarUrl();
  }

  anterior(): void {
    if (!this.cargando && this.offset > 0) {
      this.cargar(Math.max(0, this.offset - this.limit));
      this.sincronizarUrl();
    }
  }

  siguiente(): void {
    if (!this.cargando && this.hayMas) {
      this.cargar(this.offset + this.limit);
      this.sincronizarUrl();
    }
  }

  cargar(offset = this.offset): void {
    this.consulta?.unsubscribe();
    this.offset = offset;
    this.claveActual = JSON.stringify([this.rutActivo, this.estadoActivo, offset]);
    this.items = [];
    this.hayMas = false;
    this.error = '';
    this.errorConsulta = false;
    this.cargando = true;
    const solicitud = this.estadoActivo
      ? this.practicas.listar(this.limit, offset, this.rutActivo, this.estadoActivo)
      : this.practicas.listar(this.limit, offset, this.rutActivo);
    this.consulta = solicitud.subscribe({
      next: respuesta => {
        this.items = respuesta.items;
        this.hayMas = respuesta.hay_mas;
        this.cargando = false;
      },
      error: (error: HttpErrorResponse) => {
        this.cargando = false;
        this.errorConsulta = true;
        this.error = error.status === 422
          ? 'Los filtros no son válidos. Revisa el estado y el RUT: formato y dígito verificador.'
          : error.status === 401 || error.status === 403
            ? 'No tienes autorización para consultar las prácticas. Revisa tu sesión.'
            : 'No fue posible cargar las prácticas. Intenta nuevamente.';
      }
    });
  }

  formatearFecha(fecha: string | null): string {
    return formatearFechaHoraChile(fecha);
  }

  private sincronizarUrl(): void {
    if (!this.route) return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { rut: this.rutActivo, estado: this.estadoActivo, offset: this.offset || undefined }
    });
  }

  verAntecedentes(idPractica: number): void {
    if (this.rutActivo || this.estadoActivo || this.offset) {
      void this.router.navigate(['/practicas', idPractica], {
        queryParams: {
          origen: 'practicas', rut: this.rutActivo, estado: this.estadoActivo, offset: this.offset || undefined
        }
      });
      return;
    }
    this.router.navigate(['/practicas', idPractica]);
  }

  puedeRegistrar(practica: PracticaResumen): boolean {
    return this.espacioGestor && practica.estado.nombre === 'EN_CURSO'
      && this.identificadorSeguro(practica.id_practica);
  }

  abrirRegistro(practica: PracticaResumen, tipo: 'seguimiento' | 'incidencia'): void {
    if (!this.puedeRegistrar(practica)) return;
    const segmentos = tipo === 'seguimiento' ? ['seguimiento', 'nuevo'] : ['incidencias', 'nueva'];
    void this.router.navigate(['/practicas', practica.id_practica, ...segmentos], {
      queryParams: {
        origen: 'practicas', vista: tipo === 'seguimiento' ? 'seguimientos' : 'incidencias',
        ...(this.rutActivo ? { rut: this.rutActivo } : {}),
        ...(this.estadoActivo ? { estado: this.estadoActivo } : {}),
        ...(this.offset ? { offset: this.offset } : {})
      }
    });
  }

  mostrarVolver(): boolean {
    return !esEspacioGestorDedicado(this.auth.obtenerContextoActual());
  }

  volver(): void { this.router.navigate(['/home']); }
}
