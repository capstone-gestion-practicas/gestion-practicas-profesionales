import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { AfterViewInit, Component, DestroyRef, ElementRef, Injector, OnInit, afterNextRender, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthStore } from '../../../../core/store/auth.store';
import { esEspacioGestorDedicado, muestraEspacioGestor } from '../../../../core/navigation/espacio-gestor';
import { RecordatoriosEstudiantes } from '../../../gestor/recordatorios/recordatorios-estudiantes';
import { muestraEspacioAdministrador } from '../../../../core/navigation/espacio-administrador';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonContent,
  IonGrid,
  IonCol,
  IonRow,
  IonSpinner
} from '@ionic/angular';

import { DestinatarioMensajePush } from '../../models/notificacion.models';
import { NotificacionService } from '../../services/notificacion.service';

@Component({
  selector: 'app-envio-notificaciones',
  standalone: true,
  imports: [
    CommonModule,
    RecordatoriosEstudiantes,
    FormsModule,
    IonButton,
    IonCard,
    IonCardContent,
    IonContent,
    IonGrid,
    IonCol,
    IonRow,
    IonSpinner
  ],
  templateUrl: './envio-notificaciones.html',
  styleUrl: './envio-notificaciones.scss'
})
export class EnvioNotificaciones implements OnInit, AfterViewInit {
  get espacioAdmin(): boolean { return muestraEspacioAdministrador(this.authStore.contexto()); }
  private readonly authStore = inject(AuthStore);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly recordatorios = viewChild<ElementRef<HTMLElement>>('recordatorios');
  private readonly injector = inject(Injector);
  private readonly tituloConfirmacion = viewChild<ElementRef<HTMLElement>>('tituloConfirmacion');
  private readonly selectorDestinatario = viewChild<ElementRef<HTMLSelectElement>>('selectorDestinatario');
  private readonly destroyRef = inject(DestroyRef);
  private readonly pestanasAvisos = viewChild<ElementRef<HTMLElement>>('pestanasAvisos');
  private readonly elemento: ElementRef<HTMLElement> = inject(ElementRef);
  pestanaAvisos: 'nuevo' | 'recordatorios' = 'nuevo';

  get destinatarioSeleccionado(): DestinatarioMensajePush | undefined {
    return this.destinatarios.find(item => item.id_usuario === Number(this.destinatarioId));
  }

  seleccionarPestana(pestana: 'nuevo' | 'recordatorios'): void {
    const fragmento = pestana === 'recordatorios' ? 'recordatorios' : undefined;
    if (!this.espacioGestor || (this.route?.snapshot.fragment || undefined) === fragmento) return;
    void this.router.navigate([], {
      relativeTo: this.route, fragment: fragmento, preserveFragment: false, queryParamsHandling: 'preserve'
    });
  }

  private aplicarFragmento(fragmento: string | null): void {
    const siguiente = fragmento === 'recordatorios' ? 'recordatorios' : 'nuevo';
    if (this.pestanaAvisos === siguiente) return;
    const raiz = this.elemento.nativeElement;
    const activo = raiz.ownerDocument.activeElement;
    const panelAnterior = raiz.querySelector(this.pestanaAvisos === 'nuevo' ? '#aviso-panel-nuevo' : '#recordatorios');
    const recuperarFoco = !!activo && (panelAnterior?.contains(activo) || this.pestanasAvisos()?.nativeElement.contains(activo));
    this.pestanaAvisos = siguiente;
    afterNextRender(() => {
      if (!this.espacioGestor || this.pestanaAvisos !== siguiente) return;
      // Evita dejar el foco en el panel que acaba de ocultarse al recorrer el historial.
      if (recuperarFoco) this.pestanasAvisos()?.nativeElement.querySelector<HTMLButtonElement>(`#aviso-tab-${siguiente}`)?.focus();
      else if (siguiente === 'recordatorios') this.recordatorios()?.nativeElement.scrollIntoView({ block: 'start' });
    }, { injector: this.injector });
  }

  tecladoPestanas(evento: KeyboardEvent): void {
    let destino: 'nuevo' | 'recordatorios';
    switch (evento.key) {
      case 'ArrowRight': case 'ArrowLeft': destino = this.pestanaAvisos === 'nuevo' ? 'recordatorios' : 'nuevo'; break;
      case 'Home': destino = 'nuevo'; break;
      case 'End': destino = 'recordatorios'; break;
      default: return;
    }
    evento.preventDefault();
    this.seleccionarPestana(destino);
    this.pestanasAvisos()?.nativeElement.querySelector<HTMLButtonElement>(`#aviso-tab-${destino}`)?.focus();
  }

  ngAfterViewInit(): void {
    if (this.route?.snapshot.fragment === 'recordatorios') this.recordatorios()?.nativeElement.scrollIntoView({ block: 'start' });
  }
  destinatarios: DestinatarioMensajePush[] = [];
  modoEnvio: 'individual' | 'broadcast' = 'individual';
  destinatarioId = '';
  titulo = '';
  mensaje = '';
  cargandoDestinatarios = true;
  enviando = false;
  get espacioGestor(): boolean { return muestraEspacioGestor(this.authStore.contexto()); }
  estadoEnvio = '';
  error = '';
  confirmacion: { id_usuario: number; nombre: string; titulo: string; mensaje: string } | null = null;

  constructor(
    private readonly servicio: NotificacionService,
    private readonly router: Router
  ) {}

  ngOnInit(): void {
    if (this.espacioGestor && this.route?.snapshot.fragment === 'recordatorios') this.pestanaAvisos = 'recordatorios';
    this.route?.fragment?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(fragment => {
      if (this.espacioGestor) this.aplicarFragmento(fragment);
    });
    this.cargarDestinatarios();
  }

  cargarDestinatarios(): void {
    this.cargandoDestinatarios = true;
    this.error = '';
    this.servicio.listarDestinatariosPush().subscribe({
      next: destinatarios => {
        this.destinatarios = destinatarios;
        this.cargandoDestinatarios = false;
      },
      error: () => {
        this.error = 'No fue posible cargar los estudiantes activos.';
        this.cargandoDestinatarios = false;
      }
    });
  }

  enviar(): void {
    if (this.enviando || this.confirmacion) return;
    const titulo = this.titulo.trim();
    const mensaje = this.mensaje.trim();
    this.estadoEnvio = '';
    this.error = '';

    if (!titulo || !mensaje) {
      this.error = 'Completa el título y el mensaje.';
      return;
    }

    if (this.modoEnvio === 'broadcast') {
      if (!this.destinatarios.length) {
        this.error = 'No hay estudiantes activos para el envío.';
        return;
      }
      const alcance = this.espacioGestor
        ? `¿Enviar este aviso a todos los estudiantes activos? ${this.destinatarios.length} en la última consulta; la cantidad puede cambiar durante el procesamiento.`
        : `¿Enviar este mensaje a los ${this.destinatarios.length} estudiantes activos?`;
      if (!window.confirm(`${alcance}\n\nTítulo: ${titulo}\nMensaje: ${mensaje}`)) {
        return;
      }

      this.enviando = true;
      this.servicio.enviarBroadcastPersonalizado({ titulo, mensaje }).subscribe({
        next: respuesta => this.completarEnvio(respuesta.mensaje),
        error: error => this.fallarEnvio(error, 'No fue posible enviar el mensaje a todos los estudiantes.')
      });
      return;
    }

    const idUsuario = Number(this.destinatarioId);
    const destinatario = this.destinatarios.find(item => item.id_usuario === idUsuario);
    if (!Number.isSafeInteger(idUsuario) || idUsuario <= 0 || !destinatario) {
      this.error = 'Selecciona un estudiante.';
      return;
    }

    this.confirmacion = { id_usuario: idUsuario, nombre: destinatario.nombre, titulo, mensaje };
    afterNextRender(() => requestAnimationFrame(() => this.tituloConfirmacion()?.nativeElement.focus()), { injector: this.injector });
  }

  cancelarRevision(): void {
    this.confirmacion = null;
    afterNextRender(() => requestAnimationFrame(() => this.selectorDestinatario()?.nativeElement.focus()), { injector: this.injector });
  }

  confirmarEnvio(): void {
    if (this.enviando || !this.confirmacion) return;
    const { id_usuario, titulo, mensaje } = this.confirmacion;
    this.confirmacion = null;
    this.enviando = true;
    this.servicio.enviarMensajePersonalizado({ id_usuario, titulo, mensaje }).subscribe({
      next: respuesta => this.completarEnvio(respuesta.mensaje),
      error: error => this.fallarEnvio(error, 'No fue posible enviar el mensaje.')
    });
  }

  mostrarVolver(): boolean {
    return !esEspacioGestorDedicado(this.authStore.obtenerContextoActual());
  }

  volver(): void {
    void this.router.navigate(['/home']);
  }

  private completarEnvio(mensaje: string): void {
    this.enviando = false;
    this.estadoEnvio = mensaje;
    this.titulo = '';
    this.mensaje = '';
    if (this.modoEnvio === 'individual') this.destinatarioId = '';
  }

  private fallarEnvio(error: HttpErrorResponse, mensajePredeterminado: string): void {
    this.enviando = false;
    this.error = typeof error.error?.detail === 'string'
      ? error.error.detail
      : mensajePredeterminado;
  }
}
