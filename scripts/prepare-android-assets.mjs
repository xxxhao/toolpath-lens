import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 为 Android 离线壳准备 Web 资源：相对 base、关闭 PWA Service Worker，
 * 拷贝 dist 到 android/app/src/main/assets/public，并把语言模型改名为 .gz.bin。
 * Android aapt 会自动解压 .gz 资源并去掉扩展名；MainActivity 会对 .gz 请求自动映射到同名 .bin。
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, VITE_BASE: './', VITE_DISABLE_PWA: '1' };
const build = spawnSync('npm run build', { cwd: root, env, stdio: 'inherit', shell: true });
if (build.status !== 0) process.exit(build.status ?? 1);

const dist = join(root, 'dist');
const target = join(root, 'android', 'app', 'src', 'main', 'assets', 'public');
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(dist, target, { recursive: true });

const gz = join(target, 'ocr', 'lang', 'eng.traineddata.gz');
const gzBin = gz + '.bin';
if (!existsSync(gz)) {
  console.error('未找到 OCR 语言模型，请检查 public/ocr 是否生成。');
  process.exit(1);
}
if (existsSync(gzBin)) rmSync(gzBin);
renameSync(gz, gzBin);
console.log('Android 资源已准备：android/app/src/main/assets/public（语言模型存为 ocr/lang/eng.traineddata.gz.bin）');
