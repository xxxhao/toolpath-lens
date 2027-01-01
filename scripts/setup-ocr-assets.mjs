import { cpSync, existsSync, mkdirSync, copyFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 准备离线 OCR 资源：
 *  1. Tesseract.js 英文模型：worker / WASM core / eng.traineddata.gz；
 *  2. 屏幕文字增强引擎：PP-OCRv5 English + PP-OCRv6 tiny 模型与 WASM-only onnxruntime-web。
 * 模型文件体积较大，不提交到 Git；首次构建时下载到 .cache/ocr-ppu/ 并复制到 public/ocr/ppu/。
 */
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

// ---------- PP-OCR (PaddleOCR) 屏幕文字增强引擎资源 ----------
const ppuDir = join(ocrDir, 'ppu');
const ortDir = join(ppuDir, 'ort');
mkdirSync(ortDir, { recursive: true });

const ortCandidates = [
  ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.mjs'],
  ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.wasm'],
];
for (const [srcName, dstName] of ortCandidates) {
  const src = from('onnxruntime-web/dist/' + srcName);
  if (!existsSync(src)) {
    console.error('未找到 onnxruntime-web。请先执行 npm install。');
    process.exit(1);
  }
  copyFileSync(src, join(ortDir, dstName));
}
for (const license of ['LICENSE']) {
  if (existsSync(from('ppu-paddle-ocr/' + license))) copyFileSync(from('ppu-paddle-ocr/' + license), join(ppuDir, 'LICENSE-ppu-paddle-ocr.txt'));
  if (existsSync(from('onnxruntime-web/' + license))) copyFileSync(from('onnxruntime-web/' + license), join(ppuDir, 'LICENSE-onnxruntime-web.txt'));
}

const MODEL_BASE_GH = 'https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main';
const MODEL_BASE_HF = 'https://hf-mirror.com/snowfluke/ppu-paddle-ocr-models/resolve/main';
const PPU_MODELS = [
  { name: 'v6-tiny/PP-OCRv6_tiny_det.ort', size: 1882568, urls: [
    MODEL_BASE_HF + '/detection/ort/PP-OCRv6_tiny_det.ort',
    MODEL_BASE_GH + '/detection/ort/PP-OCRv6_tiny_det.ort',
  ] },
  { name: 'v6-tiny/PP-OCRv6_tiny_rec.ort', size: 4530048, urls: [
    MODEL_BASE_HF + '/recognition/ort/PP-OCRv6_tiny_rec.ort',
    MODEL_BASE_GH + '/recognition/ort/PP-OCRv6_tiny_rec.ort',
  ] },
  { name: 'v6-tiny/ppocrv6_tiny_dict.txt', size: 27157, urls: [
    MODEL_BASE_HF + '/recognition/ppocrv6_tiny_dict.txt',
    MODEL_BASE_GH + '/recognition/ppocrv6_tiny_dict.txt',
  ] },
  { name: 'v5-en/PP-OCRv5_mobile_det_infer.ort', size: 4896928, urls: [
    MODEL_BASE_HF + '/detection/PP-OCRv5_mobile_det_infer.ort',
    MODEL_BASE_GH + '/detection/PP-OCRv5_mobile_det_infer.ort',
  ] },
  { name: 'v5-en/en_PP-OCRv5_mobile_rec_infer.ort', size: 7962368, urls: [
    MODEL_BASE_HF + '/recognition/multi/en/v5/en_PP-OCRv5_mobile_rec_infer.ort',
    MODEL_BASE_GH + '/recognition/multi/en/v5/en_PP-OCRv5_mobile_rec_infer.ort',
  ] },
  { name: 'v5-en/ppocrv5_en_dict.txt', size: 1417, urls: [
    MODEL_BASE_HF + '/recognition/multi/en/v5/ppocrv5_en_dict.txt',
    MODEL_BASE_GH + '/recognition/multi/en/v5/ppocrv5_en_dict.txt',
  ] },
];
const cacheRoot = join(root, '.cache', 'ocr-ppu');

async function fetchToFile(url, dest) {
  const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length === 0) throw new Error('empty response');
  writeFileSync(dest, buffer);
  return buffer.length;
}

function isExpectedSize(path, size) {
  return existsSync(path) && statSync(path).size === size;
}

for (const model of PPU_MODELS) {
  const cached = join(cacheRoot, model.name);
  if (!isExpectedSize(cached, model.size)) {
    mkdirSync(dirname(cached), { recursive: true });
    const part = cached + '.part';
    let lastError = '';
    for (const url of model.urls) {
      try {
        const length = await fetchToFile(url, part);
        if (length !== model.size) throw new Error('unexpected size ' + length + ' (expected ' + model.size + ')');
        renameSync(part, cached);
        lastError = '';
        break;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        rmSync(part, { force: true });
      }
    }
    if (lastError) {
      console.error('无法下载 PP-OCR 模型 ' + model.name + '：' + lastError + '。可手动将文件放入 .cache/ocr-ppu/' + model.name);
      process.exit(1);
    }
  }
  const dest = join(ppuDir, model.name);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(cached, dest);
}

console.log('OCR 资源已就绪：public/ocr（Tesseract + PP-OCR v5 English / v6 tiny）');
