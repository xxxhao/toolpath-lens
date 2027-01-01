import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

// 使用 external-wasm 版 onnxruntime-web：wasm 从 public/ocr/ppu/ort 自托管，
// 避免 Vite 把同一份 14.8 MB wasm 再打进 assets 造成重复。
const ortWasmEntry = fileURLToPath(new URL('./node_modules/onnxruntime-web/dist/ort.wasm.min.mjs', import.meta.url));

/**
 * 刀路速览 / Toolpath Lens 构建配置。
 * - base 可由 VITE_BASE 指定，GitHub Pages 使用 `/toolpath-lens/`。
 * - OCR 的 worker / wasm / 模型都是 public/ocr 下的静态文件，由 Tesseract.js 与 PP-OCR 按 URL 懒加载，
 *   不经过 Vite 的模块打包；Workbox 只是把它们作为静态资源预缓存。
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  const rawBase = env.VITE_BASE || '/';
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

  return {
    base,
    resolve: {
      // PPU PaddleOCR runs with the WASM-only ONNX Runtime; WebGPU is not used.
      alias: [{ find: /^onnxruntime-web$/, replacement: ortWasmEntry }],
    },
    plugins: [
      react(),
      VitePWA({
        disable: env.VITE_DISABLE_PWA === '1',
        strategies: 'generateSW',
        registerType: 'autoUpdate',
        injectRegister: 'auto',
        includeAssets: ['icons/favicon.svg', 'icons/apple-touch-icon.png'],
        manifest: {
          id: './',
          name: '刀路速览 · CNC 程序与刀路模拟',
          short_name: '刀路速览',
          description: '离线优先的手机端 CNC 程序编辑、本地 OCR 识图与机床刀路模拟。',
          lang: 'zh-CN',
          dir: 'ltr',
          start_url: './',
          scope: './',
          display: 'standalone',
          display_override: ['standalone', 'minimal-ui'],
          orientation: 'any',
          theme_color: '#0b1117',
          background_color: '#0b1117',
          categories: ['productivity', 'utilities'],
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          shortcuts: [
            {
              name: '拍照识程序',
              short_name: '拍照识别',
              description: '用本机 OCR 识别程序段照片，无需联网 AI',
              url: './?tab=ocr',
              icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
            },
          ],
        },
        workbox: {
          // 应用壳、字体、图标以及 public/ocr 下的本地 OCR 运行库和模型全部预缓存。
          globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,woff,woff2,ttf,json,wasm,gz,txt,ort}'],
          globIgnores: ['**/*.map', '**/ocr/core/LICENSE'],
          // 单个预缓存文件上限；PP-OCR 的 WASM 运行时约 14.8 MB，模型约 8 MB。
          maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/\/ocr\//, /\/api\//, /\/manifest\.webmanifest$/, /\/sw\.js$/],
        },
        devOptions: { enabled: false },
      }),
    ],
    server: {
      host: true,
      port: 5173,
    },
    preview: {
      host: true,
      port: 4173,
    },
  };
});
