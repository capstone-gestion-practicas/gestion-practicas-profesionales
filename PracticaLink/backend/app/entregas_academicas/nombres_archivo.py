"""Nombre-Archivo EAI: UTF-8 porcentual, una decodificacion y longitud NFC."""
import re
import unicodedata
from urllib.parse import unquote

from fastapi import HTTPException
from app.informes.formats import check_name

MAX_NOMBRE_CANONICO = 200
# Un escalar Unicode ocupa hasta 4 bytes UTF-8, cada byte como %HH.
MAX_NOMBRE_CODIFICADO = 12 * MAX_NOMBRE_CANONICO
_BIDI = frozenset('\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069')


def decodificar_nombre(codificado: str, formato: str) -> str:
    """No unquote_plus ni doble decode: %25 puede representar un porcentaje literal."""
    try:
        # La cabecera solo transporta ASCII imprimible y escapes completos.
        if (not 1 <= len(codificado) <= MAX_NOMBRE_CODIFICADO
                or any(not 32 <= ord(c) < 127 for c in codificado)
                or re.search(r'%(?![0-9a-fA-F]{2})', codificado)):
            raise ValueError('Codificacion invalida')
        nombre = unicodedata.normalize('NFC', unquote(codificado, encoding='utf-8', errors='strict'))
        if (not 1 <= len(nombre) <= MAX_NOMBRE_CANONICO
                or any(unicodedata.category(c) in {'Cc', 'Cs', 'Zl', 'Zp'} or c in _BIDI for c in nombre)):
            raise ValueError('Nombre invalido')
    except (ValueError, UnicodeError):
        raise HTTPException(422, 'Nombre de archivo no válido; usa hasta 200 caracteres, sin rutas ni caracteres de control') from None
    # Mantener el mapa PDF/DOCX existente, sin cambiar el contrato de InformeFinal.
    check_name(nombre, formato)
    return nombre
