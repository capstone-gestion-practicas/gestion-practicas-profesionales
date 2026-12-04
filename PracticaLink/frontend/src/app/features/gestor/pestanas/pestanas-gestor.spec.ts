import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, Routes, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { ContextoUsuarioResponse } from '../../../core/models/auth.models';
import { CLAVE_ESPACIO_TRABAJO } from '../../../core/navigation/espacio-gestor';
import { AuthStore } from '../../../core/store/auth.store';
import {
  PESTANAS_GESTION_PRACTICAS,
  PestanaGestor,
  PestanasGestor
} from './pestanas-gestor';

const contextoCon = (roles: string[]): ContextoUsuarioResponse => ({
  usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.test' },
  roles, perfil: null, practica_actual: null
});

const etiquetas = (raiz: HTMLElement): string[] =>
  Array.from(raiz.querySelectorAll('.pg-pestana') as NodeListOf<HTMLButtonElement>)
    .map(boton => boton.textContent?.trim() ?? '');

const activa = (raiz: HTMLElement): string | null =>
  raiz.querySelector('.pg-pestana[aria-current="page"]')?.textContent?.trim() ?? null;

describe('PestanasGestor', () => {
  let fixture: ComponentFixture<PestanasGestor>;
  let router: jasmine.SpyObj<Router>;
  let authStore: AuthStore;
  let frame: HTMLIFrameElement | undefined;

  function crear(roles: string[], pestanas: readonly PestanaGestor[], ruta: string, espacio: string | null = null): HTMLElement {
    if (espacio) sessionStorage.setItem(CLAVE_ESPACIO_TRABAJO, espacio);
    authStore.setContexto(contextoCon(roles));
    fixture = TestBed.createComponent(PestanasGestor);
    fixture.componentRef.setInput('pestanas', pestanas);
    fixture.componentRef.setInput('activa', ruta);
    fixture.componentRef.setInput('etiqueta', 'Secciones de prueba');
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(async () => {
    sessionStorage.removeItem(CLAVE_ESPACIO_TRABAJO);
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.returnValue(Promise.resolve(true));
    await TestBed.configureTestingModule({
      imports: [PestanasGestor],
      providers: [AuthStore, { provide: Router, useValue: router }]
    }).compileComponents();
    authStore = TestBed.inject(AuthStore);
  });

  afterEach(() => {
    fixture?.destroy();
    frame?.remove();
    frame = undefined;
    sessionStorage.removeItem(CLAVE_ESPACIO_TRABAJO);
  });

  it('Solicitudes e Incidencias no aparecen como subpáginas de Prácticas', () => {
    const raiz = crear(['GESTOR'], PESTANAS_GESTION_PRACTICAS, '/practicas');
    expect(etiquetas(raiz)).not.toContain('Solicitudes');
    expect(etiquetas(raiz)).not.toContain('Incidencias');
    expect(raiz.querySelector('nav')?.getAttribute('aria-label')).toBe('Secciones de prueba');
  });

  for (const pestana of PESTANAS_GESTION_PRACTICAS) {
    it(`${pestana.ruta}: ofrece las tres subpáginas y marca solo la actual`, () => {
      const raiz = crear(['GESTOR'], PESTANAS_GESTION_PRACTICAS, pestana.ruta);
      expect(etiquetas(raiz)).toEqual(['Listado', 'Estados y ciclo de vida', 'Seguimientos']);
      expect(activa(raiz)).toBe(pestana.etiqueta);
      expect(raiz.querySelectorAll('[aria-current="page"]').length).toBe(1);
      for (const boton of raiz.querySelectorAll<HTMLButtonElement>('.pg-pestana')) {
        expect(boton.tabIndex).toBe(0);
        expect(boton.type).toBe('button');
      }
    });
  }

  it('usa botones nativos accesibles por teclado', () => {
    const raiz = crear(['GESTOR'], PESTANAS_GESTION_PRACTICAS, '/practicas');
    const botones = Array.from(raiz.querySelectorAll('.pg-pestana') as NodeListOf<HTMLButtonElement>);
    expect(botones.every(boton => boton.tagName === 'BUTTON' && boton.type === 'button' && boton.tabIndex === 0)).toBeTrue();
    expect(raiz.querySelector('nav ul li .pg-pestana')).not.toBeNull();
  });

  for (const ancho of [320, 768, 1280]) {
    it(`${ancho}px: mantiene los tres destinos visibles, enfocables y dentro del viewport`, async () => {
      const raiz = crear(['GESTOR'], PESTANAS_GESTION_PRACTICAS, '/gestion-estados');
      frame = document.createElement('iframe');
      frame.style.cssText = `width:${ancho}px;height:300px;border:0;position:absolute;top:0;left:0;`;
      const cargado = new Promise<void>(resolve => frame!.onload = () => resolve());
      frame.srcdoc = '<!doctype html><html><head></head><body></body></html>';
      document.body.append(frame);
      await cargado;
      const doc = frame.contentDocument!;
      const style = doc.createElement('style');
      style.textContent = Array.from(document.styleSheets)
        .flatMap(sheet => Array.from(sheet.cssRules, rule => rule.cssText)).join('\n');
      doc.head.append(style);
      doc.body.append(raiz);
      const botones = Array.from(raiz.querySelectorAll<HTMLButtonElement>('.pg-pestana'));
      expect(botones.length).toBe(3);
      for (const boton of botones) {
        const rect = boton.getBoundingClientRect();
        expect(rect.left).toBeGreaterThanOrEqual(0);
        expect(rect.right).toBeLessThanOrEqual(ancho);
        expect(rect.height).toBeGreaterThanOrEqual(44);
        boton.focus();
        expect(doc.activeElement).toBe(boton);
      }
      const estados = botones[1];
      estados.focus();
      const computed = frame.contentWindow!.getComputedStyle(estados);
      expect(computed.outlineStyle).not.toBe('none');
    });
  }

  it('navega a la otra pestaña con el router y no navega al pulsar la activa', () => {
    const raiz = crear(['GESTOR'], PESTANAS_GESTION_PRACTICAS, '/gestion-estados');
    const [practicas, estados] = Array.from(raiz.querySelectorAll('.pg-pestana') as NodeListOf<HTMLButtonElement>);
    estados.click();
    expect(router.navigate).not.toHaveBeenCalled();
    practicas.click();
    expect(router.navigate).toHaveBeenCalledOnceWith(['/practicas']);
  });

  describe('roles y espacio de trabajo', () => {
    const casos: [string, string[], string | null, boolean][] = [
      ['GESTOR dedicado', ['GESTOR'], null, true],
      ['ESTUDIANTE + GESTOR', ['ESTUDIANTE', 'GESTOR'], null, true],
      ['ADMINISTRADOR', ['ADMINISTRADOR'], null, false],
      ['ADMINISTRADOR con espacio GESTOR guardado', ['ADMINISTRADOR'], 'GESTOR', false],
      ['GESTOR + ADMINISTRADOR sin espacio elegido', ['GESTOR', 'ADMINISTRADOR'], null, false],
      ['GESTOR + ADMINISTRADOR en espacio GESTOR', ['GESTOR', 'ADMINISTRADOR'], 'GESTOR', true],
      ['GESTOR + ADMINISTRADOR en espacio ADMINISTRADOR', ['GESTOR', 'ADMINISTRADOR'], 'ADMINISTRADOR', false],
      ['DOCENTE', ['DOCENTE'], null, false],
      ['ESTUDIANTE', ['ESTUDIANTE'], null, false]
    ];
    for (const [caso, roles, espacio, visible] of casos) {
      it(`${caso}: ${visible ? 'muestra' : 'no muestra'} las pestañas`, () => {
        for (const [pestanas, ruta] of [[PESTANAS_GESTION_PRACTICAS, '/practicas'], [PESTANAS_GESTION_PRACTICAS, '/seguimientos']] as const) {
          const raiz = crear(roles, pestanas, ruta, espacio);
          expect(raiz.querySelector('nav') !== null).withContext(ruta).toBe(visible);
          fixture.destroy();
        }
      });
    }

    it('nunca ofrece Solicitudes a quien no tiene GESTOR', () => {
      const raiz = crear(['ADMINISTRADOR'], PESTANAS_GESTION_PRACTICAS, '/practicas', 'GESTOR');
      expect(etiquetas(raiz)).not.toContain('Solicitudes');
    });

    it('filtra destinos por rol y oculta la navegación si queda un solo destino', () => {
      const conRestriccion: PestanaGestor[] = [
        { etiqueta: 'Uno', ruta: '/uno' },
        { etiqueta: 'Dos', ruta: '/dos', rolesRequeridos: ['DOCENTE'] }
      ];
      const raiz = crear(['GESTOR'], conRestriccion, '/uno');
      expect(raiz.querySelector('nav')).toBeNull();
      fixture.destroy();
      const ambas = crear(['GESTOR', 'DOCENTE'], conRestriccion, '/uno');
      expect(etiquetas(ambas)).toEqual(['Uno', 'Dos']);
    });
  });
});

@Component({
  selector: 'app-pagina-estados',
  standalone: true,
  imports: [PestanasGestor],
  template: '<app-pestanas-gestor [pestanas]="pestanas" activa="/gestion-estados" etiqueta="Secciones de Prácticas" /><p class="pagina">estados</p>'
})
class PaginaEstados { readonly pestanas = PESTANAS_GESTION_PRACTICAS; }

@Component({
  selector: 'app-pagina-practicas',
  standalone: true,
  imports: [PestanasGestor],
  template: '<app-pestanas-gestor [pestanas]="pestanas" activa="/practicas" etiqueta="Secciones de Prácticas" /><p class="pagina">practicas</p>'
})
class PaginaPracticas { readonly pestanas = PESTANAS_GESTION_PRACTICAS; }

const rutas: Routes = [
  { path: 'gestion-estados', component: PaginaEstados },
  { path: 'practicas', component: PaginaPracticas }
];

describe('PestanasGestor con el router (historial del navegador)', () => {
  let harness: RouterTestingHarness;
  let router: Router;

  const raiz = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const esperar = async (): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve, 0));
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(rutas), provideLocationMocks(), AuthStore] });
    TestBed.inject(AuthStore).setContexto(contextoCon(['GESTOR']));
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
    router.setUpLocationChangeListener();
  });

  it('cambia de página por pestañas y conserva Atrás y Adelante', async () => {
    await harness.navigateByUrl('/gestion-estados?estado=OBSERVADA');
    harness.fixture.detectChanges();
    expect(activa(raiz())).toBe('Estados y ciclo de vida');

    (Array.from(raiz().querySelectorAll('.pg-pestana') as NodeListOf<HTMLButtonElement>)
      .find(boton => boton.textContent?.trim() === 'Listado') as HTMLButtonElement).click();
    await esperar();
    expect(router.url).toBe('/practicas');
    expect(activa(raiz())).toBe('Listado');

    TestBed.inject(Location).back();
    await esperar();
    expect(router.url).toBe('/gestion-estados?estado=OBSERVADA');
    expect(activa(raiz())).toBe('Estados y ciclo de vida');

    TestBed.inject(Location).forward();
    await esperar();
    expect(router.url).toBe('/practicas');
    expect(activa(raiz())).toBe('Listado');
  });
});
