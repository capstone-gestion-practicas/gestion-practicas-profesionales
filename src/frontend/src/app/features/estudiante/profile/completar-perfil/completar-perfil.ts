import {
  Component, DestroyRef, ElementRef, HostListener, Injector, OnInit,
  afterNextRender, inject, signal, viewChild
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, ValidationErrors, ValidatorFn
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthStore } from '../../../../core/store/auth.store';
import { formatearRut, rutValido } from '../../../../core/validators/rut.validator';
import { PerfilEstudianteWorkflowService } from '../../services/perfil-estudiante-workflow.service';
import { retornoPerfil } from './retorno-perfil';
import { CARRERAS_ALAMEDA, CATALOGO_CARRERAS, CarreraCatalogo, esCarreraCatalogada } from '../../data/carreras';

type CampoPerfil = 'rut' | 'carrera' | 'sede' | 'telefono' | 'direccion';

/** Pydantic cuenta caracteres Unicode y valida los valores que se enviarán tras trim. */
function longitud(minimo: number, maximo: number): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null => {
    const cantidad = Array.from(control.value.trim()).length;
    if (!cantidad && minimo) return { required: true };
    if (cantidad < minimo) return { minimo };
    return cantidad > maximo ? { maximo } : null;
  };
}

function rutObligatorio(control: AbstractControl<string>): ValidationErrors | null {
  if (!control.value.trim()) return { required: true };
  return rutValido(control.value) ? null : { rut: true };
}

function carreraCatalogada(control: AbstractControl<string>): ValidationErrors | null {
  return !control.value || esCarreraCatalogada(control.value) ? null : { catalogo: true };
}

function normalizarBusqueda(valor: string): string {
  return valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('es');
}

@Component({
  selector: 'app-completar-perfil',
  standalone: true,
  imports: [ReactiveFormsModule],
  templateUrl: './completar-perfil.html',
  styleUrl: './completar-perfil.scss'
})
export class CompletarPerfil implements OnInit {
  private readonly auth = inject(AuthStore);
  private readonly workflow = inject(PerfilEstudianteWorkflowService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly titulo = viewChild<ElementRef<HTMLHeadingElement>>('titulo');
  private readonly idUsuario = this.auth.contexto()?.usuario.id_usuario;
  private completado = false;

  readonly contexto = this.auth.contexto;
  readonly guardando = signal(false);
  readonly error = signal('');
  readonly carreraAbierta = signal(false);
  readonly indiceCarreraActivo = signal(-1);
  readonly sedeFija = CATALOGO_CARRERAS.sede;
  readonly formulario = this.fb.group({
    rut: ['', rutObligatorio], carrera: ['', [longitud(2, 150), carreraCatalogada]],
    busquedaCarrera: [''], sede: [this.sedeFija, longitud(2, 100)],
    telefono: ['', longitud(0, 20)], direccion: ['', longitud(0, 255)]
  });
  readonly campos: readonly {
    clave: CampoPerfil; etiqueta: string; obligatorio: boolean; tipo: string; autocomplete: string; ayuda: string;
  }[] = [
    { clave: 'rut', etiqueta: 'RUT', obligatorio: true, tipo: 'text', autocomplete: 'off', ayuda: 'Con o sin puntos; incluye el dígito verificador.' },
    { clave: 'carrera', etiqueta: 'Carrera', obligatorio: true, tipo: 'text', autocomplete: 'off', ayuda: 'Busca y selecciona una carrera del catálogo de Sede Alameda.' },
    { clave: 'sede', etiqueta: 'Sede', obligatorio: true, tipo: 'text', autocomplete: 'off', ayuda: 'Sede definida para este registro.' },
    { clave: 'telefono', etiqueta: 'Teléfono', obligatorio: false, tipo: 'tel', autocomplete: 'tel', ayuda: 'Opcional. Máximo 20 caracteres.' },
    { clave: 'direccion', etiqueta: 'Dirección', obligatorio: false, tipo: 'text', autocomplete: 'street-address', ayuda: 'Opcional. Máximo 255 caracteres.' }
  ];

  constructor() {
    afterNextRender(() => this.titulo()?.nativeElement.focus());
    this.formulario.controls.busquedaCarrera.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.formulario.controls.carrera.setValue('');
      this.indiceCarreraActivo.set(-1);
      this.carreraAbierta.set(!this.guardando() && this.cuentaVigente);
    });
  }

  ngOnInit(): void {
    if (this.contexto()?.perfil) {
      this.completado = true;
      void this.volver(true);
    }
  }

  get cuentaVigente(): boolean {
    return this.idUsuario !== undefined && this.contexto()?.usuario.id_usuario === this.idUsuario;
  }

  get carrerasFiltradas(): readonly CarreraCatalogo[] {
    const busqueda = normalizarBusqueda(this.formulario.controls.busquedaCarrera.value);
    return CARRERAS_ALAMEDA.filter(carrera => normalizarBusqueda(`${carrera.nombre} ${carrera.escuela}`).includes(busqueda));
  }

  opcionCarreraId(carrera: CarreraCatalogo): string {
    return `perfil-carrera-opcion-${CARRERAS_ALAMEDA.indexOf(carrera)}`;
  }

  get carreraActivaId(): string | null {
    const carrera = this.carrerasFiltradas[this.indiceCarreraActivo()];
    return this.carreraAbierta() && carrera ? this.opcionCarreraId(carrera) : null;
  }

  abrirCarreras(): void {
    if (!this.guardando() && this.cuentaVigente) {
      this.carreraAbierta.set(true);
      this.indiceCarreraActivo.set(-1);
    }
  }

  cerrarCarreras(): void {
    this.carreraAbierta.set(false);
    this.indiceCarreraActivo.set(-1);
  }

  salirDelSelector(evento: FocusEvent): void {
    const contenedor = evento.currentTarget as HTMLElement;
    const destino = evento.relatedTarget;
    if (!(destino instanceof Node) || !contenedor.contains(destino)) {
      this.formulario.controls.carrera.markAsTouched();
      this.cerrarCarreras();
    }
  }

  seleccionarCarrera(nombre: string): void {
    if (this.guardando() || !this.cuentaVigente || !esCarreraCatalogada(nombre)) return;
    this.formulario.controls.busquedaCarrera.setValue(nombre, { emitEvent: false });
    this.formulario.controls.carrera.setValue(nombre);
    this.formulario.controls.carrera.markAsDirty();
    this.formulario.controls.carrera.markAsTouched();
    this.elemento.nativeElement.querySelector<HTMLElement>('#perfil-carrera')?.focus();
    this.cerrarCarreras();
  }

  navegarCarreras(evento: KeyboardEvent): void {
    if (this.guardando() || !this.cuentaVigente || evento.isComposing) return;
    if (evento.key === 'Tab') {
      this.formulario.controls.carrera.markAsTouched();
      this.cerrarCarreras();
    } else if (evento.key === 'Escape' && this.carreraAbierta()) {
      evento.preventDefault();
      this.cerrarCarreras();
    } else if (evento.key === 'Enter' && this.carreraAbierta()) {
      evento.preventDefault();
      const carrera = this.carrerasFiltradas[this.indiceCarreraActivo()];
      if (carrera) this.seleccionarCarrera(carrera.nombre);
    } else if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault();
      this.carreraAbierta.set(true);
      const cantidad = this.carrerasFiltradas.length;
      const actual = this.indiceCarreraActivo();
      this.indiceCarreraActivo.set(!cantidad ? -1 : actual < 0
        ? evento.key === 'ArrowDown' ? 0 : cantidad - 1
        : (actual + (evento.key === 'ArrowDown' ? 1 : -1) + cantidad) % cantidad);
      afterNextRender(() => {
        if (this.carreraActivaId) this.elemento.nativeElement.querySelector<HTMLElement>(`#${this.carreraActivaId}`)?.scrollIntoView({ block: 'nearest' });
      }, { injector: this.injector });
    }
  }

  errorCampo(campo: CampoPerfil): string {
    const control = this.formulario.controls[campo];
    if (!control.touched || !control.errors) return '';
    if (control.hasError('required')) return campo === 'carrera' ? 'Selecciona una carrera del catálogo.' : 'Este campo es obligatorio.';
    if (control.hasError('rut')) return 'Ingresa un RUT válido con dígito verificador.';
    if (control.hasError('minimo')) return `Ingresa al menos ${control.getError('minimo')} caracteres.`;
    if (control.hasError('maximo')) return `No superes los ${control.getError('maximo')} caracteres.`;
    if (control.hasError('catalogo')) return 'Selecciona una carrera del catálogo.';
    return control.hasError('servidor') ? 'Revisa este dato e inténtalo nuevamente.' : '';
  }

  guardar(): void {
    if (!this.cuentaVigente || this.guardando() || this.completado || this.contexto()?.perfil) return;
    this.error.set('');
    if (this.formulario.invalid) {
      this.formulario.markAllAsTouched();
      this.enfocarError();
      return;
    }
    const valor = this.formulario.getRawValue();
    this.cerrarCarreras();
    this.guardando.set(true);
    this.formulario.disable({ emitEvent: false });
    this.workflow.completar({
      rut: formatearRut(valor.rut.trim()), carrera: valor.carrera.trim(), sede: this.sedeFija,
      telefono: valor.telefono.trim() || null, direccion: valor.direccion.trim() || null
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.completado = true;
        this.guardando.set(false);
        void this.volver(true);
      },
      error: (causa: unknown) => {
        this.guardando.set(false);
        this.formulario.enable({ emitEvent: false });
        this.mostrarError(causa);
        this.enfocarError();
      }
    });
  }

  cancelar(): void {
    if (!this.guardando()) void this.volver();
  }

  puedeSalir(): boolean {
    // El formulario no debe impedir cerrar sesión ni conservar los datos de otra cuenta.
    if (this.completado || this.contexto()?.usuario.id_usuario !== this.idUsuario) return true;
    if (this.guardando()) return false;
    return !this.tieneDatos || window.confirm('Si sales, se descartarán los datos de este formulario. ¿Quieres continuar?');
  }

  @HostListener('window:beforeunload', ['$event'])
  advertirRecarga(evento: BeforeUnloadEvent): void {
    if (!this.completado && this.contexto()?.usuario.id_usuario === this.idUsuario
        && (this.guardando() || this.tieneDatos)) {
      evento.preventDefault();
      evento.returnValue = '';
    }
  }

  private get tieneDatos(): boolean {
    const { rut, carrera, busquedaCarrera, telefono, direccion } = this.formulario.getRawValue();
    return [rut, carrera, busquedaCarrera, telefono, direccion].some(valor => valor.length > 0);
  }

  private volver(replaceUrl = false): Promise<boolean> {
    const destino = retornoPerfil(this.route.snapshot.queryParamMap.get('retorno'));
    return this.router.navigate(['/estudiante', destino], { replaceUrl });
  }

  private enfocarError(): void {
    afterNextRender(() => {
      const campo = this.campos.find(item => this.formulario.controls[item.clave].invalid);
      this.elemento.nativeElement.querySelector<HTMLElement>(campo ? `#perfil-${campo.clave}` : '#perfil-error')?.focus();
    }, { injector: this.injector });
  }

  private mostrarError(causa: unknown): void {
    let detalle: unknown;
    if (typeof causa === 'object' && causa !== null && 'error' in causa) {
      const respuesta = causa.error;
      if (typeof respuesta === 'object' && respuesta !== null && 'detail' in respuesta) detalle = respuesta.detail;
    }
    if (Array.isArray(detalle)) {
      const errores: unknown[] = detalle;
      for (const fallo of errores) {
        if (typeof fallo !== 'object' || fallo === null || !('loc' in fallo) || !Array.isArray(fallo.loc)) continue;
        const ubicacion: unknown[] = fallo.loc;
        const campo = this.campos.find(item => item.clave === ubicacion[ubicacion.length - 1]);
        if (campo) {
          const control = this.formulario.controls[campo.clave];
          control.setErrors({ ...control.errors, servidor: true });
          control.markAsTouched();
        }
      }
      this.error.set('Revisa los campos indicados.');
    } else {
      this.error.set(typeof detalle === 'string' ? detalle : 'No fue posible completar el perfil. Intenta nuevamente.');
    }
  }
}
