"""Fixtures sinteticas; PDF real aislado y nucleo DOCX real (NO prueba Bubblewrap)."""
import hashlib
import io
import unittest
from xml.etree.ElementTree import ParseError
from defusedxml.common import DefusedXmlException
from zipfile import BadZipFile

from fastapi import HTTPException
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject

from app.informes.pdf import validar_pdf, MAX_BYTES
from app.informes import docx_worker
from tests.test_docx import fixture, pack, unpack, relation, picture
from tests.test_informes import pdf


def pdf_exact_size(target=MAX_BYTES):
    def build(size):
        writer=PdfWriter(); writer.add_blank_page(width=100,height=100)
        stream=DecodedStreamObject(); stream.set_data(b'x'*size); writer._add_object(stream)
        output=io.BytesIO(); writer.write(output); return output.getvalue()
    size=target-600
    for _ in range(4):
        data=build(size)
        if len(data)==target: return data
        size+=target-len(data)
    raise AssertionError('No se pudo construir PDF del tamano exacto')


class PdfRealesTests(unittest.TestCase):
    def test_pdf_exactamente_10_mib_es_valido_y_preserva_hash(self):
        data=pdf_exact_size()
        self.assertEqual(len(data),MAX_BYTES)
        self.assertEqual(validar_pdf(data),hashlib.sha256(data).hexdigest())

    def test_pdf_limite_mas_un_byte_rechazado(self):
        with self.assertRaises(HTTPException) as error: validar_pdf(pdf_exact_size()+b'x')
        self.assertEqual(error.exception.status_code,413)

    def test_pdf_corrupto_cifrado_y_javascript_rechazados(self):
        for data in [b'%PDF-1.7\ncorrupto',pdf(encrypted=True),pdf(active=True)]:
            with self.subTest(size=len(data)),self.assertRaises(HTTPException) as error:
                validar_pdf(data)
            self.assertEqual(error.exception.status_code,422)


class DocxNucleoTests(unittest.TestCase):
    # Ejercita el parser real con datos construidos aqui, sin sustituir el validador
    # de produccion. Un exito no acredita el arranque/aislamiento Bubblewrap.
    def test_docx_transitional_texto_e_imagenes_son_estructuralmente_validos(self):
        for data in [fixture(),fixture('<w:p><w:r><w:drawing><a:blip r:embed="r1"/></w:drawing></w:r></w:p>',
                extra={'word/media/image.png':(picture('PNG'),'image/png')},
                rels=[relation('media/image.png','image','Internal')])]:
            original=bytes(data); docx_worker.validate(data); self.assertEqual(data,original)

    def test_docx_corrupto_traversal_macro_y_entidades_rechazados(self):
        cases=[b'not zip',fixture()[:-5],pack({**unpack(fixture()),'../escape.xml':b'x'}),
               fixture(extra={'word/vbaProject.bin':(b'macro','application/vnd.ms-office.vbaProject')}),
               fixture(raw_document=b'<!DOCTYPE d [<!ENTITY x "boom">]><d>&x;</d>'),
               fixture('<w:object/>'),fixture(rels=[relation('file:///etc/passwd')])]
        for data in cases:
            with self.subTest(size=len(data)),self.assertRaises((ValueError, ParseError, DefusedXmlException, BadZipFile)): docx_worker.validate(data)

    def test_docx_entrada_mayor_10_mib_rechazada_antes_del_sandbox(self):
        from app.informes.docx import validar_docx
        with self.assertRaises(HTTPException) as error: validar_docx(b'x'*(MAX_BYTES+1))
        self.assertEqual(error.exception.status_code,413)
