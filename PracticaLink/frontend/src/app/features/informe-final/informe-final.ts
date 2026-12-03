import { EvaluacionPanel } from '../evaluaciones/evaluacion-panel';
import { ConsultaAcademica, EvaluacionService, aprobacionVigente } from '../evaluaciones/evaluacion.service';
import { ChangeDetectionStrategy, Component, Injector, Input, OnChanges, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { Informe, InformeService, errorArchivo, tamanoLegible } from './informe.service';
import { AuthStore } from '../../core/store/auth.store';
import { formatearFechaHoraChile } from '../../core/utils/fechas';

@Component({ selector: 'app-informe-final', standalone: true,
  imports: [EvaluacionPanel], templateUrl: './informe-final.html', styleUrl: './informe-final.scss',
  changeDetection: ChangeDetectionStrategy.OnPush })
export class InformeFinal implements OnChanges, OnDestroy {
  @Input({ required: true }) idPractica!: number;
  @Input() estudiante = false;
  @Input() docente = false;
  readonly academico = signal<ConsultaAcademica | null>(null);
  readonly evaluando = signal(false);
  readonly cargandoAcademico = signal(false);
  readonly descargando = signal(false);
  readonly errorInforme = signal('');
  readonly errorAcademico = signal('');
  readonly contextoAcademicoConfirmado = computed(() => {
    const documento = this.informe(); const estado = this.academico();
    if (!this.cuentaVigente() || !documento || !estado || this.cargando() || this.cargandoAcademico()
      || this.errorInforme() || this.errorAcademico()
      || documento.id_practica !== this.idPractica || estado.id_practica !== this.idPractica
      || documento.id_documento !== estado.id_documento || documento.version !== estado.version
      || documento.estado !== estado.estado_informe) return false;
    const vinculada = (evaluacion: ConsultaAcademica['resultado_vigente']) => !evaluacion
      || (evaluacion.id_practica === this.idPractica && evaluacion.id_documento === documento.id_documento
        && evaluacion.version === documento.version);
    if (!vinculada(estado.evaluacion_pendiente) || !vinculada(estado.resultado_vigente)) return false;
    if (estado.resultado_vigente && estado.resultado_vigente.resultado !== 'APROBADO'
      && estado.resultado_vigente.resultado !== 'CON_OBSERVACIONES') return false;
    if (documento.estado === 'SIN_ENTREGAR') {
      return documento.id_documento === null && documento.version === 0
        && !estado.evaluacion_pendiente && !estado.resultado_vigente;
    }
    if (documento.id_documento === null || !Number.isSafeInteger(documento.id_documento)
      || documento.id_documento <= 0 || !Number.isSafeInteger(documento.version) || documento.version < 1) return false;
    return documento.estado === 'EN_EVALUACION'
      ? estado.evaluacion_pendiente?.estado === 'EN_CURSO'
        && estado.evaluacion_pendiente.resultado === null && !estado.resultado_vigente
      : !estado.evaluacion_pendiente && (!estado.resultado_vigente || estado.resultado_vigente.estado === 'RESUELTA');
  });
  readonly errorCoherencia = computed(() => this.informe() && this.academico()
    && !this.cargando() && !this.cargandoAcademico() && !this.errorInforme() && !this.errorAcademico()
    && !this.contextoAcademicoConfirmado()
    ? 'El informe y la evaluación no corresponden al mismo documento, versión o estado vigente. Actualiza los datos antes de actuar.' : '');

  puedeEntregar(): boolean {
    const estado = this.academico();
    return this.contextoAcademicoConfirmado() && this.informe()?.id_practica === this.idPractica
      && estado?.id_practica === this.idPractica && !!this.informe()?.habilitada && !this.evaluando()
      && !!estado && !estado.evaluacion_pendiente
      && estado.estado_informe !== 'EN_EVALUACION' && !aprobacionVigente(estado);
  }
  private readonly injector = inject(Injector);
  private subscriptions = new Subscription();
  private consultaInforme?: Subscription;
  private consultaAcademica?: Subscription;
  private revisionInforme = 0;
  private revisionAcademica = 0;
  private generacion = 0;
  private destruido = false;
  private readonly auth = inject(AuthStore);
  private cuentaAnterior = this.auth.contexto()?.usuario?.id_usuario;
  private api(): InformeService { return this.injector.get(InformeService); }
  readonly informe = signal<Informe | null>(null);
  readonly abierto = signal(false);
  readonly cargando = signal(false);
  readonly enviando = signal(false);
  readonly progreso = signal<number | null>(null);
  readonly error = signal('');
  readonly mensaje = signal('');
  archivo: File | null = null;
  readonly formatearFecha = formatearFechaHoraChile;
  readonly formatearTamano = tamanoLegible;
  private key: string | null = null;
  private versionEnvio: number | null = null;
  constructor() {
    effect(() => {
      const cuenta = this.auth.contexto()?.usuario?.id_usuario;
      if (cuenta !== this.cuentaAnterior) {
        this.cuentaAnterior = cuenta;
        this.ngOnChanges();
      }
    });
  }

  ngOnChanges(): void {
    this.generacion++;
    this.subscriptions.unsubscribe(); this.subscriptions = new Subscription();
    this.academico.set(null); this.evaluando.set(false);
    this.informe.set(null); this.archivo = null; this.key = null; this.versionEnvio = null;
    this.abierto.set(false); this.cargando.set(false); this.enviando.set(false);
    this.error.set(''); this.mensaje.set(''); this.progreso.set(null);
    this.errorInforme.set(''); this.errorAcademico.set('');
    this.cargandoAcademico.set(false); this.descargando.set(false);
  }
  ngOnDestroy(): void { this.destruido = true; this.generacion++; this.subscriptions.unsubscribe(); }

  cargar(): void {
    if (this.destruido || this.enviando() || this.evaluando()) return;
    // Invalida ambas lecturas antes de emitir resultados, incluso con respuestas síncronas.
    this.revisionAcademica++; this.consultaAcademica?.unsubscribe(); this.academico.set(null);
    this.reintentarInforme(); this.reintentarAcademico();
  }

  reintentarInforme(): void {
    if (this.destruido || this.enviando() || this.evaluando()) return;
    const revision = ++this.revisionInforme; const vigente = this.vigencia();
    this.consultaInforme?.unsubscribe(); this.informe.set(null);
    this.abierto.set(true); this.cargando.set(true); this.errorInforme.set('');
    this.consultaInforme = this.api().consultar(this.idPractica).subscribe({
      next: informe => {
        if (!vigente() || revision !== this.revisionInforme) return;
        this.cargando.set(false);
        if (informe.id_practica !== this.idPractica) {
          this.errorInforme.set('El informe recibido no corresponde a esta práctica. Vuelve a consultar.'); return;
        }
        this.informe.set(informe);
      },
      error: (error: HttpErrorResponse) => {
        if (!vigente() || revision !== this.revisionInforme) return;
        this.cargando.set(false); this.errorInforme.set(this.errorConsulta(error.status, 'informe'));
      }
    });
    this.subscriptions.add(this.consultaInforme);
  }

  reintentarAcademico(): void {
    if (this.destruido || this.enviando() || this.evaluando()) return;
    const revision = ++this.revisionAcademica; const vigente = this.vigencia();
    this.consultaAcademica?.unsubscribe(); this.academico.set(null);
    this.abierto.set(true); this.cargandoAcademico.set(true); this.errorAcademico.set('');
    this.consultaAcademica = this.injector.get(EvaluacionService).consultar(this.idPractica).subscribe({
      next: academico => {
        if (!vigente() || revision !== this.revisionAcademica) return;
        this.cargandoAcademico.set(false);
        if (academico.id_practica !== this.idPractica) {
          this.errorAcademico.set('La evaluación recibida no corresponde a esta práctica. Vuelve a consultar.'); return;
        }
        this.academico.set({ ...academico });
      },
      error: (error: HttpErrorResponse) => {
        if (!vigente() || revision !== this.revisionAcademica) return;
        this.cargandoAcademico.set(false); this.errorAcademico.set(this.errorConsulta(error.status, 'evaluación académica'));
      }
    });
    this.subscriptions.add(this.consultaAcademica);
  }

  // Después de una escritura académica hay que confirmar de nuevo ambos estados.
  refrescarInforme(): void { this.cargar(); }

  actualizarAcademico(estado: ConsultaAcademica | null): void {
    this.revisionAcademica++; this.consultaAcademica?.unsubscribe(); this.cargandoAcademico.set(false);
    this.academico.set(estado);
  }

  private vigencia(): () => boolean {
    const generacion = this.generacion; const practica = this.idPractica;
    const usuario = this.auth.contexto()?.usuario?.id_usuario;
    return () => !this.destruido && generacion === this.generacion && practica === this.idPractica
      && usuario === this.auth.contexto()?.usuario?.id_usuario;
  }

  private cuentaVigente(): boolean {
    return this.cuentaAnterior === this.auth.contexto()?.usuario?.id_usuario;
  }

  private errorConsulta(status: number, recurso: string): string {
    if (status === 401) return 'Tu sesión no es válida. Inicia sesión nuevamente.';
    if (status === 403) return `No tienes acceso a la consulta de ${recurso}. Revisa tu sesión y asignación.`;
    if (status === 404) return `No está disponible la consulta de ${recurso} para esta práctica.`;
    if (status === 409) return `Los datos de ${recurso} cambiaron. Vuelve a consultar.`;
    return `No fue posible consultar ${recurso}. Puedes reintentar esta lectura.`;
  }
  seleccionar(event: Event): void {
    if (!(event.target instanceof HTMLInputElement) || this.enviando()) return;
    this.archivo = event.target.files?.[0] ?? null; this.key = null; this.versionEnvio = null;
    this.error.set(''); this.mensaje.set('');
    if (this.archivo) {
      const error = errorArchivo(this.archivo);
      if (error) {
        this.error.set(error); this.archivo = null; event.target.value = '';
      }
    }
  }

  entregar(): void {
    const informe = this.informe();
    if (this.enviando() || !this.estudiante || !this.archivo || !informe || !this.puedeEntregar() || this.evaluando()) return;
    const error = errorArchivo(this.archivo);
    if (error) { this.error.set(error); return; }
    this.key ??= crypto.randomUUID(); this.versionEnvio ??= informe.version;
    this.enviando.set(true); this.progreso.set(null); this.error.set(''); this.mensaje.set('');
    const vigente = this.vigencia();
    this.subscriptions.add(this.api().entregar(this.idPractica, this.archivo, this.key, this.versionEnvio).subscribe({
      next: event => {
        if (!vigente()) return;
        if (event.type === HttpEventType.UploadProgress) this.progreso.set(event.total ? Math.round(event.loaded / event.total * 100) : null);
        if (event.type === HttpEventType.Response) {
          this.enviando.set(false); this.archivo = null; this.key = null; this.versionEnvio = null;
          this.mensaje.set('Informe entregado. La entrega no implica aprobación ni cierre.'); this.cargar();
        }
      },
      error: (e: HttpErrorResponse) => { if (!vigente()) return; this.enviando.set(false); this.mostrarError(e); }
    }));
  }
  descargar(): void {
    if (this.destruido || !this.cuentaVigente() || this.cargando() || this.descargando() || this.enviando()
      || this.evaluando() || !this.informe()?.id_documento || this.informe()?.id_practica !== this.idPractica) return;
    const vigente = this.vigencia();
    this.descargando.set(true); this.error.set('');
    this.subscriptions.add(this.api().descargar(this.idPractica).subscribe({
      next: archivo => {
        if (!vigente()) return;
        const url = URL.createObjectURL(archivo.blob); const link = document.createElement('a');
        link.href = url; link.download = archivo.nombre; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000); this.descargando.set(false);
      }, error: (e: HttpErrorResponse) => { if (!vigente()) return; this.descargando.set(false); this.mostrarError(e); }
    }));
  }
  private mostrarError(e: HttpErrorResponse): void {
    const body: unknown = e.error;
    const storageNoDisponible = e.status === 503 && typeof body === 'object' && body !== null
      && 'detail' in body && body.detail === 'El formato todavía no está habilitado en Storage';
    this.error.set(storageNoDisponible ? 'DOCX todavía no está disponible en el almacenamiento. Puedes entregar un PDF o reintentar más tarde con la misma clave.'
      : e.status === 401 ? 'Tu sesión no es válida. Inicia sesión nuevamente.'
      : e.status === 403 ? 'No tienes acceso académico al informe.'
      : e.status === 409 ? 'La entrega cambió o ya no está habilitada. Actualiza la información; para otra entrega vuelve a seleccionar el archivo.'
      : e.status === 413 ? 'El máximo permitido es 10 MiB.'
      : e.status === 415 ? 'Formato no admitido. Selecciona PDF o DOCX Transitional.'
      : e.status === 422 ? 'Informe inválido, cifrado o con contenido no permitido. Solo se admiten PDF y DOCX Transitional.'
      : e.status === 429 ? 'La validación está ocupada. Espera y reintenta la misma entrega.'
      : e.status === 503 ? 'El validador o el almacenamiento no está disponible. Puedes reintentar la misma entrega; DOCX requiere estar habilitado en el almacenamiento.'
      : e.status === 404 ? 'No hay un informe disponible.'
      : 'No fue posible completar la operación. Puedes reintentar.');
  }
}
