import { esAvisoEai, referenciaAvisoEai } from '../../../entregas-academicas/eai-aviso-contexto';
import { CommonModule } from '@angular/common';
import { Component, Inject, OnDestroy, OnInit, Optional } from '@angular/core';
import { Subscription } from 'rxjs';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { filtroRetornoNotificaciones } from '../../../../core/navigation/retorno-practicas';
import { Capacitor } from '@capacitor/core';
import {
  IonBadge,
  IonButton,
  IonCard,
  IonCardContent,
  IonContent,
  IonGrid,
  IonRow,
  IonCol,
  IonIcon,
  IonSpinner
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  chatbubbleEllipsesOutline,
  checkmarkDoneOutline,
  checkmarkOutline,
  documentTextOutline,
  flagOutline,
  megaphoneOutline,
  notificationsOutline,
  swapHorizontalOutline
} from 'ionicons/icons';

import { Notificacion } from '../../models/notificacion.models';
import { NotificacionService } from '../../services/notificacion.service';
import { AuthStore } from '../../../../core/store/auth.store';
import { esEspacioGestorDedicado } from '../../../../core/navigation/espacio-gestor';
import { muestraEspacioAdministrador } from '../../../../core/navigation/espacio-administrador';
import { ESPACIO_PAGINA, EspacioPagina } from '../../../../core/navigation/espacio-pagina.token';
import {
  FILTROS_SECCION,
  GrupoFecha,
  SeccionNotificacion,
  fechaExacta,
  fechaRelativa,
  grupoFecha,
  esAvisoAcademico,
  perteneceASeccion,
  presentarNotificacion
} from './presentacion-notificacion';

/** Clave de localStorage: decisión «Ahora no» del aviso de push. */
export const CLAVE_AVISO_PUSH_OCULTO = 'pl.push.aviso-ocultado';

/** Filtros del gestor: todas, no leídas o una sección. */
export type FiltroGestor = 'todas' | 'no_leidas' | SeccionNotificacion;

export interface GrupoNotificaciones {
  titulo: GrupoFecha;
  items: Notificacion[];
}

@Component({
  selector: 'app-notificaciones',
  standalone: true,
  imports: [CommonModule, IonBadge, IonButton, IonCard, IonCardContent,
    IonContent, IonGrid, IonRow, IonCol, IonIcon, IonSpinner, RouterLink],
  templateUrl: './notificaciones.html',
  styleUrls: ['./notificaciones.scss', './notificaciones-admin.scss']
})
export class Notificaciones implements OnInit, OnDestroy {
  private readonly lecturasAcademicas = new Subscription();
  private destruido = false;
  readonly esAvisoAcademico = (tipo: string) => esAvisoAcademico(tipo) || esAvisoEai(tipo);
  notificaciones: Notificacion[] = [];
  cargando = true;
  error = '';
  actualizando = false;
  mensajePush = '';
  filtro: FiltroGestor = 'todas';
  errorLectura = '';
  activandoPushAdmin = false;
  readonly lecturasAdminEnCurso = new Set<number>();
  /** Clave de «Ahora no» leída una vez; localStorage puede no estar disponible. */
  private avisoPushOculto = this.leerAvisoOculto();

  readonly filtrosSeccion = FILTROS_SECCION;

  constructor(
    readonly servicio: NotificacionService,
    private readonly authStore: AuthStore,
    private readonly router: Router,
    @Optional() @Inject(ESPACIO_PAGINA) private readonly espacio: EspacioPagina | null = null,
    @Optional() private readonly route: ActivatedRoute | null = null
  ) {
    addIcons({
      checkmarkOutline, notificationsOutline, documentTextOutline, chatbubbleEllipsesOutline,
      flagOutline, swapHorizontalOutline, checkmarkDoneOutline, megaphoneOutline
    });
  }

  /** Contadores reales derivados de la lista cargada. */
  get totalNotificaciones(): number {
    return this.notificaciones.length;
  }

  get totalNoLeidas(): number {
    return this.notificaciones.filter(item => !item.fecha_leida).length;
  }

  /** Lista visible en la presentación del estudiante (filtro Todas / No leídas). */
  get visibles(): Notificacion[] {
    return this.presentacionEstudiante && this.filtro === 'no_leidas'
      ? this.notificaciones.filter(item => !item.fecha_leida)
      : this.notificaciones;
  }

  get presentacionAdministrador(): boolean {
    return !this.presentacionEstudiante && muestraEspacioAdministrador(this.authStore.obtenerContextoActual());
  }

  get visiblesAdministrador(): Notificacion[] {
    const items = this.filtro === 'no_leidas' ? this.notificaciones.filter(item => !item.fecha_leida) : this.notificaciones;
    return [...items].sort((a, b) => Date.parse(b.fecha_creacion) - Date.parse(a.fecha_creacion));
  }

  /** El servicio existente registra push nativo; no hay suscripción Web Push. */
  get pushAndroidDisponible(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  }

  async activarPushAdministrador(): Promise<void> {
    if (!this.pushAndroidDisponible || this.activandoPushAdmin
      || ['registrando', 'registrado'].includes(this.servicio.estadoRegistroPush())) return;
    this.activandoPushAdmin = true;
    try { await this.habilitarPush(); }
    finally { this.activandoPushAdmin = false; }
  }

  /** Presentación V3 compartida por el espacio del estudiante y el del docente. Lo define la ruta, no la URL. */
  get presentacionEstudiante(): boolean {
    return this.espacio === 'estudiante' || this.espacio === 'docente';
  }

  /** Presentación nueva solo para el gestor sin administración; el administrador conserva la anterior. */
  get presentacionGestor(): boolean {
    return !this.presentacionEstudiante && esEspacioGestorDedicado(this.authStore.obtenerContextoActual());
  }

  get subtituloGestor(): string {
    const pendientes = this.servicio.noLeidas();
    return pendientes > 0 ? `Tienes ${pendientes} sin leer.` : 'Estás al día.';
  }

  /** Notificaciones que pasan el filtro del gestor, de la más reciente a la más antigua. */
  get visiblesGestor(): Notificacion[] {
    const filtrados = this.notificaciones.filter(item => {
      if (this.filtro === 'todas') return true;
      if (this.filtro === 'no_leidas') return !item.fecha_leida;
      return perteneceASeccion(item, this.filtro);
    });
    return [...filtrados].sort((a, b) => Date.parse(b.fecha_creacion) - Date.parse(a.fecha_creacion));
  }

  /** Grupos por fecha, sin grupos vacíos y en orden Hoy, Esta semana, Anteriores. */
  get gruposGestor(): GrupoNotificaciones[] {
    const orden: GrupoFecha[] = ['Hoy', 'Esta semana', 'Anteriores'];
    const grupos = new Map<GrupoFecha, Notificacion[]>();
    for (const item of this.visiblesGestor) {
      const titulo = grupoFecha(item.fecha_creacion);
      grupos.set(titulo, [...(grupos.get(titulo) ?? []), item]);
    }
    return orden
      .filter(titulo => grupos.has(titulo))
      .map(titulo => ({ titulo, items: grupos.get(titulo) ?? [] }));
  }

  totalSeccion(seccion: SeccionNotificacion): number {
    return this.notificaciones.filter(item => perteneceASeccion(item, seccion)).length;
  }

  elegirFiltro(filtro: FiltroGestor): void {
    this.filtro = filtro;
    if (this.presentacionGestor && this.route) {
      void this.router.navigate([], { relativeTo: this.route,
        queryParams: { filtro_notificaciones: filtro }, replaceUrl: true });
    }
  }

  get contextoDestino(): { origen: string; filtro_notificaciones: FiltroGestor } | null {
    return this.presentacionGestor ? { origen: 'notificaciones', filtro_notificaciones: this.filtro } : null;
  }

  /**
   * Estado del aviso de push: pendiente (permiso por pedir), concedido o ninguno.
   * Con permiso denegado o sin soporte no se muestra nada.
   */
  get estadoPermisoPush(): 'pendiente' | 'concedido' | 'ninguno' {
    if (typeof Notification === 'undefined') return 'ninguno';
    if (Notification.permission === 'granted') return 'concedido';
    if (Notification.permission === 'default' && !this.avisoPushOculto) return 'pendiente';
    return 'ninguno';
  }

  presentacion(notificacion: Notificacion) {
    return presentarNotificacion(notificacion.tipo);
  }

  fechaRelativa(notificacion: Notificacion): string {
    return fechaRelativa(notificacion.fecha_creacion);
  }

  fechaExacta(notificacion: Notificacion): string {
    return fechaExacta(notificacion.fecha_creacion);
  }

  /** Acción según el tipo: comandos de ruta de la entidad, o null si no hay entidad. */
  accionDe(notificacion: Notificacion): { etiqueta: string; comandos: unknown[] } | null {
    if (esAvisoEai(notificacion.tipo)) return this.accionEai(notificacion);
    if (esAvisoAcademico(notificacion.tipo)) return this.accionAcademica(notificacion);
    if (this.presentacionAdministrador) {
      return notificacion.id_practica !== null && Number.isSafeInteger(notificacion.id_practica) && notificacion.id_practica > 0
        ? { etiqueta: 'Ver práctica', comandos: ['/practicas', notificacion.id_practica] } : null;
    }
    const accion = presentarNotificacion(notificacion.tipo).accion;
    if (!accion || notificacion.id_practica === null) return null;
    return { etiqueta: accion.etiqueta, comandos: this.rutaDeAccion(notificacion.id_practica, accion.ruta) };
  }

  private accionEai(n: Notificacion): { etiqueta: string; comandos: unknown[] } | null {
    const c = this.authStore.obtenerContextoActual();
    if (!c || !referenciaAvisoEai(n)) return null;
    if (this.espacio === 'docente') return c.roles.includes('DOCENTE') && n.tipo === 'ENTREGA_ACADEMICA_ENTREGADA'
      ? { etiqueta: 'Revisar entrega académica', comandos: ['/docente/practicas', n.id_practica] } : null;
    if (this.espacio === 'estudiante') return c.roles.includes('ESTUDIANTE') && n.tipo !== 'ENTREGA_ACADEMICA_ENTREGADA'
      && c.practica_actual?.id_practica === n.id_practica
      ? { etiqueta: 'Consultar actividad', comandos: ['/estudiante/mi-practica'] } : null;
    if (this.presentacionAdministrador) return null;
    if (c.roles.includes('GESTOR')) return { etiqueta: 'Consultar actividad', comandos: ['/practicas', n.id_practica] };
    return c.roles.includes('ESTUDIANTE') && n.tipo !== 'ENTREGA_ACADEMICA_ENTREGADA'
      && c.practica_actual?.id_practica === n.id_practica
      ? { etiqueta: 'Consultar actividad', comandos: ['/estudiante/mi-practica'] } : null;
  }

  private accionAcademica(notificacion: Notificacion): { etiqueta: string; comandos: unknown[] } | null {
    const contexto = this.authStore.obtenerContextoActual();
    const id = notificacion.id_practica;
    if (!contexto || id === null || !Number.isSafeInteger(id) || id <= 0) return null;
    if (this.espacio === 'docente') {
      return contexto.roles.includes('DOCENTE')
        ? { etiqueta: notificacion.tipo === 'INFORME_FINAL_ENTREGADO' ? 'Revisar informe' : 'Consultar evaluación',
          comandos: ['/docente/practicas', id] } : null;
    }
    if (this.espacio === 'estudiante') {
      return notificacion.tipo === 'INFORME_FINAL_EVALUADO' && contexto.roles.includes('ESTUDIANTE')
        && contexto.practica_actual?.id_practica === id
        ? { etiqueta: 'Revisar informe', comandos: ['/estudiante/mi-practica'] } : null;
    }
    if (this.presentacionAdministrador) return null;
    if (contexto.roles.includes('GESTOR')) {
      return notificacion.tipo === 'INFORME_FINAL_EVALUADO'
        ? { etiqueta: 'Consultar evaluación', comandos: ['/practicas', id] } : null;
    }
    // Compatibilidad de /notificaciones para estudiantes sin un espacio de gestión.
    return contexto.roles.includes('ESTUDIANTE') && notificacion.tipo === 'INFORME_FINAL_EVALUADO'
      && contexto.practica_actual?.id_practica === id
      ? { etiqueta: 'Revisar informe', comandos: ['/estudiante/mi-practica'] } : null;
  }

  ayudaAcademica(notificacion: Notificacion): string | null {
    if (esAvisoEai(notificacion.tipo)) return this.accionEai(notificacion)
      ? 'Consulta el estado vigente de esta actividad. El aviso histórico no acredita aprobación del informe final ni habilita el cierre.'
      : 'No hay un destino disponible para esta actividad en el espacio actual. El acceso depende de la práctica y asignación vigentes.';
    if (!esAvisoAcademico(notificacion.tipo)) return null;
    if (notificacion.tipo === 'INFORME_FINAL_ENTREGADO') {
      return this.espacio === 'docente'
        ? 'Revisa el documento vigente en la práctica asignada. La entrega no implica aprobación ni cierre.'
        : 'Aviso informativo de entrega. La entrega no implica aprobación ni cierre.';
    }
    if (this.espacio === 'estudiante') {
      return this.accionAcademica(notificacion)
        ? 'Consulta el resultado vigente. Si tiene observaciones, corrige y reenvía el informe desde Mi práctica.'
        : 'La práctica de este aviso no está disponible en tu contexto actual.';
    }
    return 'Este aviso registra un resultado anterior. Consulta la evaluación vigente en el detalle; el cierre requiere verificar los requisitos actuales.';
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.lecturasAcademicas.unsubscribe();
  }

  /** La pantalla de la práctica depende del espacio desde el que se abre la notificación. */
  private rutaDeAccion(idPractica: number, ruta: (id: number) => unknown[]): unknown[] {
    if (this.espacio === 'docente') return ['/docente/practicas', idPractica];
    if (this.espacio === 'estudiante') return ['/estudiante/mi-practica'];
    return ruta(idPractica);
  }

  ahoraNo(): void {
    this.avisoPushOculto = true;
    try {
      localStorage.setItem(CLAVE_AVISO_PUSH_OCULTO, '1');
    } catch {
      // Sin localStorage el aviso se oculta solo en esta visita.
    }
  }

  activarPush(): Promise<void> {
    return this.habilitarPush();
  }

  ngOnInit(): void {
    if (this.presentacionGestor) {
      this.filtro = filtroRetornoNotificaciones(this.route?.snapshot.queryParamMap.get('filtro_notificaciones') ?? null);
    }
    this.cargar();
  }

  async habilitarPush(): Promise<void> {
    this.mensajePush = '';
    if (!Capacitor.isNativePlatform()) {
      this.mensajePush = 'El registro de push debe hacerse desde la APK Android instalada, no desde el navegador.';
      return;
    }
    try {
      const idUsuario = this.authStore.obtenerContextoActual()?.usuario.id_usuario;
      if (!idUsuario) {
        this.mensajePush = 'Inicia sesión para activar las notificaciones push.';
        return;
      }
      const habilitado = await this.servicio.pedirPermisoPush(idUsuario);
      this.mensajePush = habilitado
        ? 'Permiso concedido. Registrando el dispositivo con el servidor…'
        : 'Permiso denegado. Activa las notificaciones de PracticaLink en los ajustes de Android.';
    } catch (error) {
      console.warn('[Push] No fue posible activar las notificaciones desde la pantalla.', error);
      this.mensajePush = error instanceof Error
        && error.message.includes('Firebase no está configurado')
        ? 'Esta versión de la app no tiene Firebase configurado. No se pueden activar las notificaciones push.'
        : 'No fue posible iniciar las notificaciones push. Revisa los permisos de Android y vuelve a intentarlo.';
    }
  }

  cargar(): void {
    this.cargando = true;
    this.error = '';
    this.errorLectura = '';
    this.servicio.listar().subscribe({
      next: respuesta => {
        this.notificaciones = respuesta.notificaciones;
        this.servicio.noLeidas.set(respuesta.no_leidas);
        this.cargando = false;
      },
      error: () => {
        this.error = 'No fue posible cargar las notificaciones.';
        this.cargando = false;
      }
    });
  }

  marcarTodas(): void {
    if (this.presentacionAdministrador && (this.cargando || !!this.error || this.lecturasAdminEnCurso.size > 0)) return;
    if (this.actualizando || this.cargando || this.error || this.lecturasEnCurso.size > 0 || this.servicio.noLeidas() === 0) return;
    this.errorLectura = '';
    this.actualizando = true;
    this.servicio.marcarTodasLeidas().subscribe({
      next: () => {
        this.notificaciones = this.notificaciones.map(item => ({
          ...item,
          fecha_leida: item.fecha_leida ?? new Date().toISOString()
        }));
        this.servicio.noLeidas.set(0);
        this.actualizando = false;
      },
      error: () => {
        this.actualizando = false;
        this.errorLectura = 'No fue posible marcar las notificaciones como leídas. Intenta nuevamente.';
      }
    });
  }

  /** Marca una notificación como leída sin cambiar de pantalla (botón ✓ y acciones). */
  readonly lecturasEnCurso = new Set<number>();

  marcarComoLeida(notificacion: Notificacion): void {
    if (notificacion.fecha_leida || this.actualizando || this.lecturasEnCurso.has(notificacion.id_notificacion)) return;
    this.errorLectura = '';
    this.lecturasEnCurso.add(notificacion.id_notificacion);
    this.servicio.marcarLeida(notificacion.id_notificacion).subscribe({
      next: () => {
        this.lecturasEnCurso.delete(notificacion.id_notificacion);
        notificacion.fecha_leida = new Date().toISOString();
        this.servicio.noLeidas.update(actual => Math.max(0, actual - 1));
      },
      error: () => {
        this.lecturasEnCurso.delete(notificacion.id_notificacion);
        this.errorLectura = 'No fue posible marcar la notificación como leída. Intenta nuevamente.';
      }
    });
  }

  abrir(notificacion: Notificacion): void {
    if (esAvisoAcademico(notificacion.tipo) || esAvisoEai(notificacion.tipo)) {
      if (esAvisoEai(notificacion.tipo) && !this.accionEai(notificacion)) return;
      this.abrirAcademico(notificacion);
      return;
    }
    if (this.presentacionAdministrador) {
      this.abrirAdministrador(notificacion);
      return;
    }
    const irADestino = () => {
      if (this.espacio === 'docente') {
        if (notificacion.id_practica !== null) {
          this.router.navigate(['/docente/practicas', notificacion.id_practica]);
        }
      } else if (notificacion.tipo === 'NUEVA_PRACTICA') {
        this.router.navigate(['/revisiones', notificacion.id_practica]);
      } else if (
        notificacion.tipo === 'CAMBIO_ESTADO'
        || notificacion.tipo === 'RECORDATORIO_SIN_PRACTICA'
        || notificacion.tipo === 'PRACTICA_INICIADA'
        || notificacion.tipo === 'PRACTICA_FINALIZADA'
      ) {
        this.router.navigate(this.enEspacioEstudiante() ? ['/estudiante/mi-practica'] : ['/home']);
      } else if (
        notificacion.id_practica !== null
        && ['INCIDENCIA_ALTA', 'INCIDENCIA_CRITICA', 'GESTOR_ASIGNADO'].includes(notificacion.tipo)
      ) {
        this.router.navigate(['/practicas', notificacion.id_practica]);
      }
    };

    if (notificacion.fecha_leida) {
      irADestino();
      return;
    }

    this.servicio.marcarLeida(notificacion.id_notificacion).subscribe({
      next: () => {
        notificacion.fecha_leida = new Date().toISOString();
        this.servicio.noLeidas.update(actual => Math.max(0, actual - 1));
        irADestino();
      },
      error: () => irADestino()
    });
  }

  private abrirAcademico(notificacion: Notificacion): void {
    const idUsuario = this.authStore.obtenerContextoActual()?.usuario.id_usuario;
    if (!idUsuario || this.destruido || this.actualizando || this.lecturasEnCurso.has(notificacion.id_notificacion)) return;
    const vigente = () => !this.destruido && this.authStore.obtenerContextoActual()?.usuario.id_usuario === idUsuario;
    const navegar = () => {
      if (!vigente()) return;
      // Recalcular permisos y contexto tras la lectura, por si cambió la sesión o el espacio.
      const accion = this.accionDe(notificacion);
      if (!accion) return;
      const referencia = referenciaAvisoEai(notificacion);
      const parametros = referencia ? { actividad_academica: referencia.actividad, evento_academico: referencia.evento } : {};
      const esGestion = accion.comandos[0] === '/practicas';
      if (esGestion) void this.router.navigate(accion.comandos, {
        queryParams: { origen: 'notificaciones', filtro_notificaciones: this.filtro, ...parametros }
      });
      else if (referencia) void this.router.navigate(accion.comandos, { queryParams: parametros });
      else void this.router.navigate(accion.comandos);
    };
    if (notificacion.fecha_leida) { navegar(); return; }
    this.errorLectura = '';
    this.lecturasEnCurso.add(notificacion.id_notificacion);
    this.lecturasAcademicas.add(this.servicio.marcarLeida(notificacion.id_notificacion).subscribe({
      next: () => {
        this.lecturasEnCurso.delete(notificacion.id_notificacion);
        if (!vigente()) return;
        notificacion.fecha_leida = new Date().toISOString();
        this.servicio.noLeidas.update(actual => Math.max(0, actual - 1));
        navegar();
      },
      error: () => {
        this.lecturasEnCurso.delete(notificacion.id_notificacion);
        if (!vigente()) return;
        this.errorLectura = 'No fue posible marcar la notificación como leída. Puedes volver a intentarlo.';
        navegar();
      }
    }));
  }

  mostrarVolver(): boolean {
    return !this.presentacionAdministrador && !esEspacioGestorDedicado(this.authStore.obtenerContextoActual());
  }

  private abrirAdministrador(notificacion: Notificacion): void {
    if (this.actualizando || this.lecturasAdminEnCurso.has(notificacion.id_notificacion)) return;
    const navegar = () => {
      const accion = this.accionDe(notificacion);
      if (accion) void this.router.navigate(accion.comandos);
    };
    if (notificacion.fecha_leida) { navegar(); return; }
    this.errorLectura = '';
    this.lecturasAdminEnCurso.add(notificacion.id_notificacion);
    this.servicio.marcarLeida(notificacion.id_notificacion).subscribe({
      next: () => {
        notificacion.fecha_leida = new Date().toISOString();
        this.servicio.noLeidas.update(actual => Math.max(0, actual - 1));
        this.lecturasAdminEnCurso.delete(notificacion.id_notificacion);
        navegar();
      },
      error: () => {
        this.lecturasAdminEnCurso.delete(notificacion.id_notificacion);
        this.errorLectura = 'No fue posible marcar la notificación como leída. Puedes volver a intentarlo.';
        navegar();
      }
    });
  }

  volver(): void {
    if (this.espacio === 'docente') {
      this.router.navigate(['/docente/practicas']);
      return;
    }
    this.router.navigate(this.enEspacioEstudiante() ? ['/estudiante/inicio'] : ['/home']);
  }

  private enEspacioEstudiante(): boolean {
    return this.router.url.split(/[?#]/, 1)[0].startsWith('/estudiante/');
  }

  private leerAvisoOculto(): boolean {
    try {
      return localStorage.getItem(CLAVE_AVISO_PUSH_OCULTO) === '1';
    } catch {
      return false;
    }
  }
}
