import { cpSync, existsSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = (p) => join(root, 'node_modules', p);
const ocrDir = join(root, 'public', 'ocr');
const coreDir = join(ocrDir, 'core');
const langDir = join(ocrDir, 'lang');
mkdirSync(coreDir, { recursive: true });
mkdirSync(langDir, { recursive: true });

const worker = from('tesseract.js/dist/worker.min.js');
if (!existsSync(worker)) {
  console.error('未找到 tesseract.js。请先执行 npm install。');
  process.exit(1);
}
copyFileSync(worker, join(ocrDir, 'worker.min.js'));

// Only LSTM builds are required (oem = 1). Copy both SIMD and relaxed-SIMD variants;
// the worker picks the best one supported by the phone browser.
for (const name of readdirSync(from('tesseract.js-core'))) {
  if (/^tesseract-core-(relaxedsimd-lstm|simd-lstm|lstm)\.wasm\.js$/.test(name)) {
    copyFileSync(join(from('tesseract.js-core'), name), join(coreDir, name));
  }
}

const langCandidates = [
  '4.0.0_best_int/eng.traineddata.gz',
  '4.0.0/eng.traineddata.gz',
];
const langSrc = langCandidates.map((p) => from('@tesseract.js-data/eng/' + p)).find(existsSync);
if (!langSrc) {
  console.error('未找到 eng.traineddata.gz。请先执行 npm install。');
  process.exit(1);
}
copyFileSync(langSrc, join(langDir, 'eng.traineddata.gz'));

if (existsSync(from('tesseract.js-core/LICENSE'))) {
  copyFileSync(from('tesseract.js-core/LICENSE'), join(coreDir, 'LICENSE'));
}
console.log('OCR 资源已就绪：public/ocr (' + langSrc.replace(root + '/', '') + ')');
