import {
  CONTEXTO_INICIAL, CONTEXTO_REGISTRADO, EscenarioPractica, REGISTRO, RUT_A, RUT_B,
  URL_CONTEXTO, URL_EMPRESA_A, URL_EMPRESA_B, URL_REGISTRO, confirmarRegistro, crearEscenario, empresa
} from './registrar-practica.testing';

// Todos los datos son sintéticos y todo HTTP se intercepta.
describe('RegistrarPractica · D03/D06/D08 y recuperación segura', () => {
  let e: EscenarioPractica;
  beforeEach(async () => { e = await crearEscenario(); });
  afterEach(() => { e.fixture.destroy(); e.http.verify(); });

  function rechazar(detalle: unknown): void {
    e.form.registrar();
    e.http.expectOne(URL_REGISTRO).flush({ detail: detalle }, { status: 422, statusText: 'Rejected' });
  }

  it('cambiar el RUT cancela inmediatamente la consulta incluso sin invocar el evento de la UI', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    const a = e.http.expectOne(URL_EMPRESA_A);
    e.form.formulario.controls.rutEmpresa.setValue(RUT_B);
    expect(a.cancelled).toBeTrue(); expect(e.form.consultandoEmpresa).toBeFalse();
    e.form.buscarEmpresa();
    e.http.expectOne(URL_EMPRESA_B).flush(empresa(RUT_B));
    expect(e.form.empresaEncontrada?.rut).toBe(RUT_B);
  });

  it('repetir la consulta del mismo RUT cancela la petición anterior', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    const anterior = e.http.expectOne(URL_EMPRESA_A);
    e.form.buscarEmpresa(); expect(anterior.cancelled).toBeTrue();
    const vigente = e.http.expectOne(URL_EMPRESA_A);
    expect(e.form.consultandoEmpresa).toBeTrue();
    vigente.flush(empresa()); expect(e.form.empresaEncontrada?.rut).toBe(RUT_A);
  });

  it('vaciar el RUT cancela la búsqueda y permite continuar con entrada manual', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    const lookup = e.http.expectOne(URL_EMPRESA_A);
    e.form.formulario.controls.rutEmpresa.setValue('');
    expect(lookup.cancelled).toBeTrue(); expect(e.form.empresaEncontrada).toBeNull();
    expect(e.form.consultandoEmpresa).toBeFalse(); expect(e.form.formularioListo).toBeTrue();
    expect(e.form.formulario.controls.centroNombre.value).toBe('Centro sintético');
  });

  it('rechaza una respuesta que identifica otra empresa sin sobrescribir datos manuales', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    e.http.expectOne(URL_EMPRESA_A).flush(empresa(RUT_B, 'Otra empresa sintética'));
    expect(e.form.empresaEncontrada).toBeNull(); expect(e.form.consultandoEmpresa).toBeFalse();
    expect(e.form.formulario.controls.centroNombre.value).toBe('Centro sintético');
    expect(e.form.error).toContain('no corresponde al RUT consultado');
    expect(e.form.formularioListo).toBeTrue();
  });

  it('acepta RUT equivalente sin puntos y conserva el mensaje de caché', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    e.http.expectOne(URL_EMPRESA_A).flush({ ...empresa('90000001-4'), cache_vigente: false });
    e.fixture.detectChanges();
    expect(e.form.empresaEncontrada?.rut).toBe('90000001-4');
    expect(e.fixture.nativeElement.textContent).toContain('Datos almacenados');
  });

  it('no sobrescribe un nombre editado manualmente mientras se esperaba la empresa', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    e.form.formulario.patchValue({ centroNombre: 'Nombre manual nuevo', direccion: 'Dirección sintética' });
    e.http.expectOne(URL_EMPRESA_A).flush(empresa());
    expect(e.form.formulario.controls.centroNombre.value).toBe('Nombre manual nuevo');
    expect(e.form.formulario.controls.direccion.value).toBe('Dirección sintética');
    expect(e.form.empresaEncontrada?.rut).toBe(RUT_A);
  });

  for (const status of [404, 502, 503]) {
    it(`conserva la entrada manual y el mensaje de búsqueda ${status}`, () => {
      e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
      e.http.expectOne(URL_EMPRESA_A).flush({}, { status, statusText: 'Lookup error' });
      expect(e.form.error).toContain(status === 404 ? 'No encontramos' : status === 503 ? 'no está disponible' : 'No fue posible consultar');
      expect(e.form.error).toMatch(/manual/);
      expect(e.form.formulario.controls.centroNombre.value).toBe('Centro sintético');
      expect(e.form.formularioListo).toBeTrue();
    });
  }

  for (const nombre of ['', ' ', '\t\n', 'a', ' a ', 'A'.repeat(151)]) {
    it(`rechaza nombre normalizado inválido de longitud ${nombre.trim().length} (${JSON.stringify(nombre.slice(0, 4))})`, () => {
      e.form.formulario.controls.centroNombre.setValue(nombre);
      expect(e.form.formularioListo).toBeFalse(); e.form.registrar();
      e.http.expectNone(URL_REGISTRO);
      expect(e.form.errorCampo('centroNombre')).toContain('2 a 150');
    });
  }

  for (const nombre of ['ab', ' ab ', 'A'.repeat(150), ` ${'A'.repeat(150)} `]) {
    it(`acepta y envía el nombre canónico de ${nombre.trim().length} caracteres (entrada ${nombre.length})`, () => {
      e.form.formulario.controls.centroNombre.setValue(nombre);
      expect(e.form.formularioListo).toBeTrue(); e.form.registrar();
      const post = e.http.expectOne(URL_REGISTRO);
      expect(post.request.body.centro.nombre).toBe(nombre.trim());
      post.flush(REGISTRO); e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    });
  }

  for (const horas of ['0', '000', '-1', '1.5', '1.0', '1e2', 'NaN', 'Infinity', ' ', '9007199254740992']) {
    it(`rechaza horas no enteras positivas representables: ${JSON.stringify(horas)}`, () => {
      e.form.formulario.controls.horas.setValue(horas);
      expect(e.form.formularioListo).toBeFalse(); e.form.registrar();
      e.http.expectNone(URL_REGISTRO); expect(e.form.errorCampo('horas')).toContain('entero mayor que cero');
    });
  }

  for (const horas of ['', '1', '0001', '160']) {
    it(`admite horas opcionales o enteras positivas: ${JSON.stringify(horas)}`, () => {
      e.form.formulario.controls.horas.setValue(horas); e.form.registrar();
      const post = e.http.expectOne(URL_REGISTRO);
      expect(post.request.body.horas).toBe(horas === '' ? null : Number(horas));
      post.flush(REGISTRO); e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    });
  }

  const campos = [
    ['centroNombre', ['body', 'centro', 'nombre']],
    ['rutEmpresa', ['body', 'centro', 'rut_empresa']],
    ['direccion', ['body', 'centro', 'direccion']],
    ['telefono', ['body', 'centro', 'telefono']],
    ['correo', ['body', 'centro', 'correo']],
    ['contactoNombre', ['body', 'centro', 'contacto_nombre']],
    ['contactoCargo', ['body', 'centro', 'contacto_cargo']],
    ['fechaInicio', ['body', 'fecha_inicio']],
    ['fechaTermino', ['body', 'fecha_termino']],
    ['horas', ['body', 'horas']],
    ['horasSemanales', ['body', 'horas_semanales']],
    ['cargoFuncion', ['body', 'cargo_funcion']],
    ['descripcion', ['body', 'descripcion']]
  ] as const;
  for (const [campo, loc] of campos) {
    it(`asocia el 422 a ${campo}, persiste al cerrar el aviso y se limpia al editar ese campo`, () => {
      rechazar([{ loc, msg: 'CONTENIDO_NO_PUBLICABLE', input: 'CONTENIDO_NO_PUBLICABLE', ctx: { secreto: 'CONTENIDO_NO_PUBLICABLE' } }]);
      const control = e.form.formulario.controls[campo];
      expect(control.hasError('servidor')).toBeTrue(); expect(control.touched).toBeTrue();
      e.form.cerrarAviso(); e.fixture.detectChanges();
      expect(e.form.errorValidacion).toBe('Revisa los campos indicados.');
      expect(e.form.errorCampo(campo)).not.toBeNull();
      const input = e.fixture.nativeElement.querySelector(`[formControlName="${campo}"]`) as HTMLIonInputElement | HTMLIonTextareaElement;
      expect(input.errorText).toBe(e.form.errorCampo(campo)!);
      expect(e.fixture.nativeElement.textContent).not.toContain('CONTENIDO_NO_PUBLICABLE');
      control.setValue(control.value); expect(control.hasError('servidor')).toBeFalse();
    });
  }

  it('asocia el error persistente al control nativo accesible de Ionic', async () => {
    rechazar([{ loc: ['body', 'centro', 'nombre'], type: 'string_too_long' }]);
    e.form.cerrarAviso(); e.fixture.detectChanges(); await e.fixture.whenStable();
    const host = e.fixture.nativeElement.querySelector('[formControlName="centroNombre"]') as HTMLIonInputElement;
    const input = await host.getInputElement();
    // Ionic actualiza ARIA al observar las clases ion-invalid/ion-touched.
    for (let frame = 0; frame < 10 && input.getAttribute('aria-invalid') !== 'true'; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const descripcion = input.getAttribute('aria-describedby');
    expect(descripcion).toBeTruthy();
    expect(host.querySelector(`[id="${descripcion}"]`)?.textContent).toContain('2 a 150');
    expect(e.fixture.nativeElement.querySelector('p[role="alert"]')?.textContent).toContain('Revisa los campos');
  });

  for (const detalle of [null, 'CONTENIDO_NO_PUBLICABLE', {}, [], [null, false],
    [{ loc: ['query', 'centro', 'nombre'], msg: 'CONTENIDO_NO_PUBLICABLE' }],
    [{ loc: ['body', 'desconocido'], msg: 'CONTENIDO_NO_PUBLICABLE' }],
    [{ loc: ['body', 'centro', 'nombre', 'extra'] }],
    [{ loc: ['body', 'centro', 0] }], [{ loc: '__proto__' }]]) {
    it(`maneja estructura 422 desconocida de forma segura: ${JSON.stringify(detalle)}`, () => {
      rechazar(detalle); e.form.cerrarAviso(); e.fixture.detectChanges();
      expect(e.form.errorValidacion).toBe('No fue posible registrar la práctica.');
      expect(e.form.formulario.valid).toBeTrue();
      expect(e.fixture.nativeElement.textContent).not.toContain('CONTENIDO_NO_PUBLICABLE');
      expect(e.router.navigate).not.toHaveBeenCalled(); e.http.expectNone(URL_CONTEXTO);
    });
  }

  it('corrige solo el error del campo editado y conserva los demás errores del servidor', () => {
    rechazar([{ loc: ['body', 'centro', 'nombre'] }, { loc: ['body', 'horas'] }]);
    e.form.formulario.controls.centroNombre.setValue('Nombre corregido');
    expect(e.form.formulario.controls.centroNombre.valid).toBeTrue();
    expect(e.form.formulario.controls.horas.hasError('servidor')).toBeTrue();
    e.form.registrar(); e.http.expectNone(URL_REGISTRO);
    e.form.formulario.controls.horas.setValue('160');
    e.form.siguiente(); e.form.siguiente(); e.form.registrar(); confirmarRegistro(e);
    expect(e.router.navigate).toHaveBeenCalledOnceWith(['/estudiante', 'inicio'], { replaceUrl: true });
  });

  it('tras corregir 422 conserva bloqueo concurrente, creación confirmada y recuperación exclusiva GET', () => {
    rechazar([{ loc: ['body', 'centro', 'nombre'] }]);
    e.form.formulario.controls.centroNombre.setValue('Nombre corregido');
    e.form.siguiente(); e.form.siguiente();
    e.form.registrar(); e.form.registrar(); e.form.cancelar();
    expect(e.router.navigate).not.toHaveBeenCalled();
    e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush({}, { status: 503, statusText: 'Unavailable' });
    expect(e.form.error).toContain('#101 se registró'); expect(e.form.errorValidacion).toBe('');
    e.form.registrar(); e.http.expectNone(URL_REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(e.router.navigate).toHaveBeenCalledOnceWith(['/estudiante', 'inicio'], { replaceUrl: true });
  });

  it('las nuevas validaciones no convierten en éxito un contexto incoherente', () => {
    e.form.formulario.patchValue({ centroNombre: ' Nombre válido ', horas: '0001' });
    e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_INICIAL);
    expect(e.router.navigate).not.toHaveBeenCalled();
    expect(e.store.contexto()).toEqual(CONTEXTO_INICIAL);
    e.form.registrar(); e.http.expectNone(URL_REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(e.router.navigate).toHaveBeenCalledOnceWith(['/estudiante', 'inicio'], { replaceUrl: true });
  });
});
