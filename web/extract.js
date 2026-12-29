import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import { createWorker, PSM } from 'tesseract.js';

GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
const area = /^\d+(?:\.\d+)?,?$/;
const patterns = {
  name: /Farmer\s+Name\s+as\s+per\s+Aadhaar\s+in\s+English\s*[:\s]+([A-Z][A-Z .'-]+)/i,
  farmerId: /\bFarmer\s+ID\s*[:\s]+([0-9][0-9 \t]{7,18})/i,
  dob: /Date\s+of\s+Birth\s*[:\s]+(\d{1,2}[/.-]\d{1,2}[/.-]\d{4})/i,
  gender: /\bGender\s*[:\s]+(Female|Male|Other|Transgender)/i,
  identifier: /Identifier\s+Name\s+in\s+English\s*[:\s]+([A-Z][A-Z .'-]+)/i,
  enrollment: /Farmer\s+enrol+l?ment\s+(?:number|no\.?)\s*[:\s]+(?:Farmer Photograph\s+)?(\d[\d_ -]{6,})/i,
  address: /Address\s+in\s+English\s*[:\s]+([^\n]+)/i,
  category: /Farmer\s+type\s*[:\s]+([^\n]+)/i,
  total: /Total\s+Land\s+Area\s+Owned\s*\(Hectare\)\s*[:\s]+(\d+(?:\.\d+)?)/i
};
const keys = [...Object.keys(patterns), 'nameBn', 'addressBn', 'district', 'block', 'state', 'photo'];
const clean = (text) => (text || '').trim().replace(/\s+/g, ' ');
const place = (text) => clean(text).toLowerCase().replace(/(^|\s)\p{L}/gu, char => char.toUpperCase());

function parseText(text, record) {
  for (const [key, pattern] of Object.entries(patterns)) {
    const value = text.match(pattern)?.[1];
    if (value) record[key] = clean(value);
  }
  record.enrollment = record.enrollment.replace(/ /g, '');
  record.farmerId = record.farmerId.replace(/ /g, '');
  record.name = record.name.split(/ Farmer/i)[0];
  record.identifier = record.identifier.split(/ Identifier/i)[0];
  record.address = record.address.split(/ Address/i)[0];
  record.category = record.category.split(/ Occupations/i)[0];
}

function words(tsv, canvas) {
  return (tsv || '').split('\n').flatMap(line => {
    const parts = line.split('\t');
    if (parts[0] !== '5' || !parts[11]?.trim()) return [];
    const [x, y, w, h] = parts.slice(6, 10).map(Number);
    return [{x: (x + w / 2) * 1400 / canvas.width, y: (y + h / 2) * 990 / canvas.height, value: parts[11].trim()}];
  });
}

function crop(canvas, [x, y, w, h]) {
  const scaleX = canvas.width / 1400;
  const scaleY = canvas.height / 990;
  const cropped = document.createElement('canvas');
  cropped.width = Math.ceil(w * scaleX);
  cropped.height = Math.ceil(h * scaleY);
  cropped.getContext('2d').drawImage(
    canvas, x * scaleX, y * scaleY, w * scaleX, h * scaleY, 0, 0, cropped.width, cropped.height
  );
  return cropped;
}

function commonLayout(points) {
  const near = (key, left, top, right, bottom) => points.some(({x, y, value}) =>
    value.toLowerCase() === key && x > left && x < right && y > top && y < bottom);
  return near('photograph', 1110, 100, 1230, 135)
    && near('enrollment', 210, 100, 325, 135)
    && near('ownership', 620, 540, 760, 572);
}

function parsePlots(points, record) {
  const plots = points.filter(({x, y, value}) => x > 505 && x < 552 && y > 632 && y < 740 && /^\d+(?:\/\d+)?$/.test(value));
  for (const {y, value} of plots) {
    const read = (left, right, below = 11) => points
      .filter(p => p.x > left && p.x < right && p.y > y - 10 && p.y < y + below)
      .sort((a, b) => Math.round(a.y / 8) - Math.round(b.y / 8) || a.x - b.x)
      .map(p => p.value).join(' ');
    const assigned = read(1077, 1142);
    if (!area.test(assigned)) continue;
    const subdivision = read(555, 603);
    record.plots.push({plot: value + (/^\d+$/.test(subdivision) ? '/' + subdivision : ''),
      area: assigned.replace(/,$/, '')});
    record.district ||= place(read(274, 352, 31));
    record.block ||= place(read(357, 428));
    record.state ||= place(read(187, 269, 31));
  }
}

const options = {
  workerPath: '/ocr/worker.min.js',
  corePath: '/ocr',
  langPath: '/ocr',
};
let englishWorker;
function english() {
  englishWorker ??= createWorker('eng', 1, options).catch(error => {
    englishWorker = undefined;
    throw error;
  });
  return englishWorker;
}

async function bengali(canvas, record) {
  const worker = await createWorker('ben', 1, options);
  try {
    await worker.setParameters({tessedit_pageseg_mode: PSM.SINGLE_LINE});
    for (const [key, box] of Object.entries({nameBn: [997, 261, 213, 22], addressBn: [833, 462, 377, 22]})) {
      const source = crop(canvas, box);
      const padded = document.createElement('canvas');
      padded.width = source.width * 2 + 36;
      padded.height = source.height * 2 + 36;
      const ctx = padded.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, padded.width, padded.height);
      ctx.drawImage(source, 18, 18, source.width * 2, source.height * 2);
      const {data} = await worker.recognize(padded);
      const value = clean(data.text.replace(/[^\u0980-\u09ff\u200c\u200d -]/g, ''));
      if (/[\u0980-\u09ff]/.test(value)) {
        if (key === 'nameBn' && / /.test(record.name) && !/ /.test(value)) continue;
        record[key] = value;
      }
    }
  } finally {
    await worker.terminate();
  }
}

async function readFile(file) {
  const record = Object.fromEntries(keys.map(key => [key, '']));
  record.plots = [];
  const warnings = [];
  const task = getDocument({data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false,
    useSystemFonts: true, disableFontFace: false, enableXfa: false, maxImageSize: 24_000_000});
  try {
    const documentPdf = await task.promise;
    const page = await documentPdf.getPage(1);
    const textLayer = await page.getTextContent();
    const native = textLayer.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('');
    parseText(native, record);
    const viewport = page.getViewport({scale: Math.min(3, 2650 / Math.max(...page.getViewport({scale: 1}).viewBox.slice(2)))});
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({canvas, viewport}).promise;
    try {
      const worker = await english();
      await worker.setParameters({tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '96'});
      const {data} = await worker.recognize(canvas, {}, {text: true, tsv: true});
      const points = words(data.tsv, canvas);
      const template = commonLayout(points);
      if (template || native.trim().length < 50) parseText(data.text, record);
      if (template) {
        record.photo = crop(canvas, [1146, 135, 69, 87]).toDataURL('image/png');
        parsePlots(points, record);
        const expected = Number(data.text.match(/Number of Lands Owned\s+([0-9]+)/i)?.[1]);
        if (expected > record.plots.length) warnings.push('Some plot rows may be missing. Compare the land table with the PDF.');
        try {
          await bengali(canvas, record);
          if (!record.nameBn) warnings.push('The Bengali name needs manual entry for this scan.');
        }
        catch { warnings.push('Bengali OCR was unavailable. You can enter Bengali fields manually.'); }
      }
    } catch {
      warnings.push('Scan recognition was unavailable. Review the form and fill in the missing details.');
    }
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('Choose an unlocked PDF.');
    throw new Error('This PDF could not be opened. Try another copy of the registration form.');
  } finally {
    await task.destroy();
  }
  if (!record.name || !record.farmerId) warnings.push('Check the name and Farmer ID against the source form.');
  if (!record.photo) warnings.push('No portrait was isolated. You can add one in the editor.');
  if (!record.plots.length) warnings.push('No plot rows were read. You can add them in the Plot details section.');
  return {record, warnings};
}

let importQueue = Promise.resolve();
export function extract(file) {
  const next = importQueue.then(() => readFile(file));
  importQueue = next.catch(() => {});
  return next;
}
