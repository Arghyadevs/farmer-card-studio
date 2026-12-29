import { build } from 'esbuild';
import { copyFile, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';

await mkdir('dist/ocr', {recursive: true});
await cp('static/fonts', 'dist/fonts', {recursive: true});
await cp('static/brand', 'dist/brand', {recursive: true});
for (const page of ['styles.css', 'disclaimer.html', 'terms.html']) {
  await copyFile('static/' + page, 'dist/' + page);
}
const template = await readFile('static/index.html', 'utf8');
await writeFile('dist/index.html', template
  .replace('<script src="/studio.js" defer></script>', '<script src="/studio.js" type="module"></script>')
  .replace('Local workspace', 'In-browser processing')
  .replace('Files are processed on this computer.', 'Files are processed in your browser.'));
await copyFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'dist/pdf.worker.min.mjs');
await copyFile('node_modules/tesseract.js/dist/worker.min.js', 'dist/ocr/worker.min.js');
for (const file of await readdir('node_modules/tesseract.js-core')) {
  if (/^tesseract-core.*lstm.*\.(?:js|wasm)$/.test(file)) {
    await copyFile('node_modules/tesseract.js-core/' + file, 'dist/ocr/' + file);
  }
}
for (const language of ['eng', 'ben']) {
  await copyFile(
    'node_modules/@tesseract.js-data/' + language + '/4.0.0_best_int/' + language + '.traineddata.gz',
    'dist/ocr/' + language + '.traineddata.gz'
  );
}
await build({
  entryPoints: ['web/studio.js'], bundle: true, format: 'esm', minify: true,
  outfile: 'dist/studio.js', target: 'es2022'
});
