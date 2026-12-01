import { TestBed } from '@angular/core/testing';
import { RegistrarPractica } from './registrar-practica';
import {
  CONTEXTO_INICIAL, CONTEXTO_REGISTRADO, EscenarioPractica, REGISTRO, RUT_A,
  URL_CONTEXTO, URL_EMPRESA_A, URL_REGISTRO, crearEscenario, empresa
} from './registrar-practica.testing';

describe('RegistrarPractica · integración del workflow con el página (HTTP simulado)', () => {
  let e: EscenarioPractica;
  beforeEach(async () => { e = await crearEscenario(); });
  afterEach(() => { e.fixture.destroy(); e.http.verify(); });

  it('bloquea la salida de la página durante POST y GET y habilita salida tras confirmar', async () => {
    e.form.registrar(); e.fixture.detectChanges();
    const cancelar = e.fixture.nativeElement.querySelector('ion-button[fill="outline"]');
    expect(cancelar.disabled).toBeTrue();
    expect(e.form.puedeSalir()).toBeFalse();
    e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
    expect(e.form.puedeSalir()).toBeFalse();
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(e.form.puedeSalir()).toBeTrue();
    expect(e.router.navigate).toHaveBeenCalledOnceWith(['/estudiante', 'inicio'], { replaceUrl: true });
  });

  it('un rechazo permite cancelar sin perder controles permanentemente bloqueados', () => {
    e.form.registrar();
    e.http.expectOne(URL_REGISTRO).flush({}, { status: 422, statusText: 'Rejected' });
    e.form.cancelar(); expect(e.router.navigate).toHaveBeenCalledOnceWith(['/estudiante', 'inicio'], { replaceUrl: false });
    expect(e.form.enviando).toBeFalse();
  });

  it('reabrir el página tras destruir POST no repite una escritura incierta', () => {
    e.form.registrar(); const post = e.http.expectOne(URL_REGISTRO); e.fixture.destroy();
    expect(post.cancelled).toBeTrue();
    const nuevo = TestBed.createComponent(RegistrarPractica); nuevo.detectChanges();
    nuevo.componentInstance.formulario.controls.centroNombre.setValue('Centro sintético');
    nuevo.componentInstance.paso = 3;
    nuevo.componentInstance.registrar(); e.http.expectNone(URL_REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(e.router.navigate).not.toHaveBeenCalled();
    expect(nuevo.componentInstance.error).toContain('No se pudo confirmar');
    nuevo.destroy();
  });

  it('reabrir tras destruir GET recupera el ID confirmado sin otro POST', () => {
    e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
    const get = e.http.expectOne(URL_CONTEXTO); e.fixture.destroy(); expect(get.cancelled).toBeTrue();
    const nuevo = TestBed.createComponent(RegistrarPractica); nuevo.detectChanges();
    nuevo.componentInstance.formulario.controls.centroNombre.setValue('Centro sintético');
    nuevo.componentInstance.paso = 3;
    nuevo.componentInstance.registrar(); e.http.expectNone(URL_REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(e.router.navigate).toHaveBeenCalledOnceWith(['/estudiante', 'inicio'], { replaceUrl: true }); nuevo.destroy();
  });

  it('el cambio de identidad cancela POST y bloquea acciones del formulario anterior', () => {
    e.form.registrar(); const post = e.http.expectOne(URL_REGISTRO);
    const nueva = { ...CONTEXTO_INICIAL, usuario: { ...CONTEXTO_INICIAL.usuario, id_usuario: 2 } };
    e.store.setContexto(nueva); e.fixture.detectChanges();
    expect(post.cancelled).toBeTrue();
    e.form.registrar(); e.http.expectNone(URL_REGISTRO); e.http.expectNone(URL_CONTEXTO);
    expect(e.store.contexto()).toEqual(nueva); expect(e.router.navigate).not.toHaveBeenCalled();
  });

  it('ignora un lookup tardío de otra identidad incluso antes del siguiente ciclo Angular', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    const lookup = e.http.expectOne(URL_EMPRESA_A);
    e.store.limpiar(); lookup.flush(empresa());
    expect(e.form.empresaEncontrada).toBeNull();
    expect(e.form.formulario.controls.centroNombre.value).toBe('Centro sintético');
    expect(e.store.contexto()).toBeNull();
  });

  it('destruir durante GET impide actualizar AuthStore o cerrar tardíamente', () => {
    e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
    const get = e.http.expectOne(URL_CONTEXTO); e.fixture.destroy();
    expect(get.cancelled).toBeTrue(); expect(e.store.contexto()).toEqual(CONTEXTO_INICIAL);
    expect(e.router.navigate).not.toHaveBeenCalled();
  });
});
