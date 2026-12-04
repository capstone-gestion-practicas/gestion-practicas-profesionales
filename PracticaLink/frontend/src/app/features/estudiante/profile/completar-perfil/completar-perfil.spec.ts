import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { ContextoUsuarioResponse } from '../../../../core/models/auth.models';
import { AuthStore } from '../../../../core/store/auth.store';
import { PerfilEstudianteWorkflowService } from '../../services/perfil-estudiante-workflow.service';
import { renderizarEnViewport } from '../../../../shared/testing/renderizar-viewport';
import { CompletarPerfil } from './completar-perfil';

describe('CompletarPerfil · formulario dedicado', () => {
  let fixture: ComponentFixture<CompletarPerfil>;
  let pagina: CompletarPerfil;
  let workflow: jasmine.SpyObj<PerfilEstudianteWorkflowService>;
  let router: jasmine.SpyObj<Router>;
  let frame: HTMLIFrameElement | undefined;
  const contexto: ContextoUsuarioResponse = {
    usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
    roles: ['ESTUDIANTE'], perfil: null, practica_actual: null
  };
  const completo: ContextoUsuarioResponse = {
    ...contexto, perfil: { id_estudiante: 8, rut: '90.000.001-4', carrera: 'Ingeniería', sede: 'Central' }
  };

  beforeEach(() => {
    workflow = jasmine.createSpyObj<PerfilEstudianteWorkflowService>('Workflow', ['completar']);
    workflow.completar.and.returnValue(of(completo));
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.returnValue(Promise.resolve(true));
    TestBed.configureTestingModule({ imports: [CompletarPerfil], providers: [
      { provide: PerfilEstudianteWorkflowService, useValue: workflow },
      { provide: Router, useValue: router },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ retorno: 'mi-practica' }) } } }
    ] });
    TestBed.inject(AuthStore).setContexto(contexto);
  });

  afterEach(async () => {
    fixture?.destroy();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    frame?.remove(); frame = undefined;
  });

  function crear(): HTMLElement {
    fixture = TestBed.createComponent(CompletarPerfil);
    pagina = fixture.componentInstance;
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  function datosValidos(): void {
    pagina.formulario.patchValue({ rut: '90000001-4', telefono: ' ', direccion: ' Calle 1 ' });
    pagina.seleccionarCarrera('Ingeniería en Informática');
  }

  function escribirCarrera(root: HTMLElement, valor: string): HTMLInputElement {
    const input = root.querySelector<HTMLInputElement>('#perfil-carrera')!;
    input.focus(); input.value = valor;
    input.dispatchEvent(new Event('input', { bubbles: true })); fixture.detectChanges();
    return input;
  }

  function tecla(input: HTMLInputElement, key: string): KeyboardEvent {
    const evento = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    input.dispatchEvent(evento); fixture.detectChanges();
    return evento;
  }

  it('muestra Alameda en solo lectura sin considerar la sede fija como un borrador', () => {
    const root = crear();
    const sede = root.querySelector<HTMLInputElement>('#perfil-sede')!;
    expect(sede.value).toBe('Alameda');
    expect(sede.readOnly).toBeTrue();
    expect(sede.disabled).toBeFalse();
    expect(root.querySelector('label[for="perfil-sede"]')!.textContent).toContain('solo lectura');
    const confirmar = spyOn(window, 'confirm');
    expect(pagina.puedeSalir()).toBeTrue();
    expect(confirmar).not.toHaveBeenCalled();
    const evento = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    pagina.advertirRecarga(evento);
    expect(evento.defaultPrevented).toBeFalse();
  });

  it('fuerza Alameda en el payload aunque se altere el DOM mediante código', () => {
    const root = crear(); datosValidos();
    const sede = root.querySelector<HTMLInputElement>('#perfil-sede')!;
    sede.value = 'Otra sede';
    sede.dispatchEvent(new Event('input', { bubbles: true }));
    pagina.guardar();
    expect(workflow.completar).toHaveBeenCalledOnceWith({
      rut: '90.000.001-4', carrera: 'Ingeniería en Informática', sede: 'Alameda',
      telefono: null, direccion: 'Calle 1'
    });
  });

  it('retira la ayuda visual redundante tras seleccionar y la recupera al editar', () => {
    const root = crear();
    expect(root.querySelector('#perfil-carrera-ayuda')).not.toBeNull();
    pagina.seleccionarCarrera('Ingeniería en Informática'); fixture.detectChanges();
    expect(root.querySelector('#perfil-carrera-ayuda')).toBeNull();
    const input = root.querySelector<HTMLInputElement>('#perfil-carrera')!;
    expect(input.getAttribute('aria-describedby')).toBeNull();
    expect(root.querySelector('.resultado-carreras')!.classList.contains('solo-lectores')).toBeTrue();
    expect(root.querySelector('.resultado-carreras')!.textContent).toContain('Carrera seleccionada: Ingeniería en Informática');
    escribirCarrera(root, 'Auditoria');
    expect(root.querySelector('#perfil-carrera-ayuda')).not.toBeNull();
    expect(input.getAttribute('aria-describedby')).toContain('perfil-carrera-ayuda');
    expect(root.querySelector('.resultado-carreras')!.classList.contains('solo-lectores')).toBeFalse();
  });

  // Cuerpos sintéticos elegidos para cubrir DV numérico, 0 y K calculados por módulo 11.
  for (const [rut, normalizado] of [
    ['90000001-4', '90.000.001-4'], ['90.000.003-0', '90.000.003-0'],
    ['90000009-k', '90.000.009-K']
  ]) {
    it(`acepta el RUT sintético matemáticamente válido ${rut} sin eludir validaciones`, () => {
      crear(); datosValidos(); pagina.formulario.controls.rut.setValue(rut);
      expect(pagina.formulario.controls.rut.valid).toBeTrue();
      expect(pagina.formulario.valid).toBeTrue();
      pagina.guardar();
      expect(workflow.completar).toHaveBeenCalledOnceWith({
        rut: normalizado, carrera: 'Ingeniería en Informática', sede: 'Alameda', telefono: null, direccion: 'Calle 1'
      });
    });
  }

  for (const rut of ['90000001-0', '90000009-1', '90.000.A01-4']) {
    it(`rechaza el RUT sintético inválido ${rut} con mensaje asociado al campo`, async () => {
      const root = crear(); datosValidos(); pagina.formulario.controls.rut.setValue(rut);
      pagina.guardar(); fixture.detectChanges(); await fixture.whenStable();
      expect(root.querySelector('#perfil-rut-error')!.textContent).toBe('Ingresa un RUT válido con dígito verificador.');
      expect(root.querySelector('#perfil-rut')!.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement?.id).toBe('perfil-rut');
      expect(workflow.completar).not.toHaveBeenCalled();
    });
  }

  it('busca sin mayúsculas ni tildes por nombre y escuela, sin seleccionar automáticamente', () => {
    const root = crear();
    const input = escribirCarrera(root, 'INFORMATICA');
    const opciones = root.querySelectorAll('[role="option"]');
    expect(opciones.length).toBe(1);
    expect(opciones[0].textContent).toContain('Ingeniería en Informática');
    expect(opciones[0].textContent).toContain('Informática y Telecomunicaciones');
    expect(pagina.formulario.controls.carrera.value).toBe('');
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    escribirCarrera(root, 'administracion y negocios');
    expect(root.querySelectorAll('[role="option"]').length).toBe(6);
    escribirCarrera(root, 'zzzzz');
    expect(root.querySelectorAll('[role="option"]').length).toBe(0);
    expect(root.querySelector('.resultado-carreras')!.textContent).toContain('No hay coincidencias');
    tecla(input, 'ArrowDown'); tecla(input, 'Enter');
    expect(pagina.formulario.controls.carrera.value).toBe('');
    expect(workflow.completar).not.toHaveBeenCalled();
  });

  it('confirma por clic la opción canónica y descarta selección al editar el texto', () => {
    const root = crear();
    const input = escribirCarrera(root, 'informatica');
    root.querySelector<HTMLElement>('[role="option"]')!.click(); fixture.detectChanges();
    expect(pagina.formulario.controls.carrera.value).toBe('Ingeniería en Informática');
    expect(input.value).toBe('Ingeniería en Informática');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(input);
    escribirCarrera(root, 'Auditoria');
    expect(pagina.formulario.controls.carrera.value).toBe('');
    expect(pagina.formulario.controls.carrera.invalid).toBeTrue();
    escribirCarrera(root, '');
    expect(pagina.formulario.controls.carrera.value).toBe('');
  });

  it('recorre con flechas sin confirmar, Enter selecciona y Tab/Escape cierran sin selección', () => {
    const root = crear();
    const input = escribirCarrera(root, 'construccion');
    expect(tecla(input, 'ArrowDown').defaultPrevented).toBeTrue();
    let activa = document.getElementById(input.getAttribute('aria-activedescendant')!)!;
    expect(activa.textContent).toContain('Técnico Modelador Proyectista');
    expect(activa.getAttribute('aria-selected')).toBe('false');
    expect(document.activeElement).toBe(input);
    expect(pagina.formulario.controls.carrera.value).toBe('');
    tecla(input, 'ArrowDown'); tecla(input, 'ArrowUp');
    activa = document.getElementById(input.getAttribute('aria-activedescendant')!)!;
    expect(activa.textContent).toContain('Técnico Modelador Proyectista');
    expect(tecla(input, 'Enter').defaultPrevented).toBeTrue();
    expect(pagina.formulario.controls.carrera.value).toBe('Técnico Modelador Proyectista');
    escribirCarrera(root, 'Auditoría');
    tecla(input, 'ArrowUp'); tecla(input, 'Escape');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(pagina.formulario.controls.carrera.value).toBe('');
    input.click(); fixture.detectChanges();
    expect(tecla(input, 'Tab').defaultPrevented).toBeFalse();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    expect(pagina.formulario.controls.carrera.value).toBe('');
    expect(pagina.errorCampo('carrera')).toContain('Selecciona una carrera');
  });

  it('no confirma un texto exacto escrito sin elegir opción ni permite valores arbitrarios', () => {
    const root = crear();
    const input = escribirCarrera(root, 'Ingeniería en Informática');
    tecla(input, 'Enter');
    expect(pagina.formulario.controls.carrera.value).toBe('');
    pagina.formulario.patchValue({ rut: '90000001-4', sede: 'Alameda' });
    pagina.guardar(); expect(workflow.completar).not.toHaveBeenCalled();
    pagina.formulario.controls.carrera.setValue('Carrera inventada');
    expect(pagina.formulario.controls.carrera.hasError('catalogo')).toBeTrue();
    pagina.guardar(); expect(workflow.completar).not.toHaveBeenCalled();
    pagina.seleccionarCarrera('Otra');
    expect(pagina.formulario.controls.carrera.value).toBe('Carrera inventada');
  });

  it('protege el borrador de búsqueda sin selección y cierra al salir del selector', () => {
    const root = crear();
    const confirmar = spyOn(window, 'confirm').and.returnValue(false);
    const input = escribirCarrera(root, 'patrimonio');
    expect(pagina.formulario.controls.carrera.value).toBe('');
    expect(pagina.puedeSalir()).toBeFalse();
    expect(confirmar).toHaveBeenCalledTimes(1);
    root.querySelector<HTMLInputElement>('#perfil-sede')!.focus(); fixture.detectChanges();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(pagina.formulario.controls.busquedaCarrera.value).toBe('patrimonio');
  });

  it('sustituye la validación del modal: obligatorios, RUT y foco en el primer error', async () => {
    const root = crear();
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges(); await fixture.whenStable();
    expect(pagina.errorCampo('rut')).toContain('obligatorio');
    expect(pagina.errorCampo('carrera')).toContain('Selecciona una carrera');
    expect(pagina.formulario.controls.sede.value).toBe('Alameda');
    expect(pagina.errorCampo('sede')).toBe('');
    expect(document.activeElement?.id).toBe('perfil-rut');
    expect(root.querySelector('#perfil-rut')!.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('#perfil-rut')!.getAttribute('aria-describedby')).toContain('perfil-rut-error');
    datosValidos(); pagina.formulario.controls.rut.setValue('90000001-0'); pagina.guardar();
    expect(pagina.errorCampo('rut')).toContain('dígito verificador');
    expect(workflow.completar).not.toHaveBeenCalled();
  });

  it('normaliza los datos y conserva la operación de creación del workflow', () => {
    crear(); datosValidos(); pagina.guardar();
    expect(workflow.completar).toHaveBeenCalledOnceWith({
      rut: '90.000.001-4', carrera: 'Ingeniería en Informática', sede: 'Alameda', telefono: null, direccion: 'Calle 1'
    });
    expect(router.navigate).toHaveBeenCalledWith(['/estudiante', 'mi-practica'], { replaceUrl: true });
    expect(pagina.puedeSalir()).toBeTrue();
  });

  it('alinea mínimos, máximos y espacios con los valores enviados a FastAPI', () => {
    crear(); datosValidos();
    for (const [campo, maximo] of [['carrera', 150], ['telefono', 20], ['direccion', 255]] as const) {
      const control = pagina.formulario.controls[campo];
      control.setValue(' ' + 'a'.repeat(maximo) + ' ');
      if (campo === 'carrera') {
        expect(control.hasError('maximo')).toBeFalse();
        expect(control.hasError('catalogo')).toBeTrue();
      } else expect(control.valid).withContext(campo).toBeTrue();
      control.setValue('a'.repeat(maximo + 1));
      expect(control.hasError('maximo')).withContext(campo).toBeTrue();
      control.setValue('a'.repeat(maximo));
    }
    for (const campo of ['carrera'] as const) {
      pagina.formulario.controls[campo].setValue(' a ');
      expect(pagina.formulario.controls[campo].hasError('minimo')).toBeTrue();
      pagina.formulario.controls[campo].setValue('   ');
      expect(pagina.formulario.controls[campo].hasError('required')).toBeTrue();
    }
    expect(workflow.completar).not.toHaveBeenCalled();
  });

  it('cuenta caracteres Unicode, sin recortar por unidades UTF-16 del maxlength nativo', () => {
    const root = crear();
    const direccion = pagina.formulario.controls.direccion;
    direccion.setValue('🎓'.repeat(255)); expect(direccion.valid).toBeTrue();
    direccion.setValue('🎓'.repeat(256)); expect(direccion.hasError('maximo')).toBeTrue();
    const carrera = pagina.formulario.controls.carrera;
    carrera.setValue('🎓'.repeat(150)); expect(carrera.hasError('maximo')).toBeFalse();
    expect(carrera.hasError('catalogo')).toBeTrue();
    carrera.setValue('🎓'.repeat(151)); expect(carrera.hasError('maximo')).toBeTrue();
    expect(root.querySelector('#perfil-direccion')!.hasAttribute('maxlength')).toBeFalse();
  });

  it('bloquea campos, doble envío y salida mientras guarda, anunciando el estado', () => {
    const pendiente = new Subject<ContextoUsuarioResponse>();
    workflow.completar.and.returnValue(pendiente);
    const root = crear(); datosValidos(); pagina.guardar(); pagina.guardar(); fixture.detectChanges();
    expect(workflow.completar).toHaveBeenCalledTimes(1);
    pagina.seleccionarCarrera('Auditoría');
    pagina.abrirCarreras();
    tecla(root.querySelector<HTMLInputElement>('#perfil-carrera')!, 'ArrowDown');
    expect(pagina.carreraAbierta()).toBeFalse();
    expect(pagina.formulario.controls.carrera.value).toBe('Ingeniería en Informática');
    expect(pagina.formulario.controls.busquedaCarrera.value).toBe('Ingeniería en Informática');
    expect(root.querySelector('form')!.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('[role="status"]')!.textContent).toContain('Guardando perfil');
    expect(root.querySelector('button[type="submit"]')!.textContent).toContain('Guardando perfil');
    for (const input of root.querySelectorAll<HTMLInputElement>('input')) expect(input.disabled).toBeTrue();
    expect(pagina.puedeSalir()).toBeFalse();
    pagina.cancelar(); expect(router.navigate).not.toHaveBeenCalled();
    TestBed.inject(AuthStore).limpiar(); expect(pagina.puedeSalir()).toBeTrue();
  });

  it('conserva los datos y enfoca el error recuperable del workflow', async () => {
    workflow.completar.and.returnValue(throwError(() => ({ error: { detail: 'Perfil guardado; reintenta solo la consulta.' } })));
    const root = crear(); datosValidos(); pagina.guardar(); fixture.detectChanges(); await fixture.whenStable();
    expect(pagina.guardando()).toBeFalse();
    expect(pagina.formulario.enabled).toBeTrue();
    expect(pagina.formulario.controls.carrera.value).toBe('Ingeniería en Informática');
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('reintenta solo la consulta');
    expect(document.activeElement?.id).toBe('perfil-error');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('asocia errores 422 a sus controles sin mostrar mensajes técnicos', async () => {
    workflow.completar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 422, error: {
      detail: [{ loc: ['body', 'carrera'], msg: 'technical-error', type: 'string_too_long' }]
    } })));
    const root = crear(); datosValidos(); pagina.guardar(); fixture.detectChanges(); await fixture.whenStable();
    expect(pagina.formulario.controls.carrera.hasError('servidor')).toBeTrue();
    expect(root.querySelector('#perfil-carrera-error')!.textContent).toContain('Revisa este dato');
    expect(root.textContent).not.toContain('technical-error');
    expect(document.activeElement?.id).toBe('perfil-carrera');
    pagina.seleccionarCarrera('Técnico en Construcción');
    expect(pagina.formulario.controls.carrera.valid).toBeTrue();
  });

  it('pide confirmación antes de descartar datos y advierte al recargar', () => {
    crear();
    const confirmar = spyOn(window, 'confirm').and.returnValue(false);
    expect(pagina.puedeSalir()).toBeTrue(); expect(confirmar).not.toHaveBeenCalled();
    datosValidos();
    expect(pagina.puedeSalir()).toBeFalse();
    expect(pagina.formulario.controls.sede.value).toBe('Alameda');
    confirmar.and.returnValue(true); expect(pagina.puedeSalir()).toBeTrue();
    const evento = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    pagina.advertirRecarga(evento); expect(evento.defaultPrevented).toBeTrue();
  });

  it('no presenta creación cuando el perfil ya existe', () => {
    TestBed.inject(AuthStore).setContexto(completo);
    const root = crear();
    expect(root.querySelector('form')).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/estudiante', 'mi-practica'], { replaceUrl: true });
    expect(workflow.completar).not.toHaveBeenCalled();
  });

  it('oculta los datos y no los envía si cambia la cuenta autenticada', () => {
    const root = crear(); datosValidos();
    TestBed.inject(AuthStore).setContexto({ ...contexto, usuario: { ...contexto.usuario, id_usuario: 2 } });
    fixture.detectChanges(); pagina.guardar();
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('Tu sesión cambió');
    expect(workflow.completar).not.toHaveBeenCalled();
    expect(pagina.puedeSalir()).toBeTrue();
  });

  for (const ancho of [320, 768, 1024, 1280]) {
    it(`mantiene etiquetas, foco, objetivos de 44 px y texto al 200% a ${ancho}px`, async () => {
      const root = crear(); await fixture.whenStable();
      frame = await renderizarEnViewport(root, ancho);
      frame.contentDocument!.body.className = '';
      const documento = frame.contentDocument!;
      const win = frame.contentWindow!;
      const seccion = root.querySelector<HTMLElement>('.completar-perfil')!;
      const formulario = root.querySelector<HTMLElement>('form')!;
      expect(seccion.getBoundingClientRect().width).toBeLessThanOrEqual(720);
      const inputs = Array.from(root.querySelectorAll<HTMLInputElement>('input'));
      expect(inputs.length).toBe(5);
      for (const input of inputs) {
        expect(root.querySelector<HTMLLabelElement>(`label[for="${input.id}"]`)!.control).toBe(input);
        for (const id of input.getAttribute('aria-describedby')!.split(' ')) expect(documento.getElementById(id)).not.toBeNull();
        expect(input.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        expect(input.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
      }
      inputs[0].focus(); expect(documento.activeElement).toBe(inputs[0]);
      expect(parseFloat(win.getComputedStyle(inputs[0]).outlineWidth)).toBeGreaterThanOrEqual(2);
      const controles = Array.from(root.querySelectorAll<HTMLElement>('input, button'));
      for (const control of controles) expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      if (ancho > 599) expect(inputs[1].getBoundingClientRect().left).toBeGreaterThan(inputs[0].getBoundingClientRect().right);
      else expect(inputs[1].getBoundingClientRect().top).toBeGreaterThan(inputs[0].getBoundingClientRect().bottom);
      inputs[1].focus(); fixture.detectChanges(); await fixture.whenStable();
      const opciones = Array.from(root.querySelectorAll<HTMLElement>('[role="option"]'));
      expect(opciones.length).toBe(13);
      expect(root.querySelector('#' + inputs[1].getAttribute('aria-controls'))!.getAttribute('role')).toBe('listbox');
      for (const opcion of opciones) {
        expect(opcion.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        expect(opcion.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
        expect(opcion.scrollWidth).toBeLessThanOrEqual(opcion.clientWidth + 1);
      }
      pagina.formulario.controls.direccion.setValue('Dirección extensa ' + 'Palabra'.repeat(30)); fixture.detectChanges();
      documento.documentElement.style.fontSize = '200%';
      expect(formulario.scrollWidth).toBeLessThanOrEqual(formulario.clientWidth + 1);
      for (const control of [...controles, ...opciones]) expect(control.getBoundingClientRect().right).toBeLessThanOrEqual(ancho + 1);
      expect(workflow.completar).not.toHaveBeenCalled();
    });
  }
});
