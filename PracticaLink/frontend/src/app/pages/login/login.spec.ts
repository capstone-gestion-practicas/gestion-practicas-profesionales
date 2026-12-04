import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { AuthStore } from '../../core/store/auth.store';
import { Login } from './login';

describe('Login', () => {
  let component: Login;
  let fixture: ComponentFixture<Login>;
  let authService: jasmine.SpyObj<AuthService>;
  let router: jasmine.SpyObj<Router>;

  beforeEach(async () => {
    authService = jasmine.createSpyObj<AuthService>(
      'AuthService', ['login', 'registrar', 'obtenerContexto']
    );
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [
        AuthStore,
        { provide: AuthService, useValue: authService },
        { provide: Router, useValue: router }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(Login);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('creates the login screen', () => expect(component).toBeTruthy());

  it('dismisses release notes before navigating home', () => {
    component.novedadesAbiertas = true;
    spyOn(localStorage, 'setItem');

    component.continuarDespuesDeNovedades();

    expect(component.novedadesAbiertas).toBeFalse();
    expect(localStorage.setItem).toHaveBeenCalledWith(
      'practicalink-version-novedades', component.appVersion
    );
    expect(router.navigate).toHaveBeenCalledWith(['/home']);
  });

  it('does not register when passwords differ', () => {
    component.correo = 'usuario@practicalink.cl';
    component.password = '123456.abc';
    component.confirmarPassword = 'otra-clave';

    component.registrarse();

    expect(component.error).toBe('Las contraseñas no coinciden.');
    expect(authService.registrar).not.toHaveBeenCalled();
  });

  it('registers an account without profile data', () => {
    authService.registrar.and.returnValue(of({
      id_usuario: 10, nombre: 'Ana', apellido: 'Pérez',
      correo: 'ana@practicalink.cl', rol: 'ESTUDIANTE'
    }));
    component.modoRegistro = true;
    component.nombre = 'Ana';
    component.apellido = 'Pérez';
    component.correo = 'ana@practicalink.cl';
    component.password = '123456.abc';
    component.confirmarPassword = '123456.abc';

    component.registrarse();

    expect(authService.registrar).toHaveBeenCalledWith({
      nombre: 'Ana', apellido: 'Pérez', correo: 'ana@practicalink.cl', password: '123456.abc'
    });
    expect(component.modoRegistro).toBeFalse();
  });
});
