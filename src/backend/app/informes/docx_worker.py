"""Conservative DOCX Transitional profile. Bytes are inspected, never rewritten."""
import io
import posixpath
import re
import stat
import struct
import sys
import unicodedata
from urllib.parse import unquote, urlsplit
import zipfile

MAX_BYTES = 10 * 1024 * 1024
MAX_ENTRIES = 2048
MAX_TOTAL = 64 * 1024 * 1024
MAX_ENTRY = 16 * 1024 * 1024
MAX_XML = 8 * 1024 * 1024
MAX_DEPTH = 128
MAX_NODES = 500000
MAX_IMAGE_PIXELS = 20000000
MAX_TOTAL_PIXELS = 80000000
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
P = 'http://schemas.openxmlformats.org/package/2006/relationships'
C = 'http://schemas.openxmlformats.org/package/2006/content-types'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
VT = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes'
CUSTOM = 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties'
VT_SCALARS = frozenset({'bool', 'bstr', 'lpstr', 'lpwstr', 'i1', 'i2', 'i4', 'i8',
    'int', 'ui1', 'ui2', 'ui4', 'ui8', 'uint', 'r4', 'r8', 'decimal', 'cy',
    'date', 'filetime', 'clsid', 'error', 'empty', 'null'})
VT_CONTAINERS = frozenset({'variant', 'vector', 'array'})
MAIN = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
REL = 'application/vnd.openxmlformats-package.relationships+xml'
WORD_TYPES = {kind: 'application/vnd.openxmlformats-officedocument.wordprocessingml.' + suffix + '+xml'
              for kind, suffix in [('styles', 'styles'), ('settings', 'settings'),
                 ('numbering', 'numbering'), ('fontTable', 'fontTable'), ('header', 'header'),
                 ('footer', 'footer'), ('footnotes', 'footnotes'), ('endnotes', 'endnotes'),
                 ('comments', 'comments'), ('webSettings', 'webSettings')]}
ROOTS = {MAIN: W + '}document', **{v: W + '}' + {'header': 'hdr', 'footer': 'ftr', 'fontTable': 'fonts'}.get(k, k) for k, v in WORD_TYPES.items()},
         'application/vnd.openxmlformats-officedocument.theme+xml': A + '}theme',
         'application/vnd.openxmlformats-package.core-properties+xml': 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties}coreProperties',
         'application/vnd.openxmlformats-officedocument.extended-properties+xml': 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties}Properties',
         'application/vnd.openxmlformats-officedocument.custom-properties+xml': 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties}Properties'}
ROOTS = {key: '{' + value for key, value in ROOTS.items()}
NAMESPACES = {W, R, A, P, C,
    'http://schemas.openxmlformats.org/markup-compatibility/2006',
    'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    'http://schemas.openxmlformats.org/drawingml/2006/picture',
    'http://schemas.openxmlformats.org/package/2006/metadata/core-properties',
    'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties',
    'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties',
    'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes',
    'http://purl.org/dc/elements/1.1/', 'http://purl.org/dc/terms/',
    'http://www.w3.org/2001/XMLSchema-instance', 'http://www.w3.org/XML/1998/namespace',
    'urn:schemas-microsoft-com:vml', 'urn:schemas-microsoft-com:office:office',
    'urn:schemas-microsoft-com:office:word',
    'http://schemas.microsoft.com/office/word/2010/wordml',
    'http://schemas.microsoft.com/office/word/2012/wordml',
    'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
    'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup',
    'http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas'}
REL_TYPES = {R + '/' + key: {value} for key, value in WORD_TYPES.items()}
REL_TYPES.update({R + '/officeDocument': {MAIN}, R + '/image': {'image/png', 'image/jpeg'},
 R + '/theme': {'application/vnd.openxmlformats-officedocument.theme+xml'},
 P + '/metadata/core-properties': {'application/vnd.openxmlformats-package.core-properties+xml'},
 R + '/extended-properties': {'application/vnd.openxmlformats-officedocument.extended-properties+xml'},
 R + '/custom-properties': {'application/vnd.openxmlformats-officedocument.custom-properties+xml'}})
HYPERLINK = R + '/hyperlink'
EFFECTS = 'application/vnd.ms-word.stylesWithEffects+xml'
STYLE_ELEMENTS = frozenset('''
    styles docDefaults latentStyles style b bCs basedOn bottom color contextualSpacing
    i iCs ilvl ind insideH insideV keepLines keepNext kern lang left link lsdException
    name next numId numPr outlineLvl pBdr pPr pPrDefault qFormat rFonts rPr rPrDefault
    right rsid semiHidden shd smallCaps spacing sz szCs tab tabs tblBorders tblCellMar
    tblInd tblPr tblStyleColBandSize tblStylePr tblStyleRowBandSize tcBorders tcPr top
    u uiPriority unhideWhenUsed
'''.split())
BIB = 'http://schemas.openxmlformats.org/officeDocument/2006/bibliography'
DS = 'http://schemas.openxmlformats.org/officeDocument/2006/customXml'
MATH = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
PROPS = 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml'
# Package paths and relationship owners are part of this narrow compatibility profile.
PART_LINKS = {
    'word/stylesWithEffects.xml': ('word/document.xml', 'http://schemas.microsoft.com/office/2007/relationships/stylesWithEffects', EFFECTS),
    'customXml/item1.xml': ('word/document.xml', R + '/customXml', 'application/xml'),
    'customXml/itemProps1.xml': ('customXml/item1.xml', R + '/customXmlProps', PROPS),
}
THUMBNAILS = {'docProps/thumbnail.jpeg': 'image/jpeg', 'docProps/thumbnail.jpg': 'image/jpeg',
              'docProps/thumbnail.png': 'image/png'}
THUMB_REL = P + '/metadata/thumbnail'
MATH_DEFAULTS = {'mathFont': 'Cambria Math', 'brkBin': 'before', 'brkBinSub': '--',
                 'smallFrac': '0', 'dispDef': None, 'lMargin': '0', 'rMargin': '0',
                 'defJc': 'centerGroup', 'wrapIndent': '1440', 'intLim': 'subSup', 'naryLim': 'undOvr'}



def require(value):
    if not value:
        raise ValueError('DOCX profile violation')


def safe_name(name):
    require(name and name == unicodedata.normalize('NFC', name) and len(name) <= 255)
    require(not name.startswith('/') and '\\' not in name and '%' not in name and ':' not in name)
    require(all(ord(c) >= 32 and ord(c) != 127 for c in name))
    require(all(part not in ('', '.', '..') and part.strip() == part for part in name.split('/')))
    return name


def package(data):
    require(0 < len(data) <= MAX_BYTES and data.startswith(b'PK\x03\x04'))
    end = data.rfind(b'PK\x05\x06')
    require(end >= 0 and end + 22 <= len(data))
    _, disk, central_disk, disk_count, count, central_size, central, comment = struct.unpack_from('<4s4H2IH', data, end)
    require(disk == central_disk == 0 and disk_count == count and 0 < count <= MAX_ENTRIES)
    require(count != 65535 and central != 0xffffffff and central + central_size == end)
    require(end + 22 + comment == len(data))
    files = {}; aliases = set(); total = 0; cursor = 0
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        infos = archive.infolist()
        require(len(infos) == count and archive.start_dir == central)
        for info in sorted(infos, key=lambda item: item.header_offset):
            original = info.orig_filename
            require(original == info.filename)
            name = safe_name(original.rstrip('/') if info.is_dir() else original)
            require(name.casefold() not in aliases); aliases.add(name.casefold())
            require(info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED))
            require(not info.flag_bits & ~(0x800 | 0x8 | 0x6))
            mode = info.external_attr >> 16
            require(not stat.S_ISLNK(mode) and stat.S_IFMT(mode) in (0, stat.S_IFREG, stat.S_IFDIR))
            require(info.file_size <= MAX_ENTRY and total + info.file_size <= MAX_TOTAL)
            extra = info.extra
            while extra:
                require(len(extra) >= 4)
                kind, size = struct.unpack_from('<HH', extra)
                require(kind != 1 and size <= len(extra) - 4); extra = extra[4 + size:]
            require(info.header_offset == cursor and cursor + 30 <= central)
            fields = struct.unpack_from('<4s5H3I2H', data, cursor)
            signature, _, flags, method, _, _, crc, compressed, expanded, name_len, extra_len = fields
            require(signature == b'PK\x03\x04' and flags == info.flag_bits and method == info.compress_type)
            start = cursor + 30 + name_len + extra_len
            require(start + info.compress_size <= central)
            local_extra = data[cursor + 30 + name_len:start]
            while local_extra:
                require(len(local_extra) >= 4)
                kind, size = struct.unpack_from('<HH', local_extra)
                require(kind != 1 and size <= len(local_extra) - 4)
                local_extra = local_extra[4 + size:]
            encoded = data[cursor + 30:cursor + 30 + name_len]
            require(encoded.decode('utf-8' if flags & 0x800 else 'cp437') == original)
            if not flags & 8:
                require((crc, compressed, expanded) == (info.CRC, info.compress_size, info.file_size))
            else:
                require(crc in (0, info.CRC) and compressed in (0, info.compress_size) and expanded in (0, info.file_size))
            cursor = start + info.compress_size
            if flags & 8:
                if data[cursor:cursor + 4] == b'PK\x07\x08': cursor += 4
                require(cursor + 12 <= central)
                require(struct.unpack_from('<III', data, cursor) == (info.CRC, info.compress_size, info.file_size)); cursor += 12
            content = bytearray()
            with archive.open(info) as stream:
                while block := stream.read(65536):
                    content.extend(block); total += len(block)
                    require(len(content) <= MAX_ENTRY and total <= MAX_TOTAL)
            require(len(content) == info.file_size)
            if info.is_dir(): require(not content)
            else: files[name] = bytes(content)
        require(cursor == central)
    return files


def property_value(element):
    """Closed scalar profile; containers never authorize an uninspected child.

    Called on every VT end event, including metadata inside alternate wrappers.
    It checks direct edges only; the XML budget and per-node checks bound nesting.
    """
    kind = element.tag[len('{' + VT + '}'):]
    require(kind in VT_SCALARS | VT_CONTAINERS)
    if kind in VT_SCALARS:
        require(len(element) == 0)
        require(set(element.attrib) <= {'{http://www.w3.org/XML/1998/namespace}space'})
        if kind in ('empty', 'null'): require(not (element.text or '').strip())
        return
    require(not (element.text or '').strip())
    require(all(not (child.tail or '').strip() for child in element))
    if kind == 'variant':
        require(not element.attrib and len(element) == 1)
        require(element[0].tag.startswith('{' + VT + '}'))
        return
    base = element.get('baseType')
    require(base in VT_SCALARS | {'variant'})
    require(all(child.tag == '{' + VT + '}' + base for child in element))
    if kind == 'vector':
        require(set(element.attrib) == {'baseType', 'size'})
        size = element.get('size', '')
        require(re.fullmatch(r'[0-9]{1,6}', size) is not None)
        require(int(size) == len(element))
    else:
        require(set(element.attrib) == {'baseType', 'lBounds', 'uBounds'})
        bounds = []
        for key in ('lBounds', 'uBounds'):
            raw = element.get(key, '')
            require(len(raw) <= 192)
            values = raw.split(',')
            require(1 <= len(values) <= 16)
            require(all(re.fullmatch(r'-?[0-9]{1,10}', value.strip()) for value in values))
            bounds.append([int(value) for value in values])
        require(len(bounds[0]) == len(bounds[1]))
        count = 1
        for lower, upper in zip(*bounds):
            require(-(2**31) <= lower <= upper < 2**31)
            count *= upper - lower + 1
            require(count <= MAX_NODES)
        require(count == len(element))


def custom_properties(root):
    if root.tag != '{' + CUSTOM + '}Properties': return
    for prop in root:
        require(prop.tag == '{' + CUSTOM + '}property' and len(prop) == 1)
        require(not (prop.text or '').strip() and not (prop[0].tail or '').strip())
        require(prop[0].tag.startswith('{' + VT + '}'))


def xml(raw, budget, extra_namespaces=()):
    from defusedxml import ElementTree
    require(len(raw) <= MAX_XML)
    depth = 0; root = None
    for event, element in ElementTree.iterparse(io.BytesIO(raw), events=('start', 'end', 'pi'),
                       forbid_dtd=True, forbid_entities=True, forbid_external=True):
        require(event != 'pi')
        if event == 'start':
            depth += 1; budget[0] += 1
            require(depth <= MAX_DEPTH and budget[0] <= MAX_NODES and len(element.attrib) <= 64)
            if root is None: root = element
            for tag in [element.tag, *element.attrib]:
                if tag.startswith('{'):
                    ns = tag[1:].split('}', 1)[0]
                    require(ns in NAMESPACES or ns in extra_namespaces)
        else:
            if element.tag.startswith('{' + VT + '}'): property_value(element)
            depth -= 1
    require(root is not None and depth == 0)
    custom_properties(root)
    return root


def hyperlink(target):
    require(target and len(target) <= 4096 and '\\' not in target)
    require(not any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in target))
    parsed = urlsplit(target)
    require(parsed.scheme.lower() in ('http', 'https', 'mailto'))
    if parsed.scheme.lower() == 'mailto':
        require(parsed.path and not parsed.netloc and not parsed.path.startswith('//'))
    else:
        require(parsed.hostname and not parsed.username and not parsed.password)
        _ = parsed.port  # Reject malformed ports; never resolves a hostname.


def target_part(source, target):
    require(target and '\\' not in target and not target.startswith('//'))
    require(not any(ord(c) < 32 or ord(c) == 127 for c in target))
    require(not re.search(r'%(?:2f|5c|00)', target, re.I))
    uri = urlsplit(target)
    require(not uri.scheme and not uri.netloc and not uri.query and not uri.fragment)
    decoded = unquote(uri.path, errors='strict')
    path = posixpath.normpath(decoded.lstrip('/') if decoded.startswith('/') else posixpath.join(posixpath.dirname(source), decoded))
    return safe_name(path)


def field(instruction):
    require(len(instruction) <= 8192)
    text = instruction.strip()
    command = text.split(None, 1)[0].upper() if text else ''
    if command == 'HYPERLINK':
        match = re.fullmatch(r'HYPERLINK\s+(?:"([^"\r\n]+)"|([^\s"\\]+))\s*', text, re.I)
        require(match is not None); hyperlink(match.group(1) or match.group(2))
    else:
        require(command in {'PAGE', 'NUMPAGES', 'REF', 'PAGEREF'})
        # Only bookmark/page fields and inert formatting switches, never nested code.
        require(re.fullmatch(r'[A-Za-z0-9_\s\\*".\-]+', text) is not None)


def word_content(tree, relations):
    stack = []
    for element in tree.iter():
        local = element.tag.split('}')[-1]
        require(local not in {'altChunk', 'object', 'OLEObject', 'control', 'subDoc',
                             'attachedTemplate', 'dataBinding', 'externalData', 'binData',
                             'script', 'scriptCode', 'scriptProject', 'vbaProject'})
        for key, value in element.attrib.items():
            require(key not in ('{http://www.w3.org/2001/XMLSchema-instance}schemaLocation',
                                '{http://www.w3.org/2001/XMLSchema-instance}noNamespaceSchemaLocation'))
            if key.startswith('{' + R + '}'):
                require(value in relations)
                kind, target, external = relations[value]
                if key.split('}')[-1] in ('embed', 'link'):
                    require(kind == R + '/image' and not external)
                if external:
                    require(kind == HYPERLINK and element.tag in ('{' + W + '}hyperlink', '{' + A + '}hlinkClick'))
            elif key == '{urn:schemas-microsoft-com:office:office}relid':
                require(value in relations and relations[value][0] == R + '/image' and not relations[value][2])
            elif key.split('}')[-1].lower() in ('src', 'href'):
                require(not value)  # VML/XLink must not bypass the relationship graph.
        if element.tag == '{' + W + '}fldSimple': field(element.get('{' + W + '}instr', ''))
        if element.tag == '{' + W + '}fldChar':
            kind = element.get('{' + W + '}fldCharType')
            if kind == 'begin':
                require(not stack); stack.append(['', False])
            elif kind == 'separate':
                require(stack and not stack[-1][1]); field(stack[-1][0]); stack[-1][1] = True
            elif kind == 'end':
                require(stack)
                if not stack[-1][1]: field(stack[-1][0])
                stack.pop()
            else: require(False)
        if element.tag in ('{' + W + '}instrText', '{' + W + '}delInstrText'):
            require(stack and not stack[-1][1])
            stack[-1][0] += element.text or ''; require(len(stack[-1][0]) <= 8192)
        if local == 'HyperlinkBase': require(not (element.text or '').strip())
    require(not stack)


def image(raw, content_type, pixels):
    import warnings
    from PIL import Image, ImageFile
    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
    ImageFile.LOAD_TRUNCATED_IMAGES = False
    with warnings.catch_warnings():
        warnings.simplefilter('error', Image.DecompressionBombWarning)
        for verify_only in (True, False):
            with Image.open(io.BytesIO(raw), formats=('PNG', 'JPEG')) as item:
                require(item.format == ('PNG' if content_type == 'image/png' else 'JPEG'))
                require(0 < item.width <= 20000 and 0 < item.height <= 20000)
                require(item.width * item.height <= MAX_IMAGE_PIXELS and getattr(item, 'n_frames', 1) == 1)
                if verify_only:
                    pixels[0] += item.width * item.height; require(pixels[0] <= MAX_TOTAL_PIXELS)
                    item.verify()
                else: item.load()
    require(raw.endswith(b'\x00\x00\x00\x00IEND\xaeB`\x82') if content_type == 'image/png' else raw.endswith(b'\xff\xd9'))


def template_part(ct, raw, budget):
    if ct == EFFECTS:
        tree = xml(raw, budget)
        require(tree.tag == '{' + W + '}styles')
        require(all(child.tag in {'{' + W + '}' + tag for tag in ('docDefaults', 'latentStyles', 'style')}
                    for child in tree))
        prefix = '{' + W + '}'
        for node in tree.iter():
            require(node.tag.startswith(prefix) and node.tag[len(prefix):] in STYLE_ELEMENTS)
            for key in node.attrib:
                require(key.startswith(prefix) or (node is tree and
                        key == '{http://schemas.openxmlformats.org/markup-compatibility/2006}Ignorable'))
        # word_content also checks every descendant; no outbound relationships allowed.
    elif ct == 'application/xml':
        tree = xml(raw, budget, (BIB,))
        require(tree.tag == '{' + BIB + '}Sources' and len(tree) == 0)
        require(tree.attrib == {'SelectedStyle': '/APA.XSL', 'StyleName': 'APA'})
    else:
        tree = xml(raw, budget, (DS,))
        prefix = '{' + DS + '}'
        require(tree.tag == prefix + 'datastoreItem' and set(tree.attrib) == {prefix + 'itemID'})
        require(re.fullmatch(r'\{[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\}', tree.get(prefix + 'itemID')))
        require(len(tree) == 1 and tree[0].tag == prefix + 'schemaRefs' and not tree[0].attrib)
        require(len(tree[0]) == 1 and tree[0][0].tag == prefix + 'schemaRef' and len(tree[0][0]) == 0)
        require(tree[0][0].attrib == {prefix + 'uri': BIB})
    require(all(not (node.text or '').strip() and not (node.tail or '').strip() for node in tree.iter()))
    return tree


def settings_xml(raw, budget):
    tree = xml(raw, budget, (MATH,))
    prefix = '{' + MATH + '}'
    accepted = set()
    for block in tree.findall(prefix + 'mathPr'):
        require(not accepted and not block.attrib)
        accepted.add(block)
        seen = set()
        for node in block:
            key = node.tag.removeprefix(prefix)
            require(node.tag.startswith(prefix) and key in MATH_DEFAULTS and key not in seen)
            value = MATH_DEFAULTS[key]
            require(len(node) == 0 and node.attrib == ({} if value is None else {prefix + 'val': value}))
            seen.add(key)
            accepted.add(node)
    for node in tree.iter():
        if node in accepted:
            require(not (node.text or '').strip() and not (node.tail or '').strip())
        else:
            require(not node.tag.startswith(prefix) and not any(k.startswith(prefix) for k in node.attrib))
    return tree


def validate(data):
    files = package(data); budget = [0]; pixels = [0]
    require('[Content_Types].xml' in files and '_rels/.rels' in files)
    types = xml(files['[Content_Types].xml'], budget)
    require(types.tag == '{' + C + '}Types')
    defaults = {}; overrides = {}
    for item in types:
        if item.tag == '{' + C + '}Default':
            key = item.get('Extension', '').lower(); require(key and key not in defaults and '/' not in key)
            defaults[key] = item.get('ContentType')
        elif item.tag == '{' + C + '}Override':
            key = item.get('PartName', ''); require(key.startswith('/') and not key.startswith('//'))
            key = safe_name(key[1:]); require(key in files and key not in overrides)
            overrides[key] = item.get('ContentType')
        else: require(False)
    content_types = {}; trees = {}; padded_thumbnail = None
    allowed = set(ROOTS) | {REL, 'image/png', 'image/jpeg'}
    for name, raw in files.items():
        if name == '[Content_Types].xml': continue
        ct = overrides.get(name, defaults.get(name.rsplit('.', 1)[-1].lower()))
        content_types[name] = ct
        if name in PART_LINKS:
            require(ct == PART_LINKS[name][2])
            trees[name] = template_part(ct, raw, budget)
            continue
        require(ct in allowed)
        if ct in ('image/png', 'image/jpeg'):
            # Word's preview may have a single NUL after JPEG EOI. Validate the
            # codestream normally; keep the package bytes unchanged for hashing.
            if THUMBNAILS.get(name) == ct == 'image/jpeg' and raw.endswith(b'\xff\xd9\x00'):
                raw = raw[:-1]
                require(padded_thumbnail is None)
                padded_thumbnail = name
            image(raw, ct, pixels)
        else:
            tree = settings_xml(raw, budget) if name == 'word/settings.xml' and ct == WORD_TYPES['settings'] else xml(raw, budget)
            trees[name] = tree
            require(tree.tag == ('{' + P + '}Relationships' if ct == REL else ROOTS[ct]))
            require((ct == REL) == name.endswith('.rels'))
    relations = {}; edges = {}; main = []; special_links = set()
    for name, tree in trees.items():
        if content_types[name] != REL: continue
        if name == '_rels/.rels': source = ''
        else:
            parent, base = posixpath.split(name)
            require(parent.endswith('/_rels'))
            source = posixpath.join(parent[:-6], base[:-5]); require(source in files)
        require(source not in relations); relations[source] = {}; edges[source] = []
        for entry in tree:
            require(entry.tag == '{' + P + '}Relationship')
            require(set(entry.attrib) <= {'Id', 'Type', 'Target', 'TargetMode'})
            rid, kind, target = entry.get('Id'), entry.get('Type'), entry.get('Target', '')
            require(rid and rid not in relations[source])
            mode = entry.get('TargetMode', 'Internal'); require(mode in ('Internal', 'External'))
            if source in PART_LINKS:
                require(source == 'customXml/item1.xml' and kind == R + '/customXmlProps')
            if mode == 'External':
                require(kind == HYPERLINK and source and content_types[source] in ROOTS)
                hyperlink(target)
            else:
                target = target_part(source, target)
                if target in PART_LINKS:
                    require((source, kind, content_types.get(target)) == PART_LINKS[target])
                    if source == 'word/document.xml': require(content_types[source] == MAIN)
                    require(target not in special_links)
                    special_links.add(target)
                elif kind == THUMB_REL:
                    require(not source and target in THUMBNAILS and content_types.get(target) == THUMBNAILS[target])
                    require(THUMB_REL not in special_links)
                    special_links.add(THUMB_REL)
                    special_links.add(target)
                else:
                    require(kind in REL_TYPES and target in content_types and content_types[target] in REL_TYPES[kind])
                if kind == R + '/officeDocument': require(not source); main.append(target)
                edges[source].append(target)
            relations[source][rid] = (kind, target, mode == 'External')
    require(len(main) == 1 and len(trees[main[0]].findall('{' + W + '}body')) == 1)
    require(padded_thumbnail is None or padded_thumbnail in special_links)
    require(set(PART_LINKS).intersection(files) <= special_links)
    require(('customXml/item1.xml' in files) == ('customXml/itemProps1.xml' in files))
    visited = set(); pending = ['']
    while pending:
        current = pending.pop()
        if current in visited: continue
        visited.add(current); pending.extend(edges.get(current, []))
    require(all(name in visited for name, ct in content_types.items() if ct != REL))
    require(all(not source or source in visited for source in relations))
    for name, tree in trees.items():
        if content_types[name] != REL: word_content(tree, relations.get(name, {}))


def main():
    import resource
    try:
        resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024,) * 2)
        resource.setrlimit(resource.RLIMIT_CPU, (5, 5))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
        sys.path.insert(0, '/deps')
        import defusedxml  # noqa: F401
        from PIL import Image  # noqa: F401
    except Exception:
        return 3
    print('READY', flush=True)
    try:
        validate(sys.stdin.buffer.read(MAX_BYTES + 1))
    except Exception:
        print('DOCX_REJECT', flush=True); return 2
    print('DOCX_OK', flush=True); return 0


if __name__ == '__main__':
    sys.exit(main())
