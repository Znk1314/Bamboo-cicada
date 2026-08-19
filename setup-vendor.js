#!/usr/bin/env node
/**
 * setup-vendor.js —— 下载 MediaPipe wasm 到本地 /vendor/(手势功能必需)
 *
 * 背景(经实测验证):
 *   - Three.js、手势 bundle、手部模型 均从 CDN 加载(jsdelivr / Google Storage),克隆即用;
 *   - 但 MediaPipe 的 wasm(约18MB)必须同源本地加载(CDN 跨域 wasm 实例化失败,已验证不可行),
 *     因此手势功能需要本脚本预先下载 wasm 到本地。
 *
 * 用法(克隆后一次性,约1分钟):
 *     node setup-vendor.js
 * 之后手势功能即可用。脚本同时缓存 bundle/模型/three 到本地,支持完全离线部署。
 */
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const VENDOR_DIR = path.join(__dirname, 'vendor');

const FILES = [
  // ★ 必需:MediaPipe wasm 运行时(手势依赖,必须本地)
  { url: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm/vision_wasm_internal.js',       file: 'vision_wasm_internal.js',       required: true },
  { url: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm/vision_wasm_internal.wasm',      file: 'vision_wasm_internal.wasm',      required: true },
  { url: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm/vision_wasm_nosimd_internal.js', file: 'vision_wasm_nosimd_internal.js', required: true },
  { url: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm/vision_wasm_nosimd_internal.wasm', file: 'vision_wasm_nosimd_internal.wasm', required: true },
  // 可选:离线部署缓存(联网模式走 CDN,更快;离线模式需要)
  { url: 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',                                 file: 'three.module.js',               required: false },
  { url: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs',                   file: 'vision_bundle.mjs',             required: false },
  { url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', file: 'hand_landmarker.task', required: false },
];

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        download(res.headers.location, dest).then(resolve, reject);
        res.resume();
        return;
      }
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode}`));
        res.resume();
        return;
      }
      const ws = fs.createWriteStream(dest);
      res.pipe(ws);
      ws.on('finish', () => ws.close(() => resolve()));
      ws.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(120000, () => { req.destroy(new Error('下载超时')); });
  });
}

(async () => {
  fs.mkdirSync(VENDOR_DIR, { recursive: true });
  console.log(`下载运行时资源到 ${VENDOR_DIR}/ (共 ${FILES.length} 个文件,约 27MB)\n`);
  let ok = 0, fail = 0, reqFail = 0;
  for (const f of FILES) {
    const dest = path.join(VENDOR_DIR, f.file);
    process.stdout.write(`  [${f.required ? '必需' : '可选'}] ${f.file} ... `);
    try {
      await download(f.url, dest);
      const mb = (fs.statSync(dest).size / 1048576).toFixed(1);
      console.log(`OK (${mb} MB)`);
      ok++;
    } catch (e) {
      console.log(`FAIL (${e.message})`);
      try { fs.unlinkSync(dest); } catch (_) {}
      fail++;
      if (f.required) reqFail++;
    }
  }
  console.log(`\n完成:成功 ${ok},失败 ${fail}`);

  if (reqFail === 0) {
    console.log('✓ 必需 wasm 已就绪 —— 手势功能可用!');
    // 生成离线入口(全部就绪时)
    if (ok === FILES.length) {
      const src = path.join(__dirname, 'index.html');
      const dst = path.join(__dirname, 'index.offline.html');
      let html = fs.readFileSync(src, 'utf8');
      html = html.replace(/"three":\s*"[^"]*"/, '"three": "./vendor/three.module.js"');
      fs.writeFileSync(dst, html);
      console.log('✓ 已生成 index.offline.html —— 完全离线模式请访问它');
    } else {
      console.log('ℹ 可选文件未全部下载,联网模式照常运行(仅手势 wasm 必需)');
    }
  } else {
    console.log(`✗ ${reqFail} 个必需文件失败 —— 手势功能将不可用。请检查网络(jsdelivr)后重试。`);
  }
  process.exit(reqFail ? 1 : 0);
})();
