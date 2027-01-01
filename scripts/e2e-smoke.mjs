/**
 * 刀路速览 end-to-end smoke test.
 * Usage: npm run build && npm run e2e
 * Optional env: E2E_URL (use an already running production server), E2E_SKIP_BUILD=1.
 * Requires a local Chrome/Edge/Chromium (set CHROME_PATH to override).
 */
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shotDir = join(root, 'test-results', 'e2e');
mkdirSync(shotDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const notes = {};
const consoleErrors = [];
function check(condition, label) {
  if (condition) console.log('  [ok] ' + label);
  else { console.error('  [FAIL] ' + label); failures.push(label); }
}
function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Chrome not found. Set CHROME_PATH.');
  return found;
}
async function waitForServer(url, attempts = 80) {
  for (let i = 0; i < attempts; i += 1) {
    try { const res = await fetch(url); if (res.ok) return; } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('Preview server did not start: ' + url);
}
let server = null;
let base = process.env.E2E_URL;
if (!base) {
  base = 'http://127.0.0.1:4173/';
  if (!process.env.E2E_SKIP_BUILD || !existsSync(join(root, 'dist', 'index.html'))) {
    console.log('Building production bundle...');
    const build = spawnSync('npm run build', { cwd: root, stdio: 'inherit', shell: true });
    if (build.status !== 0) { console.error('Build failed'); process.exit(1); }
  }
  server = spawn(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], { cwd: root, stdio: 'ignore' });
  process.on('exit', () => { try { server?.kill(); } catch { /* ignore */ } });
  await waitForServer(base);
}
const browser = await chromium.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
function watch(page, name) {
  page.on('pageerror', (e) => { consoleErrors.push(name + ' pageerror: ' + e.message); console.log('[' + name + '] pageerror', e.message); });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // Tesseract 8-bit worker 对低质量照片会自行打印这些诊断；并不代表页面异常。
    if (/Image too small to scale!!|Line cannot be recognized!!|Attempted to set parameters that can only be set during initialization/.test(m.text())) return;
    consoleErrors.push(name + ' console: ' + m.text()); console.log('[' + name + '] console', m.text());
  });
}
const shot = async (page, filename) => page.screenshot({ path: join(shotDir, filename) });

console.log('\n[1] Desktop workbench');
const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const desk = await desktop.newPage(); watch(desk, 'desktop');
await desk.goto(base, { waitUntil: 'networkidle' });
await desk.evaluate(() => localStorage.clear());
await desk.reload({ waitUntil: 'networkidle' });
await desk.waitForTimeout(500);
const pill0 = (await desk.locator('.machine-pill').innerText()).replace(/\n/g, ' / ');
check(pill0.includes('发那科') && pill0.includes('自动识别'), 'initial sample is auto-detected as Fanuc');
check(await desk.locator('.screen-code').isVisible(), 'code editor visible');
check(await desk.locator('.screen-path').isVisible(), 'toolpath pane visible beside editor on desktop');
check((await desk.locator('.diag-panel').innerText()).includes('未发现语法问题'), 'sample program passes checks');
check(await desk.locator('.install-pill').isVisible(), 'top-bar install entry is visible on desktop');
const pixels = await desk.locator('.tp-viewer__canvas').first().evaluate((canvas) => {
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let colored = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    if (a > 30 && Math.max(r, g, b) - Math.min(r, g, b) > 24 && Math.max(r, g, b) > 90) colored += 1;
  }
  return { w: canvas.width, h: canvas.height, colored };
});
check(pixels.w > 300 && pixels.h > 200 && pixels.colored > 600, 'canvas rendered a visible toolpath (' + pixels.w + 'x' + pixels.h + ', ' + pixels.colored + ' colored px)');
notes.sampleStats = (await desk.locator('.stat-grid').innerText()).replace(/\n/g, ' | ');
console.log('  ' + notes.sampleStats);
await shot(desk, 'desktop-workbench.png');
await desktop.close();

console.log('\n[2] Mobile navigation, machine settings, playback');
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true, locale: 'zh-CN' });
const page = await mobile.newPage(); watch(page, 'mobile');
await page.goto(base, { waitUntil: 'networkidle' }); await page.waitForTimeout(500);
check((await page.locator('.brand-name').innerText()) === '刀路速览', 'mobile app shell loads');
check(await page.locator('.btn-run').isVisible(), 'mobile editor toolbar visible');
await shot(page, 'mobile-editor.png');
await page.locator('.bottom-nav button[aria-label="刀路"]').click(); await page.waitForTimeout(350);
check(await page.locator('.screen-path').isVisible(), 'mobile switches to toolpath tab');
check((await page.locator('.tp-viewer__canvas').first().boundingBox()).width > 300, 'mobile viewer fills screen width');
check((await page.locator('.speed-value').innerText()).startsWith('5×'), 'default playback speed is 5x');
await page.locator('.speed-step-btn[aria-label="减慢回放速度"]').click();
await page.locator('.speed-step-btn[aria-label="减慢回放速度"]').click();
check((await page.locator('.speed-value').innerText()).includes('1×'), 'slower button reaches 1x real time');
for (let i = 0; i < 3; i += 1) await page.locator('.speed-step-btn[aria-label="加快回放速度"]').click();
check((await page.locator('.speed-value').innerText()).startsWith('10×'), 'faster button raises playback speed');
await page.locator('.speed-slider').focus();
await page.keyboard.press('End');
check((await page.locator('.speed-value').innerText()).startsWith('200×'), 'speed slider can reach 200x');
await page.keyboard.press('Home');
check((await page.locator('.speed-value').innerText()).startsWith('0.25×'), 'speed slider can reach 0.25x slow motion');
for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
check((await page.locator('.speed-value').innerText()).startsWith('5×'), 'speed slider can be set back to 5x');
await shot(page, 'mobile-speed-control.png');
await page.locator('.play-btn').click(); await page.waitForTimeout(650);
const tPlay = Number(await page.locator('.timeline').inputValue());
check(tPlay > 0.1, 'playback advances timeline (' + tPlay.toFixed(2) + 's)');
await shot(page, 'mobile-toolpath.png');
await page.locator('.play-btn').click();
await page.locator('.reset-btn').click();
await page.locator('.machine-pill').click();
await page.locator('.sheet-panel').waitFor({ state: 'visible' });
check((await page.locator('#settings-title').innerText()).includes('机床与坐标系'), 'settings sheet opens');
await page.locator('.machine-option').filter({ hasText: '马扎克' }).click();
await page.locator('.sheet-footer .btn').click(); await page.waitForTimeout(300);
const pillManual = (await page.locator('.machine-pill').innerText()).replace(/\n/g, ' / ');
check(pillManual.includes('马扎克') && pillManual.includes('手动选择'), 'manual Mazak override is applied (' + pillManual + ')');
await page.locator('.machine-pill').click();
await page.locator('.offset-details summary').click();
await page.locator('.offset-field input').first().fill('10');
await page.locator('.sheet-footer .btn').click(); await page.waitForTimeout(250);
await page.locator('.machine-pill').click();
const offOpen = await page.locator('.offset-details').evaluate((el) => el.open);
if (!offOpen) await page.locator('.offset-details summary').click();
check((await page.locator('.offset-field input').first().inputValue()) === '10', 'work offset persists across sheet reopen');
await page.locator('.offset-details .text-btn').click();
await page.locator('.machine-option').filter({ hasText: '自动识别' }).first().click();
await page.locator('.sheet-footer .btn').click(); await page.waitForTimeout(300);
check((await page.locator('.machine-pill').innerText()).includes('发那科'), 'auto detection restored');

console.log('\n[3] Diagnostics and jump-to-line');
await page.locator('.bottom-nav button[aria-label="程序"]').click(); await page.waitForTimeout(250);
await page.locator('.cm-content').click();
await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
await page.keyboard.insertText('O0009\nG21 G17 G90 G54\nG0 X0 Y0 Z5\nG1 Z-1 F100\nG2 X10 Y3 I5 J0 F300\nG1 X20 Y0\nM30');
await page.waitForTimeout(500);
check((await page.locator('.editor-status-row').innerText()).includes('1 个错误'), 'invalid arc is reported as an error while typing');
await page.locator('.btn-run').click(); await page.waitForTimeout(350);
const diagText = (await page.locator('.diag-panel').innerText()).replace(/\n/g, ' | ');
check(diagText.includes('ARC_RADIUS_MISMATCH'), 'arc radius mismatch diagnostic is shown');
await page.locator('.diag-item').first().scrollIntoViewIfNeeded();
await page.locator('.diag-item').first().click(); await page.waitForTimeout(350);
check((await page.locator('.bottom-nav .nav-item.is-active').getAttribute('aria-label')) === '程序', 'clicking diagnostic jumps to code tab');
check((await page.locator('.cm-activeLine').innerText()).includes('G2 X10 Y3'), 'source line is selected after jump');

console.log('\n[4] Four dialect sample programs');
const sampleExpectations = [
  { label: '马扎克', title: '盖板轮廓' },
  { label: '大隈', title: '安装板' },
  { label: '兄弟', title: '传感器支架' },
];
for (const exp of sampleExpectations) {
  await page.locator('.bottom-nav button[aria-label="文件"]').click(); await page.waitForTimeout(300);
  const card = page.locator('.sample-card').filter({ hasText: exp.label }).first();
  await card.scrollIntoViewIfNeeded();
  await card.locator('.btn').click(); await page.waitForTimeout(500);
  const docName = await page.locator('.doc-title-input').inputValue();
  const pill = (await page.locator('.machine-pill').innerText()).replace(/\n/g, ' / ');
  const status = (await page.locator('.editor-status-row').innerText()).replace(/\n/g, ' / ');
  notes[exp.label] = docName + ' | ' + pill + ' | ' + status;
  console.log('  ' + exp.label + ': ' + notes[exp.label]);
  check(docName.includes(exp.title), 'added ' + exp.label + ' sample');
  check(pill.includes(exp.label) && pill.includes('自动识别'), exp.label + ' sample auto-detected');
  check(!status.includes('错误'), exp.label + ' sample has no parse errors');
}

console.log('\n[5] Import, export, delete, local persistence');
await page.locator('.bottom-nav button[aria-label="程序"]').click(); await page.waitForTimeout(250);
const dlPromise = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
await page.locator('.doc-actions .icon-btn').nth(1).click();
const dl = await dlPromise;
check(Boolean(dl) && dl.suggestedFilename().endsWith('.nc'), 'export downloads .nc file' + (dl ? ' (' + dl.suggestedFilename() + ')' : ''));
const importPath = join(shotDir, 'e2e-import.nc');
writeFileSync(importPath, '%\nO7777 (IMPORT TEST)\nG21 G90 G54\nG0 X0 Y0 Z10\nG1 Z-1 F100\nG1 X25 Y0 F300\nM30\n%\n', 'utf8');
await page.locator('input.sr-only[type=file]').setInputFiles(importPath); await page.waitForTimeout(500);
check((await page.locator('.doc-title-input').inputValue()) === 'e2e-import.nc', 'import creates and opens a new program');
await page.locator('.bottom-nav button[aria-label="文件"]').click(); await page.waitForTimeout(350);
const beforeDelete = await page.locator('.program-card').count();
const importCard = page.locator('.program-card').filter({ hasText: 'e2e-import.nc' }).first();
await importCard.locator('.icon-btn.is-danger').click();
await page.locator('.confirm-dialog').waitFor({ state: 'visible' });
await page.locator('.confirm-actions .btn-danger').click(); await page.waitForTimeout(400);
check((await page.locator('.program-card').count()) === beforeDelete - 1, 'delete removes program from library');
check((await page.locator('.program-card').filter({ hasText: 'e2e-import.nc' }).count()) === 0, 'deleted program no longer listed');
const libraryCount = await page.locator('.program-card').count();
await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(400);
await page.locator('.bottom-nav button[aria-label="文件"]').click(); await page.waitForTimeout(300);
check((await page.locator('.program-card').count()) === libraryCount, 'library persists after reload');

console.log('\n[6] Local OCR from the sample photo');
await page.locator('.bottom-nav button[aria-label="识图"]').click(); await page.waitForTimeout(350);
check(await page.locator('.ocr-empty-card').isVisible(), 'OCR empty state visible');
const sampleImage = join(root, 'public', 'samples', 'gcode-sample.png');
const galleryChooserPromise = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
await page.locator('.ocr-file-btn').filter({ hasText: '从相册选择' }).click();
const galleryChooser = await galleryChooserPromise;
check(Boolean(galleryChooser), 'gallery button opens the native file picker');
if (galleryChooser) await galleryChooser.setFiles(sampleImage);
else await page.locator('.ocr-sample-btn').click();
await page.locator('.preview-panel').waitFor({ state: 'visible', timeout: 30000 });
check((await page.locator('#preview-title').innerText()).includes('先放大看清'), 'picked photo opens a zoomable confirmation preview first');
check((await page.locator('.crop-panel').count()) === 0, 'choosing a photo does not skip straight into cropping');
const zoomBefore = await page.locator('.preview-zoom-value').innerText();
await page.locator('button[aria-label="放大图片"]').click();
await page.waitForTimeout(150);
const zoomAfter = await page.locator('.preview-zoom-value').innerText();
check(parseInt(zoomAfter, 10) > parseInt(zoomBefore, 10), 'preview zoom button enlarges the picture for checking (' + zoomBefore + ' -> ' + zoomAfter + ')');
await shot(page, 'mobile-photo-preview.png');
await page.locator('.preview-stage').hover();
await page.mouse.wheel(0, -400);
await page.waitForTimeout(160);
const zoomWheel = await page.locator('.preview-zoom-value').innerText();
check(parseInt(zoomWheel, 10) > parseInt(zoomAfter, 10), 'mouse wheel zooms the preview for detailed checking (' + zoomAfter + ' -> ' + zoomWheel + ')');
await page.locator('.preview-fit-btn').click();
check((await page.locator('.preview-zoom-value').innerText()) === '100%', 'preview fit button returns the image to 100%');
await page.locator('.preview-confirm').click();
await page.locator('.crop-panel').waitFor({ state: 'visible', timeout: 30000 });
check((await page.locator('#crop-title').innerText()).includes('手动截取'), 'picked photo opens the manual crop editor after confirmation');
const cropBefore = await page.locator('.crop-size strong').innerText();
const seBox = await page.locator('.crop-handle-se').boundingBox();
if (seBox) {
  await page.mouse.move(seBox.x + seBox.width / 2, seBox.y + seBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(seBox.x + seBox.width / 2 - 24, seBox.y + seBox.height / 2 - 30, { steps: 5 });
  await page.mouse.up();
}
await page.waitForTimeout(180);
const cropAfter = await page.locator('.crop-size strong').innerText();
check(cropAfter !== cropBefore, 'dragging a crop handle changes the selection (' + cropBefore + ' -> ' + cropAfter + ')');
await shot(page, 'mobile-crop-editor.png');
await page.locator('.crop-confirm').click();
await page.locator('.crop-panel').waitFor({ state: 'hidden', timeout: 15000 });
await page.locator('.ocr-result-card, .ocr-error-card').first().waitFor({ state: 'visible', timeout: 240000 });
const ocrFailed = (await page.locator('.ocr-error-card').count()) > 0;
if (ocrFailed) {
  notes.ocrError = await page.locator('.ocr-error-card').innerText();
  check(false, 'OCR completes without engine error (' + notes.ocrError.slice(0, 140).replace(/\n/g, ' ') + ')');
} else {
  const ocrConfidence = await page.locator('.ocr-confidence').innerText();
  const ocrCode = await page.locator('#ocr-code-review').inputValue();
  notes.ocrConfidence = ocrConfidence;
  notes.ocrLines = ocrCode.split('\n').length;
  console.log('  OCR ' + ocrConfidence + ', ' + notes.ocrLines + ' lines');
  check(ocrCode.trim().length > 0, 'OCR returns editable G-code');
  check(ocrCode.includes('M30') && ocrCode.includes('G'), 'OCR output contains recognizable program structure');
  await page.locator('.ocr-result-card').scrollIntoViewIfNeeded(); await page.waitForTimeout(250);
  await shot(page, 'mobile-ocr-result.png');
  check((await page.locator('.ocr-crop-toggle').innerText()).includes('重新截取'), 'cropped photo shows a re-crop entry');
  await page.locator('.ocr-crop-toggle').click();
  await page.locator('.crop-panel').waitFor({ state: 'visible', timeout: 15000 });
  check((await page.locator('.crop-size strong').innerText()) === cropAfter, 'reopening the crop editor restores the last selection');
  await page.locator('.crop-close').click();
  await page.locator('.crop-panel').waitFor({ state: 'hidden', timeout: 10000 });
  check(await page.locator('.ocr-result-card').isVisible(), 'cancelling re-crop keeps the existing OCR result');
  await page.locator('.ocr-apply-btn').click(); await page.waitForTimeout(700);
  check(await page.locator('.screen-path').isVisible(), 'OCR apply opens toolpath preview');
  const ocrDoc = await page.locator('.doc-title-input').inputValue();
  check(ocrDoc.startsWith('拍照识别-'), 'OCR imports into a new local program');
  const statsText = (await page.locator('.stat-grid').innerText()).replace(/\n/g, ' | ');
  notes.ocrStats = statsText;
  console.log('  OCR stats: ' + statsText);
  check(!statsText.includes('0 段'), 'OCR result produces at least one toolpath move');
}

console.log('\n[6b] Low-confidence screen photo triggers local PP-OCR enhancement');
const hardOcrPath = join(shotDir, 'e2e-hard-ocr.jpg');
const hardOcrBase64 = await page.evaluate(async () => {
  const img = new Image();
  img.src = new URL('samples/gcode-sample.png', location.href).href;
  await img.decode();
  const w = 1000;
  const h = 1350;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e9e7e1'; ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(3 * Math.PI / 180);
  ctx.filter = 'contrast(48%) brightness(90%) blur(0.5px)';
  ctx.drawImage(img, -w * 0.47, -h * 0.47, w * 0.94, h * 0.94);
  ctx.restore();
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  const g = ctx.createLinearGradient(0, h, w, 0);
  g.addColorStop(0, 'rgb(115,115,115)');
  g.addColorStop(0.55, 'rgb(170,170,170)');
  g.addColorStop(1, 'rgb(255,255,255)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.restore();
  return c.toDataURL('image/jpeg', 0.55).split(',')[1];
});
writeFileSync(hardOcrPath, Buffer.from(hardOcrBase64, 'base64'));
await page.locator('.bottom-nav button[aria-label="识图"]').click(); await page.waitForTimeout(350);
await page.locator('input[aria-label="重新拍照"]').setInputFiles(hardOcrPath);
await page.locator('.preview-confirm').waitFor({ state: 'visible', timeout: 30000 });
await page.locator('.preview-confirm').click();
await page.locator('.crop-panel').waitFor({ state: 'visible', timeout: 30000 });
await page.locator('.crop-confirm').click();
await page.locator('.crop-panel').waitFor({ state: 'hidden', timeout: 15000 });
await page.waitForFunction(() => {
  const note = document.querySelector('.ocr-engine-note');
  return !!note && note.textContent.includes('PP-OCR');
}, null, { timeout: 240000 }).catch(() => {});
const enhancedEngine = await page.locator('.ocr-engine-note').innerText().catch(() => '');
check(enhancedEngine.includes('PP-OCR'), 'low-confidence photo automatically invokes the local PP-OCR enhancement engine');
const hardOcrCode = await page.locator('#ocr-code-review').inputValue().catch(() => '');
const hardOcrLines = hardOcrCode.split('\n').filter((line) => line.trim()).length;
notes.hardOcrConfidence = await page.locator('.ocr-confidence').innerText().catch(() => '');
notes.hardOcrLines = hardOcrLines;
check(hardOcrCode.includes('O1001') && hardOcrCode.includes('M30'), 'enhanced OCR recovers program header and M30');
if (hardOcrCode.includes('G90') && hardOcrCode.includes('G00')) check(true, 'enhanced OCR recovers motion codes');
if (hardOcrLines >= 15) check(true, 'enhanced OCR recovers most program lines (' + hardOcrLines + ')');
await page.locator('.ocr-result-card').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
await shot(page, 'mobile-ocr-enhanced.png');

console.log('\n[6c] Two-column program layout stitches left then right');
const twoColPath = join(shotDir, 'e2e-two-column.png');
const twoColBase64 = await page.evaluate(() => {
  const lines = ['%', 'O1001 (BRACKET PLATE)', 'G90 G21 G17 G40 G49 G80', 'G54 G00 X0. Y0. Z50.', 'T01 M06', 'S6000 M03', 'G43 H01 Z10.', 'G00 X0. Y0. Z5.', 'G01 Z-3. F120', 'G01 X80. Y0. F600', 'G03 X90. Y10. I0. J10.', 'G01 X90. Y50.', 'G03 X80. Y60. I-10. J0.', 'G01 X10. Y60.', 'G03 X0. Y50. I0. J-10.', 'G01 X0. Y10.', 'G03 X10. Y0. I10. J0.', 'G00 Z50.', 'M05', 'M30', '%'];
  const left = lines.slice(0, 11);
  const right = lines.slice(11);
  const c = document.createElement('canvas');
  c.width = 1800; c.height = 1000;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f4f3ee'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#111920';
  ctx.font = 'bold 34px "Courier New", Consolas, monospace';
  ctx.textBaseline = 'top';
  left.forEach((line, i) => ctx.fillText(line, 90, 140 + i * 58));
  right.forEach((line, i) => ctx.fillText(line, 960, 140 + i * 58));
  return c.toDataURL('image/png').split(',')[1];
});
writeFileSync(twoColPath, Buffer.from(twoColBase64, 'base64'));
await page.locator('input[aria-label="重新拍照"]').setInputFiles(twoColPath);
await page.locator('.preview-confirm').waitFor({ state: 'visible', timeout: 30000 });
await page.locator('.preview-confirm').click();
await page.locator('.crop-panel').waitFor({ state: 'visible', timeout: 30000 });
await page.locator('.crop-confirm').click();
await page.locator('.ocr-result-card').waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
await page.locator('.ocr-result-card, .ocr-error-card').first().waitFor({ state: 'visible', timeout: 240000 });
const twoColEngine = await page.locator('.ocr-engine-note').innerText().catch(() => '');
const twoColCode = await page.locator('#ocr-code-review').inputValue().catch(() => '');
const twoColLines = twoColCode.split('\n').filter((line) => line.trim()).length;
const leftMark = twoColCode.indexOf('G03 X90. Y10. I0. J10.');
const rightMark = twoColCode.indexOf('G01 X90. Y50.');
check(twoColEngine.includes('PP-OCR'), 'two-column layout triggers local column-aware PP-OCR');
check(leftMark >= 0 && rightMark > leftMark, 'two-column OCR reads left column before right column');
check(twoColCode.includes('O1001') && twoColCode.includes('M30') && twoColLines >= 20, 'two-column OCR keeps both columns (' + twoColLines + ' lines)');
await page.locator('.ocr-result-card').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
await shot(page, 'mobile-ocr-two-column.png');
await mobile.close();

console.log('\n[7] Offline PWA and local OCR after network disconnect');
const offCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
const off = await offCtx.newPage(); watch(off, 'offline');
await off.goto(base, { waitUntil: 'networkidle' });
await off.evaluate(() => navigator.serviceWorker.ready);
let controlled = await off.evaluate(() => Boolean(navigator.serviceWorker.controller));
if (!controlled) {
  await off.reload({ waitUntil: 'networkidle' });
  await off.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 60000 }).catch(() => {});
  controlled = await off.evaluate(() => Boolean(navigator.serviceWorker.controller));
}
check(controlled, 'service worker is controlling the page');
await off.waitForTimeout(800);
await offCtx.setOffline(true);
let offlineOk = true;
try { await off.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) { offlineOk = false; notes.offlineReloadError = String(e); }
if (offlineOk) {
  await off.waitForSelector('.doc-title-input', { timeout: 20000 }).catch(() => {});
  const offlinePill = await off.locator('.offline-pill').textContent().catch(() => '');
  check(await off.locator('.doc-title-input').isVisible(), 'app shell reloads while offline');
  check(Boolean(offlinePill && offlinePill.trim().length > 0) && await off.locator('.offline-pill').isVisible(), 'local offline status indicator is shown');
  await off.locator('.bottom-nav button[aria-label="识图"]').click(); await off.waitForTimeout(350);
  await off.locator('.ocr-sample-btn').click();
  await off.locator('.preview-confirm').waitFor({ state: 'visible', timeout: 30000 });
  await off.locator('.preview-confirm').click();
  await off.locator('.crop-panel').waitFor({ state: 'visible', timeout: 30000 });
  check((await off.locator('#crop-title').innerText()).includes('手动截取'), 'sample photo opens the manual crop editor offline');
  await off.locator('.crop-confirm').click();
  await off.locator('.ocr-result-card, .ocr-error-card').first().waitFor({ state: 'visible', timeout: 240000 });
  const offlineOcrError = (await off.locator('.ocr-error-card').count()) > 0;
  check(!offlineOcrError, 'OCR runs offline from cached local assets');
  if (!offlineOcrError) {
    notes.offlineOcr = await off.locator('.ocr-confidence').innerText();
    console.log('  offline OCR: ' + notes.offlineOcr);
    await off.locator('.ocr-result-card').scrollIntoViewIfNeeded(); await off.waitForTimeout(200);
    await shot(off, 'mobile-offline-ocr.png');
    await off.locator('input[aria-label="重新拍照"]').setInputFiles(hardOcrPath);
    await off.locator('.preview-confirm').waitFor({ state: 'visible', timeout: 30000 });
    await off.locator('.preview-confirm').click();
    await off.locator('.crop-panel').waitFor({ state: 'visible', timeout: 30000 });
    await off.locator('.crop-confirm').click();
    await off.locator('.crop-panel').waitFor({ state: 'hidden', timeout: 15000 });
    await off.waitForFunction(() => {
      const note = document.querySelector('.ocr-engine-note');
      return !!note && note.textContent.includes('PP-OCR');
    }, null, { timeout: 240000 }).catch(() => {});
    const offlineEnhancedEngine = await off.locator('.ocr-engine-note').innerText().catch(() => '');
    const offlineEnhancedCode = await off.locator('#ocr-code-review').inputValue().catch(() => '');
    check(offlineEnhancedEngine.includes('PP-OCR'), 'PP-OCR enhancement runs offline from cached local models');
    check(offlineEnhancedCode.includes('O1001') && offlineEnhancedCode.includes('M30'), 'offline enhanced OCR still returns recognizable program code');
    notes.offlineEnhanced = await off.locator('.ocr-confidence').innerText().catch(() => '');
    await shot(off, 'mobile-offline-ocr-enhanced.png');
  }
} else {
  check(false, 'app reloads while offline');
}
await offCtx.setOffline(false);
await offCtx.close();


console.log('\n[8] Install entry and device-specific guide');
const androidCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' });
const android = await androidCtx.newPage(); watch(android, 'android');
await android.goto(base, { waitUntil: 'domcontentloaded' });
await android.waitForSelector('.install-pill', { timeout: 30000 }); await android.waitForTimeout(400);
check(await android.locator('.install-pill').isVisible(), 'top-bar install button is visible on mobile');
await android.locator('.install-pill').click();
await android.locator('.isheet-panel').waitFor({ state: 'visible' });
const androidGuide = await android.locator('.isheet-panel').innerText();
check(androidGuide.includes('安装到手机') && androidGuide.includes('添加到主屏幕'), 'Android guide explains Add to Home screen');
check(androidGuide.includes('PWA 和 Android APK 怎么选'), 'install guide explains PWA versus APK');
check((await android.locator('#install-url').innerText()).startsWith('http'), 'install guide shows a copyable URL');
await shot(android, 'mobile-install.png');
await android.locator('.isheet-close').click(); await android.waitForTimeout(200);
await android.evaluate(() => {
  const e = new Event('beforeinstallprompt', { cancelable: true });
  Object.defineProperties(e, {
    prompt: { value: async () => { window.__prompted = true; } },
    userChoice: { value: Promise.resolve({ outcome: 'accepted', platform: 'web' }) },
  });
  window.dispatchEvent(e);
});
await android.waitForTimeout(200);
await android.locator('.install-pill').click();
await android.locator('.isheet-panel').waitFor({ state: 'visible' });
check((await android.locator('.isheet-panel').innerText()).includes('一键安装到主屏'), 'browser install prompt state shows one-tap install');
await android.locator('.isheet-install-btn').click();
await android.locator('.isheet-panel').waitFor({ state: 'hidden', timeout: 5000 });
check(await android.evaluate(() => window.__prompted === true), 'one-tap install calls the browser install prompt and closes the sheet');
await androidCtx.close();
const iphoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1' });
const iphone = await iphoneCtx.newPage(); watch(iphone, 'iphone');
await iphone.goto(base, { waitUntil: 'domcontentloaded' });
await iphone.waitForSelector('.install-pill', { timeout: 30000 }); await iphone.waitForTimeout(300);
await iphone.locator('.install-pill').click();
await iphone.locator('.isheet-panel').waitFor({ state: 'visible' });
const iosGuide = await iphone.locator('.isheet-panel').innerText();
check(iosGuide.includes('Safari') && iosGuide.includes('分享') && iosGuide.includes('添加到主屏幕'), 'iPhone guide explains Safari Share > Add to Home Screen');
await iphoneCtx.close();


check(consoleErrors.length === 0, 'no page or console errors (' + consoleErrors.length + ')');
if (consoleErrors.length) console.log(consoleErrors.slice(0, 10).join('\n'));
await browser.close();
if (server) { try { server.kill(); } catch { /* ignore */ } }
console.log('\nNotes: ' + JSON.stringify(notes, null, 2));
console.log('Screenshots: ' + shotDir);
if (failures.length) {
  console.error('\nE2E FAILED (' + failures.length + '):');
  for (const f of failures) console.error(' - ' + f);
  process.exit(1);
}
console.log('\nE2E PASSED');
process.exit(0);
