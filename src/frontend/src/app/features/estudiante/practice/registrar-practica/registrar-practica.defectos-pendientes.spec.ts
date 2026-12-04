import {
  CONTEXTO_INICIAL, CONTEXTO_REGISTRADO, EscenarioPractica, REGISTRO, RUT_A, RUT_B,
  URL_CONTEXTO, URL_EMPRESA_A, URL_EMPRESA_B, URL_REGISTRO, crearEscenario, empresa
} from './registrar-practica.testing';

/**
 * Regresiones activas de comportamiento seguro: los defectos fallan antes de corregir producción.
 * El caso [CONTROL APROBADO] verifica una protección ya vigente, sin invertir expectativas.
 * Cobertura original de aceptación D01–D08, migrada a la página. No usar xit/pending ni
 * invertir estas expectativas para hacer verde la implementación actual.
 * Todo el HTTP está interceptado; ninguna petición alcanza FastAPI, caché ni proveedores reales.
 */
describe('RegistrarPractica · regresiones originales D01–D08', () => {
  let e: EscenarioPractica;
  beforeEach(async () => { e = await crearEscenario(); });
  afterEach(() => { e.fixture.destroy(); e.http.verify(); });

  it('[D01] tras POST confirmado y GET fallido, reintentar debe consultar GET sin otro POST', () => {
    e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush({}, { status: 503, statusText: 'Unavailable' });
    e.form.registrar();
    const solicitudes = e.http.match(() => true);
    expect(solicitudes.filter(r => r.request.method === 'POST').length).toBe(0);
    expect(solicitudes.filter(r => r.request.method === 'GET' && r.request.url === URL_CONTEXTO).length).toBe(1);
    for (const request of solicitudes) {
      if (request.request.method === 'POST') request.flush({}, { status: 422, statusText: 'Rejected' });
      else request.flush(CONTEXTO_REGISTRADO);
    }
  });

  it('[D01] un POST incierto debe iniciar reconciliación antes de permitir repetir la escritura', () => {
    e.form.registrar(); e.http.expectOne(URL_REGISTRO).error(new ProgressEvent('error'));
    const reconciliacion = e.http.match(URL_CONTEXTO);
    expect(reconciliacion.length).toBe(1);
    e.form.registrar();
    const duplicadas = e.http.match(URL_REGISTRO);
    expect(duplicadas.length).toBe(0);
    for (const request of duplicadas) request.flush({}, { status: 422, statusText: 'Rejected' });
    for (const request of reconciliacion) request.flush(CONTEXTO_REGISTRADO);
  });

  it('[D02] llamadas concurrentes no deben generar más de un POST', () => {
    e.form.registrar(); e.form.registrar();
    const requests = e.http.match(URL_REGISTRO);
    expect(requests.length).toBe(1);
    for (const request of requests) request.flush({}, { status: 422, statusText: 'Rejected' });
  });

  it('[D02] no debe registrar mientras se resuelve una búsqueda de empresa', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    const lookup = e.http.expectOne(URL_EMPRESA_A);
    e.form.registrar();
    const posts = e.http.match(URL_REGISTRO);
    expect(posts.length).toBe(0);
    for (const post of posts) post.flush({}, { status: 422, statusText: 'Rejected' });
    lookup.flush(empresa());
  });

  it('[D03] una respuesta A obsoleta no debe sobrescribir la selección B', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    const a = e.http.expectOne(URL_EMPRESA_A);
    e.form.formulario.controls.rutEmpresa.setValue(RUT_B); e.form.cambiarRutEmpresa(); e.form.buscarEmpresa();
    e.http.expectOne(URL_EMPRESA_B).flush(empresa(RUT_B, 'Empresa sintética B'));
    if (!a.cancelled) a.flush(empresa());
    expect(e.form.empresaEncontrada?.rut).toBe(RUT_B);
    expect(e.form.formulario.controls.centroNombre.value).toBe('Empresa sintética B');
  });

  it('[D03] un fallo A obsoleto no debe mostrar error tras el éxito B', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    const a = e.http.expectOne(URL_EMPRESA_A);
    e.form.formulario.controls.rutEmpresa.setValue(RUT_B); e.form.cambiarRutEmpresa(); e.form.buscarEmpresa();
    e.http.expectOne(URL_EMPRESA_B).flush(empresa(RUT_B, 'Empresa sintética B'));
    if (!a.cancelled) a.flush({}, { status: 503, statusText: 'Unavailable' });
    expect(e.form.error).toBe('');
  });

  it('[D04] cancelar no debe cerrar el página durante una escritura en curso', () => {
    e.form.registrar(); const request = e.http.expectOne(URL_REGISTRO);
    e.form.cancelar();
    expect(e.router.navigate).not.toHaveBeenCalled();
    request.flush({}, { status: 422, statusText: 'Rejected' });
  });

  it('[D04] destruir el formulario debe cancelar la suscripción de búsqueda', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    const request = e.http.expectOne(URL_EMPRESA_A);
    e.fixture.destroy();
    expect(request.cancelled).toBeTrue();
    if (!request.cancelled) request.flush(empresa());
  });

  it('[D05] la respuesta de una cuenta anterior no debe sustituir la identidad actual ni cerrar otro página', () => {
    e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
    const request = e.http.expectOne(URL_CONTEXTO);
    const actual = { ...CONTEXTO_INICIAL, usuario: { ...CONTEXTO_INICIAL.usuario, id_usuario: 2 } };
    e.store.setContexto(actual); request.flush(CONTEXTO_REGISTRADO);
    expect(e.store.contexto()).toEqual(actual);
    expect(e.router.navigate).not.toHaveBeenCalled();
  });

  it('[D06] horas cero deben bloquearse antes del POST, según gt=0 de FastAPI', () => {
    e.form.formulario.controls.horas.setValue('0');
    expect(e.form.formularioListo).toBeFalse(); e.form.registrar();
    const posts = e.http.match(URL_REGISTRO); expect(posts.length).toBe(0);
    for (const post of posts) post.flush({}, { status: 422, statusText: 'Rejected' });
  });

  it('[D06] nombre menor de 2 caracteres tras normalización debe bloquearse antes de enviar', () => {
    e.form.formulario.controls.centroNombre.setValue(' a '); e.form.registrar();
    const posts = e.http.match(URL_REGISTRO); expect(posts.length).toBe(0);
    for (const post of posts) post.flush({}, { status: 422, statusText: 'Rejected' });
  });

  it('[CONTROL APROBADO] una razón social del lookup mayor de 150 no debe pasar silenciosamente al POST', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    e.http.expectOne(URL_EMPRESA_A).flush(empresa(RUT_A, 'A'.repeat(151)));
    expect(e.form.formularioListo).toBeFalse(); e.form.registrar();
    const posts = e.http.match(URL_REGISTRO); expect(posts.length).toBe(0);
    for (const post of posts) post.flush({}, { status: 422, statusText: 'Rejected' });
  });

  it('[D07] no debe anunciar éxito si el contexto no confirma la práctica creada', () => {
    e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_INICIAL);
    expect(e.router.navigate).not.toHaveBeenCalled();
  });

  it('[D08] un 422 sobre el nombre debe identificar el control inválido', () => {
    e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush({
      detail: [{ loc: ['body', 'centro', 'nombre'], msg: 'Dato inválido', type: 'string_too_long' }]
    }, { status: 422, statusText: 'Rejected' });
    expect(e.form.formulario.controls.centroNombre.invalid).toBeTrue();
  });
});
