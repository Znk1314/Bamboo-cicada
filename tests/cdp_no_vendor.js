// cdp_no_vendor.js —— 模拟"克隆后未运行 setup-vendor":CDN 3D 正常 + 手势友好引导
const http = require('http');
function httpGetJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: 9222, path }, (res) => {
      let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve(JSON.parse(d)));
    }).on('error', reject);
  });
}
(async () => {
  const tabs = await httpGetJson('/json');
  const page = tabs.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') {
      errors.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('console: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evl = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
  await send('Runtime.enable');
  await send('Page.enable');

  await send('Page.navigate', { url: 'http://127.0.0.1:8899/index.html' });
  await sleep(3000);
  await evl(`document.getElementById('btn-start').click()`);
  await sleep(5000);

  // 1. CDN 3D 是否正常
  const scene = await evl(`({ hasWorld: !!window.__APP__?.world, canvas: !!document.querySelector('#scene-container canvas') })`);
  console.log('CDN 3D(无 vendor):', JSON.stringify(scene));

  // 2. 手势 init 是否友好降级(不抛未捕获异常)
  const gesture = await evl(`(async () => {
    const { HandGesture } = await import('/js/gesture.js?v=' + Date.now());
    const states = [];
    const g = new HandGesture({ onState: (t) => states.push(t) });
    const ok = await g.init();
    return { ok, wasmReady: await g.checkWasmReady(), hint: states[0] || null };
  })()`);
  console.log('手势(无 vendor):', JSON.stringify(gesture));

  // 3. 核心功能(搓动/计分)不受影响
  const core = await evl(`(async () => {
    const app = window.__APP__;
    const p = app.physics;
    for (let i = 0; i < 60; i++) p.applyImpulse(90*(1/60));
    return { rpm: Math.round(p.rpm) };
  })()`);
  console.log('核心功能(无 vendor):', JSON.stringify(core));

  console.log('页面错误:', errors.length);
  errors.slice(0, 5).forEach((e) => console.log(' ', e));
  const pass = scene.hasWorld && scene.canvas && !gesture.ok && gesture.hint && core.rpm > 500 && errors.length === 0;
  console.log('\nRESULT:', pass ? 'PASS(克隆默认状态:核心全可用,手势友好引导)' : 'FAIL');
  ws.close();
  process.exit(pass ? 0 : 1);
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
})().catch((e) => { console.error(e); process.exit(1); });
