import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { SesionService } from '../../core/session/sesion.service';
import { DocentePracticas } from './docente-practicas';
import { DocenteService, PracticaDocente } from './docente.service';
import { AuthStore } from '../../core/store/auth.store';
import { EaiService } from '../entregas-academicas/eai.service';

describe('Prácticas asignadas al DOCENTE', () => {
  let fixture: ComponentFixture<DocentePracticas>;
  let api: jasmine.SpyObj<DocenteService>;
  const practica: PracticaDocente = {
    id_practica: 15, estado: 'EN_CURSO', estudiante: 'Estudiante sintético',
    centro_practica: 'Centro sintético', fecha_inicio: null, fecha_termino: null,
    cargo_funcion: null, descripcion: null,
    informe_estado: null, informe_version: null, evaluacion_resultado: null
  };
  const conInforme = (datos: Partial<PracticaDocente>): PracticaDocente => ({ ...practica, ...datos });

  async function montar(id: string | null = null): Promise<void> {
    const eai = jasmine.createSpyObj<EaiService>('EaiService', ['listar', 'pendiente', 'pendienteRevision', 'archivoPendiente']);
    eai.listar.and.returnValue(of({ items: [], limit: 20, offset: 0, hay_mas: false }));
    eai.pendiente.and.returnValue(null);
    eai.pendienteRevision.and.returnValue(null);
    eai.archivoPendiente.and.returnValue(null);
    await TestBed.configureTestingModule({ imports: [DocentePracticas], providers: [
      provideRouter([]),
      { provide: DocenteService, useValue: api },
      { provide: EaiService, useValue: eai },
      { provide: SesionService, useValue: jasmine.createSpyObj<SesionService>('SesionService', ['cerrar']) },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(id === null ? {} : { id }) } } }
    ] }).compileComponents();
    TestBed.inject(AuthStore).setContexto({
      usuario: { id_usuario: 3, nombre: 'Docente', apellido: 'Sintético', correo: 'docente@example.test' },
      roles: ['DOCENTE'], perfil: null, practica_actual: null
    });
    fixture = TestBed.createComponent(DocentePracticas);
    fixture.detectChanges();
  }

  beforeEach(() => {
    api = jasmine.createSpyObj<DocenteService>('DocenteService', ['listar', 'obtener']);
    api.listar.and.returnValue(of([practica]));
    api.obtener.and.returnValue(of(practica));
  });
  afterEach(() => fixture?.destroy());

  it('muestra el listado y enlace al detalle sin consultar otra práctica', async () => {
    await montar();
    expect(api.listar).toHaveBeenCalledTimes(1);
    expect(api.obtener).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(practica.estudiante);
    expect(fixture.nativeElement.textContent).toContain(practica.centro_practica);
    expect(fixture.nativeElement.textContent).toContain('Ver detalle');
  });

  it('consulta solo el identificador de la ruta y muestra detalle y campos nulos', async () => {
    await montar('15');
    expect(api.obtener).toHaveBeenCalledOnceWith('15');
    expect(api.listar).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Detalle de práctica asignada');
    expect(fixture.nativeElement.textContent).toContain(practica.estudiante);
    expect(fixture.nativeElement.textContent).toContain('Sin fecha registrada');
  });

  it('muestra fecha de inicio y término en dd/MM/yyyy sin desplazamiento por zona horaria', async () => {
    api.obtener.and.returnValue(of({ ...practica, fecha_inicio: '2026-03-02', fecha_termino: '2026-06-30' }));
    await montar('15');
    const texto = fixture.nativeElement.textContent as string;
    expect(texto).toContain('02/03/2026');
    expect(texto).toContain('30/06/2026');
    expect(texto).not.toContain('2026-03-02');
    expect(texto).not.toContain('2026-06-30');
    expect(fixture.componentInstance.fechaCalendario('2026-03-02')).toBe('02/03/2026');
    expect(fixture.componentInstance.fechaCalendario(null)).toBe('Sin fecha registrada');
  });

  it('muestra ausencia de asignaciones únicamente tras completar la carga', async () => {
    const respuesta = new Subject<PracticaDocente[]>();
    api.listar.and.returnValue(respuesta);
    await montar();
    expect(fixture.nativeElement.textContent).toContain('Cargando prácticas');
    expect(fixture.nativeElement.textContent).not.toContain('Todavía no tienes');
    respuesta.next([]); respuesta.complete(); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Todavía no tienes prácticas asignadas');
    expect(fixture.componentInstance.cargando).toBeFalse();
  });

  for (const status of [403, 404, 500]) {
    it(`presenta error ${status} en detalle sin mostrar datos y permite reintentar`, async () => {
      api.obtener.and.returnValue(throwError(() => new HttpErrorResponse({ status })));
      await montar('15');
      expect(fixture.componentInstance.cargando).toBeFalse();
      const esperado = status === 403 ? 'rol DOCENTE activo' : status === 404 ? 'no está asignada' : 'No fue posible cargar';
      expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(esperado);
      expect(fixture.nativeElement.textContent).not.toContain(practica.estudiante);
      api.obtener.and.returnValue(of(practica));
      const botones: NodeListOf<HTMLElement> = fixture.nativeElement.querySelectorAll('ion-button');
      Array.from(botones).find(boton => boton.textContent?.trim() === 'Reintentar')!.click();
      fixture.detectChanges();
      expect(api.obtener).toHaveBeenCalledTimes(2);
      expect(fixture.nativeElement.textContent).toContain(practica.estudiante);
      expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    });
  }

  it('finaliza la carga y muestra error del listado', async () => {
    api.listar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    await montar();
    expect(fixture.componentInstance.cargando).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('No fue posible cargar');
    expect(fixture.nativeElement.textContent).not.toContain('Todavía no tienes');
  });

  describe('insignias del informe y filtro «Por evaluar»', () => {
    const otra = conInforme({ id_practica: 16, estudiante: 'Otra sintética' });

    it('muestra la insignia de informe por evaluar y filtra solo esas prácticas', async () => {
      api.listar.and.returnValue(of([
        conInforme({ informe_estado: 'ENTREGADO', informe_version: 2 }),
        otra
      ]));
      await montar();
      const texto = fixture.nativeElement.textContent as string;
      expect(texto).toContain('Informe v2 entregado · por evaluar');
      expect(texto).toContain('Informe aún no entregado');
      expect(texto).toContain('Por evaluar (1)');

      const pillPorEvaluar = Array.from(fixture.nativeElement.querySelectorAll('button.pill') as NodeListOf<HTMLButtonElement>)
        .find(boton => boton.textContent?.includes('Por evaluar'))!;
      pillPorEvaluar.click();
      fixture.detectChanges();
      expect(pillPorEvaluar.getAttribute('aria-pressed')).toBe('true');
      expect(fixture.nativeElement.textContent).toContain(practica.estudiante);
      expect(fixture.nativeElement.textContent).not.toContain(otra.estudiante);
    });

    it('distingue informe aprobado y evaluación con observaciones', async () => {
      api.listar.and.returnValue(of([
        conInforme({ informe_estado: 'ENTREGADO', informe_version: 1, evaluacion_resultado: 'APROBADO' }),
        conInforme({ id_practica: 16, informe_estado: 'ENTREGADO', informe_version: 1, evaluacion_resultado: 'CON_OBSERVACIONES' })
      ]));
      await montar();
      const texto = fixture.nativeElement.textContent as string;
      expect(texto).toContain('Informe aprobado');
      expect(texto).toContain('Evaluación con observaciones');
      expect(fixture.componentInstance.totalPorEvaluar).toBe(0);
    });

    it('muestra evaluación en curso cuando el informe está en evaluación sin resultado', async () => {
      api.listar.and.returnValue(of([conInforme({ informe_estado: 'EN_EVALUACION', informe_version: 3 })]));
      await montar();
      expect(fixture.nativeElement.textContent).toContain('Evaluación en curso');
    });

    it('muestra el estado vacío cuando no hay prácticas asignadas', async () => {
      api.listar.and.returnValue(of([]));
      await montar();
      expect(fixture.nativeElement.textContent).toContain('Todavía no tienes prácticas asignadas');
    });
  });
});
