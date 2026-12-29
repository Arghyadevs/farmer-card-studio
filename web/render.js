import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import QRCode from 'qrcode';

const width = 85.60;
const height = 53.98;
const green = '#164738';
const white = '#ffffff';
const dark = '#142d28';
const muted = '#465f57';
const mint = '#e9efe5';
const line = '#d6ded4';
const gold = '#c39b53';
const numeric = /^\d{1,10}(?:\.\d{1,8})?$/;
const fields = ['name', 'nameBn', 'farmerId', 'dob', 'gender', 'identifier', 'enrollment', 'address',
  'addressBn', 'block', 'district', 'state', 'category', 'total'];

let fonts;
let branding;
let fieldBackdrop;
function prepareFonts() {
  fonts ??= Promise.all([
    new FontFace('Card Inter', 'url(/fonts/Inter_400Regular.ttf)').load(),
    new FontFace('Card Inter', 'url(/fonts/Inter_700Bold.ttf)', {weight: '700'}).load(),
    new FontFace('Card Bengali', 'url(/fonts/NotoSansBengali-Regular.ttf)').load()
  ]).then(list => list.forEach(font => document.fonts.add(font)));
  return fonts;
}

function cleanRecord(record) {
  const clean = Object.fromEntries(fields.map(key => [key, String(record[key] || '').trim().slice(0, 140)]));
  clean.plots = (record.plots || []).slice(0, 60).filter(row => row.plot.trim() || row.area.trim())
    .map(row => ({plot: row.plot.trim(), area: row.area.trim()}));
  if ((clean.total && !numeric.test(clean.total)) || clean.plots.some(row => row.area && !numeric.test(row.area))) {
    throw new Error('Enter areas as numbers in hectares, for example 0.063738.');
  }
  clean.photo = record.photo;
  return clean;
}

async function loadImage(src) {
  if (!src) return null;
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

function artwork(dpi) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * dpi / 25.4);
  canvas.height = Math.round(height * dpi / 25.4);
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / width, canvas.height / height);
  function box(x, y, w, h, color, radius = 0) {
    ctx.fillStyle = color;
    if (radius) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, radius);
      ctx.fill();
    } else ctx.fillRect(x, y, w, h);
  }
  function text(value, x, y, max, {size = 3, color = dark, bold = false, right = false, bengali = false} = {}) {
    const font = bengali ? '"Card Bengali", sans-serif' : '"Card Inter", sans-serif';
    let output = value || '—';
    const fontScale = 12;
    ctx.save();
    ctx.scale(1 / fontScale, 1 / fontScale);
    max *= fontScale;
    const changeFont = () => { ctx.font = (bold ? '700 ' : '400 ') + size * fontScale + 'px ' + font; };
    changeFont();
    while (ctx.measureText(output).width > max && size > 2.05) {
      size -= .09;
      changeFont();
    }
    if (ctx.measureText(output).width > max) {
      while (output && ctx.measureText(output + '…').width > max) output = Array.from(output).slice(0, -1).join('');
      output += '…';
    }
    ctx.fillStyle = color;
    ctx.textAlign = right ? 'right' : 'left';
    ctx.fillText(output, x * fontScale, y * fontScale, max);
    ctx.restore();
  }
  function pair(key, value, x, top, max = 42) {
    text(key, x, top, max, {size: 2.2, color: muted, bold: true});
    text(value, x, top + 3.7, max, {size: 3.05, bold: true});
  }
  function frame(title, description, logo, backdrop, side) {
    const background = ctx.createLinearGradient(3, 13, 82, 46);
    background.addColorStop(0, '#fffdf7');
    background.addColorStop(1, '#f1f3ea');
    box(0, 0, width, height, background);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 13.65, width, 35.65);
    ctx.clip();
    if (side === 'front') {
      ctx.strokeStyle = '#e4e9dd';
      ctx.lineWidth = .135;
      for (const [cx, cy, scale] of [[60, 35.6, 1], [84.8, 47.7, .57], [2, 13.4, .53]]) {
        for (let turn = 0; turn < 10; turn++) {
          const angle = turn * Math.PI / 5;
          for (const radius of [6, 7.4, 8.7, 10, 11.3]) {
            ctx.beginPath();
            ctx.ellipse(cx + Math.cos(angle) * 4.4 * scale, cy + Math.sin(angle) * 4.4 * scale,
              radius * scale, radius * .47 * scale, angle, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
      ctx.strokeStyle = '#ece7d7';
      for (const radius of [13.5, 14.1, 14.7]) {
        ctx.beginPath();
        ctx.arc(60, 35.6, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      const scale = Math.max(width / backdrop.width, 35.65 / backdrop.height);
      const w = backdrop.width * scale, h = backdrop.height * scale;
      ctx.globalAlpha = side === 'land' ? .24 : .32;
      ctx.drawImage(backdrop, (width - w) / 2, 13.65 + (35.65 - h) / 2, w, h);
      ctx.globalAlpha = 1;
      const fade = ctx.createLinearGradient(0, 13.65, 0, 44);
      fade.addColorStop(0, '#fffdf7ef');
      fade.addColorStop(.43, '#fffdf781');
      fade.addColorStop(1, '#fffdf700');
      box(0, 13.65, width, 35.65, fade);
    }
    ctx.restore();
    const header = ctx.createLinearGradient(0, 0, width, 14);
    header.addColorStop(0, '#102f29');
    header.addColorStop(1, '#1e5b45');
    box(0, 0, width, 13.15, header);
    box(0, 13.15, width, .5, gold);
    box(4.25, 3.2, 20.8, 6.85, '#fffdf6', 1.1);
    ctx.drawImage(logo, 5.65, 4.1, 18, 18 * logo.height / logo.width);
    box(27.3, 3.35, .2, 6.7, '#8da399');
    text(title, 30, 6.8, 50, {size: 4.25, color: white, bold: true});
    text(description, 30, 10.25, 50, {size: 2.2, color: '#d7e9e0'});
    box(0, 49.3, width, 4.68, '#f5f1e7');
    box(4.3, 49.3, 77, .23, gold);
    text('FROM THE REGISTRATION FORM', 4.35, 52.25, 43, {size: 1.98, color: muted});
    text('PERSONAL COPY · FOR REFERENCE', 81.15, 52.25, 39, {size: 2.05, color: green, bold: true, right: true});
  }
  return {canvas, ctx, box, text, pair, frame};
}

function paint(side, record, dpi, photo, qr, logo, backdrop) {
  const {canvas, ctx, box, text, pair, frame} = artwork(dpi);
  if (side.name === 'front') {
    frame('Farmer Record Card', 'WEST BENGAL · FARMER REGISTRY', logo, backdrop, side.name);
    box(4.35, 15.8, 20.7, 25.85, '#bba065', 1.55);
    box(4.58, 16.03, 20.24, 25.39, '#e8ede4', 1.3);
    if (photo) {
      const insetW = 19.35, insetH = 24.5;
      const scale = Math.min(insetW / photo.width, insetH / photo.height);
      const w = photo.width * scale;
      const h = photo.height * scale;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(5.02, 16.47, insetW, insetH, .92);
      ctx.clip();
      ctx.drawImage(photo, 14.7 - w / 2, 28.72 - h / 2, w, h);
      ctx.restore();
    } else text('PHOTO', 9.8, 28, 13, {size: 2.5, color: muted, bold: true});
    text(record.name, 29, 22.0, qr ? 34.7 : 51, {size: 5.1, bold: true});
    if (record.nameBn) text(record.nameBn, 29, 26.15, qr ? 34 : 51, {size: 3.2, color: green, bengali: true});
    box(29, 28.45, qr ? 32.5 : 50, .21, line);
    pair('DATE OF BIRTH', record.dob, 29, 32.5, 19.5);
    pair('GENDER', record.gender, 50.1, 32.5, qr ? 13 : 23);
    text('IDENTIFIER', 29, 40.05, 12, {size: 2.05, color: muted, bold: true});
    text(record.identifier, 41.7, 40.05, qr ? 22 : 39, {size: 2.85, bold: true});
    box(4.35, 43.1, 76.9, 5.12, '#e7eee4', .9);
    box(4.35, 43.1, .62, 5.12, '#a57c3a', .2);
    text('FARMER ID', 6.7, 46.53, 19, {size: 2.43, color: green, bold: true});
    text(record.farmerId, 28.9, 46.95, 49, {size: 4.05, bold: true});
    if (qr) {
      box(65.35, 17.05, 15.8, 19.9, '#d3ddd3', 1.1);
      box(65.57, 17.27, 15.36, 19.46, white, .9);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(qr, 65.85, 17.65, 14.8, 14.8);
      ctx.restore();
      text('RECORD QR', 78.65, 35.07, 12, {size: 2.05, color: muted, bold: true, right: true});
    }
  } else if (side.name === 'standard') {
    frame('Registry Details', 'WEST BENGAL · FARMER REGISTRY', logo, backdrop, side.name);
    box(4.35, 16.25, 77, 10.7, mint, 1.3);
    pair('ENROLLMENT NUMBER', record.enrollment, 6.4, 20.32, 72);
    text('REGISTERED ADDRESS', 4.45, 31.2, 76, {size: 2.22, color: muted, bold: true});
    text(record.address, 4.45, 35.7, record.addressBn ? 46 : 76, {size: 3.65, bold: true});
    if (record.addressBn) text(record.addressBn, 52, 35.8, 28.6, {size: 3.3, color: green, bengali: true});
    const place = [record.block, record.district, record.state].filter(Boolean).join(', ');
    if (place) text(place, 4.45, 39.55, 76, {size: 2.75});
    box(4.45, 42, 76, .2, line);
    if (record.category) {
      text('FARMER TYPE', 4.45, 46, 22, {size: 2.24, color: muted, bold: true});
      text(record.category, 26.8, 46, 53, {size: 2.95, bold: true});
    }
  } else {
    const pages = Math.max(1, Math.ceil(record.plots.length / 4));
    frame('Land Holdings', 'PLOT REGISTER · ' + (side.index + 1) + ' OF ' + pages, logo, backdrop, side.name);
    box(4.35, 15.5, 76.9, 9.7, mint, 1.1);
    pair('ENROLLMENT NUMBER', record.enrollment, 6.05, 19.2, 48.4);
    const total = record.total || (record.plots.length && record.plots.every(row => row.area)
      ? record.plots.reduce((sum, row) => sum + Number(row.area), 0).toFixed(8).replace(/0+$/, '').replace(/\.$/, '') : '');
    box(56.65, 17, .18, 6.6, line);
    text('TOTAL ASSIGNED', 79.4, 19.2, 22, {size: 2.06, color: muted, bold: true, right: true});
    text(total ? total + ' ha' : '—', 79.4, 22.9, 22, {size: 3, bold: true, right: true});
    const place = [record.address, record.block, record.district].filter(Boolean).join(', ');
    if (place) text(place, 4.5, 28.32, 76, {size: 2.55, color: muted});
    box(4.35, 30.05, 76.9, 4.1, green, .65);
    text('PLOT / DAG NO.', 6.4, 32.88, 42, {size: 2.21, color: white, bold: true});
    text('ASSIGNED AREA (ha)', 79, 32.88, 32, {size: 2.21, color: white, bold: true, right: true});
    const plots = record.plots.slice(side.index * 4, (side.index + 1) * 4);
    if (!plots.length) text('No plot rows entered', 6.4, 38.55, 68, {size: 2.65, color: muted});
    plots.forEach((row, i) => {
      const baseline = 37.15 + i * 3.4;
      box(4.35, baseline - 2.9, 76.9, 3.38, i % 2 === 0 ? '#edf1e8' : '#f8f8f1');
      text(row.plot, 6.4, baseline, 40, {size: 2.54, bold: true});
      text(row.area, 79, baseline, 36, {size: 2.54, right: true});
    });
  }
  return canvas;
}

function sidesFor(format, back, plots) {
  const front = {name: 'front', index: 0};
  const standard = {name: 'standard', index: 0};
  const land = Array.from({length: Math.max(1, Math.ceil(plots.length / 4))}, (_, index) => ({name: 'land', index}));
  if (format === 'preview') return [front, standard, land[0]];
  if (format === 'png-front') return [front];
  if (format === 'png-standard') return [standard];
  if (format === 'png-land') return land;
  return [front, ...(back === 'land' ? land : [standard])];
}

function crc32(bytes) {
  let crc = -1;
  for (const value of bytes) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

async function printPng(canvas) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  const raw = new Uint8Array(await blob.arrayBuffer());
  const density = new Uint8Array(21);
  const view = new DataView(density.buffer);
  view.setUint32(0, 9);
  density.set([112, 72, 89, 115], 4);
  view.setUint32(8, 11811);
  view.setUint32(12, 11811);
  density[16] = 1;
  view.setUint32(17, crc32(density.subarray(4, 17)));
  const parts = [raw.subarray(0, 33), density];
  const rawView = new DataView(raw.buffer);
  for (let cursor = 33; cursor + 12 <= raw.length;) {
    const end = cursor + 12 + rawView.getUint32(cursor);
    if (rawView.getUint32(cursor + 4) !== 0x70485973) parts.push(raw.subarray(cursor, end));
    cursor = end;
  }
  return new Blob(parts, {type: 'image/png'});
}

function pdfExport(cards, sides, a4) {
  const options = a4 ? {format: 'a4', unit: 'mm'} : {format: [width, height], orientation: 'landscape', unit: 'mm'};
  const doc = new jsPDF({...options, compress: true});
  doc.setProperties({title: 'Farmer Card Studio - Personal Copy'});
  cards.forEach((canvas, i) => {
    if (!a4) {
      if (i) doc.addPage([width, height], 'landscape');
      doc.addImage(canvas, 'PNG', 0, 0, width, height);
    } else {
      const slot = i % 6;
      if (i && !slot) doc.addPage();
      if (!slot) {
        doc.setFontSize(12);
        doc.text('Farmer Card Studio', 13.4, 18);
        doc.setFontSize(9);
        doc.text('Print at 100% actual size. Each card is 85.60 x 53.98 mm.', 13.4, 24);
      }
      const x = 13.4 + (slot % 2) * (width + 12);
      const top = 38 + Math.floor(slot / 2) * 74;
      const side = sides[i];
      doc.setFontSize(8);
      doc.text(side.name === 'land' ? 'Land details ' + (side.index + 1) : side.name === 'front' ? 'Front' : 'Standard back', x, top - 3);
      doc.addImage(canvas, 'PNG', x, top, width, height);
      doc.setDrawColor('#9dada5');
      doc.setLineWidth(.15);
      doc.rect(x, top, width, height);
    }
  });
  return doc.output('blob');
}

function fileResponse(blob, name) {
  return new Response(blob, {headers: {'Content-Type': blob.type, 'Content-Disposition': 'attachment; filename="' + name + '"'}});
}

export async function render({record, qr, format = 'preview', back = 'standard'}) {
  const clean = cleanRecord(record);
  if (format !== 'preview' && (!clean.name || !clean.farmerId)) {
    throw new Error('Enter a farmer name and Farmer ID before exporting.');
  }
  await prepareFonts();
  branding ??= loadImage('/brand/agristack.png');
  fieldBackdrop ??= loadImage('/brand/rice-fields.jpg');
  const [photo, code, logo, backdrop] = await Promise.all([
    loadImage(clean.photo),
    qr && (clean.farmerId || clean.enrollment)
      ? QRCode.toDataURL('Farmer record reference\nFarmer ID: ' + clean.farmerId + '\nEnrollment: ' + clean.enrollment,
        {width: 300, margin: 3}).then(loadImage) : null,
    branding,
    fieldBackdrop
  ]);
  const sides = sidesFor(format, back, clean.plots);
  const cards = sides.map(side => paint(side, clean, format === 'preview' ? 180 : 300, photo, code, logo, backdrop));
  if (format === 'preview') return Response.json(Object.fromEntries(sides.map((side, i) => [side.name, cards[i].toDataURL()])));
  if (format === 'pdf' || format === 'a4') {
    return fileResponse(pdfExport(cards, sides, format === 'a4'), format === 'a4' ? 'farmer-card-a4.pdf' : 'farmer-card-cr80.pdf');
  }
  const pngs = await Promise.all(cards.map(printPng));
  if (format.startsWith('png-') && pngs.length === 1) return fileResponse(pngs[0], 'farmer-card-' + sides[0].name + '.png');
  const archive = new JSZip();
  await Promise.all(sides.map(async (side, index) => {
    const suffix = side.name === 'land' ? '-' + (side.index + 1) : '';
    archive.file(side.name + suffix + '-300dpi.png', await pngs[index].arrayBuffer());
  }));
  return fileResponse(await archive.generateAsync({type: 'blob', compression: 'DEFLATE'}), 'farmer-card-images.zip');
}
