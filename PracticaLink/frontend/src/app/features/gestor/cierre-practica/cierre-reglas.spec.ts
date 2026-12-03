import { ContextoUsuarioResponse } from '../../../core/models/auth.models';
import { EstadoAcademico } from '../../evaluaciones/evaluacion.service';
import {
  PracticaCandidataCierre,
  esCandidataCierre,
  fechaTerminoCumplida,
  mensajeAprobacionAcademica,
  mensajeErrorConsultaAcademica
} from './cierre-reglas';

/** Instante fijo: 15 de marzo de 2026, 10:00 de Santiago (UTC−3). */
const HOY = new Date('2026-03-15T13:00:00Z');

const contextoCon = (roles: string[], idUsuario = 1): ContextoUsuarioResponse => ({
  usuario: { id_usuario: idUsuario, nombre: 'Cuenta', apellido: 'Sintética', correo: 'cuenta@example.test' },
  roles, perfil: null, practica_actual: null
});

const practica = (cambios: Partial<PracticaCandidataCierre> = {}): PracticaCandidataCierre => ({
  estado: 'EN_CURSO', fecha_termino: '2026-03-01', id_gestor: 1, ...cambios
});

const aprobado = (cambios: Partial<EstadoAcademico> = {}): EstadoAcademico => ({
  id_practica: 7, id_documento: 9, version: 2, estado_informe: 'ENTREGADO', evaluacion_pendiente: null,
  resultado_vigente: {
    id_evaluacion: 'uuid-sintetico', id_practica: 7, id_documento: 9, version: 2, id_docente: 20,
    estado: 'RESUELTA', resultado: 'APROBADO', observaciones: null, motivo: null,
    inicio: '2026-03-10T12:00:00Z', termino: '2026-03-10T13:00:00Z'
  },
  ...cambios
});

describe('cierre-reglas', () => {
  describe('fechaTerminoCumplida (día calendario de Santiago)', () => {
    it('sin fecha nunca está cumplida', () => {
      expect(fechaTerminoCumplida(null, HOY)).toBeFalse();
      expect(fechaTerminoCumplida('', HOY)).toBeFalse();
    });

    it('incluye el mismo día y excluye el día siguiente', () => {
      expect(fechaTerminoCumplida('2026-03-14', HOY)).toBeTrue();
      expect(fechaTerminoCumplida('2026-03-15', HOY)).toBeTrue();
      expect(fechaTerminoCumplida('2026-03-16', HOY)).toBeFalse();
    });

    it('usa solo los 10 primeros caracteres y rellena mes y día con ceros', () => {
      expect(fechaTerminoCumplida('2026-03-15T23:59:59Z', HOY)).toBeTrue();
      expect(fechaTerminoCumplida('2026-01-05', new Date('2026-01-05T03:00:00Z'))).toBeTrue();
      expect(fechaTerminoCumplida('2026-01-06', new Date('2026-01-05T03:00:00Z'))).toBeFalse();
    });

    // Solo se informa la zona del navegador de pruebas, sin datos de usuario.
    beforeAll(() => console.info('Zona del navegador para cierre:', Intl.DateTimeFormat().resolvedOptions().timeZone));

    const instantes = [
      { zona: 'UTC', iso: '2026-03-16T01:30:00Z', cumplida: false },
      { zona: 'Asia/Tokyo', iso: '2026-03-16T10:30:00+09:00', cumplida: false },
      { zona: 'Europe/Madrid', iso: '2026-03-16T02:30:00+01:00', cumplida: false },
      { zona: 'Pacific/Honolulu', iso: '2026-03-15T23:05:00-10:00', cumplida: true },
      { zona: 'America/New_York', iso: '2026-03-16T05:05:00-04:00', cumplida: true }
    ];
    for (const caso of instantes) {
      it(`resuelve el instante representado en ${caso.zona} usando el día de Santiago`, () => {
        expect(fechaTerminoCumplida('2026-03-16', new Date(caso.iso))).toBe(caso.cumplida);
      });
    }

    it('no consulta los getters de fecha local del navegador', () => {
      const instante = new Date('2026-03-16T01:30:00Z');
      spyOn(instante, 'getFullYear').and.throwError('No usar la zona local');
      spyOn(instante, 'getMonth').and.throwError('No usar la zona local');
      spyOn(instante, 'getDate').and.throwError('No usar la zona local');
      expect(fechaTerminoCumplida('2026-03-16', instante)).toBeFalse();
    });

    it('no desplaza un DATE ni su prefijo histórico a UTC o Santiago', () => {
      const anterior = new Date('2026-03-15T02:59:59Z'); // 14 de marzo, 23:59:59 en Santiago.
      expect(fechaTerminoCumplida('2026-03-15', anterior)).toBeFalse();
      expect(fechaTerminoCumplida('2026-03-15T00:00:00Z', anterior)).toBeFalse();
      expect(fechaTerminoCumplida('2026-03-15T23:59:59-10:00', HOY)).toBeTrue();
    });

    const cambiosDeDia = [
      ['verano', '2026-01-05', '2026-01-05T02:59:59Z', '2026-01-05T03:00:00Z'],
      ['invierno', '2026-07-05', '2026-07-05T03:59:59Z', '2026-07-05T04:00:00Z'],
      ['cambio de año', '2027-01-01', '2027-01-01T02:59:59Z', '2027-01-01T03:00:00Z'],
      ['día bisiesto', '2028-02-29', '2028-02-29T02:59:59Z', '2028-02-29T03:00:00Z']
    ];
    for (const [caso, termino, antes, despues] of cambiosDeDia) {
      it(`incluye el término desde el inicio del día de Santiago: ${caso}`, () => {
        expect(fechaTerminoCumplida(termino, new Date(antes))).toBeFalse();
        expect(fechaTerminoCumplida(termino, new Date(despues))).toBeTrue();
      });
    }

    // Transiciones 2026 de la zona America/Santiago: abril repite 23:00;
    // septiembre salta de 23:59:59 a 01:00 del día siguiente (no existe 00:00).
    for (const instante of ['2026-04-05T02:59:59Z', '2026-04-05T03:00:00Z', '2026-04-05T03:59:59Z']) {
      it(`no adelanta el día al finalizar el horario de verano: ${instante}`, () => {
        const hoy = new Date(instante);
        expect(fechaTerminoCumplida('2026-04-04', hoy)).toBeTrue();
        expect(fechaTerminoCumplida('2026-04-05', hoy)).toBeFalse();
      });
    }
    it('habilita el día siguiente tras la hora repetida de abril', () => {
      expect(fechaTerminoCumplida('2026-04-05', new Date('2026-04-05T04:00:00Z'))).toBeTrue();
    });
    it('respeta el salto de hora al comenzar el horario de verano en septiembre', () => {
      expect(fechaTerminoCumplida('2026-09-06', new Date('2026-09-06T03:59:59Z'))).toBeFalse();
      expect(fechaTerminoCumplida('2026-09-06', new Date('2026-09-06T04:00:00Z'))).toBeTrue();
    });
    it('no habilita cierre si el reloj recibido no representa un instante válido', () => {
      expect(fechaTerminoCumplida('2026-03-15', new Date('inválida'))).toBeFalse();
    });
    it('la fecha por defecto también usa Santiago cuando UTC ya cambió de día', () => {
      jasmine.clock().install();
      try {
        jasmine.clock().mockDate(new Date('2026-03-16T01:30:00Z'));
        expect(fechaTerminoCumplida('2026-03-15')).toBeTrue();
        expect(fechaTerminoCumplida('2026-03-16')).toBeFalse();
      } finally { jasmine.clock().uninstall(); }
    });

    it('usa la fecha actual por defecto', () => {
      expect(fechaTerminoCumplida('2000-01-01')).toBeTrue();
      expect(fechaTerminoCumplida('2999-01-01')).toBeFalse();
    });
  });

  describe('esCandidataCierre', () => {
    it('es candidata con GESTOR responsable, EN_CURSO y término cumplido', () => {
      expect(esCandidataCierre(practica(), contextoCon(['GESTOR']), HOY)).toBeTrue();
      expect(esCandidataCierre(practica({ fecha_termino: '2026-03-15' }), contextoCon(['GESTOR']), HOY)).toBeTrue();
    });

    it('rechaza cada condición incumplida por separado', () => {
      const gestor = contextoCon(['GESTOR']);
      const casos: [string, PracticaCandidataCierre][] = [
        ['término futuro', practica({ fecha_termino: '2026-03-16' })],
        ['sin término', practica({ fecha_termino: null })],
        ['APROBADA', practica({ estado: 'APROBADA' })],
        ['FINALIZADA', practica({ estado: 'FINALIZADA' })],
        ['RECHAZADA', practica({ estado: 'RECHAZADA' })],
        ['estado en minúsculas', practica({ estado: 'en_curso' })],
        ['sin gestor', practica({ id_gestor: null })],
        ['gestor ajeno', practica({ id_gestor: 2 })]
      ];
      for (const [caso, datos] of casos) {
        expect(esCandidataCierre(datos, gestor, HOY)).withContext(caso).toBeFalse();
      }
    });

    it('exige el rol GESTOR exacto; ADMINISTRADOR no basta', () => {
      for (const roles of [['ADMINISTRADOR'], ['DOCENTE'], ['ESTUDIANTE'], ['gestor'], []]) {
        expect(esCandidataCierre(practica(), contextoCon(roles), HOY)).withContext(roles.join()).toBeFalse();
      }
      expect(esCandidataCierre(practica(), null, HOY)).toBeFalse();
      expect(esCandidataCierre(practica(), undefined, HOY)).toBeFalse();
    });

    it('GESTOR + ADMINISTRADOR es candidato solo como gestor responsable', () => {
      expect(esCandidataCierre(practica(), contextoCon(['GESTOR', 'ADMINISTRADOR']), HOY)).toBeTrue();
      expect(esCandidataCierre(practica({ id_gestor: 2 }), contextoCon(['GESTOR', 'ADMINISTRADOR']), HOY)).toBeFalse();
    });
  });

  describe('mensajeAprobacionAcademica', () => {
    it('prioriza la consulta en curso', () => {
      expect(mensajeAprobacionAcademica(true, aprobado())).toBe('Consultando aprobación académica…');
    });

    it('pide consultar si no hay estado', () => {
      expect(mensajeAprobacionAcademica(false, undefined)).toBe('Consulta la evaluación antes de cerrar.');
      expect(mensajeAprobacionAcademica(false, null)).toBe('Consulta la evaluación antes de cerrar.');
    });

    it('informa la versión vigente aprobada', () => {
      expect(mensajeAprobacionAcademica(false, aprobado())).toBe(
        'Aprobación académica vigente de la versión 2. El servidor verificará las demás condiciones de cierre.');
    });

    it('sin aprobación vigente (otra versión, pendiente o no entregado) impide cerrar', () => {
      const sin = 'Sin aprobación académica vigente: no se puede cerrar la práctica.';
      expect(mensajeAprobacionAcademica(false, aprobado({ version: 3 }))).toBe(sin);
      expect(mensajeAprobacionAcademica(false, aprobado({ estado_informe: 'EN_EVALUACION' }))).toBe(sin);
      expect(mensajeAprobacionAcademica(false, aprobado({ resultado_vigente: null }))).toBe(sin);
    });
  });

  describe('mensajeErrorConsultaAcademica', () => {
    it('401, 403 y 404 indican falta de acceso', () => {
      for (const status of [401, 403, 404]) {
        expect(mensajeErrorConsultaAcademica(status)).withContext(String(status))
          .toBe('Sin acceso a la evaluación. Revisa tu sesión y asignación.');
      }
    });

    it('otros códigos piden actualizar antes de cerrar', () => {
      for (const status of [0, 409, 500, 503]) {
        expect(mensajeErrorConsultaAcademica(status)).withContext(String(status))
          .toBe('No se pudo verificar la aprobación. Actualiza antes de cerrar.');
      }
    });
  });
});
