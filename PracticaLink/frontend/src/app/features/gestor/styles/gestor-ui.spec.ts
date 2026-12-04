import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { of } from 'rxjs';
import { PracticaService } from '../../../core/services/practica.service';
import { AuthStore } from '../../../core/store/auth.store';
import { RegistroPractica } from '../../../pages/registro-practica/registro-practica';

// Renderiza el formulario real en un viewport independiente: no llama a APIs.
describe('Gestor · legibilidad y geometría renderizadas', () => {
  let fixture: ComponentFixture<RegistroPractica>;
  let frame: HTMLIFrameElement;
  let servicio: jasmine.SpyObj<PracticaService>;

  beforeEach(async () => {
    servicio = jasmine.createSpyObj<PracticaService>('PracticaService', ['obtenerDetalle', 'registrarSeguimiento']);
    servicio.obtenerDetalle.and.returnValue(of({
      id_practica: 15, estudiante: { id_estudiante: 1, nombre: 'Estudiante sintético con nombre extenso para comprobar ajuste' },
      centro_practica: { id_centro: 1, nombre: 'Centro sintético' },
      estado: { id_estado: 5, nombre: 'EN_CURSO', es_final: false },
      fecha_registro: '2026-11-01T12:00:00Z', fecha_ultimo_cambio_estado: null,
      fecha_inicio: null, fecha_termino: null, horas: null, cargo_funcion: null, descripcion: null
    }));
    await TestBed.configureTestingModule({
      imports: [RegistroPractica],
      providers: [provideIonicAngular(), provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: PracticaService, useValue: servicio },
        { provide: ActivatedRoute, useValue: {
          paramMap: of(convertToParamMap({ id: '15' })), snapshot: { data: { tipoRegistro: 'seguimiento' } }
        } }
      ]
    }).compileComponents();
  });

  afterEach(() => { fixture?.destroy(); frame?.remove(); });

  async function renderizar(width: number, gestor = true): Promise<Window> {
    TestBed.inject(AuthStore).setContexto({
      usuario: { id_usuario: 1, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.invalid' },
      roles: [gestor ? 'GESTOR' : 'ADMINISTRADOR'], perfil: null, practica_actual: null
    });
    fixture = TestBed.createComponent(RegistroPractica);
    fixture.detectChanges();
    await fixture.whenStable();
    frame = document.createElement('iframe');
    frame.style.cssText = `width:${width}px;height:700px;border:0;position:absolute;top:0;left:0;`;
    const loaded = new Promise<void>(resolve => frame.onload = () => resolve());
    frame.srcdoc = '<!doctype html><html><head></head><body></body></html>';
    document.body.append(frame);
    await loaded;
    const doc = frame.contentDocument!;
    const style = doc.createElement('style');
    style.textContent = Array.from(document.styleSheets)
      .flatMap(sheet => Array.from(sheet.cssRules, rule => rule.cssText)).join('\n');
    doc.head.append(style);
    if (gestor) doc.body.classList.add('gestor-ui');
    // Adoptar elementos entre documentos descarta sus adoptedStyleSheets. Conservar
    // también los estilos reales de Shadow DOM para medir los botones Ionic.
    const shadows = Array.from(fixture.nativeElement.querySelectorAll('*') as NodeListOf<HTMLElement>)
      .flatMap(elemento => elemento.shadowRoot ? [{
        root: elemento.shadowRoot,
        css: elemento.shadowRoot.adoptedStyleSheets
          .flatMap(sheet => Array.from(sheet.cssRules, rule => rule.cssText)).join('\n')
      }] : []);
    doc.body.append(fixture.nativeElement);
    for (const shadow of shadows) {
      const style = doc.createElement('style');
      style.textContent = shadow.css;
      shadow.root.append(style);
    }
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    return frame.contentWindow!;
  }

  function luminancia(color: string): number {
    const canales = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(canal => {
      const value = canal / 255;
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
    });
    return canales[0] * .2126 + canales[1] * .7152 + canales[2] * .0722;
  }

  function contraste(texto: string, fondo: string): number {
    const [a, b] = [luminancia(texto), luminancia(fondo)].sort((a, b) => a - b);
    return (b + .05) / (a + .05);
  }

  for (const width of [360, 768, 1280]) {
    it(`${width}px: mantiene campos y acciones dentro del viewport y ayudas AA`, async () => {
      const view = await renderizar(width);
      const root: HTMLElement = fixture.nativeElement;
      const panel = root.querySelector('.form-panel')!;
      expect(panel.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(root.querySelector('.registration-page')!.getBoundingClientRect().width).toBeLessThanOrEqual(width);
      for (const control of root.querySelectorAll('input, select, textarea, ion-button')) {
        const rect = control.getBoundingClientRect();
        expect(rect.left).toBeGreaterThanOrEqual(0);
        expect(rect.right).toBeLessThanOrEqual(width + 1);
        expect(rect.height).toBeGreaterThanOrEqual(44);
      }
      const fondo = view.getComputedStyle(panel).backgroundColor;
      for (const help of root.querySelectorAll('.field small, .form-panel-heading p')) {
        const computed = view.getComputedStyle(help);
        expect(contraste(computed.color, fondo)).toBeGreaterThanOrEqual(4.5);
        expect(parseFloat(computed.fontSize)).toBeGreaterThanOrEqual(14);
      }
      const nota = view.getComputedStyle(root.querySelector('.form-note')!);
      expect(contraste(nota.color, nota.backgroundColor)).toBeGreaterThanOrEqual(4.5);
      expect(root.textContent).not.toContain('EP04');
      expect(root.textContent).not.toContain('en el servidor');
      expect(servicio.registrarSeguimiento).not.toHaveBeenCalled();
    });
  }

  it('el foco del campo es visible y contrastado', async () => {
    const view = await renderizar(768);
    const campo = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    campo.focus();
    const computed = view.getComputedStyle(campo);
    expect(computed.outlineStyle).toBe('solid');
    expect(parseFloat(computed.outlineWidth)).toBeGreaterThanOrEqual(2);
    expect(contraste(computed.outlineColor, computed.backgroundColor)).toBeGreaterThanOrEqual(3);
  });

  it('la acción primaria y la secundaria tienen contraste AA sin perder su jerarquía', async () => {
    const view = await renderizar(768);
    const primario = fixture.nativeElement.querySelector('ion-button[type="submit"]') as HTMLElement;
    const secundario = fixture.nativeElement.querySelector('.form-actions ion-button[fill="outline"]') as HTMLElement;
    const botonPrimario = primario.shadowRoot!.querySelector('button')!;
    const botonSecundario = secundario.shadowRoot!.querySelector('button')!;
    const principal = view.getComputedStyle(botonPrimario);
    const secundarioEstilo = view.getComputedStyle(botonSecundario);
    const fondoPanel = view.getComputedStyle(fixture.nativeElement.querySelector('.form-panel')).backgroundColor;
    expect(contraste(principal.color, principal.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(contraste(secundarioEstilo.color, fondoPanel)).toBeGreaterThanOrEqual(4.5);
    expect(principal.backgroundColor).not.toBe(secundarioEstilo.backgroundColor);
  });

  it('el aumento de texto al 200% mantiene las acciones dentro del formulario', async () => {
    const view = await renderizar(768);
    view.document.documentElement.style.fontSize = '200%';
    const root: HTMLElement = fixture.nativeElement;
    const panel = root.querySelector('.form-panel')!.getBoundingClientRect();
    for (const control of root.querySelectorAll('input, select, textarea, .form-actions ion-button')) {
      const rect = control.getBoundingClientRect();
      expect(rect.left).toBeGreaterThanOrEqual(panel.left);
      expect(rect.right).toBeLessThanOrEqual(panel.right + 1);
    }
    expect(parseFloat(view.getComputedStyle(root.querySelector('.field small')!).fontSize)).toBeGreaterThanOrEqual(28);
  });

  it('administración conserva los textos del formulario compartido y su presentación independiente', async () => {
    await renderizar(768, false);
    expect(fixture.nativeElement.textContent).toContain('EP04');
    expect(fixture.nativeElement.textContent).toContain('El seguimiento se guarda en el servidor');
    expect(frame.contentDocument!.querySelector('.gestor-ui')).toBeNull();
  });
});
