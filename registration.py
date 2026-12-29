"""Read Farmer Registration forms from a PDF's text or local OCR."""
import base64
import csv
from io import BytesIO, StringIO
import os
import re
import shutil
import subprocess
import sys

import fitz
from PIL import Image

FIELDS = {
    'name': 'Farmer name', 'nameBn': 'Bengali name', 'farmerId': 'Farmer ID',
    'dob': 'Date of birth', 'gender': 'Gender', 'identifier': 'Identifier',
    'enrollment': 'Enrollment number', 'address': 'Village / address',
    'addressBn': 'Bengali address', 'block': 'Block', 'district': 'District',
    'state': 'State', 'category': 'Farmer type', 'total': 'Total assigned area (ha)',
}

RULES = {
    'name': r'Farmer\s+Name\s+as\s+per\s+Aadhaar\s+in\s+English\s*[:\s]+([A-Z][A-Z .\'-]+)',
    'farmerId': r'\bFarmer\s+ID\s*[:\s]+([0-9][0-9 \t]{7,18})',
    'dob': r'Date\s+of\s+Birth\s*[:\s]+(\d{1,2}[/.-]\d{1,2}[/.-]\d{4})',
    'gender': r'\bGender\s*[:\s]+(Female|Male|Other|Transgender)',
    'identifier': r'Identifier\s+Name\s+in\s+English\s*[:\s]+([A-Z][A-Z .\'-]+)',
    'enrollment': r'Farmer\s+enrol+l?ment\s+(?:number|no\.?)\s*[:\s]+(?:Farmer Photograph\s+)?(\d[\d_ -]{6,})',
    'address': r'Address\s+in\s+English\s*[:\s]+([^\n]+)',
    'category': r'Farmer\s+type\s*[:\s]+([^\n]+)',
    'total': r'Total\s+Land\s+Area\s+Owned\s*\(Hectare\)\s*[:\s]+(\d+(?:\.\d+)?)',
}
REF_W, REF_H = 1400, 990
NUMBER = re.compile(r'\d+(?:\.\d+)?')


def find_tesseract():
    configured = os.environ.get('FARMER_STUDIO_TESSERACT')
    candidates = [configured, shutil.which('tesseract')]
    if sys.platform == 'darwin':
        candidates += ['/opt/homebrew/bin/tesseract', '/usr/local/bin/tesseract']
    elif sys.platform == 'win32':
        candidates.append(r'C:\Program Files\Tesseract-OCR\tesseract.exe')
    return next((path for path in candidates if path and os.path.isfile(path)), None)


def ocr(executable, image, *, language='eng', psm=11, tsv=False):
    stream = BytesIO()
    image.save(stream, 'PNG', dpi=(96, 96))
    arguments = [executable, 'stdin', 'stdout', '-l', language, '--psm', str(psm)]
    if tsv:
        arguments.append('tsv')
    run = subprocess.run(arguments, input=stream.getvalue(), capture_output=True, timeout=35)
    if run.returncode:
        raise RuntimeError('Tesseract could not read the scan. Check that its English language data is installed.')
    return run.stdout.decode('utf-8', errors='replace')


def read_words(tsv):
    lines = {}
    words = []
    for item in csv.DictReader(StringIO(tsv), delimiter='\t', quoting=csv.QUOTE_NONE):
        value = (item.get('text') or '').strip()
        if not value or item.get('level') != '5':
            continue
        line = tuple(item[key] for key in ('block_num', 'par_num', 'line_num'))
        lines.setdefault(line, []).append(value)
        x, y, w, h = (int(item[key]) for key in ('left', 'top', 'width', 'height'))
        words.append((x + w / 2, y + h / 2, value))
    return '\n'.join(' '.join(parts) for parts in lines.values()), words


def form_crop(image, box):
    x1, y1, x2, y2 = box
    return image.crop(tuple(round(value) for value in (
        x1 * image.width / REF_W, y1 * image.height / REF_H,
        x2 * image.width / REF_W, y2 * image.height / REF_H
    )))


def image_data(image):
    stream = BytesIO()
    image.save(stream, 'PNG', dpi=(96, 96))
    return 'data:image/png;base64,' + base64.b64encode(stream.getvalue()).decode('ascii')


def find_portrait(page):
    candidates = []
    for item in page.get_images(full=True):
        for rect in page.get_image_rects(item[0]):
            if (
                0.55 < rect.width / max(rect.height, 1) < 1.25
                and 12 < rect.width < page.rect.width * .28
                and rect.y0 < page.rect.height * .30
            ):
                candidates.append(rect)
    if len(candidates) == 1:
        px = page.get_pixmap(matrix=fitz.Matrix(4, 4), clip=candidates[0])
        return 'data:image/png;base64,' + base64.b64encode(px.tobytes('png')).decode('ascii')
    return ''


def known_layout(words, image):
    # Check landmarks in the uploaded West Bengal form family before using its
    # fixed table and photo regions. Other forms fall back to field editing.
    def near(label, left, top, right, bottom):
        return any(
            value.casefold() == label and left < x * REF_W / image.width < right
            and top < y * REF_H / image.height < bottom for x, y, value in words
        )
    return (
        near('photograph', 1110, 100, 1230, 135)
        and near('enrollment', 210, 100, 325, 135)
        and near('ownership', 620, 540, 760, 572)
    )


def land_from_words(words, image):
    points = [(x * REF_W / image.width, y * REF_H / image.height, v) for x, y, v in words]
    plots = [(y, v) for x, y, v in points if 505 < x < 552 and 632 < y < 740 and re.fullmatch(r'[0-9]+(?:/[0-9]+)?', v)]
    rows = []
    location = {}
    for y, plot in plots:
        def read(left, right, above=10, below=11):
            selected = sorted((round(b / 8), a, v) for a, b, v in points
                              if left < a < right and y - above < b < y + below)
            return ' '.join(v for _, _, v in selected)
        assigned = read(1077, 1142)
        if not re.fullmatch(r'\d+(?:\.\d+)?,?', assigned):
            continue
        subdivision = read(555, 603)
        district = read(274, 352, 10, 31)
        block = read(357, 428)
        state = read(187, 269, 10, 31)
        location = {'district': district.title(), 'block': block.title(), 'state': state.title()}
        rows.append({'plot': plot + ('/' + subdivision if re.fullmatch(r'\d+', subdivision) else ''),
                     'area': assigned.rstrip(',')})
    return rows, location


def extract_pdf(raw):
    result = dict.fromkeys(FIELDS, '')
    result.update(photo='', plots=[])
    warnings = []
    try:
        document = fitz.open(stream=raw, filetype='pdf')
    except (fitz.FileDataError, ValueError) as error:
        raise ValueError('Choose a readable PDF file.') from error
    with document:
        if document.needs_pass or document.page_count < 1:
            raise ValueError('Choose an unlocked PDF with at least one page.')
        page = document[0]
        text = page.get_text(sort=True)
        result['photo'] = find_portrait(page)
        executable = find_tesseract()
        if executable:
            scale = min(3.0, 2650 / max(page.rect.width, page.rect.height))
            pixels = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            image = Image.frombytes('RGB', (pixels.width, pixels.height), pixels.samples)
            try:
                scanned, words = read_words(ocr(executable, image, tsv=True))
                matched = known_layout(words, image)
                if matched or len(text.strip()) < 50:
                    text = scanned
                if matched:
                    result['photo'] = image_data(form_crop(image, (1146, 135, 1215, 222)))
                    result['plots'], location = land_from_words(words, image)
                    result.update(location)
                    language_list = subprocess.run([executable, '--list-langs'], capture_output=True, timeout=6)
                    if 'ben' in language_list.stdout.decode().splitlines():
                        for key, box in {
                            'nameBn': (999, 260, 1212, 284),
                            'addressBn': (835, 461, 1212, 486),
                        }.items():
                            bangla = ocr(executable, form_crop(image, box), language='ben', psm=7)
                            result[key] = ' '.join(bangla.split()) if re.search(r'[\u0980-\u09ff]', bangla) else ''
            except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
                warnings.append(str(error))
        elif len(text.strip()) < 50:
            warnings.append('This PDF is a scan. Install Tesseract for automatic reading or enter the details manually.')

    for key, pattern in RULES.items():
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            result[key] = ' '.join(match.group(1).split()).strip()
    result['farmerId'] = result['farmerId'].replace(' ', '')
    result['enrollment'] = result['enrollment'].replace(' ', '')
    for key, suffix in {'name': ' Farmer', 'identifier': ' Identifier', 'address': ' Address',
                        'category': ' Occupations'}.items():
        result[key] = re.split(re.escape(suffix), result[key], maxsplit=1, flags=re.IGNORECASE)[0]
    if not any(result[field] for field in ('name', 'farmerId', 'enrollment')):
        warnings.append('The form fields were not recognized. Use the editor and attach a photo if needed.')
    if not result['plots']:
        warnings.append('No plot rows were read. Use the Land section to add them if needed.')
    if not result['photo']:
        warnings.append('No portrait was isolated. You can add one in the editor.')
    return {'record': result, 'warnings': warnings}
