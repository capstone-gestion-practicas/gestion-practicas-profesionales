import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { ContextoUsuarioResponse } from '../../../../core/models/auth.models';
import { EmpresaLookup } from '../../../../core/models/practica.models';
import { AuthStore } from '../../../../core/store/auth.store';
import { environment } from '../../../../../environments/environment';
import { StudentHome } from '../../home/student-home';
import { StudentPractice } from '../student-practice';
import { RegistrarPractica } from './registrar-practica';

// Solo datos sintéticos; los RUT cubren módulo 11 (90000001-4 y 90000002-2).
export const RUT_A = '90.000.001-4';
export const RUT_B = '90.000.002-2';
export const URL_REGISTRO = `${environment.apiUrl}/practicas`;
export const URL_CONTEXTO = `${environment.apiUrl}/auth/context`;
export const URL_EMPRESA_A = `${environment.apiUrl}/empresas/consulta/${RUT_A}`;
export const URL_EMPRESA_B = `${environment.apiUrl}/empresas/consulta/${RUT_B}`;
export const URL_API = environment.apiUrl;

export const CONTEXTO_INICIAL: ContextoUsuarioResponse = {
  usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.org' },
  roles: ['ESTUDIANTE'],
  perfil: { id_estudiante: 8, rut: RUT_A, carrera: 'Ingeniería en Informática', sede: 'Alameda' },
  practica_actual: null
};

export const CONTEXTO_REGISTRADO: ContextoUsuarioResponse = {
  ...CONTEXTO_INICIAL,
  practica_actual: {
    id_practica: 101, estado: { id_estado: 1, nombre: 'REGISTRADA', es_final: false },
    centro_practica: { id_centro: 22, nombre: 'Centro sintético' },
    fecha_inicio: null, fecha_termino: null, horas: null, horas_semanales: null, cargo_funcion: null
  }
};

export const REGISTRO = {
  id_practica: 101, id_centro: 22, estado: 'REGISTRADA', mensaje: 'Práctica registrada'
};

export function empresa(rut = RUT_A, razon = 'Empresa sintética A'): EmpresaLookup {
  return {
    found: true, rut, dv: rut.slice(-1), razon_social: razon,
    fecha_inicio_actividades: null, giro: null, rubro: null, subrubro: null,
    categoria_tributaria: null, afecta_iva: null, actividades: [], comuna: null,
    region: null, num_trabajadores: null, fuente: 'Proveedor simulado',
    consultado_en: null, cache_vigente: true
  };
}

export interface EscenarioPractica {
  fixture: ComponentFixture<RegistrarPractica>;
  form: RegistrarPractica;
  http: HttpTestingController;
  store: AuthStore;
  router: Router;
}

export async function crearEscenario(confirmacion = true): Promise<EscenarioPractica> {
  await TestBed.configureTestingModule({
    imports: [RegistrarPractica, StudentHome, StudentPractice],
    providers: [provideHttpClient(), provideHttpClientTesting(), provideIonicAngular(), provideRouter([])]
  }).compileComponents();
  const router = TestBed.inject(Router);
  spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));
  const store = TestBed.inject(AuthStore);
  store.setContexto(CONTEXTO_INICIAL);
  const fixture = TestBed.createComponent(RegistrarPractica);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.componentInstance.formulario.controls.centroNombre.setValue('Centro sintético');
  // Las regresiones HTTP ejercitan la confirmación; los specs de etapas empiezan en el paso 1.
  if (confirmacion) fixture.componentInstance.paso = 3;
  return {
    fixture, form: fixture.componentInstance, http: TestBed.inject(HttpTestingController), store, router
  };
}

export function confirmarRegistro(escenario: EscenarioPractica): void {
  const post = escenario.http.expectOne(URL_REGISTRO);
  expect(post.request.method).toBe('POST');
  post.flush(REGISTRO, { status: 201, statusText: 'Created' });
  const get = escenario.http.expectOne(URL_CONTEXTO);
  expect(get.request.method).toBe('GET');
  get.flush(CONTEXTO_REGISTRADO);
}
