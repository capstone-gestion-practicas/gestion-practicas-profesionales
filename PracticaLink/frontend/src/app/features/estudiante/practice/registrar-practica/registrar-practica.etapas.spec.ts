import { renderizarEnViewport } from '../../../../shared/testing/renderizar-viewport';
import {
  CONTEXTO_INICIAL, EscenarioPractica, REGISTRO, RUT_A,
  URL_CONTEXTO, URL_EMPRESA_A, URL_REGISTRO, crearEscenario
} from './registrar-practica.testing';

describe('Registrar práctica · etapas, resumen, accesibilidad y presentación', () => {
  let e: EscenarioPractica;
  let frame: HTMLIFrameElement | undefined;
  beforeEach(async () => { e = await crearEscenario(false); });
  afterEach(() => { e.fixture.destroy(); frame?.remove(); frame = undefined; e.http.verify(); });

  function actualizar(): HTMLElement { e.fixture.detectChanges(); return e.fixture.nativeElement as HTMLElement; }
  function continuar(): void {
    const boton = Array.from(actualizar().querySelectorAll<HTMLElement>('ion-button'))
      .find(item => item.textContent?.trim() === 'Continuar');
    boton!.click(); e.fixture.detectChanges();
  }

  it('empieza en Centro, con un único formulario y sin llamadas automáticas', () => {
    const root = actualizar();
    expect(e.form.paso).toBe(1); expect(root.querySelectorAll('form').length).toBe(1);
    expect(root.querySelectorAll('[formControlName]').length).toBe(13);
    expect(root.querySelector('ion-button[type="submit"]')).toBeNull();
    expect(root.querySelectorAll('fieldset')[1].hidden).toBeTrue();
    e.http.expectNone(() => true);
  });

  it('valida solo la etapa actual antes de avanzar y enfoca el primer error', async () => {
    e.form.formulario.patchValue({ centroNombre: ' a ', horas: '0' }); continuar();
    expect(e.form.paso).toBe(1); expect(e.form.errorCampo('centroNombre')).toBeTruthy();
    expect(e.form.formulario.controls.horas.touched).toBeFalse();
    await e.fixture.whenStable();
    const host = actualizar().querySelector('[formControlName="centroNombre"]') as HTMLIonInputElement;
    const native = await host.getInputElement();
    expect(document.activeElement).toBe(native);
    e.form.formulario.controls.centroNombre.setValue('Empresa sintética'); continuar();
    expect(e.form.paso).toBe(2); continuar(); expect(e.form.paso).toBe(2);
    expect(e.form.errorCampo('horas')).toContain('entero mayor que cero');
    e.http.expectNone(URL_REGISTRO);
  });

  it('mantiene el mismo FormGroup y controles DOM al avanzar y editar', () => {
    const grupo = e.form.formulario;
    const campo = actualizar().querySelector('[formControlName="centroNombre"]');
    e.form.formulario.patchValue({ telefono: '000000000', cargoFuncion: 'Función sintética' });
    continuar(); continuar(); expect(e.form.paso).toBe(3);
    e.form.editarPaso(1); actualizar();
    expect(e.form.formulario).toBe(grupo);
    expect(actualizar().querySelector('[formControlName="centroNombre"]')).toBe(campo);
    expect(grupo.controls.telefono.value).toBe('000000000');
    expect(grupo.controls.cargoFuncion.value).toBe('Función sintética');
    e.http.expectNone(() => true);
  });

  it('un submit implícito (Enter) avanza en pasos 1 y 2 sin ejecutar POST', () => {
    const submit = () => {
      actualizar().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      e.fixture.detectChanges();
    };
    submit(); expect(e.form.paso).toBe(2); e.http.expectNone(URL_REGISTRO);
    submit(); expect(e.form.paso).toBe(3); e.http.expectNone(URL_REGISTRO);
    expect(actualizar().querySelectorAll('ion-button[type="submit"]').length).toBe(1);
  });

  it('registrar tampoco escribe si se invoca directamente desde las dos primeras etapas', () => {
    e.form.registrar(); continuar(); e.form.registrar();
    e.http.expectNone(URL_REGISTRO); expect(e.form.enviando).toBeFalse();
  });

  it('no permite avanzar ni registrar durante el lookup explícito', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A);
    e.http.expectNone(URL_EMPRESA_A);
    e.form.buscarEmpresa(); const lookup = e.http.expectOne(URL_EMPRESA_A);
    e.form.siguiente(); expect(e.form.paso).toBe(1);
    e.form.registrar(); e.http.expectNone(URL_REGISTRO);
    lookup.flush({}, { status: 404, statusText: 'Not found' });
    expect(e.form.error).toContain('manualmente'); continuar(); expect(e.form.paso).toBe(2);
  });

  it('conserva la validación cruzada de fechas y no obliga a completar opcionales', () => {
    continuar();
    e.form.formulario.patchValue({ fechaInicio: '2026-02-01', fechaTermino: '2026-01-01' });
    continuar(); expect(e.form.paso).toBe(2);
    expect(e.form.errorCampo('fechaTermino')).toContain('no puede ser anterior');
    e.form.formulario.patchValue({ fechaInicio: '', fechaTermino: '' }); continuar();
    expect(e.form.paso).toBe(3);
    expect(e.form.datosRegistro.horas).toBeNull(); expect(e.form.datosRegistro.fecha_inicio).toBeNull();
  });

  it('el resumen refleja fielmente el payload normalizado, incluidos null y números', () => {
    e.form.formulario.patchValue({ centroNombre: ' Centro sintético ', correo: 'CONTACTO@EXAMPLE.ORG',
      telefono: ' ', horas: '0160', horasSemanales: '040', descripcion: ' Funciones sintéticas ' });
    continuar(); continuar(); const root = actualizar();
    const valores = Array.from(root.querySelectorAll('.resumen dd'), item => item.textContent?.trim());
    expect(valores).toEqual(['Centro sintético', 'Sin informar', 'Sin informar', 'Sin informar',
      'contacto@example.org', 'Sin informar', 'Sin informar', 'Sin informar', 'Sin informar',
      '160', '40', 'Sin informar', 'Funciones sintéticas']);
    const payload = e.form.datosRegistro;
    e.form.enviarFormulario(); const post = e.http.expectOne(URL_REGISTRO);
    expect(post.request.body).toEqual(payload);
    post.flush({}, { status: 422, statusText: 'Rejected' });
  });

  it('devuelve al paso del campo rechazado por FastAPI con error persistente y foco', async () => {
    continuar(); continuar(); e.form.registrar();
    e.http.expectOne(URL_REGISTRO).flush({ detail: [{ loc: ['body', 'horas'] }] }, { status: 422, statusText: 'Rejected' });
    actualizar(); await e.fixture.whenStable();
    expect(e.form.paso).toBe(2); expect(e.form.errorCampo('horas')).toBeTruthy();
    const campo = actualizar().querySelector('[formControlName="horas"]') as HTMLIonInputElement;
    expect(document.activeElement).toBe(await campo.getInputElement());
    expect(actualizar().querySelector('#registro-error')?.textContent).toContain('Revisa los campos');
  });

  it('conserva confirmación de creación y enfoca error de contexto sin emitir otro POST', async () => {
    continuar(); continuar(); e.form.registrar();
    e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush({}, { status: 503, statusText: 'Unavailable' });
    actualizar(); await e.fixture.whenStable();
    expect(e.form.paso).toBe(3); expect(e.form.error).toContain('#101 se registró');
    expect(document.activeElement?.id).toBe('registro-error');
    e.form.enviarFormulario(); e.http.expectNone(URL_REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_INICIAL);
    expect(e.router.navigate).not.toHaveBeenCalled();
  });

  it('advierte antes de cerrar la pestaña y no advierte para el formulario vacío', () => {
    const evento = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    e.form.advertirRecarga(evento); expect(evento.defaultPrevented).toBeTrue();
    e.form.formulario.controls.centroNombre.setValue('');
    const vacio = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    e.form.advertirRecarga(vacio); expect(vacio.defaultPrevented).toBeFalse();
  });

  for (const ancho of [320, 768, 1024, 1280]) {
    for (const escala of [1, 2]) {
      it(`renderiza los tres pasos sin desbordamiento a ${ancho}px y texto al ${escala * 100}%`, async () => {
        e.form.formulario.patchValue({ centroNombre: 'Centro sintético de nombre extenso '.repeat(3),
          direccion: 'Dirección sintética extensa '.repeat(6), descripcion: 'Funciones sintéticas extensas '.repeat(30) });
        const root = actualizar(); frame = await renderizarEnViewport(root, ancho, 900);
        const doc = frame.contentDocument!;
        doc.body.className = ''; doc.body.style.padding = '12px'; doc.body.style.boxSizing = 'border-box';
        doc.documentElement.style.fontSize = `${escala * 100}%`;
        doc.body.style.fontSize = 'inherit';
        for (const paso of [1, 2, 3] as const) {
          e.form.paso = paso; actualizar();
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          expect(doc.documentElement.scrollWidth).withContext(`paso ${paso}`).toBeLessThanOrEqual(ancho + 1);
          expect(root.getBoundingClientRect().width).toBeLessThanOrEqual(ancho);
          const botones = Array.from(root.querySelectorAll<HTMLElement>('button, ion-button'))
            .filter(item => item.getClientRects().length > 0);
          for (const boton of botones) expect(boton.getBoundingClientRect().height).toBeGreaterThanOrEqual(43.5);
        }
      });
    }
  }
});
