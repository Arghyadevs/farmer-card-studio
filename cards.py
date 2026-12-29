"""Draw reusable CR80 artwork and export it as vector PDF or PNG."""
import base64
import binascii
from functools import lru_cache
from math import cos, pi, sin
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

STATIC_DIR = Path(__file__).parent / 'static'
FONT_DIR = STATIC_DIR / 'fonts'
BRAND_DIR = STATIC_DIR / 'brand'
pdfmetrics.registerFont(TTFont('Manrope', str(FONT_DIR / 'Manrope_400Regular.ttf')))
pdfmetrics.registerFont(TTFont('ManropeBold', str(FONT_DIR / 'Manrope_700Bold.ttf')))
pdfmetrics.registerFont(TTFont('Playfair', str(FONT_DIR / 'PlayfairDisplay_400Regular.ttf')))
WIDTH, HEIGHT = 85.60 * mm, 53.98 * mm
GREEN, DARK, MINT, GOLD = '#17543E', '#142D28', '#E9EFE5', '#CAA55B'
MUTED, LINE, WHITE = '#465F57', '#D6DED4', '#FFFFFF'
SIDES = ('front', 'standard', 'land')
LIMIT_PLOTS = 60
PER_LAND_SIDE = 4
AREA = re.compile(r'\d{1,10}(?:\.\d{1,8})?')


@lru_cache(maxsize=1)
def field_artwork():
    with Image.open(BRAND_DIR / 'rice-fields.jpg') as image:
        artwork = ImageOps.fit(image.convert('RGB'), (1012, 421), Image.Resampling.LANCZOS)
    # The image occupies the printed body only. Fade the top behind small text.
    fade = Image.linear_gradient('L').resize(artwork.size)
    alpha = fade.point(lambda value: round(31 + value * .66))
    tinted = Image.composite(artwork, Image.new('RGB', artwork.size, '#fffdf7'), alpha)
    return ImageReader(tinted)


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

    def text(self, value, x, top, size, color=DARK, bold=False, width=75, right=False, display=False):
        value = str(value or '—')
        font = 'Playfair' if display else ('ManropeBold' if bold else 'Manrope')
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

    def gradient(self, x, top, width, height, start, end):
        self.pdf.saveState()
        clip = self.pdf.beginPath()
        clip.rect(x * mm, HEIGHT - (top + height) * mm, width * mm, height * mm)
        self.pdf.clipPath(clip, stroke=0)
        self.pdf.linearGradient(x * mm, HEIGHT - top * mm, (x + width) * mm,
                                HEIGHT - (top + height) * mm, [HexColor(start), HexColor(end)], extend=True)
        self.pdf.restoreState()

    def front_detail(self):
        self.pdf.saveState()
        clip = self.pdf.beginPath()
        clip.rect(0, HEIGHT - 49.3 * mm, WIDTH, 35.65 * mm)
        self.pdf.clipPath(clip, stroke=0)
        self.pdf.setStrokeColor(HexColor('#E4E9DD'))
        self.pdf.setLineWidth(.135 * mm)
        for cx, cy, scale in [(60, 35.6, 1), (84.8, 47.7, .57), (2, 13.4, .53)]:
            for turn in range(10):
                angle = turn * pi / 5
                self.pdf.saveState()
                self.pdf.translate((cx + cos(angle) * 4.4 * scale) * mm,
                                   HEIGHT - (cy + sin(angle) * 4.4 * scale) * mm)
                self.pdf.rotate(-turn * 36)
                for radius in (6, 7.4, 8.7, 10, 11.3):
                    a, b = radius * scale * mm, radius * .47 * scale * mm
                    self.pdf.ellipse(-a, -b, a, b, stroke=1)
                self.pdf.restoreState()
        self.pdf.setStrokeColor(HexColor('#ECE7D7'))
        for radius in (13.5, 14.1, 14.7):
            self.pdf.circle(60 * mm, HEIGHT - 35.6 * mm, radius * mm, stroke=1)
        self.pdf.restoreState()

    def frame(self, title, sub, side):
        self.gradient(0, 0, 85.60, 53.98, '#FFFDF7', '#F1F3EA')
        if side == 'front':
            self.front_detail()
        else:
            self.pdf.saveState()
            self.pdf.setFillAlpha(.73 if side == 'standard' else .54)
            self.pdf.drawImage(field_artwork(), 0, HEIGHT - 49.3 * mm, WIDTH, 35.65 * mm)
            self.pdf.restoreState()
        self.gradient(0, 0, 85.60, 13.15, '#124132', '#1E6047')
        self.box(0, 13.15, 85.60, .50, GOLD)
        self.box(4, 3.1, 22.1, 7.1, '#FFFDF6', 1.25)
        self.pdf.drawImage(str(BRAND_DIR / 'agristack.png'), 5.4 * mm, HEIGHT - 9.34 * mm,
                           19.3 * mm, 5.41 * mm, mask='auto')
        self.box(28.65, 3.6, .2, 6.1, '#8EA99A')
        self.text(title, 31.2, 6.85, 11.8, WHITE, width=40.5, display=True)
        self.text(sub, 31.25, 10, 5.85, '#D9EADF', width=39.5)
        self.rice_mark()
        self.box(17.1, 45.52, 51.4, 3.14, '#FCFAF0', 1.55)
        self.text('NOT OFFICIAL · FOR PERSONAL USE ONLY', 63.7, 47.74, 6.0, GREEN, True, width=43.1, right=True)
        self.gradient(0, 49.3, 85.60, 4.68, '#124132', '#1E6047')
        self.box(0, 49.3, 85.60, .34, GOLD)
        self.text('Department of Agriculture', 4.35, 52.47, 6.43, '#F9F7EC', True, width=43)
        self.text('agristack.gov.in', 81.15, 52.47, 6.35, '#F2D98D', True, width=25, right=True)

    def rice_mark(self):
        self.pdf.saveState()
        self.pdf.translate(77 * mm, HEIGHT - 6.58 * mm)
        self.pdf.setStrokeColor(HexColor('#DDBD77'))
        self.pdf.setLineWidth(.22 * mm)
        self.pdf.circle(0, 0, 4.1 * mm, stroke=1)
        self.pdf.setLineWidth(.31 * mm)
        self.pdf.setLineCap(1)
        stem = self.pdf.beginPath()
        stem.moveTo(-1.9 * mm, -2.28 * mm)
        stem.curveTo(-.65 * mm, -1.18 * mm, .25 * mm, .38 * mm, .85 * mm, 2.4 * mm)
        self.pdf.drawPath(stem, stroke=1)
        self.pdf.setFillColor(HexColor('#F2DC9B'))
        for x, y, angle in [(-1.25, .33, 46), (.59, .23, -29), (-.49, -.82, 45), (1.27, -.85, -26), (.64, -2.13, 19)]:
            self.pdf.saveState()
            self.pdf.translate(x * mm, -y * mm)
            self.pdf.rotate(angle)
            self.pdf.ellipse(-.39 * mm, -.92 * mm, .39 * mm, .92 * mm, stroke=0, fill=1)
            self.pdf.restoreState()
        self.pdf.restoreState()

    def pair(self, key, value, x, top, width=41):
        self.text(key, x, top, 6.25, MUTED, True, width=width)
        self.text(value, x, top + 3.7, 8.65, DARK, True, width=width)

    def front(self, record):
        self.frame('Farmer Registration Card', 'WEST BENGAL · FARMER REGISTRY', 'front')
        self.box(4.3, 15.95, 21.85, 22.8, '#BFA167', 1.7)
        self.box(4.55, 16.20, 21.35, 22.3, '#EDF0E7', 1.45)
        if record['photo']:
            portrait = ImageOps.contain(record['photo'], (460, 481), Image.Resampling.LANCZOS)
            self.pdf.saveState()
            clip = self.pdf.beginPath()
            clip.roundRect(5 * mm, HEIGHT - 38.05 * mm, 20.45 * mm, 21.4 * mm, 1.05 * mm)
            self.pdf.clipPath(clip, stroke=0)
            self.pdf.drawImage(ImageReader(portrait), 5 * mm, HEIGHT - 38.05 * mm,
                               20.45 * mm, 21.4 * mm, preserveAspectRatio=True, anchor='c')
            self.pdf.restoreState()
        else:
            self.text('PHOTO', 10.45, 28, 7.1, MUTED, True, width=13)
        self.box(4.3, 39.65, 21.85, 5.82, '#1A4937', .95)
        self.text('FARMER ID', 5.45, 41.84, 5.8, '#F1D58C', True, width=19.55)
        self.text(record['farmerId'], 5.45, 44.54, 8.75, WHITE, True, width=19.55)
        use_qr = record['qr'] and (record['farmerId'] or record['enrollment'])
        self.text(record['name'], 29, 21.78, 15.31, DARK, width=34.05 if use_qr else 51.1, display=True)
        if record['nameBn']:
            self.bengali(record['nameBn'], 29, 22.5, 34.05 if use_qr else 51.1)
        self.box(29, 27.82, 33.6 if use_qr else 51.1, .24, '#C6D5C8')
        self.pair('DATE OF BIRTH', record['dob'], 29, 31.8, 19.5)
        self.pair('GENDER', record['gender'], 50.4, 31.8, 12.2 if use_qr else 28)
        self.pair('IDENTIFIER', record['identifier'], 29, 39.16, 33.6 if use_qr else 51.1)
        if use_qr:
            widget = QrCodeWidget('Farmer record reference\nFarmer ID: ' + record['farmerId']
                                  + '\nEnrollment: ' + record['enrollment'])
            widget.barWidth = widget.barHeight = 14.74 * mm
            drawing = Drawing(14.74 * mm, 14.74 * mm)
            drawing.add(widget)
            self.box(64.6, 17.8, 16.4, 21.0, '#CADAD0', 1.35)
            self.box(64.84, 18.04, 15.92, 20.52, WHITE, 1.1)
            renderPDF.draw(drawing, self.pdf, 65.43 * mm, HEIGHT - 33.34 * mm)
            self.box(66.15, 34.35, 13.0, 2.95, '#EDF3EC', 1.45)
            self.text('RECORD QR', 79.0, 36.47, 5.62, GREEN, True, width=12.7, right=True)

    def standard(self, record):
        self.frame('Registry Details', 'WEST BENGAL · FARMER REGISTRY', 'standard')
        self.box(4.35, 16.1, 77, 10.45, '#F8FBF4', 1.3)
        self.box(4.35, 16.85, .48, 8.95, '#B59047', .2)
        self.text('FARMER ENROLLMENT NO.', 6.55, 20.03, 6.13, MUTED, True, width=72)
        self.text(record['enrollment'], 6.55, 24.25, 10.29, DARK, True, width=72)
        self.pdf.saveState()
        self.pdf.setFillAlpha(.83)
        self.box(4.35, 28.36, 77, 11.2, '#FFFDF5', 1.2)
        self.pdf.restoreState()
        self.text('REGISTERED ADDRESS', 6.4, 31.37, 6.3, MUTED, True)
        self.text(record['address'], 6.4, 35.05, 10.3, DARK, True, width=43 if record['addressBn'] else 72)
        if record['addressBn']:
            self.bengali(record['addressBn'], 51.7, 31.95, 28.6)
        place = ', '.join(record[key] for key in ('block', 'district', 'state') if record[key])
        if place:
            self.text(place, 6.4, 38.23, 7.43, width=71)
        if record['category']:
            self.box(4.35, 40.68, 39.4, 4, '#F2F6EB', 1.2)
            self.text('FARMER TYPE', 6.35, 43.38, 5.85, MUTED, True, width=15.2)
            self.text(record['category'], 23.17, 43.38, 7.26, DARK, True, width=18.6)

    def land(self, record, index):
        count = max(1, (len(record['plots']) + PER_LAND_SIDE - 1) // PER_LAND_SIDE)
        self.frame('Land Holdings', f'PLOT REGISTER · {index + 1} OF {count}', 'land')
        self.box(4.35, 15.5, 76.9, 9.7, MINT, 1.1)
        self.pair('ENROLLMENT NUMBER', record['enrollment'], 6.05, 19.2, 48.4)
        area = record['total']
        if not area and record['plots'] and all(plot['area'] for plot in record['plots']):
            area = format(sum(Decimal(plot['area']) for plot in record['plots']), 'f')
        self.box(56.65, 17, .18, 6.6, LINE)
        self.text('TOTAL ASSIGNED', 79.4, 19.2, 5.85, MUTED, True, width=22, right=True)
        self.text(f'{area} ha' if area else '', 79.4, 22.9, 8.5, DARK, True, width=22, right=True)
        place = ', '.join(record[key] for key in ('address', 'block', 'district') if record[key])
        self.text(place, 4.5, 28.32, 7.25, MUTED, width=76)
        self.box(4.35, 30.05, 76.9, 4.1, GREEN, .65)
        self.text('PLOT / DAG NO.', 6.4, 32.88, 6.25, WHITE, True, width=42)
        self.text('ASSIGNED AREA (ha)', 79, 32.88, 6.25, WHITE, True, width=32, right=True)
        rows = record['plots'][index * PER_LAND_SIDE : (index + 1) * PER_LAND_SIDE]
        for offset, plot in enumerate(rows):
            baseline = 36.65 + offset * 2.76
            shade = '#EDF1E8' if offset % 2 == 0 else '#F8F8F1'
            self.box(4.35, baseline - 2.45, 76.9, 2.75, shade)
            self.text(plot['plot'], 6.4, baseline, 6.69, DARK, True, width=40)
            self.text(plot['area'], 79, baseline, 6.69, DARK, width=36, right=True)
        if not rows:
            self.text('No plot rows entered', 6.4, 38.55, 7.5, MUTED)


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
        pdf.setFont('ManropeBold', 13)
        pdf.drawString(32, A4[1] - 48, 'Farmer Card Studio')
        pdf.setFont('Manrope', 9)
        pdf.drawString(32, A4[1] - 65, 'Print at 100% actual size. Each card is 85.60 × 53.98 mm.')
    for index, (side, land_index) in enumerate(sides):
        if a4:
            if index and index % 6 == 0:
                pdf.showPage()
            x = (A4[0] - 2 * WIDTH - 12 * mm) / 2 + index % 2 * (WIDTH + 12 * mm)
            y = A4[1] - (38 + (index % 6 // 2) * 74) * mm - HEIGHT
            pdf.setFont('Manrope', 8)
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
