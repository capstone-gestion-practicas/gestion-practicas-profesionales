"""Contrato HTTP real de nombres EAI; servicio/DB/Storage simulados."""
import unittest
from urllib.parse import quote

from tests import test_entregas_academicas_http as http_contract
from tests.test_entregas_academicas import DATA, delivery


BASE = http_contract.BASE


class NombresEaiHttpTests(unittest.TestCase):
    setUp = http_contract.RoutesTests.setUp
    restore = http_contract.RoutesTests.restore
    session = http_contract.RoutesTests.session
    upload_headers = http_contract.RoutesTests.upload_headers

    def test_unicode_valido_supera_200_caracteres_codificados(self):
        self.session(10, ['ESTUDIANTE'])
        self.service.entregar.return_value = delivery(True)
        nombre = 'á' * 40 + '.pdf'
        codificado = quote(nombre, safe="-_.!~*'()")
        self.assertEqual(len(nombre), 44)
        self.assertEqual(len(codificado), 244)
        response = self.client.post(BASE + '/5/entregas', content=DATA,
                                    headers={**self.upload_headers(), 'Nombre-Archivo': codificado})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.service.entregar.call_args.args[6], nombre)

    def enviar(self, nombre, formato='PDF', *, codificado=None):
        self.session(10, ['ESTUDIANTE'])
        self.service.entregar.return_value = {**delivery(True), 'nombre': nombre, 'formato': formato}
        mime = ('application/pdf' if formato == 'PDF'
                else 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
        return self.client.post(BASE + '/5/entregas', content=DATA,
                                headers={**self.upload_headers(), 'Content-Type': mime,
                                         'Nombre-Archivo': codificado if codificado is not None else quote(nombre, safe="-_.!~*'()")})

    def test_ascii_y_unicode_canonico_pdf_docx(self):
        import unicodedata
        for nombre, formato in [('avance.pdf', 'PDF'), ('informe final+100%.pdf', 'PDF'),
                                ('evidencia a\u0301rbol.docx', 'DOCX'), ('实践报告.pdf', 'PDF'),
                                ('avance 👩\u200d💻.docx', 'DOCX')]:
            with self.subTest(nombre=nombre):
                self.service.entregar.reset_mock()
                self.assertEqual(self.enviar(nombre, formato).status_code, 200)
                self.assertEqual(self.service.entregar.call_args.args[6], unicodedata.normalize('NFC', nombre))
                self.assertEqual(self.service.entregar.call_args.args[8], formato)

    def test_limite_canonico_exacto_200_y_201(self):
        for extension, formato in [('.pdf', 'PDF'), ('.docx', 'DOCX')]:
            for caracter in ['x', 'á', '界', '😀', 'a\u0301']:
                with self.subTest(formato=formato, caracter=caracter):
                    nombre = caracter * (200 - len(extension)) + extension
                    self.assertEqual(self.enviar(nombre, formato).status_code, 200)
                    self.service.entregar.reset_mock()
                    response = self.enviar(caracter + nombre, formato)
                    self.assertEqual(response.status_code, 422)
                    self.service.entregar.assert_not_called()

    def test_escapes_invalidos_y_utf8_manipulado_no_llegan_al_servicio(self):
        for valor in ['%.pdf', '%A.pdf', '%GG.pdf', '%FF.pdf', '%C3.pdf', '%C3%28.pdf',
                      '%C0%AF.pdf', '%ED%A0%80.pdf', '%F4%90%80%80.pdf']:
            with self.subTest(cabecera=valor):
                response = self.enviar('invalido.pdf', codificado=valor)
                self.assertEqual(response.status_code, 422)
                self.assertNotIn(valor, response.text)
        self.service.entregar.assert_not_called()

    def test_controles_unicode_rutas_y_extension_no_se_aceptan(self):
        for nombre in ['../informe.pdf', 'C:\\informe.pdf', 'https://example.invalid/x.pdf',
                       'x\r\nCabecera.pdf', 'x\x00.pdf', 'x\x7f.pdf', 'x\x85.pdf', 'x\u2028.pdf',
                       'x\u2029.pdf', 'x\u202e.pdf', 'x\u2066.pdf', 'x.exe', 'x.docm']:
            with self.subTest(nombre=repr(nombre)):
                self.assertEqual(self.enviar(nombre).status_code, 422)
        self.service.entregar.assert_not_called()

    def test_decodifica_una_vez_y_no_convierte_porcentajes_en_rutas(self):
        nombre = 'literal%2F%0A+100%.pdf'
        self.assertEqual(self.enviar(nombre).status_code, 200)
        self.assertEqual(self.service.entregar.call_args.args[6], nombre)
        self.assertEqual(self.enviar('á.pdf', codificado='%c3%a1.pdf').status_code, 200)

    def test_cabecera_ausente_vacia_excesiva_y_duplicada(self):
        self.session(10, ['ESTUDIANTE'])
        for valor in ['', 'a' * 2401]:
            response = self.client.post(BASE + '/5/entregas', content=DATA,
                                        headers={**self.upload_headers(), 'Nombre-Archivo': valor})
            self.assertEqual(response.status_code, 400)
        headers = list(self.upload_headers().items()) + [('Nombre-Archivo', 'otro.pdf')]
        response = self.client.post(BASE + '/5/entregas', content=DATA, headers=headers)
        self.assertEqual(response.status_code, 422)
        self.service.entregar.assert_not_called()

    def test_openapi_separa_transporte_eai_del_contrato_informe_final(self):
        paths = self.client.get('/openapi.json').json()['paths']
        def limite(ruta):
            parametros = paths[ruta]['post']['parameters']
            return next(p['schema']['maxLength'] for p in parametros if p['name'] == 'nombre-archivo')
        self.assertEqual(limite('/practicas/{id_practica}/entregas-academicas/{id_actividad}/entregas'), 2400)
        self.assertEqual(limite('/practicas/{id_practica}/informe-final'), 200)
