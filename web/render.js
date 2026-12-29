import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import QRCode from 'qrcode';

const width = 85.60;
const height = 53.98;
const green = '#165842';
const white = '#ffffff';
const dark = '#182e29';
const muted = '#49635b';
const mint = '#eaf3eb';
const line = '#d5e3da';
const gold = '#d8b56b';
const numeric = /^\d{1,10}(?:\.\d{1,8})?$/;
const fields = ['name', 'nameBn', 'farmerId', 'dob', 'gender', 'identifier', 'enrollment', 'address',
  'addressBn', 'block', 'district', 'state', 'category', 'total'];

let fonts;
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
  function frame(title, description) {
    box(0, 0, width, height, '#fcfcf8');
    box(0, 0, width, 11.7, green);
    box(0, 11.7, width, .45, gold);
    box(0, 48, width, .45, gold);
    box(0, 48.45, width, height - 48.45, green);
    text(title, 4.4, 6.1, 57, {size: 4.25, color: white, bold: true});
    text(description, 4.4, 9.7, 64, {size: 2.35, color: '#dcede4'});
    text('PERSONAL COPY', 81.1, 5.9, 21, {size: 2.36, color: '#fae6a6', bold: true, right: true});
    text('Personal reference copy  /  Farmer Registration Form', 4.4, 52.05, 75,
      {size: 2.24, color: white, bold: true});
  }
  return {canvas, ctx, box, text, pair, frame};
}

function paint(side, record, dpi, photo, qr) {
  const {canvas, ctx, box, text, pair, frame} = artwork(dpi);
  if (side.name === 'front') {
    frame('Digital Farmer Card', 'West Bengal Farmer Registration');
    box(4.3, 15.4, 19.8, 24.5, mint, 1.4);
    if (photo) {
      const scale = Math.min(18.6 / photo.width, 23.3 / photo.height);
      const w = photo.width * scale;
      const h = photo.height * scale;
      ctx.drawImage(photo, 14.2 - w / 2, 27.65 - h / 2, w, h);
    } else text('PHOTO', 9.8, 28, 12, {size: 2.5, color: muted, bold: true});
    text(record.name, 27, 20.6, qr ? 35 : 53, {size: 5, bold: true});
    if (record.nameBn) text(record.nameBn, 27, 24.6, qr ? 35 : 53, {size: 3.15, color: green, bengali: true});
    pair('DATE OF BIRTH', record.dob, 27, 29.8, 23);
    pair('GENDER', record.gender, 52, 29.8, qr ? 12 : 25);
    pair('IDENTIFIER', record.identifier, 27, 38.1, qr ? 35 : 53);
    box(4.3, 42, 19.8, 4.7, mint, .8);
    text('FARMER ID', 6.3, 45.2, 17, {size: 2.6, color: green, bold: true});
    text(record.farmerId, 27, 46, 50, {size: 4, bold: true});
    if (qr) {
      box(65.1, 17.4, 16.4, 17, white, 1);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(qr, 65.4, 17.8, 15.8, 15.8);
      text('Record QR', 66.9, 37.2, 14, {size: 2.25, color: muted});
    }
  } else if (side.name === 'standard') {
    frame('Farmer Registry Details', 'Standard back');
    pair('ENROLLMENT NUMBER', record.enrollment, 4.6, 17.2, 75);
    box(4.6, 23.1, 76.4, .23, line);
    pair('VILLAGE / ADDRESS', record.address, 4.6, 28.4, record.addressBn ? 46 : 76);
    if (record.addressBn) text(record.addressBn, 53, 32.7, 28, {size: 3.2, color: green, bengali: true});
    const place = [record.block, record.district, record.state].filter(Boolean).join(', ');
    if (place) text(place, 4.6, 37, 76);
    if (record.category) {
      text('FARMER TYPE', 4.6, 43.7, 22, {size: 2.4, color: muted, bold: true});
      text(record.category, 27, 43.7, 53, {bold: true});
    }
  } else {
    const pages = Math.max(1, Math.ceil(record.plots.length / 4));
    frame('Farmer Land Holdings', 'Land details back  /  ' + (side.index + 1) + ' of ' + pages);
    pair('ENROLLMENT NUMBER', record.enrollment, 4.6, 16.9, 46);
    const total = record.total || (record.plots.length && record.plots.every(row => row.area)
      ? record.plots.reduce((sum, row) => sum + Number(row.area), 0).toFixed(8).replace(/0+$/, '').replace(/\.$/, '') : '');
    pair('TOTAL ASSIGNED AREA', total && total + ' ha', 55, 16.9, 25);
    const place = [record.address, record.block, record.district].filter(Boolean).join(', ');
    if (place) text(place, 4.6, 25, 76, {size: 2.55, color: muted});
    box(4.6, 27, 76.4, 4.6, mint, .7);
    text('PLOT / DAG NO.', 6.4, 30.15, 42, {size: 2.35, color: green, bold: true});
    text('ASSIGNED AREA (ha)', 79, 30.15, 32, {size: 2.35, color: green, bold: true, right: true});
    const plots = record.plots.slice(side.index * 4, (side.index + 1) * 4);
    if (!plots.length) text('No plot rows entered', 6.4, 36.8, 68, {size: 2.65, color: muted});
    plots.forEach((row, i) => {
      const baseline = 35.2 + i * 3.75;
      text(row.plot, 6.4, baseline, 40, {size: 2.7, bold: true});
      text(row.area, 79, baseline, 36, {size: 2.7, right: true});
      box(4.6, baseline + 1.25, 76.4, .16, line);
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
  const [photo, code] = await Promise.all([
    loadImage(clean.photo),
    qr && (clean.farmerId || clean.enrollment)
      ? QRCode.toDataURL('Farmer record reference\nFarmer ID: ' + clean.farmerId + '\nEnrollment: ' + clean.enrollment,
        {width: 300, margin: 3}).then(loadImage) : null
  ]);
  const sides = sidesFor(format, back, clean.plots);
  const cards = sides.map(side => paint(side, clean, format === 'preview' ? 180 : 300, photo, code));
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
