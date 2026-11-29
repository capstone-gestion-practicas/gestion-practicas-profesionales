import { numeroPagina, paginarLocal } from '../../features/gestor/listados/paginacion-local';
import { CommonModule } from '@angular/common';
import { SupervisionAdmin } from '../../features/administrador/supervision-admin';
import { OperacionAcademica } from '../../features/administrador/operacion-academica';
import { muestraEspacioAdministrador } from '../../core/navigation/espacio-administrador';
import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthStore } from '../../core/store/auth.store';
import { esEspacioGestorDedicado } from '../../core/navigation/espacio-gestor';
import {
  IonBadge,
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonCol,
  IonContent,
  IonGrid,
  IonRow,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTextarea
} from '@ionic/angular';

import {
  IncidenciaPractica,
  PracticaEstadoResumen
} from '../../core/models/practica.models';
import { TIPOS_INCIDENCIA, TipoIncidencia } from '../../core/models/incidencia.models';
import { PracticaService } from '../../core/services/practica.service';
import { muestraEspacioGestor } from '../../core/navigation/espacio-gestor';

@Component({
  selector: 'app-incidencias',
  standalone: true,
  imports: [
    CommonModule,
    SupervisionAdmin, OperacionAcademica,
    FormsModule,
    IonBadge,
    IonButton,
    IonCard,
    IonCardContent,
    IonCardHeader,
    IonCardTitle,
    IonCol,
    IonContent,
    IonGrid,
    IonRow,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTextarea
  ],
  templateUrl: './incidencias.html',
  styleUrl: './incidencias.scss'
})
export class Incidencias implements OnInit {
  get espacioAdmin(): boolean { return muestraEspacioAdministrador(this.authStore.contexto()); }
  get espacioGestor(): boolean { return muestraEspacioGestor(this.authStore.contexto()); }
  private practicasConsultables = new Set<number>();
  puedeConsultar(id: number): boolean {
    return !this.cargandoPracticas && !this.errorPracticas && this.practicasConsultables.has(id);
  }
  abrirDetalle(id: number, idIncidencia?: number): void {
    if (!this.puedeConsultar(id)) return;
    if (this.espacioGestor) {
      void this.router.navigate(['/practicas', id], {
        queryParams: { origen: 'incidencias', ...this.contextoListado(), vista: 'incidencias',
          ...(Number.isSafeInteger(idIncidencia) && Number(idIncidencia) > 0
            && this.incidencias.some(item => item.id_practica === id && item.id_incidencia === idIncidencia)
            ? { incidencia: idIncidencia } : {}) }
      });
      return;
    }
    void this.router.navigate(['/practicas', id], { queryParams: { vista: 'incidencias' } });
  }
  abrirRegistro(): void {
    if (!this.puedeRegistrar() || this.practicaSeleccionada === null) return;
    if (this.espacioGestor) {
      void this.router.navigate(['/practicas', this.practicaSeleccionada, 'incidencias', 'nueva'], {
        queryParams: { origen: 'incidencias', ...this.contextoListado(), vista: 'incidencias' }
      });
      return;
    }
    void this.router.navigate(['/practicas', this.practicaSeleccionada, 'incidencias', 'nueva']);
  }
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly authStore = inject(AuthStore);
  private readonly destroyRef = inject(DestroyRef);
  busqueda = '';
  paginaActual = 1;
  get paginaCompacta() {
    const q = this.busqueda.trim().toLocaleLowerCase();
    return paginarLocal(this.incidenciasVisibles().filter(i => !q || [i.estudiante, i.centro_practica, i.estado, i.prioridad, i.descripcion]
      .some(valor => (valor ?? '').toLocaleLowerCase().includes(q))), this.paginaActual);
  }
  contextoListado() {
    return { pendientes: this.soloPendientes ? '1' : '0', ...(this.busqueda ? { q: this.busqueda } : {}),
      ...(this.paginaCompacta.pagina > 1 ? { pagina: this.paginaCompacta.pagina } : {}) };
  }
  cambiarBusqueda(valor: string): void { this.busqueda = valor; this.paginaActual = 1; this.sincronizarListado(true); }
  cambiarPagina(pagina: number): void {
    this.paginaActual = Math.max(1, Math.min(pagina, this.paginaCompacta.paginas)); this.sincronizarListado();
  }
  private sincronizarListado(reemplazar = false): void {
    if (this.espacioGestor && this.route) void this.router.navigate([], { relativeTo: this.route, queryParams: this.contextoListado(), replaceUrl: reemplazar });
  }
  practicas: PracticaEstadoResumen[] = [];
  incidencias: IncidenciaPractica[] = [];
  practicaSeleccionada: number | null = null;
  readonly tipos = TIPOS_INCIDENCIA;
  tipo: TipoIncidencia | null = null;
  descripcion = '';
  cargandoPracticas = false;
  cargandoIncidencias = false;
  errorPracticas = '';
  errorIncidencias = '';
  guardando = false;
  soloPendientes = true;
  error = '';
  mensaje = '';

  constructor(private readonly practicaService: PracticaService, private readonly router: Router) {}

  ngOnInit(): void {
    if (this.espacioGestor) {
      this.soloPendientes = this.route?.snapshot?.queryParamMap?.get('pendientes') !== '0';
      this.route?.queryParamMap?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
        this.soloPendientes = params.get('pendientes') !== '0';
        this.busqueda = params.get('q') ?? ''; this.paginaActual = numeroPagina(params.get('pagina'));
      });
    }
    this.cargar();
  }

  alternarPendientes(): void {
    this.soloPendientes = !this.soloPendientes;
    this.paginaActual = 1;
    if (this.espacioGestor && this.route) {
      void this.router.navigate([], { relativeTo: this.route,
        queryParams: { ...this.contextoListado(), pagina: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  cargar(): void {
    this.error = '';
    this.cargarPracticas();
    this.cargarIncidencias();
  }

  cargarPracticas(): void {
    if (this.cargandoPracticas) return;
    this.cargandoPracticas = true;
    this.errorPracticas = '';
    this.practicaService.listarPracticasParaGestion().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: practicas => {
        this.practicasConsultables = new Set(practicas.map(p => p.id_practica));
        this.practicas = practicas.filter(practica => !practica.es_final);
        this.practicaSeleccionada ??= this.practicas[0]?.id_practica ?? null;
        this.cargandoPracticas = false;
      },
      error: () => {
        this.errorPracticas = 'No fue posible cargar las prácticas disponibles.';
        this.cargandoPracticas = false;
      }
    });
  }

  cargarIncidencias(): void {
    if (this.cargandoIncidencias) return;
    this.cargandoIncidencias = true;
    this.errorIncidencias = '';
    this.practicaService.listarIncidencias().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: incidencias => {
        this.incidencias = incidencias;
        this.cargandoIncidencias = false;
      },
      error: () => {
        this.errorIncidencias = 'No fue posible cargar las incidencias.';
        this.cargandoIncidencias = false;
      }
    });
  }

  // Pendiente = cualquier estado no cerrado. Cubre PENDIENTE/EN_ATENCION (EP06) y ABIERTA/EN_REVISION (legado).
  /** Las incidencias solo se registran con la práctica seleccionada EN_CURSO (la BD también lo exige). */
  puedeRegistrar(): boolean {
    if (this.cargandoPracticas || this.errorPracticas) return false;
    const seleccionada = this.practicas.find(practica => practica.id_practica === this.practicaSeleccionada);
    return seleccionada?.estado.toUpperCase() === 'EN_CURSO';
  }

  esPendiente(item: IncidenciaPractica): boolean {
    return item.estado !== 'RESUELTA' && item.estado !== 'CERRADA';
  }

  enAtencion(item: IncidenciaPractica): boolean {
    return ['EN_REVISION', 'EN_ATENCION'].includes(item.estado);
  }

  incidenciasVisibles(): IncidenciaPractica[] {
    return this.incidencias.filter(item => !this.soloPendientes || this.esPendiente(item));
  }

  pendientes(): number {
    return this.incidencias.filter(item => this.esPendiente(item)).length;
  }

  registrar(): void {
    if (this.practicaSeleccionada === null || this.tipo === null || !this.descripcion.trim()) {
      this.error = 'Selecciona una práctica, un tipo e ingresa la descripción de la incidencia.';
      return;
    }
    if (!this.puedeRegistrar()) {
      this.error = 'Las incidencias se registran cuando la práctica está en curso.';
      return;
    }
    this.error = '';
    this.guardando = true;
    // Contrato EP06 exclusivo: tipo y descripcion. Sin fecha ni prioridad.
    this.practicaService.registrarIncidencia(String(this.practicaSeleccionada), {
      tipo: this.tipo,
      descripcion: this.descripcion.trim()
    }).subscribe({
      next: () => {
        this.descripcion = '';
        this.tipo = null;
        this.guardando = false;
        this.mensaje = 'Incidencia registrada.';
        window.setTimeout(() => this.mensaje = '', 5000);
        // La lista legado tiene otra forma: se recarga en lugar de insertar la respuesta EP06.
        this.cargar();
      },
      error: (respuesta: HttpErrorResponse) => {
        this.guardando = false;
        this.error = respuesta.error?.detail ?? 'No fue posible registrar la incidencia.';
      }
    });
  }

  mostrarVolver(): boolean {
    return !esEspacioGestorDedicado(this.authStore.obtenerContextoActual());
  }

  volver(): void {
    this.router.navigate(['/home']);
  }
}
