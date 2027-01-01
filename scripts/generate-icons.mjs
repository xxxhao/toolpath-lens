import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const BG_START = '#142434';
const BG_END = '#080d12';

/** 设计稿坐标：以 512 为基准，TL 刀路居中。 */
function iconSvg({ rounded = false, scale = 1.18 } = {}) {
  return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="刀路速览">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${BG_START}"/>
      <stop offset="0.55" stop-color="#0d1822"/>
      <stop offset="1" stop-color="${BG_END}"/>
    </linearGradient>
    <radialGradient id="halo" cx="50%" cy="46%" r="58%">
      <stop offset="0" stop-color="#2ee6c5" stop-opacity="0.2"/>
      <stop offset="0.62" stop-color="#1d9e94" stop-opacity="0.05"/>
      <stop offset="1" stop-color="#0b1117" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="line" gradientUnits="userSpaceOnUse" x1="128" y1="160" x2="392" y2="362">
      <stop offset="0" stop-color="#74fbe7"/>
      <stop offset="0.5" stop-color="#2ee6c5"/>
      <stop offset="1" stop-color="#18b9ad"/>
    </linearGradient>
    <radialGradient id="amber" cx="50%" cy="42%" r="60%">
      <stop offset="0" stop-color="#ffe2a8"/>
      <stop offset="0.45" stop-color="#ffb547"/>
      <stop offset="1" stop-color="#e98a1c"/>
    </radialGradient>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M32 0H0V32" fill="none" stroke="#80e9dc" stroke-opacity="0.055" stroke-width="1"/>
    </pattern>
    <filter id="glow" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="9" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="softGlow" x="-80%" y="-80%" width="260%" height="260%">
      <feGaussianBlur stdDeviation="14" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    ${rounded ? '' : ''}
  </defs>

  <rect width="512" height="512" fill="#0b1117"/>
  <rect width="512" height="512" ${rounded ? 'rx="116"' : ''} fill="url(#bg)"/>
  <rect width="512" height="512" ${rounded ? 'rx="116"' : ''} fill="url(#halo)"/>
  <rect width="512" height="512" ${rounded ? 'rx="116"' : ''} fill="url(#grid)"/>

  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <!-- 淡淡的闭合刀路轮廓，像数控屏幕上的走刀预览 -->
    <rect x="82" y="102" width="348" height="310" rx="54" fill="none" stroke="#2ee6c5" stroke-opacity="0.11" stroke-width="2.5"/>
    <rect x="100" y="120" width="312" height="274" rx="38" fill="none" stroke="#2ee6c5" stroke-opacity="0.32" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="1 14"/>

    <!-- TL 字母由四段刀路构成：T 上横、T 竖、L 竖、L 下横 -->
    <g fill="none" stroke="url(#line)" stroke-width="35" stroke-linecap="round" stroke-linejoin="round" filter="url(#softGlow)" opacity="0.55">
      <path d="M134 176H252"/>
      <path d="M193 176V350"/>
      <path d="M292 176V350"/>
      <path d="M292 350H382"/>
    </g>
    <g fill="none" stroke="url(#line)" stroke-width="35" stroke-linecap="round" stroke-linejoin="round">
      <path d="M134 176H252"/>
      <path d="M193 176V350"/>
      <path d="M292 176V350"/>
      <path d="M292 350H382"/>
    </g>

    <!-- 路径节点 -->
    <g fill="#0d1822" stroke="#7ff8e8" stroke-width="4">
      <circle cx="134" cy="176" r="8.5"/>
      <circle cx="193" cy="176" r="6"/>
      <circle cx="252" cy="176" r="6"/>
      <circle cx="292" cy="176" r="6"/>
      <circle cx="292" cy="350" r="6"/>
    </g>

    <!-- 琥珀色刀具节点：刀路终点 / 当前刀具位置 -->
    <circle cx="382" cy="350" r="30" fill="#ffb547" opacity="0.18" filter="url(#softGlow)"/>
    <circle cx="382" cy="350" r="18" fill="url(#amber)" filter="url(#glow)"/>
    <circle cx="382" cy="350" r="18" fill="none" stroke="#0b1117" stroke-opacity="0.28" stroke-width="3"/>
    <circle cx="375" cy="343" r="5" fill="#fff4d6" opacity="0.9"/>
  </g>
</svg>`;
}

const faviconSvg = iconSvg({ rounded: true, scale: 1.16 });
writeFileSync(join(outDir, 'favicon.svg'), faviconSvg.trimStart(), 'utf8');

const targets = [
  { name: 'icon-192.png', size: 192, rounded: false, scale: 1.16 },
  { name: 'icon-512.png', size: 512, rounded: false, scale: 1.16 },
  { name: 'maskable-512.png', size: 512, rounded: false, scale: 1.0 },
  { name: 'apple-touch-icon.png', size: 180, rounded: false, scale: 1.12 },
];

function findBrowser() {
  const home = process.env.HOME || process.env.USERPROFILE || '';
  const candidates = [
    process.env.CHROME_PATH,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    home ? join(home, '.cache/ms-playwright/chromium/chrome-linux64/chrome') : '',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

const executablePath = findBrowser();
if (!executablePath) {
  console.error('未找到 Chrome / Edge。可设置 CHROME_PATH 后重试；SVG 图标已生成。');
  process.exit(1);
}

const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const target of targets) {
    const svg = iconSvg({ rounded: target.rounded, scale: target.scale });
    await page.setViewportSize({ width: target.size, height: target.size });
    await page.setContent(
      `<!doctype html><html><head><style>html,body{margin:0;padding:0;background:#0b1117;overflow:hidden}svg{display:block;width:${target.size}px;height:${target.size}px}</style></head><body>${svg}</body></html>`,
      { waitUntil: 'load' },
    );
    await page.screenshot({ path: join(outDir, target.name), type: 'png', clip: { x: 0, y: 0, width: target.size, height: target.size } });
    console.log(`已生成 public/icons/${target.name} (${target.size}×${target.size})`);
  }
} finally {
  await browser.close();
}
console.log('图标生成完成：favicon.svg 已写入 public/icons/。');
