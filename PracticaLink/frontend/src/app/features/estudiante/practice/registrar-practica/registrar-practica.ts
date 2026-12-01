import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, HostListener, Injector, OnInit, afterNextRender, effect } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators
} from '@angular/forms';
import {
  IonButton,
  IonInput,
  IonItem,
  IonSpinner,
  IonTextarea,
} from '@ionic/angular';
import { Subject, takeUntil } from 'rxjs';
import { ActivatedRoute, Router } from '@angular/router';
import { retornoRegistro } from './retorno-registro';

import { EmpresaLookup, PracticaCreate } from '../../../../core/models/practica.models';
import { RegistroPracticaWorkflowService } from '../../services/registro-practica-workflow.service';
import { PracticaService } from '../../../../core/services/practica.service';
import { AuthStore } from '../../../../core/store/auth.store';
import { formatearRut, limpiarRut, rutValidator } from '../../../../core/validators/rut.validator';

const CAMPOS_PRACTICA = [
  { ruta: 'centro.nombre', campo: 'centroNombre', mensaje: 'Ingresa un nombre de empresa de 2 a 150 caracteres, sin contar espacios al principio o al final.' },
  { ruta: 'centro.rut_empresa', campo: 'rutEmpresa', mensaje: 'Revisa el RUT de la empresa y su dígito verificador.' },
  { ruta: 'centro.correo', campo: 'correo', mensaje: 'Ingresa un correo válido de máximo 150 caracteres.' },
  { ruta: 'centro.telefono', campo: 'telefono', mensaje: 'Revisa el teléfono (máximo 20 caracteres).' },
  { ruta: 'centro.direccion', campo: 'direccion', mensaje: 'Revisa la dirección (máximo 255 caracteres).' },
  { ruta: 'centro.contacto_nombre', campo: 'contactoNombre', mensaje: 'Revisa el nombre del contacto (máximo 100 caracteres).' },
  { ruta: 'centro.contacto_cargo', campo: 'contactoCargo', mensaje: 'Revisa el cargo del contacto (máximo 100 caracteres).' },
  { ruta: 'fecha_inicio', campo: 'fechaInicio', mensaje: 'Revisa la fecha de inicio.' },
  { ruta: 'fecha_termino', campo: 'fechaTermino', mensaje: 'Revisa la fecha de término.' },
  { ruta: 'horas', campo: 'horas', mensaje: 'Ingresa las horas como un número entero mayor que cero, o deja el campo vacío.' },
  { ruta: 'horas_semanales', campo: 'horasSemanales', mensaje: 'Ingresa entre 1 y 45 horas semanales, como número entero, o deja el campo vacío.' },
  { ruta: 'cargo_funcion', campo: 'cargoFuncion', mensaje: 'Revisa el cargo o función (máximo 150 caracteres).' },
  { ruta: 'descripcion', campo: 'descripcion', mensaje: 'Revisa la descripción de funciones.' }
] as const;
type CampoPractica = typeof CAMPOS_PRACTICA[number]['campo'];

function nombreCentroValido(control: AbstractControl<string>): ValidationErrors | null {
  const longitud = control.value.trim().length;
  if (!longitud) return { required: true };
  if (longitud < 2) return { minlength: { requiredLength: 2, actualLength: longitud } };
  if (longitud > 150) return { maxlength: { requiredLength: 150, actualLength: longitud } };
  return null;
}

function horasPositivas(control: AbstractControl<string>): ValidationErrors | null {
  const valor = control.value;
  return valor === '' || (/^\d+$/.test(valor) && Number.isSafeInteger(Number(valor)) && Number(valor) > 0)
    ? null : { horasPositivas: true };
}

@Component({
  selector: 'app-registrar-practica',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, IonItem, IonInput, IonTextarea, IonButton, IonSpinner],
  templateUrl: './registrar-practica.html',
  styleUrl: './registrar-practica.scss'
})
export class RegistrarPractica implements OnInit {
  paso: 1 | 2 | 3 = 1;
  private completado = false;
  readonly titulos = ['Centro de práctica', 'Antecedentes', 'Confirmación'];
  private readonly camposCentro: readonly CampoPractica[] = [
    'rutEmpresa', 'centroNombre', 'correo', 'telefono', 'direccion', 'contactoNombre', 'contactoCargo'
  ];
  private readonly camposAntecedentes: readonly CampoPractica[] = [
    'fechaInicio', 'fechaTermino', 'horas', 'horasSemanales', 'cargoFuncion', 'descripcion'
  ];
  private readonly cambioIdentidad = new Subject<void>();
  private readonly cancelarConsultaEmpresa = new Subject<void>();
  private versionConsultaEmpresa = 0;
  private versionNombreCentro = 0;
  private readonly idUsuario: number | undefined;
  readonly formulario;
  enviando = false;
  consultandoEmpresa = false;
  empresaEncontrada: EmpresaLookup | null = null;
  error = '';
  errorValidacion = '';

  get formularioListo(): boolean {
    return this.formulario.valid && this.fechasValidas() && !this.consultandoEmpresa;
  }

  get puedeBuscarEmpresa(): boolean {
    const control = this.formulario.controls.rutEmpresa;
    return !!control.value.trim() && control.valid && !this.consultandoEmpresa;
  }

  constructor(
    formBuilder: FormBuilder,
    private readonly practicaService: PracticaService,
    private readonly workflow: RegistroPracticaWorkflowService,
    private readonly authStore: AuthStore,
    private readonly router: Router,
    private readonly route: ActivatedRoute,
    private readonly injector: Injector,
    private readonly destroyRef: DestroyRef,
    private readonly elementRef: ElementRef<HTMLElement>
  ) {
    this.idUsuario = this.authStore.contexto()?.usuario.id_usuario;
    effect(() => {
      if (this.authStore.contexto()?.usuario.id_usuario !== this.idUsuario) {
        this.cambioIdentidad.next();
        this.enviando = false;
        this.consultandoEmpresa = false;
      }
    });
    this.formulario = formBuilder.nonNullable.group({
      centroNombre: ['', nombreCentroValido],
      rutEmpresa: ['', rutValidator],
      direccion: [''],
      telefono: [''],
      correo: ['', [Validators.email, Validators.maxLength(150)]],
      contactoNombre: [''],
      contactoCargo: [''],
      fechaInicio: [''],
      fechaTermino: [''],
      horas: ['', horasPositivas],
      horasSemanales: ['', [Validators.min(1), Validators.max(45), Validators.pattern(/^\d+$/)]],
      cargoFuncion: [''],
      descripcion: ['']
    });
    this.formulario.controls.rutEmpresa.valueChanges.pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => this.cambiarRutEmpresa());
    this.formulario.controls.centroNombre.valueChanges.pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => this.versionNombreCentro++);
  }

  ngOnInit(): void {
    if (!this.elegible) {
      this.completado = true;
      void this.volver(true);
    } else this.enfocar();
  }

  get elegible(): boolean {
    const contexto = this.authStore.contexto();
    return this.mismaCuenta() && !!contexto?.perfil && !contexto.practica_actual;
  }

  enviarFormulario(): void {
    if (this.paso === 3) this.registrar();
    else this.siguiente();
  }

  siguiente(): void {
    if (this.enviando || this.consultandoEmpresa || !this.elegible || this.paso === 3) return;
    const campos = this.paso === 1 ? this.camposCentro : this.camposAntecedentes;
    campos.forEach(campo => this.formulario.controls[campo].markAsTouched());
    const invalido = campos.find(campo => this.formulario.controls[campo].invalid)
      ?? (this.paso === 2 && !this.fechasValidas() ? 'fechaTermino' : undefined);
    if (invalido) {
      this.error = 'Revisa los campos indicados antes de continuar.';
      this.enfocar(invalido);
      return;
    }
    this.error = '';
    this.paso = this.paso === 1 ? 2 : 3;
    this.enfocar();
  }

  editarPaso(paso: 1 | 2): void {
    if (this.enviando || paso >= this.paso) return;
    this.paso = paso;
    this.enfocar();
  }

  get datosRegistro(): PracticaCreate {
    const valor = this.formulario.getRawValue();
    return {
      centro: {
        nombre: valor.centroNombre.trim(), rut_empresa: this.opcional(valor.rutEmpresa),
        direccion: this.opcional(valor.direccion), telefono: this.opcional(valor.telefono),
        correo: this.correoOpcional(valor.correo), contacto_nombre: this.opcional(valor.contactoNombre),
        contacto_cargo: this.opcional(valor.contactoCargo)
      },
      fecha_inicio: this.opcional(valor.fechaInicio), fecha_termino: this.opcional(valor.fechaTermino),
      horas: valor.horas ? Number(valor.horas) : null,
      horas_semanales: valor.horasSemanales ? Number(valor.horasSemanales) : null,
      cargo_funcion: this.opcional(valor.cargoFuncion), descripcion: this.opcional(valor.descripcion)
    };
  }

  get resumen(): readonly { etiqueta: string; valor: string | number | null }[] {
    const datos = this.datosRegistro;
    return [
      { etiqueta: 'Empresa', valor: datos.centro.nombre },
      { etiqueta: 'RUT de empresa', valor: datos.centro.rut_empresa },
      { etiqueta: 'Dirección', valor: datos.centro.direccion },
      { etiqueta: 'Teléfono', valor: datos.centro.telefono },
      { etiqueta: 'Correo', valor: datos.centro.correo },
      { etiqueta: 'Nombre del contacto', valor: datos.centro.contacto_nombre },
      { etiqueta: 'Cargo del contacto', valor: datos.centro.contacto_cargo },
      { etiqueta: 'Fecha de inicio', valor: datos.fecha_inicio },
      { etiqueta: 'Fecha de término', valor: datos.fecha_termino },
      { etiqueta: 'Horas', valor: datos.horas },
      { etiqueta: 'Horas semanales', valor: datos.horas_semanales ?? null },
      { etiqueta: 'Cargo o función', valor: datos.cargo_funcion },
      { etiqueta: 'Funciones', valor: datos.descripcion }
    ];
  }

  registrar(): void {
    if (this.destroyRef.destroyed || !this.elegible || this.paso !== 3 || this.enviando || this.consultandoEmpresa) return;
    this.error = '';

    if (this.formulario.invalid || !this.fechasValidas()) {
      this.formulario.markAllAsTouched();
      this.error = 'Revisa los campos obligatorios y las fechas ingresadas.';
      this.enfocarPrimerError();
      return;
    }

    const datos = this.datosRegistro;
    this.errorValidacion = '';
    this.enviando = true;
    this.formulario.disable({ emitEvent: false });
    this.workflow.registrar(datos).pipe(
      takeUntil(this.cambioIdentidad),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: () => {
        if (!this.mismaCuenta()) return;
        this.enviando = false;
        this.completado = true;
        void this.volver(true);
      },
      error: (error: HttpErrorResponse) => {
        if (!this.mismaCuenta()) { this.enviando = false; return; }
        this.enviando = false;
        this.formulario.enable({ emitEvent: false });
        if (error instanceof HttpErrorResponse && error.status === 422) {
          this.mostrarErroresValidacion(error.error);
          this.enfocarPrimerError();
          return;
        }
        this.error = typeof error.error?.detail === 'string'
          ? error.error.detail
          : 'No fue posible registrar la práctica.';
        this.enfocar(undefined, true);
      }
    });
  }

  cancelar(): void {
    if (this.enviando || this.destroyRef.destroyed) return;
    void this.volver();
  }

  private fechasValidas(): boolean {
    const { fechaInicio, fechaTermino } = this.formulario.getRawValue();
    return !fechaInicio || !fechaTermino || fechaTermino >= fechaInicio;
  }

  private opcional(valor: string): string | null {
    const limpio = valor.trim();
    return limpio || null;
  }

  validarCorreo(): void {
    const control = this.formulario.controls.correo;
    control.markAsTouched();
    if (control.invalid) {
      this.error = 'Ingresa un correo válido de máximo 150 caracteres.';
    }
  }

  buscarEmpresa(): void {
    if (this.destroyRef.destroyed || !this.mismaCuenta() || this.enviando) return;
    const control = this.formulario.controls.rutEmpresa;
    const valor = control.value.trim();
    this.cambiarRutEmpresa();
    this.error = '';

    if (!valor) {
      control.markAsTouched();
      this.error = 'Ingresa el RUT de la empresa para buscarla.';
      return;
    }

    control.setValue(formatearRut(valor));
    control.markAsTouched();
    if (control.invalid) {
      this.error = 'Ingresa un RUT de empresa válido con dígito verificador.';
      return;
    }

    const rutConsultado = limpiarRut(control.value);
    const version = this.versionConsultaEmpresa;
    const versionNombre = this.versionNombreCentro;
    const consultaVigente = () => this.mismaCuenta() && version === this.versionConsultaEmpresa
      && limpiarRut(control.value) === rutConsultado;
    this.consultandoEmpresa = true;
    this.practicaService.consultarEmpresa(control.value).pipe(
      takeUntil(this.cancelarConsultaEmpresa),
      takeUntil(this.cambioIdentidad),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: empresa => {
        if (!consultaVigente()) return;
        this.consultandoEmpresa = false;
        if (typeof empresa.rut !== 'string' || limpiarRut(empresa.rut) !== rutConsultado) {
          this.error = 'La respuesta no corresponde al RUT consultado. Puedes ingresar los datos manualmente.';
          return;
        }
        this.empresaEncontrada = empresa;
        if (versionNombre === this.versionNombreCentro) {
          this.formulario.controls.centroNombre.setValue(empresa.razon_social);
          this.formulario.controls.centroNombre.markAsDirty();
        }
      },
      error: (error: HttpErrorResponse) => {
        if (!consultaVigente()) return;
        this.consultandoEmpresa = false;
        if (error.status === 404) {
          this.error = 'No encontramos la empresa. Puedes ingresar sus datos manualmente.';
        } else if (error.status === 503) {
          this.error = 'La consulta no está disponible. Puedes ingresar los datos manualmente.';
        } else {
          this.error = 'No fue posible consultar la empresa. Puedes continuar manualmente.';
        }
      }
    });
  }

  cambiarRutEmpresa(): void {
    this.versionConsultaEmpresa++;
    this.cancelarConsultaEmpresa.next();
    this.consultandoEmpresa = false;
    this.empresaEncontrada = null;
  }

  errorCampo(campo: CampoPractica): string | null {
    const control = this.formulario.controls[campo];
    if (campo === 'fechaTermino' && control.touched && !this.fechasValidas()) return 'La fecha de término no puede ser anterior a la fecha de inicio.';
    if (!control.invalid || !control.touched) return null;
    return CAMPOS_PRACTICA.find(item => item.campo === campo)?.mensaje ?? null;
  }

  private mostrarErroresValidacion(respuesta: unknown): void {
    const detalle: unknown = typeof respuesta === 'object' && respuesta !== null && 'detail' in respuesta
      ? respuesta.detail : null;
    let camposIdentificados = false;
    if (Array.isArray(detalle)) {
      for (const fallo of detalle as unknown[]) {
        if (typeof fallo !== 'object' || fallo === null || !('loc' in fallo) || !Array.isArray(fallo.loc)) continue;
        const ruta: unknown[] = fallo.loc;
        if (ruta[0] !== 'body' || !ruta.every(segmento => typeof segmento === 'string')) continue;
        const campo = CAMPOS_PRACTICA.find(item => item.ruta === ruta.slice(1).join('.'));
        if (!campo) continue;
        const control = this.formulario.controls[campo.campo];
        control.setErrors({ ...control.errors, servidor: true });
        control.markAsTouched();
        camposIdentificados = true;
      }
    }
    // No mostrar msg, input, ctx ni rutas arbitrarias de la respuesta del servidor.
    this.errorValidacion = camposIdentificados
      ? 'Revisa los campos indicados.' : 'No fue posible registrar la práctica.';
    this.error = this.errorValidacion;
  }

  cerrarAviso(): void {
    this.error = '';
  }

  puedeSalir(): boolean {
    if (this.completado || !this.mismaCuenta()) return true;
    if (this.enviando) return false;
    return !this.tieneDatos || window.confirm('Si sales, se descartarán los datos de esta práctica. ¿Quieres continuar?');
  }

  @HostListener('window:beforeunload', ['$event'])
  advertirRecarga(evento: BeforeUnloadEvent): void {
    if (!this.completado && this.mismaCuenta() && (this.enviando || this.tieneDatos)) {
      evento.preventDefault();
      evento.returnValue = '';
    }
  }

  private get tieneDatos(): boolean {
    return Object.values(this.formulario.getRawValue()).some(valor => valor.length > 0);
  }

  private volver(replaceUrl = false): Promise<boolean> {
    return this.router.navigate(['/estudiante', retornoRegistro(this.route.snapshot.queryParamMap.get('retorno'))], { replaceUrl });
  }

  private enfocarPrimerError(): void {
    const invalido = [...this.camposCentro, ...this.camposAntecedentes]
      .find(campo => this.formulario.controls[campo].invalid)
      ?? (!this.fechasValidas() ? 'fechaTermino' : undefined);
    if (invalido) this.paso = this.camposCentro.includes(invalido) ? 1 : 2;
    this.enfocar(invalido, !invalido);
  }

  private enfocar(campo?: CampoPractica, error = false): void {
    afterNextRender(() => {
      if (this.destroyRef.destroyed || !this.mismaCuenta()) return;
      if (campo) void this.elementRef.nativeElement.querySelector<HTMLIonInputElement>(`[formControlName="${campo}"]`)?.setFocus();
      else this.elementRef.nativeElement.querySelector<HTMLElement>(error ? '#registro-error' : '#registro-paso')?.focus();
    }, { injector: this.injector });
  }

  private mismaCuenta(): boolean {
    return this.idUsuario !== undefined && this.authStore.contexto()?.usuario.id_usuario === this.idUsuario;
  }

  private correoOpcional(valor: string): string | null {
    const limpio = valor.trim().toLowerCase();
    return limpio || null;
  }
}
