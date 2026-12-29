"""Draw reusable CR80 artwork and export it as vector PDF or PNG."""
import base64
import binascii
from decimal import Decimal
from io import BytesIO
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED

import fitz
from PIL import Image, ImageDraw, ImageFont, ImageOps, features
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.graphics import renderPDF
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

from registration import FIELDS

FONT_DIR = Path(__file__).parent / 'static' / 'fonts'
pdfmetrics.registerFont(TTFont('Inter', str(FONT_DIR / 'Inter_400Regular.ttf')))
pdfmetrics.registerFont(TTFont('InterBold', str(FONT_DIR / 'Inter_700Bold.ttf')))
WIDTH, HEIGHT = 85.60 * mm, 53.98 * mm
GREEN, DARK, MINT, gold = '#165842', '#182E29', '#EAF3EB', '#D8B56B'
MUTED, LINE, WHITE = '#49635B', '#D5E3DA', '#FFFFFF'
SIDES = ('front', 'standard', 'land')
LIMIT_PLOTS = 60
PER_LAND_SIDE = 4
AREA = re.compile(r'\d{1,10}(?:\.\d{1,8})?')


def read_record(payload):
    record = payload.get('record')
    if not isinstance(record, dict):
        raise ValueError('Add a farmer record first.')
    clean = {key: ' '.join(str(record.get(key) or '').split())[:140] for key in FIELDS}
    plots = record.get('plots') or []
    if not isinstance(plots, list) or len(plots) > LIMIT_PLOTS or not all(isinstance(row, dict) for row in plots):
        raise ValueError(f'Use up to {LIMIT_PLOTS} plot rows.')
    clean['plots'] = []
    for row in plots:
        plot, area = (str(row.get(key) or '').strip()[:24] for key in ('plot', 'area'))
        if plot or area:
            if area and not AREA.fullmatch(area):
                raise ValueError('Enter plot areas as numbers in hectares, for example 0.063738.')
            clean['plots'].append({'plot': plot, 'area': area})
    if clean['total'] and not AREA.fullmatch(clean['total']):
        raise ValueError('Enter the registered total in hectares as a number.')
    photo = record.get('photo') or ''
    clean['photo'] = None
    if photo:
        try:
            if not isinstance(photo, str) or not re.match(r'^data:image/(?:png|jpeg|webp);base64,', photo):
                raise ValueError
            image = Image.open(BytesIO(base64.b64decode(photo.split(',', 1)[1], validate=True)))
            if image.width * image.height > 20_000_000:
                raise ValueError
            image = ImageOps.exif_transpose(image).convert('RGB')
            image.thumbnail((850, 850))
            clean['photo'] = image
        except (ValueError, OSError, binascii.Error, Image.DecompressionBombError) as error:
            raise ValueError('Choose a readable PNG, JPEG or WebP portrait under 20 megapixels.') from error
    clean['qr'] = payload.get('qr') is True
    return clean


class Artwork:
    def __init__(self, pdf):
        self.pdf = pdf

    def box(self, x, top, width, height, fill, radius=0):
        self.pdf.setFillColor(HexColor(fill))
        args = (x * mm, HEIGHT - (top + height) * mm, width * mm, height * mm)
        if radius:
            self.pdf.roundRect(*args, radius * mm, fill=1, stroke=0)
        else:
            self.pdf.rect(*args, fill=1, stroke=0)

    def text(self, value, x, top, size, color=DARK, bold=False, width=75, right=False):
        value = str(value or '—')
        font = 'InterBold' if bold else 'Inter'
        while size > 5.8 and pdfmetrics.stringWidth(value, font, size) > width * mm:
            size -= .25
        if pdfmetrics.stringWidth(value, font, size) > width * mm:
            while value and pdfmetrics.stringWidth(value + '…', font, size) > width * mm:
                value = value[:-1]
            value += '…'
        self.pdf.setFont(font, size)
        self.pdf.setFillColor(HexColor(color))
        draw = self.pdf.drawRightString if right else self.pdf.drawString
        draw(x * mm, HEIGHT - top * mm, value)

    def bengali(self, value, x, top, max_width=48):
        if not value:
            return
        scale = 6
        font = ImageFont.truetype(str(FONT_DIR / 'NotoSansBengali-Regular.ttf'), 9 * scale)
        if not features.check('raqm'):
            raise ValueError('This Pillow build lacks Bengali shaping. Install the standard Pillow wheel.')
        bounds = font.getbbox(value, language='bn')
        image = Image.new('RGBA', (max(1, bounds[2] - bounds[0] + 4), max(1, bounds[3] - bounds[1] + 4)))
        ImageDraw.Draw(image).text((2 - bounds[0], 2 - bounds[1]), value, font=font, language='bn', fill=GREEN)
        width = min(image.width / scale, max_width * mm)
        height = width * image.height / image.width
        self.pdf.drawImage(ImageReader(image), x * mm, HEIGHT - top * mm - height, width, height, mask='auto')

    def frame(self, title, sub, footer):
        self.box(0, 0, 85.60, 53.98, '#FCFCF8')
        self.box(0, 0, 85.60, 11.7, GREEN)
        self.box(0, 11.7, 85.60, .45, gold)
        self.box(0, 48, 85.60, .45, gold)
        self.box(0, 48.45, 85.60, 5.53, GREEN)
        self.text(title, 4.3, 6.0, 12, WHITE, True, width=57)
        self.text(sub, 4.35, 9.7, 6.7, '#DCEDE4')
        self.text('PERSONAL COPY', 81, 5.8, 6.8, '#FAE6A6', True, width=22, right=True)
        self.text(footer, 4.35, 52.05, 6.6, WHITE, True)

    def pair(self, key, value, x, top, width=41):
        self.text(key, x, top, 6.4, MUTED, True, width=width)
        self.text(value, x, top + 3.7, 9, DARK, True, width=width)

    def front(self, record):
        self.frame('Digital Farmer Card', 'West Bengal Farmer Registration', 'Personal reference copy  /  Farmer Registration Form')
        self.box(4.3, 15.4, 19.8, 24.5, MINT, 1.4)
        if record['photo']:
            portrait = ImageOps.contain(record['photo'], (460, 566), Image.Resampling.LANCZOS)
            self.pdf.drawImage(
                ImageReader(portrait), 4.9 * mm, HEIGHT - 39.25 * mm, 18.6 * mm, 23.3 * mm,
                preserveAspectRatio=True, anchor='c'
            )
        else:
            self.text('PHOTO', 9.8, 28, 7.5, MUTED, True)
        use_qr = record['qr'] and (record['farmerId'] or record['enrollment'])
        body_width = 35 if use_qr else 53
        self.text(record['name'], 27, 20.6, 14, DARK, True, width=body_width)
        if record['nameBn']:
            self.bengali(record['nameBn'], 27, 22, body_width)
        self.pair('DATE OF BIRTH', record['dob'], 27, 29.8, 25)
        self.pair('GENDER', record['gender'], 52, 29.8, 12 if use_qr else 25)
        self.pair('IDENTIFIER', record['identifier'], 27, 38.1, body_width)
        self.box(4.3, 42.0, 19.8, 4.7, MINT, .8)
        self.text('FARMER ID', 6.3, 45.25, 7.2, GREEN, True)
        self.text(record['farmerId'], 27, 46, 11, DARK, True, width=50)
        if use_qr:
            widget = QrCodeWidget(
                'Farmer record reference\nFarmer ID: ' + record['farmerId']
                + '\nEnrollment: ' + record['enrollment']
            )
            widget.barWidth = widget.barHeight = 15.8 * mm
            drawing = Drawing(15.8 * mm, 15.8 * mm)
            drawing.add(widget)
            self.box(65.1, 17.4, 16.4, 17, WHITE, 1)
            renderPDF.draw(drawing, self.pdf, 65.4 * mm, HEIGHT - 33.9 * mm)
            self.text('Record QR', 66.9, 37.2, 6.1, MUTED, width=16)

    def standard(self, record):
        self.frame('Farmer Registry Details', 'Standard back', 'Personal reference copy  /  Farmer Registration Form')
        self.pair('ENROLLMENT NUMBER', record['enrollment'], 4.6, 17.2, 75)
        self.box(4.6, 23.1, 76.4, .23, LINE)
        self.pair('VILLAGE / ADDRESS', record['address'], 4.6, 28.4, 75 if not record['addressBn'] else 48)
        if record['addressBn']:
            self.bengali(record['addressBn'], 54, 28.7, 26)
        locality = ', '.join(record[key] for key in ('block', 'district', 'state') if record[key])
        if locality:
            self.text(locality, 4.6, 37.0, 8.4)
        if record['category']:
            self.text('FARMER TYPE', 4.6, 43.7, 6.8, MUTED, True)
            self.text(record['category'], 27, 43.7, 8.3, DARK, True)

    def land(self, record, index):
        count = max(1, (len(record['plots']) + PER_LAND_SIDE - 1) // PER_LAND_SIDE)
        self.frame('Farmer Land Holdings', f'Land details back  /  {index + 1} of {count}',
                   'Personal reference copy  /  Farmer Registration Form')
        self.pair('ENROLLMENT NUMBER', record['enrollment'], 4.6, 16.9, 47)
        area = record['total']
        if not area and record['plots'] and all(plot['area'] for plot in record['plots']):
            area = format(sum(Decimal(plot['area']) for plot in record['plots']), 'f')
        self.pair('TOTAL ASSIGNED AREA', f'{area} ha' if area else '', 55, 16.9, 26)
        place = ', '.join(record[key] for key in ('address', 'block', 'district') if record[key])
        self.text(place, 4.6, 25.0, 7.3, MUTED, width=76)
        self.box(4.6, 27.0, 76.4, 4.6, MINT, .7)
        self.text('PLOT / DAG NO.', 6.4, 30.15, 6.6, GREEN, True)
        self.text('ASSIGNED AREA (ha)', 79, 30.15, 6.6, GREEN, True, width=30, right=True)
        rows = record['plots'][index * PER_LAND_SIDE : (index + 1) * PER_LAND_SIDE]
        for offset, plot in enumerate(rows):
            baseline = 35.2 + offset * 3.75
            self.text(plot['plot'], 6.4, baseline, 7.5, DARK, True, width=40)
            self.text(plot['area'], 79, baseline, 7.5, DARK, width=36, right=True)
            self.box(4.6, baseline + 1.25, 76.4, .16, LINE)
        if not rows:
            self.text('No plot rows entered', 6.4, 36.8, 7.8, MUTED)


def card_sides(record, back, mode):
    landscape_backs = [('land', i) for i in range(max(1, (len(record['plots']) + PER_LAND_SIDE - 1) // PER_LAND_SIDE))]
    if mode == 'preview':
        return [('front', 0), ('standard', 0), ('land', 0)]
    if mode == 'png-front':
        return [('front', 0)]
    if mode == 'png-standard':
        return [('standard', 0)]
    if mode == 'png-land':
        return landscape_backs
    return [('front', 0)] + (landscape_backs if back == 'land' else [('standard', 0)])


def build_pdf(record, sides, a4=False):
    buffer = BytesIO()
    pdf = Canvas(buffer, pagesize=A4 if a4 else (WIDTH, HEIGHT), pageCompression=1)
    pdf.setTitle('Farmer Card Studio • Personal Copy')
    pdf.setAuthor('Farmer Card Studio')
    if a4:
        pdf.setFont('InterBold', 13)
        pdf.drawString(32, A4[1] - 48, 'Farmer Card Studio')
        pdf.setFont('Inter', 9)
        pdf.drawString(32, A4[1] - 65, 'Print at 100% actual size. Each card is 85.60 × 53.98 mm.')
    for index, (side, land_index) in enumerate(sides):
        if a4:
            if index and index % 6 == 0:
                pdf.showPage()
            x = (A4[0] - 2 * WIDTH - 12 * mm) / 2 + index % 2 * (WIDTH + 12 * mm)
            y = A4[1] - (38 + (index % 6 // 2) * 74) * mm - HEIGHT
            pdf.setFont('Inter', 8)
            pdf.drawString(x, y + HEIGHT + 10, side.title() if side != 'land' else f'Land details {land_index + 1}')
            pdf.saveState()
            pdf.translate(x, y)
        art = Artwork(pdf)
        if side == 'land':
            art.land(record, land_index)
        else:
            getattr(art, side)(record)
        if a4:
            pdf.setStrokeColor(HexColor('#9DADA5'))
            pdf.setLineWidth(.4)
            pdf.rect(0, 0, WIDTH, HEIGHT)
            pdf.restoreState()
        else:
            pdf.showPage()
    pdf.save()
    return buffer.getvalue()


def generate(payload):
    record = read_record(payload)
    mode = payload.get('format', 'preview')
    back = payload.get('back', 'standard')
    if mode not in {'preview', 'pdf', 'a4', 'png-front', 'png-standard', 'png-land', 'zip'} or back not in {'standard', 'land'}:
        raise ValueError('Choose a supported output format and back layout.')
    if mode != 'preview' and not all(record[key] for key in ('name', 'farmerId')):
        raise ValueError('Enter a farmer name and Farmer ID before exporting.')
    sides = card_sides(record, back, mode)
    pdf = build_pdf(record, sides, a4=mode == 'a4')
    if mode in {'pdf', 'a4'}:
        return pdf, 'application/pdf', 'farmer-card-a4.pdf' if mode == 'a4' else 'farmer-card-cr80.pdf'
    with fitz.open(stream=pdf, filetype='pdf') as document:
        images = [page.get_pixmap(dpi=144 if mode == 'preview' else 300, alpha=False).tobytes('png')
                  for page in document]
    if mode == 'preview':
        return {name: 'data:image/png;base64,' + base64.b64encode(image).decode('ascii')
                for (name, _), image in zip(sides, images)}
    if mode.startswith('png-') and len(images) == 1:
        return images[0], 'image/png', f'farmer-card-{sides[0][0]}.png'
    data = BytesIO()
    with ZipFile(data, 'w', ZIP_DEFLATED) as archive:
        for (side, index), image in zip(sides, images):
            suffix = f'-{index + 1}' if side == 'land' else ''
            archive.writestr(f'{side}{suffix}-300dpi.png', image)
    return data.getvalue(), 'application/zip', 'farmer-card-images.zip'
