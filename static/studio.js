'use strict';

const $ = (selector) => document.querySelector(selector);
const fields = {
  name: 'Farmer name', nameBn: 'Bengali name', farmerId: 'Farmer ID',
  dob: 'Date of birth', gender: 'Gender', identifier: 'Identifier',
  enrollment: 'Enrollment number', address: 'Village / address',
  addressBn: 'Bengali address', block: 'Block', district: 'District',
  state: 'State', category: 'Farmer type', total: 'Total assigned area (ha)'
};
const blankRecord = () => ({...Object.fromEntries(Object.keys(fields).map(key => [key, ''])), photo: '', plots: []});
const example = {
  ...blankRecord(), name: 'Example Farmer', nameBn: 'নমুনা কৃষক', farmerId: '00000000000',
  dob: '01/01/1980', gender: 'Male', identifier: 'Example Identifier',
  enrollment: '00_000_0000_000000_000000', address: 'Example Village',
  block: 'Example Block', district: 'Example District', state: 'West Bengal',
  category: 'Owner', total: '0.050000', plots: [{plot: '101', area: '0.050000'}]
};
const sideLabels = {front: 'Front', standard: 'Standard back', land: 'Land details back'};
let state = {records: [], selected: null, side: 'front', counter: 0, exporting: false};
let previews = {};
let previewVersion = 0;
let pendingPreview;
let previewController;
const inputs = {};

function element(tag, text, classes) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (classes) node.className = classes;
  return node;
}

function selected() {
  return state.records.find(item => item.id === state.selected);
}

function ready(item = selected()) {
  return item && item.status === 'ready';
}

async function request(path, options) {
  const browser = globalThis.farmerBrowserStudio;
  if (browser) {
    if (path === '/api/status') return Response.json({ocr: true});
    if (path === '/api/extract') return Response.json(await browser.extract(options.body));
    return browser.render(JSON.parse(options.body));
  }
  const response = await fetch(path, options);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'The local studio could not complete the request.');
  }
  return response;
}

function status(message, isError = false) {
  const node = $('#export-status');
  node.textContent = message;
  node.classList.toggle('ocr-warning', isError);
}

function exportButtons() {
  const item = selected();
  const canExport = ready(item) && item.record.name.trim() && item.record.farmerId.trim();
  document.querySelectorAll('[data-format], #png').forEach(button => {
    button.disabled = !canExport || state.exporting;
  });
  $('#png').textContent = state.side === 'land' && (item?.record?.plots.length || 0) > 4
    ? 'Land PNGs' : 'Side PNG';
}

function updateQueue() {
  const queue = $('#records');
  queue.replaceChildren();
  $('#record-count').textContent = String(state.records.length);
  $('#queue-empty').hidden = state.records.length > 0;
  for (const item of state.records) {
    const row = element('li', undefined, 'queue-item');
    const button = element('button', undefined, 'record');
    button.type = 'button';
    button.setAttribute('aria-current', String(state.selected === item.id));
    const name = item.record?.name || item.filename;
    const sub = item.status === 'scanning' ? 'Reading PDF…'
      : item.status === 'error' ? 'Could not read PDF' : item.record.farmerId || 'Review details';
    button.append(element('strong', name), element('small', sub));
    button.onclick = () => choose(item.id);
    const remove = element('button', '×', 'remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove ' + name);
    remove.onclick = () => {
      state.records = state.records.filter(record => record.id !== item.id);
      if (state.selected === item.id) choose(state.records[0]?.id ?? null);
      else updateQueue();
    };
    row.append(button, remove);
    queue.append(row);
  }
}

function paintSide() {
  const image = $('#card');
  image.alt = sideLabels[state.side] + (ready() ? ' of the selected card' : ' of the example card');
  if (previews[state.side]) image.src = previews[state.side];
  else image.removeAttribute('src');
  document.querySelectorAll('[data-side]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.side === state.side));
  });
  exportButtons();
}

function queuePreview(immediate = false) {
  const version = ++previewVersion;
  clearTimeout(pendingPreview);
  previewController?.abort();
  pendingPreview = setTimeout(async () => {
    const controller = new AbortController();
    previewController = controller;
    const item = selected();
    const payload = ready(item) ? {record: item.record, qr: item.qr} : {record: example};
    try {
      const reply = await request('/api/render', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload), signal: controller.signal
      });
      const images = await reply.json();
      if (version !== previewVersion) return;
      $('#preview-error').hidden = true;
      previews = images;
      paintSide();
    } catch (error) {
      if (version !== previewVersion || error.name === 'AbortError') return;
      previews = {};
      paintSide();
      $('#preview-error').textContent = error.message;
      $('#preview-error').hidden = false;
    }
  }, immediate ? 0 : 230);
}

function afterEdit() {
  exportButtons();
  queuePreview();
}

function updatePortrait(item) {
  const portrait = $('#portrait');
  if (item.record.photo) {
    const img = element('img');
    img.src = item.record.photo;
    img.alt = 'Selected farmer portrait';
    portrait.replaceChildren(img);
  } else portrait.replaceChildren(element('span', 'Photo'));
  $('#remove-photo').disabled = !item.record.photo;
}

function updatePlots(item) {
  const target = $('#plots');
  target.replaceChildren();
  $('#plot-count').textContent = '(' + item.record.plots.length + ')';
  $('#add-plot').disabled = item.record.plots.length >= 60;
  item.record.plots.forEach((row, index) => {
    const rowElement = element('div', undefined, 'plots-row');
    for (const [key, title] of [['plot', 'Plot / Dag no.'], ['area', 'Assigned area (ha)']]) {
      const label = element('label', title);
      const input = element('input');
      input.value = row[key];
      input.maxLength = 24;
      if (key === 'area') input.inputMode = 'decimal';
      input.oninput = () => {
        row[key] = input.value;
        afterEdit();
      };
      label.append(input);
      rowElement.append(label);
    }
    const button = element('button', '×', 'remove');
    button.type = 'button';
    button.setAttribute('aria-label', 'Remove plot row ' + (index + 1));
    button.onclick = () => {
      item.record.plots.splice(index, 1);
      updatePlots(item);
      afterEdit();
    };
    rowElement.append(button);
    target.append(rowElement);
  });
}

function choose(id, resetStatus = true) {
  state.selected = id;
  const item = selected();
  $('#preview-mode').textContent = ready(item) ? 'Personal copy' : 'Example';
  $('#editor').hidden = !ready(item);
  if (resetStatus) status(item?.error || '', Boolean(item?.error));
  if (ready(item)) {
    for (const key of Object.keys(fields)) inputs[key].value = item.record[key];
    $('#qr').checked = item.qr;
    $('#photo').value = '';
    $('#warnings').replaceChildren(...item.warnings.map(warning => element('li', warning)));
    $('#warnings').hidden = item.warnings.length === 0;
    updatePortrait(item);
    updatePlots(item);
  }
  previews = {};
  $('#preview-error').hidden = true;
  updateQueue();
  paintSide();
  queuePreview(true);
}

async function upload(fileList) {
  const files = [...fileList];
  const added = [];
  for (const file of files) {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      status('Choose PDF registration forms.', true);
      continue;
    }
    if (!file.size || file.size > 20 * 1024 * 1024) {
      status(file.name + ' must be a nonempty PDF under 20 MB.', true);
      continue;
    }
    const item = {id: ++state.counter, filename: file.name, status: 'scanning', qr: false};
    state.records.push(item);
    added.push([item, file]);
  }
  if (!added.length) return;
  choose(added[0][0].id);
  for (const [item, file] of added) {
    if (!state.records.includes(item)) continue;
    try {
      const response = await request('/api/extract', {
        method: 'POST', headers: {'Content-Type': 'application/pdf'}, body: file
      });
      const result = await response.json();
      item.record = result.record;
      item.warnings = result.warnings;
      item.status = 'ready';
    } catch (error) {
      item.error = error.message;
      item.status = 'error';
    }
    if (state.selected === item.id) choose(item.id);
    else updateQueue();
  }
}

async function download(format) {
  const item = selected();
  if (!ready(item) || state.exporting) return;
  state.exporting = true;
  exportButtons();
  status('Preparing export…');
  try {
    const response = await request('/api/render', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({format, back: $('#back').value, record: item.record, qr: item.qr})
    });
    const blob = await response.blob();
    const link = element('a');
    const suffix = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') || '')?.[1] || 'farmer-card';
    const stem = item.record.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    link.href = URL.createObjectURL(blob);
    link.download = (stem ? stem + '-' : '') + suffix;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    status(format === 'a4' || format === 'pdf' ? 'Print at 100% actual size.' : 'Export ready · 300 DPI');
  } catch (error) {
    status(error.message, true);
  } finally {
    state.exporting = false;
    exportButtons();
  }
}

for (const [key, title] of Object.entries(fields)) {
  const label = element('label', title, 'field');
  const input = element('input');
  input.name = key;
  input.maxLength = 140;
  input.autocomplete = 'off';
  if (key === 'total' || key === 'farmerId') input.inputMode = key === 'total' ? 'decimal' : 'numeric';
  input.oninput = () => {
    const item = selected();
    if (!ready(item)) return;
    item.record[key] = input.value;
    if (key === 'name' || key === 'farmerId') updateQueue();
    afterEdit();
  };
  inputs[key] = input;
  label.append(input);
  $('#fields').append(label);
}

$('#files').onchange = (event) => {
  upload(event.target.files);
  event.target.value = '';
};
const drop = $('#drop');
drop.ondragover = (event) => {
  event.preventDefault();
  drop.classList.add('drag');
};
drop.ondragleave = () => drop.classList.remove('drag');
drop.ondrop = (event) => {
  event.preventDefault();
  drop.classList.remove('drag');
  upload(event.dataTransfer.files);
};

$('#manual').onclick = () => {
  const item = {id: ++state.counter, filename: 'Manual record', record: blankRecord(),
    status: 'ready', warnings: [], qr: false};
  state.records.push(item);
  choose(item.id);
  inputs.name.focus();
};
$('#qr').onchange = (event) => {
  const item = selected();
  if (!ready(item)) return;
  item.qr = event.target.checked;
  afterEdit();
};
$('#photo').onchange = (event) => {
  const item = selected();
  const file = event.target.files[0];
  if (!file || !ready(item)) return;
  if (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    status('Choose a PNG, JPEG or WebP photo under 5 MB.', true);
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => status('Could not open the selected photo.', true);
  reader.onload = () => {
    item.record.photo = reader.result;
    if (selected() === item) {
      updatePortrait(item);
      afterEdit();
    }
  };
  reader.readAsDataURL(file);
};
$('#remove-photo').onclick = () => {
  const item = selected();
  if (!ready(item)) return;
  item.record.photo = '';
  $('#photo').value = '';
  updatePortrait(item);
  afterEdit();
};
$('#add-plot').onclick = () => {
  const item = selected();
  if (!ready(item) || item.record.plots.length >= 60) return;
  item.record.plots.push({plot: '', area: ''});
  updatePlots(item);
  $('#plots .plots-row:last-child input').focus();
  afterEdit();
};
document.querySelectorAll('[data-side]').forEach(button => {
  button.onclick = () => {
    state.side = button.dataset.side;
    paintSide();
  };
});
document.querySelectorAll('[data-format]').forEach(button => {
  button.onclick = () => download(button.dataset.format);
});
$('#png').onclick = () => download('png-' + state.side);

request('/api/status').then(response => response.json()).then(info => {
  $('#ocr-warning').hidden = info.ocr;
}).catch(error => status(error.message, true));
choose(null, false);
