import { renderizarEnViewport } from '../../../shared/testing/renderizar-viewport';
import { ComponentFixture,TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController,provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute,convertToParamMap,provideRouter } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular';
import { of } from 'rxjs';
import { PracticaService } from '../../../core/services/practica.service';
import { DocenteService } from '../../docente/docente.service';
import { AuthStore } from '../../../core/store/auth.store';
import { NotificacionService } from '../../notificaciones/services/notificacion.service';
import { PracticaDetalle } from '../../../pages/practica-detalle/practica-detalle';
import { EnvioNotificaciones } from '../../notificaciones/pages/envio-notificaciones/envio-notificaciones';
describe('Gestor · detalle y Avisos: distribución, controles y reflujo',() => {
  let fixture: ComponentFixture<unknown>; let frame: HTMLIFrameElement;
  afterEach(() => { TestBed.inject(HttpTestingController).verify(); fixture?.destroy(); frame?.remove(); });
  for(const nombre of ['Detalle','Avisos'] as const) for(const modo of ['DESPUES']) for(const ancho of [320,768,1280]) {
    it(nombre+' '+modo+' '+ancho,async () => {
      const componente=nombre==='Detalle'? PracticaDetalle:EnvioNotificaciones;
      const servicio={
        obtenerDetalle: () => of({ id_practica: 15,estudiante: { id_estudiante: 7,nombre: 'Estudiante sintético de nombre extenso' },centro_practica: { id_centro: 9,nombre: 'Centro sintético de formación profesional' },estado: { id_estado: 5,nombre: 'EN_CURSO',es_final: false },fecha_registro: '2026-11-01T12:00:00Z',fecha_ultimo_cambio_estado: null,fecha_inicio: '2026-11-01',fecha_termino: '2099-12-31',horas: 360,cargo_funcion: 'Función sintética',descripcion: 'Descripción sintética para el ensayo de distribución.' }),
        obtenerHistorial: () => of({ id_practica: 15,items: [],limit: 50,offset: 0,hay_mas: false }),obtenerSeguimientos: () => of({ id_practica: 15,items: [],limit: 50,offset: 0,hay_mas: false }),listarEstudiantesSinPractica: () => of([])
      };
      TestBed.configureTestingModule({
imports: [componente],providers: [provideIonicAngular(),provideRouter([]),provideHttpClient(),provideHttpClientTesting(),
        { provide: ActivatedRoute,useValue: { paramMap: of(convertToParamMap({ id: '15' })),snapshot: { queryParamMap: convertToParamMap({}) } } },
        { provide: PracticaService,useValue: servicio },{ provide: DocenteService,useValue: { consultarAsignacion: () => of({ id_practica: 15,docente_actual: null,docentes_disponibles: [] }) } },
        { provide: NotificacionService,useValue: { listarDestinatariosPush: () => of([{ id_usuario: 1,nombre: 'Destinatario sintético' }]) } }]
});
      TestBed.inject(AuthStore).setContexto({ usuario: { id_usuario: 1,nombre: 'Cuenta',apellido: 'Sintética',correo: 'cuenta@example.invalid' },roles: ['GESTOR'],perfil: null,practica_actual: null });
      fixture=TestBed.createComponent<unknown>(componente); fixture.detectChanges(); await fixture.whenStable();
      const root=fixture.nativeElement as HTMLElement; frame=await renderizarEnViewport(root,ancho); const doc=frame.contentDocument!;

      const verificarReflujo=() => {
        for(const fuente of ['100%','200%']) {
          doc.documentElement.style.fontSize=fuente;
          const scroll=root.querySelector('ion-content')?.shadowRoot?.querySelector<HTMLElement>('.inner-scroll');
          if(scroll) expect(scroll.scrollWidth).withContext(nombre+' '+fuente).toBeLessThanOrEqual(ancho+1);
          for(const control of root.querySelectorAll<HTMLElement>('button, ion-button, input, select, textarea, summary')) {
            const rect=control.getBoundingClientRect(); if(rect.height===0) continue;
            expect(rect.height).withContext(control.tagName).toBeGreaterThanOrEqual(44);
            expect(rect.left).toBeGreaterThanOrEqual(0); expect(rect.right).toBeLessThanOrEqual(ancho+1);
          }
        }
        doc.documentElement.style.fontSize='100%';
      };
      verificarReflujo();
      const resumen=root.querySelector('.practice-summary')?.getBoundingClientRect();
      const academica=root.querySelector('app-informe-final section')?.getBoundingClientRect();
      const inicial=root.querySelector('.send-notifications-card')?.getBoundingClientRect().height;
      if(nombre==='Avisos') { const c=fixture.componentInstance as EnvioNotificaciones; c.destinatarioId='1'; c.titulo='Aviso sintético'; c.mensaje='Mensaje sintético'; c.enviar(); fixture.detectChanges(); await fixture.whenStable(); verificarReflujo(); }
      console.log('DISTRIBUCION '+JSON.stringify({ nombre,modo,ancho,resumenY: Math.round(resumen?.top??0),resumenAltura: Math.round(resumen?.height??0),academicaY: Math.round(academica?.top??0),formulario: Math.round(inicial??0),confirmacion: Math.round(root.querySelector('.send-notifications-card')?.getBoundingClientRect().height??0) }));
      if(modo==='DESPUES'&&nombre==='Detalle') expect(resumen!.top).toBeLessThan(academica!.top);
    });
  }
});
