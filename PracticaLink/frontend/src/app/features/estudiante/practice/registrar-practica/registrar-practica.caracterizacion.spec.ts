import { TestBed } from '@angular/core/testing';
import { StudentHome } from '../../home/student-home';
import { StudentPractice } from '../student-practice';
import {
  CONTEXTO_INICIAL, CONTEXTO_REGISTRADO, EscenarioPractica, REGISTRO, RUT_A, RUT_B,
  URL_API, URL_CONTEXTO, URL_EMPRESA_A, URL_EMPRESA_B, URL_REGISTRO,
  confirmarRegistro, crearEscenario, empresa
} from './registrar-practica.testing';

/** Caracterización y regresiones corregidas. Las observaciones de defectos corregidos se conservan como regresiones seguras. */
describe('RegistrarPractica · caracterización actual con HTTP simulado', () => {
  let e: EscenarioPractica;
  beforeEach(async () => { e = await crearEscenario(); });
  afterEach(() => { e.fixture.destroy(); e.http.verify(); });

  it('normaliza payload, conserva campos y convierte números sin enviar identidad', () => {
    e.form.formulario.patchValue({
      centroNombre: ' Centro sintético ', rutEmpresa: ' 90000001-4 ',
      direccion: ' Dirección sintética ', telefono: ' 000000000 ', correo: 'CONTACTO@EXAMPLE.ORG',
      contactoNombre: ' Contacto sintético ', contactoCargo: ' Cargo sintético ',
      fechaInicio: '2026-01-01', fechaTermino: '2026-02-01', horas: '160', horasSemanales: '40',
      cargoFuncion: ' Función sintética ', descripcion: ' Descripción sintética '
    });
    e.form.registrar();
    const request = e.http.expectOne(URL_REGISTRO);
    expect(request.request.body).toEqual({
      centro: { nombre: 'Centro sintético', rut_empresa: '90000001-4', direccion: 'Dirección sintética',
        telefono: '000000000', correo: 'contacto@example.org', contacto_nombre: 'Contacto sintético',
        contacto_cargo: 'Cargo sintético' },
      fecha_inicio: '2026-01-01', fecha_termino: '2026-02-01', horas: 160, horas_semanales: 40,
      cargo_funcion: 'Función sintética', descripcion: 'Descripción sintética'
    });
    // Registrar recorta el RUT; formatearlo es tarea de buscarEmpresa/backend, no de registrar().
    request.flush(REGISTRO); e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
  });

  it('envía opcionales como null; admite centro manual sin RUT, búsqueda, fechas u horas', () => {
    e.form.formulario.patchValue({ direccion: ' ', telefono: ' ', contactoNombre: ' ', descripcion: ' ' });
    e.form.registrar();
    const request = e.http.expectOne(URL_REGISTRO);
    expect(request.request.body).toEqual({
      centro: { nombre: 'Centro sintético', rut_empresa: null, direccion: null, telefono: null,
        correo: null, contacto_nombre: null, contacto_cargo: null },
      fecha_inicio: null, fecha_termino: null, horas: null, horas_semanales: null,
      cargo_funcion: null, descripcion: null
    });
    request.flush(REGISTRO); e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    e.http.expectNone(req => req.url.includes('/empresas/'));
  });

  for (const nombre of ['', 'a']) {
    it(`bloquea nombre vacío o menor a 2 caracteres (${JSON.stringify(nombre)})`, () => {
      e.form.formulario.controls.centroNombre.setValue(nombre); e.form.registrar();
      expect(e.form.error).toContain('Revisa los campos');
      expect(e.form.formulario.controls.centroNombre.touched).toBeTrue();
      e.http.expectNone(URL_REGISTRO);
    });
  }

  for (const rut of ['90000001-0', 'RUT inválido']) {
    it(`bloquea registro y búsqueda con RUT sintético inválido: ${rut}`, () => {
      e.form.formulario.controls.rutEmpresa.setValue(rut);
      e.form.registrar(); e.http.expectNone(URL_REGISTRO);
      e.form.buscarEmpresa();
      expect(e.form.error).toContain('RUT de empresa válido');
      e.http.expectNone(req => req.url.includes('/empresas/'));
    });
  }

  for (const horas of ['0', '46', '-1', '1.5']) {
    it(`bloquea horas semanales fuera de 1–45 o no enteras: ${horas}`, () => {
      e.form.formulario.controls.horasSemanales.setValue(horas);
      e.form.registrar(); e.http.expectNone(URL_REGISTRO);
    });
  }

  for (const horas of ['1', '45']) {
    it(`admite el límite de horas semanales ${horas}`, () => {
      e.form.formulario.controls.horasSemanales.setValue(horas);
      expect(e.form.formularioListo).toBeTrue();
      e.form.registrar(); confirmarRegistro(e);
    });
  }

  it('rechaza fechas invertidas y permite iguales o una sola fecha, como FastAPI', () => {
    e.form.formulario.patchValue({ fechaInicio: '2026-02-01', fechaTermino: '2026-01-01' });
    e.form.registrar(); e.http.expectNone(URL_REGISTRO);
    expect(e.form.formularioListo).toBeFalse();
    e.form.formulario.controls.fechaTermino.setValue('2026-02-01');
    expect(e.form.formularioListo).toBeTrue();
    e.form.formulario.controls.fechaTermino.setValue('');
    expect(e.form.formularioListo).toBeTrue();
    e.form.formulario.patchValue({ fechaInicio: '', fechaTermino: '2026-02-01' });
    expect(e.form.formularioListo).toBeTrue();
  });

  it('rechaza correo inválido y superior a 150 caracteres', () => {
    for (const correo of ['sin-arroba', 'a'.repeat(140) + '@example.org']) {
      e.form.formulario.controls.correo.setValue(correo); e.form.validarCorreo();
      expect(e.form.error).toContain('correo válido');
      e.form.registrar(); e.http.expectNone(URL_REGISTRO);
    }
  });

  it('solo actualiza AuthStore y cierra cuando POST y GET terminan exitosamente', () => {
    e.form.registrar(); expect(e.form.enviando).toBeTrue();
    expect(e.router.navigate).not.toHaveBeenCalled();
    e.http.expectNone(URL_CONTEXTO);
    const post = e.http.expectOne(URL_REGISTRO); post.flush(REGISTRO);
    expect(e.store.contexto()).toEqual(CONTEXTO_INICIAL);
    expect(e.router.navigate).not.toHaveBeenCalled();
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
    expect(e.store.contexto()).toEqual(CONTEXTO_REGISTRADO);
    expect(e.form.enviando).toBeFalse();
    expect(e.router.navigate).toHaveBeenCalledOnceWith(['/estudiante', 'inicio'], { replaceUrl: true });
  });

  for (const status of [401, 403, 409, 422]) {
    it(`conserva datos y expone un error seguro tras POST ${status}, sin reintento automático`, () => {
      e.form.registrar();
      e.http.expectOne(URL_REGISTRO).flush({ detail: 'Rechazo sintético' }, { status, statusText: 'Error' });
      expect(e.form.enviando).toBeFalse();
      // D08: un 422 sin ubicación reconocida ya no expone texto arbitrario del servidor.
      expect(e.form.error).toBe(status === 422 ? 'No fue posible registrar la práctica.' : 'Rechazo sintético');
      expect(e.form.formulario.controls.centroNombre.value).toBe('Centro sintético');
      expect(e.store.contexto()).toEqual(CONTEXTO_INICIAL);
      expect(e.router.navigate).not.toHaveBeenCalled();
      e.http.expectNone(URL_CONTEXTO); e.http.expectNone(URL_REGISTRO);
    });
  }

  it('[D01 CORREGIDO] POST 500 conserva el borrador y recupera solo GET sin declarar éxito', () => {
    e.form.registrar();
    e.http.expectOne(URL_REGISTRO).flush({ detail: 'Fallo sintético' }, {
      status: 500, statusText: 'Error'
    });
    expect(e.form.enviando).toBeTrue();
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_INICIAL);
    expect(e.form.enviando).toBeFalse();
    expect(e.form.error).toContain('No se pudo confirmar');
    expect(e.form.formulario.controls.centroNombre.value).toBe('Centro sintético');
    expect(e.store.contexto()).toEqual(CONTEXTO_INICIAL);
    expect(e.router.navigate).not.toHaveBeenCalled();
    e.form.registrar(); e.http.expectNone(URL_REGISTRO);
    e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_INICIAL);
  });

  it('busca con RUT normalizado y completa solo el nombre, conservando la entrada manual', () => {
    e.form.formulario.patchValue({ rutEmpresa: '90000001-4', direccion: 'Dirección manual' });
    e.form.buscarEmpresa();
    expect(e.form.consultandoEmpresa).toBeTrue();
    expect(e.form.puedeBuscarEmpresa).toBeFalse(); expect(e.form.formularioListo).toBeFalse();
    const request = e.http.expectOne(URL_EMPRESA_A); expect(request.request.method).toBe('GET');
    const resultado = { ...empresa(), cache_vigente: false };
    request.flush(resultado); e.fixture.detectChanges();
    expect(e.form.formulario.controls.rutEmpresa.value).toBe(RUT_A);
    expect(e.form.formulario.controls.centroNombre.value).toBe(resultado.razon_social);
    expect(e.form.formulario.controls.direccion.value).toBe('Dirección manual');
    expect(e.form.empresaEncontrada).toEqual(resultado);
    expect(e.form.consultandoEmpresa).toBeFalse();
    expect(e.fixture.nativeElement.textContent).toContain('Datos almacenados');
  });

  it('no consulta empresas con un RUT vacío', () => {
    e.form.buscarEmpresa(); expect(e.form.error).toContain('Ingresa el RUT');
    e.http.expectNone(req => req.url.includes('/empresas/'));
  });

  for (const status of [404, 502, 503, 422, 0]) {
    it(`permite continuar manualmente ante error de búsqueda ${status}`, () => {
      e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
      const request = e.http.expectOne(URL_EMPRESA_A);
      if (status === 0) request.error(new ProgressEvent('error'));
      else request.flush({}, { status, statusText: 'Error' });
      expect(e.form.consultandoEmpresa).toBeFalse(); expect(e.form.empresaEncontrada).toBeNull();
      expect(e.form.error).toMatch(/manual/);
      expect(e.form.formulario.controls.centroNombre.value).toBe('Centro sintético');
      expect(e.form.formularioListo).toBeTrue(); e.http.expectNone(URL_REGISTRO);
    });
  }

  it('bloquea razón social de 151 caracteres: maxlength de la plantilla sí agrega validación Angular', () => {
    e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
    e.http.expectOne(URL_EMPRESA_A).flush(empresa(RUT_A, 'A'.repeat(151)));
    expect(e.form.formulario.controls.centroNombre.hasError('maxlength')).toBeTrue();
    expect(e.form.formularioListo).toBeFalse(); e.form.registrar();
    e.http.expectNone(URL_REGISTRO);
  });

  for (const [campo, maximo] of [
    ['centroNombre', 150], ['direccion', 255], ['telefono', 20],
    ['contactoNombre', 100], ['contactoCargo', 100], ['cargoFuncion', 150], ['descripcion', 2000]
  ] as const) {
    it(`aplica el maxlength de plantilla en ${campo}: ${maximo} válido, ${maximo + 1} inválido`, () => {
      const control = e.form.formulario.controls[campo];
      control.setValue('A'.repeat(maximo)); expect(control.valid).toBeTrue();
      control.setValue('A'.repeat(maximo + 1));
      expect(control.hasError('maxlength')).toBeTrue();
      e.form.registrar(); e.http.expectNone(URL_REGISTRO);
    });
  }

  describe('Defectos caracterizados · regresiones corregidas y observaciones aún pendientes', () => {
    it('[D01 CORREGIDO] POST confirmado + GET fallido conserva el ID y reintenta solo GET', () => {
      e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
      e.http.expectOne(URL_CONTEXTO).flush({}, { status: 503, statusText: 'Unavailable' });
      expect(e.form.error).toContain('práctica #101 se registró');
      expect(e.form.enviando).toBeFalse(); expect(e.store.contexto()).toEqual(CONTEXTO_INICIAL);
      e.form.registrar(); e.http.expectNone(URL_REGISTRO);
      e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
      expect(e.router.navigate).toHaveBeenCalledOnceWith(['/estudiante', 'inicio'], { replaceUrl: true });
    });

    it('[D01 CORREGIDO] POST incierto consulta contexto sin atribuirle una práctica existente', () => {
      e.form.registrar(); e.http.expectOne(URL_REGISTRO).error(new ProgressEvent('error'));
      e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
      expect(e.form.enviando).toBeFalse(); expect(e.form.error).toContain('No se pudo confirmar');
      expect(e.router.navigate).not.toHaveBeenCalled(); expect(e.store.contexto()).toEqual(CONTEXTO_INICIAL);
      e.form.registrar(); e.http.expectNone(URL_REGISTRO);
      e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
      expect(e.router.navigate).not.toHaveBeenCalled();
    });

    it('[D02 CORREGIDO] dos llamadas comparten una escritura y conservan el bloqueo hasta terminar GET', () => {
      e.form.registrar(); e.form.registrar();
      const posts = e.http.match(URL_REGISTRO); expect(posts.length).toBe(1);
      posts[0].flush(REGISTRO); expect(e.form.enviando).toBeTrue();
      e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_REGISTRADO);
      expect(e.form.enviando).toBeFalse(); expect(e.router.navigate).toHaveBeenCalledTimes(1);
    });

    it('[D02 CORREGIDO] registrar() bloquea POST durante búsqueda de empresa', () => {
      e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
      const consulta = e.http.expectOne(URL_EMPRESA_A);
      expect(e.form.formularioListo).toBeFalse();
      e.form.registrar(); e.http.expectNone(URL_REGISTRO);
      consulta.flush(empresa());
    });

    it('[D03 CORREGIDO] una respuesta obsoleta A se cancela y no sobrescribe B', () => {
      e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
      const a = e.http.expectOne(URL_EMPRESA_A);
      e.form.formulario.controls.rutEmpresa.setValue(RUT_B); e.form.cambiarRutEmpresa(); e.form.buscarEmpresa();
      const b = e.http.expectOne(URL_EMPRESA_B);
      b.flush(empresa(RUT_B, 'Empresa sintética B'));
      expect(a.cancelled).toBeTrue();
      expect(e.form.formulario.controls.rutEmpresa.value).toBe(RUT_B);
      expect(e.form.empresaEncontrada?.rut).toBe(RUT_B);
      expect(e.form.formulario.controls.centroNombre.value).toBe('Empresa sintética B');
    });

    it('[D03 CORREGIDO] cancelar A impide errores obsoletos después del éxito B', () => {
      e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
      const a = e.http.expectOne(URL_EMPRESA_A);
      e.form.formulario.controls.rutEmpresa.setValue(RUT_B); e.form.cambiarRutEmpresa(); e.form.buscarEmpresa();
      e.http.expectOne(URL_EMPRESA_B).flush(empresa(RUT_B, 'Empresa sintética B'));
      expect(a.cancelled).toBeTrue();
      expect(e.form.empresaEncontrada?.rut).toBe(RUT_B);
      expect(e.form.error).toBe('');
    });

    it('[D04 CORREGIDO] cancelar bloquea el cierre; destruir cancela HTTP sin efectos tardíos', () => {
      e.form.registrar(); const post = e.http.expectOne(URL_REGISTRO);
      e.form.cancelar(); expect(e.router.navigate).not.toHaveBeenCalled();
      e.fixture.destroy(); expect(post.cancelled).toBeTrue();
      e.http.expectNone(URL_CONTEXTO);
      expect(e.store.contexto()).toEqual(CONTEXTO_INICIAL);
      expect(e.router.navigate).not.toHaveBeenCalled();
    });

    it('[D04 CORREGIDO] destruir durante lookup cancela la suscripción', () => {
      e.form.formulario.controls.rutEmpresa.setValue(RUT_A); e.form.buscarEmpresa();
      const request = e.http.expectOne(URL_EMPRESA_A); e.fixture.destroy();
      expect(request.cancelled).toBeTrue();
      expect(e.form.formulario.controls.centroNombre.value).toBe('Centro sintético');
    });

    it('[D05 CORREGIDO] una respuesta GET tardía no reemplaza la identidad autenticada posterior', () => {
      e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
      const get = e.http.expectOne(URL_CONTEXTO);
      e.store.setContexto({ ...CONTEXTO_INICIAL, usuario: { ...CONTEXTO_INICIAL.usuario, id_usuario: 2 } });
      get.flush(CONTEXTO_REGISTRADO);
      expect(e.store.contexto()?.usuario.id_usuario).toBe(2);
      expect(e.router.navigate).not.toHaveBeenCalled();
    });

    for (const horas of ['0', '000']) {
      it(`[D06 CORREGIDO] horas ${horas} se bloquean en Angular, como exige FastAPI`, () => {
        e.form.formulario.controls.horas.setValue(horas);
        expect(e.form.formularioListo).toBeFalse(); e.form.registrar();
        e.http.expectNone(URL_REGISTRO);
        expect(e.form.errorCampo('horas')).toContain('entero mayor que cero');
      });
    }

    it('[D06 CORREGIDO] nombre vacío o de un carácter tras trim se bloquea antes de POST', () => {
      for (const nombre of ['  ', ' a ']) {
        e.form.formulario.controls.centroNombre.setValue(nombre);
        expect(e.form.formularioListo).toBeFalse(); e.form.registrar();
        e.http.expectNone(URL_REGISTRO);
        expect(e.form.errorCampo('centroNombre')).toContain('2 a 150');
      }
    });

    it('[D07 CORREGIDO] no anuncia éxito cuando GET no confirma el ID creado', () => {
      e.form.registrar(); e.http.expectOne(URL_REGISTRO).flush(REGISTRO);
      e.http.expectOne(URL_CONTEXTO).flush(CONTEXTO_INICIAL);
      expect(e.router.navigate).not.toHaveBeenCalled();
      expect(e.form.error).toContain('contexto está pendiente');
      expect(e.store.contexto()?.practica_actual).toBeNull();
    });

    it('[D08 CORREGIDO] 422 estructurado persiste asociado al campo al cerrar el aviso', () => {
      e.form.registrar();
      e.http.expectOne(URL_REGISTRO).flush({ detail: [{ loc: ['body', 'centro', 'nombre'], msg: 'Error técnico' }] }, {
        status: 422, statusText: 'Rejected'
      });
      expect(e.form.error).toBe('Revisa los campos indicados.');
      expect(e.form.formulario.controls.centroNombre.hasError('servidor')).toBeTrue();
      e.form.cerrarAviso(); expect(e.form.error).toBe('');
      expect(e.form.errorCampo('centroNombre')).toContain('2 a 150');
      expect(e.form.errorValidacion).toBe('Revisa los campos indicados.');
    });
  });

  for (const nombre of ['FINALIZADA', 'RECHAZADA']) {
    it(`conserva la ausencia de un nuevo registro en Inicio y Mi práctica con historial ${nombre}`, () => {
      const estado = { id_estado: 6, nombre, es_final: true };
      e.store.setContexto({ ...CONTEXTO_REGISTRADO,
        practica_actual: { ...CONTEXTO_REGISTRADO.practica_actual!, estado } });
      const home = TestBed.createComponent(StudentHome); home.detectChanges();
      const practica = TestBed.createComponent(StudentPractice); practica.detectChanges();
      e.http.expectOne(`${URL_API}/practicas/me`).flush({
        id_practica: 101, fecha_registro: '2026-01-01T12:00:00Z', estado,
        centro_practica: { id_centro: 22, nombre: 'Centro sintético', rut_empresa: null,
          direccion: null, telefono: null, correo: null, contacto_nombre: null, contacto_cargo: null },
        fecha_inicio: null, fecha_termino: null, horas: null, horas_semanales: null,
        cargo_funcion: null, descripcion: null
      });
      e.http.expectOne(`${URL_API}/practicas/101/historial-estados`).flush([]);
      practica.detectChanges();
      e.http.expectOne(`${URL_API}/practicas/101/entregas-academicas?limit=20&offset=0&estado=PUBLICADA`).flush({ items: [], limit: 20, offset: 0, hay_mas: false });
      expect(home.componentInstance.proximaAccion()).toBeNull();
      for (const fixture of [home, practica]) {
        const botones = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
        expect(botones.some(b => b.textContent?.includes('Registrar práctica'))).toBeFalse();
        fixture.destroy();
      }
      e.http.expectNone(URL_REGISTRO);
    });
  }
});
