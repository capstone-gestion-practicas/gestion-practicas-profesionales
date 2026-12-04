import { convertToParamMap } from '@angular/router';
import { esAvisoEai, referenciaAvisoEai, referenciaEaiQuery } from './eai-aviso-contexto';
import { Notificacion } from '../notificaciones/models/notificacion.models';

const aviso: Notificacion = { id_notificacion: 1, id_practica: 7, id_actividad_academica: 9, id_evento_academico: 10,
  tipo: 'ENTREGA_ACADEMICA_REVISADA', titulo: 'Actividad', mensaje: 'Sintético', fecha_creacion: '', fecha_leida: null };
describe('Referencias estructuradas EAI', () => {
  it('reconoce exclusivamente tipos EAI, sin inferir resultado académico', () => {
    expect(esAvisoEai(aviso.tipo)).toBeTrue(); expect(esAvisoEai('INFORME_FINAL_EVALUADO')).toBeFalse();
    expect(referenciaAvisoEai(aviso)).toEqual({ actividad: 9, evento: 10 });
  });
  for (const cambios of [{ id_practica: null }, { id_actividad_academica: null }, { id_evento_academico: undefined },
    { id_practica: -1 }, { id_actividad_academica: 1.5 }, { id_evento_academico: Number.MAX_SAFE_INTEGER + 1 }]) {
    it(`rechaza referencias incompletas o inválidas ${JSON.stringify(cambios)}`, () => {
      expect(referenciaAvisoEai({ ...aviso, ...cambios })).toBeNull();
    });
  }
  for (const valor of ['0', '-1', '1.5', '9e1', 'https://ajeno.invalid', '9007199254740992', ['9', '10']]) {
    it(`rechaza query no enumerada ${JSON.stringify(valor)}`, () => {
      expect(referenciaEaiQuery(convertToParamMap({ actividad_academica: valor, evento_academico: '10' }))).toBeNull();
    });
  }
  it('acepta la pareja exacta y no utiliza parámetros de retorno arbitrarios', () => {
    expect(referenciaEaiQuery(convertToParamMap({ actividad_academica: '9', evento_academico: '10', url: 'https://ajeno.invalid' })))
      .toEqual({ actividad: 9, evento: 10 });
    expect(referenciaEaiQuery(convertToParamMap({ actividad_academica: '9' }))).toBeNull();
  });
});
