import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { HttpErrorResponse, HttpEvent, HttpResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { AuthStore } from '../../core/store/auth.store';
import { ConsultaAcademica, Evaluacion, EvaluacionService } from '../evaluaciones/evaluacion.service';
import { EvaluacionPanel } from '../evaluaciones/evaluacion-panel';
import { Informe, InformeService, EntregaInforme, FORMATOS_INFORME } from './informe.service';
import { InformeFinal } from './informe-final';

const documento: Informe = { id_practica: 7, id_documento: 9, version: 1, estado: 'ENTREGADO',
  formato: 'PDF', mime_type: FORMATOS_INFORME.PDF.mime, nombre: 'informe-sintetico.pdf',
  tamano: 100, fecha: '2026-12-01T12:00:00Z', habilitada: true, fecha_habilitada: '2020-01-01' };
const evaluacion: Evaluacion = { id_evaluacion: 'evaluacion-sintetica', id_practica: 7,
  id_documento: 9, version: 1, id_docente: 2, estado: 'RESUELTA', resultado: 'APROBADO',
  observaciones: null, motivo: null, inicio: '2026-12-01T12:00:00Z', termino: '2026-12-01T13:00:00Z' };
const estado: ConsultaAcademica = { id_practica: 7, id_documento: 9, version: 1,
  estado_informe: 'ENTREGADO', evaluacion_pendiente: null, resultado_vigente: null, historial: [] };
const fallo = (status = 503) => throwError(() => new HttpErrorResponse({ status }));

describe('InformeFinal · recuperación independiente y contexto comprobado (servicios simulados)', () => {
  let fixture: ComponentFixture<InformeFinal>;
  let panel: InformeFinal;
  let informes: jasmine.SpyObj<InformeService>;
  let evaluaciones: jasmine.SpyObj<EvaluacionService>;
  let store: AuthStore;
  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const actualizar = () => fixture.detectChanges();
  const hijo = (): EvaluacionPanel => fixture.debugElement.query(By.directive(EvaluacionPanel)).componentInstance as EvaluacionPanel;
  const boton = (texto: string): HTMLButtonElement => Array.from(root().querySelectorAll('button')).find(item => item.textContent?.trim() === texto)!;
  beforeEach(async () => {
    informes = jasmine.createSpyObj<InformeService>('Informes', ['consultar', 'entregar', 'descargar']);
    evaluaciones = jasmine.createSpyObj<EvaluacionService>('Evaluaciones', ['consultar', 'iniciar', 'resolver']);
    informes.consultar.and.returnValue(of(documento)); evaluaciones.consultar.and.returnValue(of(estado));
    await TestBed.configureTestingModule({ imports: [InformeFinal], providers: [
      { provide: InformeService, useValue: informes }, { provide: EvaluacionService, useValue: evaluaciones }
    ] }).compileComponents();
    store = TestBed.inject(AuthStore);
    store.setContexto({ usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
      roles: ['ESTUDIANTE'], perfil: null, practica_actual: null });
    fixture = TestBed.createComponent(InformeFinal); panel = fixture.componentInstance;
    fixture.componentRef.setInput('idPractica', 7); fixture.componentRef.setInput('estudiante', true); actualizar();
  });
  afterEach(() => fixture.destroy());

  for (const rol of ['ESTUDIANTE', 'DOCENTE', 'GESTOR']) {
    for (const formato of ['PDF', 'DOCX'] as const) {
      it(`${rol}: conserva metadatos y descarga ${formato} aunque falle evaluación; reintenta solo esa lectura`, fakeAsync(() => {
        fixture.componentRef.setInput('estudiante', rol === 'ESTUDIANTE');
        fixture.componentRef.setInput('docente', rol === 'DOCENTE'); actualizar();
        const archivo = { ...documento, formato, mime_type: FORMATOS_INFORME[formato].mime, nombre: `informe${FORMATOS_INFORME[formato].extension}` };
        informes.consultar.and.returnValue(of(archivo)); evaluaciones.consultar.and.returnValue(fallo());
        panel.cargar(); actualizar();
        expect(panel.informe()).toEqual(archivo); expect(panel.errorInforme()).toBe('');
        expect(panel.errorAcademico()).toBeTruthy(); expect(panel.puedeEntregar()).toBeFalse();
        expect(hijo().puedeIniciar()).toBeFalse(); expect(hijo().puedeResolver()).toBeFalse();
        expect(boton('Descargar informe vigente').disabled).toBeFalse();
        const blob = new Blob(['contenido sintético'], { type: archivo.mime_type });
        informes.descargar.and.returnValue(of({ blob, nombre: archivo.nombre }));
        const crear = spyOn(URL, 'createObjectURL').and.returnValue('blob:synthetic'); spyOn(URL, 'revokeObjectURL');
        spyOn(HTMLAnchorElement.prototype, 'click'); boton('Descargar informe vigente').click();
        expect(crear).toHaveBeenCalledOnceWith(blob); expect(informes.descargar).toHaveBeenCalledOnceWith(7); tick(1000);
        evaluaciones.consultar.and.returnValue(of(estado)); boton('Reintentar consulta de evaluación').click(); actualizar();
        expect(informes.consultar).toHaveBeenCalledTimes(1); expect(evaluaciones.consultar).toHaveBeenCalledTimes(2);
        expect(panel.informe()).toEqual(archivo); expect(panel.errorAcademico()).toBe('');
        expect(panel.contextoAcademicoConfirmado()).toBeTrue();
        expect(informes.entregar).not.toHaveBeenCalled(); expect(evaluaciones.iniciar).not.toHaveBeenCalled();
      }));
    }
  }

  it('conserva una evaluación correcta sin presentarla como aprobación hasta recuperar el documento', () => {
    informes.consultar.and.returnValue(fallo());
    evaluaciones.consultar.and.returnValue(of({ ...estado, resultado_vigente: evaluacion }));
    panel.cargar(); actualizar();
    expect(panel.academico()?.resultado_vigente?.resultado).toBe('APROBADO');
    expect(panel.errorInforme()).toBeTruthy(); expect(panel.errorAcademico()).toBe('');
    expect(hijo().datos()).toBeNull(); expect(root().textContent).not.toContain('Existe aprobación académica vigente');
    expect(panel.puedeEntregar()).toBeFalse(); expect(boton('Descargar informe vigente')).toBeUndefined();
    informes.consultar.and.returnValue(of(documento)); boton('Reintentar consulta del informe').click(); actualizar();
    expect(informes.consultar).toHaveBeenCalledTimes(2); expect(evaluaciones.consultar).toHaveBeenCalledTimes(1);
    expect(panel.contextoAcademicoConfirmado()).toBeTrue(); expect(root().textContent).toContain('Existe aprobación académica vigente');
  });

  it('mantiene errores independientes y no repite la lectura que ya se recuperó', () => {
    informes.consultar.and.returnValue(fallo(404)); evaluaciones.consultar.and.returnValue(fallo(403));
    panel.cargar(); actualizar(); expect(root().querySelectorAll('[role="alert"]').length).toBe(2);
    informes.consultar.and.returnValue(of(documento)); panel.reintentarInforme(); actualizar();
    expect(panel.errorInforme()).toBe(''); expect(panel.errorAcademico()).toContain('acceso');
    evaluaciones.consultar.and.returnValue(of(estado)); panel.reintentarAcademico(); actualizar();
    expect(root().querySelector('[role="alert"]')).toBeNull();
    expect(informes.consultar).toHaveBeenCalledTimes(2); expect(evaluaciones.consultar).toHaveBeenCalledTimes(2);
  });

  it('un error del informe no cancela la evaluación pendiente ni la interpreta como lista vacía', () => {
    const pendiente = new Subject<ConsultaAcademica>();
    informes.consultar.and.returnValue(fallo()); evaluaciones.consultar.and.returnValue(pendiente);
    panel.cargar(); actualizar(); expect(pendiente.observed).toBeTrue(); expect(panel.cargandoAcademico()).toBeTrue();
    pendiente.next({ ...estado, resultado_vigente: evaluacion }); pendiente.complete(); actualizar();
    expect(panel.cargandoAcademico()).toBeFalse(); expect(panel.academico()).not.toBeNull();
    expect(hijo().datos()).toBeNull(); expect(root().textContent).not.toContain('Existe aprobación académica vigente');
  });

  it('mientras se reintenta evaluación mantiene documento y bloquea las operaciones docentes', () => {
    fixture.componentRef.setInput('docente', true); actualizar(); panel.cargar(); actualizar();
    expect(hijo().puedeIniciar()).toBeTrue(); const pendiente = new Subject<ConsultaAcademica>();
    evaluaciones.consultar.and.returnValue(pendiente); panel.reintentarAcademico(); actualizar();
    expect(panel.informe()).toEqual(documento); expect(hijo().puedeIniciar()).toBeFalse();
    hijo().iniciar(); hijo().resolver(); expect(evaluaciones.iniciar).not.toHaveBeenCalled(); expect(evaluaciones.resolver).not.toHaveBeenCalled();
    expect(boton('Descargar informe vigente').disabled).toBeFalse();
    pendiente.next(estado); pendiente.complete(); actualizar(); expect(hijo().puedeIniciar()).toBeTrue();
  });

  for (const recurso of ['informe', 'evaluación']) {
    it(`cancela y descarta respuestas obsoletas al reintentar ${recurso} sin afectar el otro resultado`, () => {
      const anterior = new Subject<Informe>(); const academiaAnterior = new Subject<ConsultaAcademica>();
      informes.consultar.and.returnValue(anterior); evaluaciones.consultar.and.returnValue(academiaAnterior);
      panel.cargar();
      if (recurso === 'informe') {
        informes.consultar.and.returnValue(of({ ...documento, version: 2 })); panel.reintentarInforme();
        expect(anterior.observed).toBeFalse(); expect(academiaAnterior.observed).toBeTrue();
        anterior.next(documento); anterior.error(new HttpErrorResponse({ status: 503 }));
        expect(panel.informe()?.version).toBe(2); expect(panel.errorInforme()).toBe('');
        academiaAnterior.next({ ...estado, version: 2 }); academiaAnterior.complete();
      } else {
        evaluaciones.consultar.and.returnValue(of({ ...estado, version: 2 })); panel.reintentarAcademico();
        expect(academiaAnterior.observed).toBeFalse(); expect(anterior.observed).toBeTrue();
        academiaAnterior.next(estado); academiaAnterior.error(new HttpErrorResponse({ status: 503 }));
        expect(panel.academico()?.version).toBe(2); expect(panel.errorAcademico()).toBe('');
        anterior.next({ ...documento, version: 2 }); anterior.complete();
      }
      expect(panel.contextoAcademicoConfirmado()).toBeTrue();
    });
  }

  it('una actualización completa cancela ambas consultas anteriores', () => {
    const informeAnterior = new Subject<Informe>(); const academiaAnterior = new Subject<ConsultaAcademica>();
    informes.consultar.and.returnValue(informeAnterior); evaluaciones.consultar.and.returnValue(academiaAnterior); panel.cargar();
    informes.consultar.and.returnValue(of(documento)); evaluaciones.consultar.and.returnValue(of(estado)); panel.cargar();
    expect(informeAnterior.observed).toBeFalse(); expect(academiaAnterior.observed).toBeFalse();
    informeAnterior.next({ ...documento, version: 20 }); academiaAnterior.next({ ...estado, version: 20 });
    expect(panel.informe()?.version).toBe(1); expect(panel.academico()?.version).toBe(1);
  });

  for (const momento of ['antes', 'después']) {
    it(`ignora ambas respuestas tras cambiar de práctica ${momento} de ngOnChanges`, () => {
      const informePendiente = new Subject<Informe>(); const academiaPendiente = new Subject<ConsultaAcademica>();
      informes.consultar.and.returnValue(informePendiente); evaluaciones.consultar.and.returnValue(academiaPendiente); panel.cargar();
      fixture.componentRef.setInput('idPractica', 8);
      if (momento === 'después') actualizar();
      informePendiente.next(documento); academiaPendiente.next(estado);
      expect(panel.informe()).toBeNull(); expect(panel.academico()).toBeNull();
      actualizar(); expect(informePendiente.observed).toBeFalse(); expect(academiaPendiente.observed).toBeFalse();
    });
  }

  it('descarta respuestas de otra identidad y limpia el estado al procesar el cambio', () => {
    const pendiente = new Subject<Informe>(); const academica = new Subject<ConsultaAcademica>();
    informes.consultar.and.returnValue(pendiente); evaluaciones.consultar.and.returnValue(academica); panel.cargar();
    store.setContexto({ ...store.contexto()!, usuario: { ...store.contexto()!.usuario, id_usuario: 2 } });
    pendiente.next(documento); academica.next(estado); expect(panel.informe()).toBeNull(); expect(panel.academico()).toBeNull();
    actualizar(); expect(pendiente.observed).toBeFalse(); expect(academica.observed).toBeFalse();
    expect(panel.cargando()).toBeFalse(); expect(panel.cargandoAcademico()).toBeFalse();
  });

  it('destruir cancela las lecturas e impide aplicar resultados posteriores', () => {
    const pendiente = new Subject<Informe>(); const academia = new Subject<ConsultaAcademica>();
    informes.consultar.and.returnValue(pendiente); evaluaciones.consultar.and.returnValue(academia); panel.cargar();
    fixture.destroy(); expect(pendiente.observed).toBeFalse(); expect(academia.observed).toBeFalse();
    pendiente.next(documento); academia.next(estado); expect(panel.informe()).toBeNull(); expect(panel.academico()).toBeNull();
  });

  const inconsistencias: { nombre: string; documento?: Partial<Informe>; estado?: Partial<ConsultaAcademica> }[] = [
    { nombre: 'práctica del informe', documento: { id_practica: 8 } },
    { nombre: 'práctica académica', estado: { id_practica: 8 } },
    { nombre: 'documento', estado: { id_documento: 10 } },
    { nombre: 'versión', estado: { version: 2 } },
    { nombre: 'estado del informe', estado: { estado_informe: 'EN_EVALUACION' } },
    { nombre: 'aprobación de otra versión', estado: { resultado_vigente: { ...evaluacion, version: 2 } } },
    { nombre: 'aprobación de otra práctica', estado: { resultado_vigente: { ...evaluacion, id_practica: 8 } } },
    { nombre: 'aprobación de otro documento', estado: { resultado_vigente: { ...evaluacion, id_documento: 10 } } },
    { nombre: 'resultado sin resolución', estado: { resultado_vigente: { ...evaluacion, estado: 'EN_CURSO' } } },
    { nombre: 'resolución sin resultado', estado: { resultado_vigente: { ...evaluacion, resultado: null } } },
    { nombre: 'SIN_ENTREGAR con documento', documento: { estado: 'SIN_ENTREGAR' }, estado: { estado_informe: 'SIN_ENTREGAR' } },
    { nombre: 'evaluación pendiente en ENTREGADO', estado: { evaluacion_pendiente: { ...evaluacion, estado: 'EN_CURSO', resultado: null } } },
    { nombre: 'identificador de documento no positivo', documento: { id_documento: -1 }, estado: { id_documento: -1 } },
    { nombre: 'versión no entera', documento: { version: 1.5 }, estado: { version: 1.5 } }
  ];
  for (const caso of inconsistencias) {
    it(`bloquea datos inconsistentes: ${caso.nombre}`, () => {
      fixture.componentRef.setInput('docente', true); actualizar();
      informes.consultar.and.returnValue(of({ ...documento, ...caso.documento }));
      evaluaciones.consultar.and.returnValue(of({ ...estado, ...caso.estado })); panel.cargar(); actualizar();
      expect(panel.contextoAcademicoConfirmado()).toBeFalse(); expect(panel.puedeEntregar()).toBeFalse();
      expect(hijo().datos()).toBeNull(); hijo().iniciar(); hijo().resolver();
      expect(evaluaciones.iniciar).not.toHaveBeenCalled(); expect(evaluaciones.resolver).not.toHaveBeenCalled();
      expect(root().textContent).not.toContain('Existe aprobación académica vigente');
      expect(root().querySelector('[role="alert"]')).not.toBeNull();
    });
  }

  it('reintenta solo la evaluación desde el panel externo sin duplicar consultas', () => {
    panel.cargar(); actualizar(); const componente = hijo(); componente.cargar(); actualizar();
    expect(informes.consultar).toHaveBeenCalledTimes(1); expect(evaluaciones.consultar).toHaveBeenCalledTimes(2);
    expect(hijo()).toBe(componente); expect(hijo().datos()).not.toBeNull();
  });

  it('conserva borrador y clave de resolución al fallar y recuperar una lectura del documento', () => {
    fixture.componentRef.setInput('docente', true); actualizar();
    const pendiente = { ...evaluacion, estado: 'EN_CURSO' as const, resultado: null, termino: null };
    informes.consultar.and.returnValue(of({ ...documento, estado: 'EN_EVALUACION', habilitada: false }));
    evaluaciones.consultar.and.returnValue(of({ ...estado, estado_informe: 'EN_EVALUACION', evaluacion_pendiente: pendiente }));
    panel.cargar(); actualizar(); const componente = hijo(); componente.observaciones = 'Borrador sintético';
    evaluaciones.resolver.and.returnValue(fallo()); componente.resolver(); const primera = evaluaciones.resolver.calls.mostRecent().args;
    informes.consultar.and.returnValue(fallo()); panel.reintentarInforme(); actualizar();
    expect(hijo()).toBe(componente); expect(componente.observaciones).toBe('Borrador sintético');
    expect(componente.puedeResolver()).toBeFalse(); expect(evaluaciones.resolver).toHaveBeenCalledTimes(1);
    informes.consultar.and.returnValue(of({ ...documento, estado: 'EN_EVALUACION', habilitada: false }));
    panel.reintentarInforme(); actualizar(); componente.resolver();
    expect(evaluaciones.resolver.calls.mostRecent().args).toEqual(primera);
    expect(evaluaciones.consultar).toHaveBeenCalledTimes(1);
  });

  it('tras resolver consulta una vez cada recurso y no reutiliza evaluación anterior si falla su refresco', () => {
    fixture.componentRef.setInput('docente', true); actualizar();
    informes.consultar.and.returnValue(of({ ...documento, estado: 'EN_EVALUACION', habilitada: false }));
    evaluaciones.consultar.and.returnValue(of({ ...estado, estado_informe: 'EN_EVALUACION', evaluacion_pendiente: {
      ...evaluacion, estado: 'EN_CURSO', resultado: null, termino: null } }));
    panel.cargar(); actualizar();
    informes.consultar.and.returnValue(of({ ...documento, habilitada: false })); evaluaciones.consultar.and.returnValue(fallo());
    evaluaciones.resolver.and.returnValue(of(evaluacion)); hijo().resolver(); actualizar();
    expect(informes.consultar).toHaveBeenCalledTimes(2); expect(evaluaciones.consultar).toHaveBeenCalledTimes(2);
    expect(panel.informe()).toEqual({ ...documento, habilitada: false }); expect(panel.academico()).toBeNull();
    expect(hijo().datos()).toBeNull(); expect(evaluaciones.resolver).toHaveBeenCalledTimes(1);
    expect(root().textContent).not.toContain('Existe aprobación académica vigente');
  });

  it('un POST de entrega fallido mantiene su clave aunque se recuperen lecturas', () => {
    panel.cargar(); actualizar(); panel.archivo = new File(['contenido sintético'], 'informe.pdf', { type: 'application/pdf' });
    informes.entregar.and.returnValue(fallo()); panel.entregar(); const primera = informes.entregar.calls.mostRecent().args;
    evaluaciones.consultar.and.returnValue(fallo()); panel.reintentarAcademico(); actualizar();
    panel.entregar(); expect(informes.entregar).toHaveBeenCalledTimes(1);
    evaluaciones.consultar.and.returnValue(of(estado)); panel.reintentarAcademico(); actualizar(); panel.entregar();
    expect(informes.entregar.calls.mostRecent().args).toEqual(primera);
  });

  it('ignora confirmaciones de entrega de otra práctica antes de procesar ngOnChanges', () => {
    panel.cargar(); panel.archivo = new File(['contenido sintético'], 'informe.pdf', { type: 'application/pdf' });
    const envio = new Subject<HttpEvent<EntregaInforme>>(); informes.entregar.and.returnValue(envio); panel.entregar();
    fixture.componentRef.setInput('idPractica', 8); envio.next(new HttpResponse<EntregaInforme>({ body: null }));
    expect(panel.mensaje()).toBe(''); expect(informes.consultar).toHaveBeenCalledTimes(1);
  });

  it('no envía ni descarga con datos de otra práctica antes de procesar ngOnChanges', () => {
    panel.cargar(); expect(panel.contextoAcademicoConfirmado()).toBeTrue();
    panel.archivo = new File(['contenido sintético'], 'informe.pdf', { type: 'application/pdf' });
    fixture.componentRef.setInput('idPractica', 8);
    panel.entregar(); panel.descargar();
    expect(informes.entregar).not.toHaveBeenCalled(); expect(informes.descargar).not.toHaveBeenCalled();
  });

  it('no envía ni descarga con datos de otra cuenta antes de ejecutar el efecto de identidad', () => {
    panel.cargar(); expect(panel.contextoAcademicoConfirmado()).toBeTrue();
    panel.archivo = new File(['contenido sintético'], 'informe.pdf', { type: 'application/pdf' });
    store.setContexto({ ...store.contexto()!, usuario: { ...store.contexto()!.usuario, id_usuario: 2 } });
    panel.entregar(); panel.descargar();
    expect(informes.entregar).not.toHaveBeenCalled(); expect(informes.descargar).not.toHaveBeenCalled();
  });
});
