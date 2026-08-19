// cdp_final_gesture.js —— 最终验证:通过真实 serve.js(8899)本地 vendor 完整手势流程
// 以及 CDN 模式的 3D 场景,模拟"克隆 + setup-vendor 后"的完整运行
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

  // 导航到页面
  await send('Page.navigate', { url: 'http://127.0.0.1:8899/index.html' });
  await sleep(3000);
  await evl(`document.getElementById('btn-start').click()`);
  await sleep(4000);

  // 3D(CDN three)
  const scene = await evl(`({ hasWorld: !!window.__APP__?.world, canvas: !!document.querySelector('#scene-container canvas') })`);
  console.log('3D(CDN):', JSON.stringify(scene));

  // 手势(本地 vendor wasm)
  const gesture = await evl(`(async () => {
    const { HandGesture } = await import('/js/gesture.js?v=' + Date.now());
    const g = new HandGesture({ onState: () => {} });
    const ok = await g.init();
    return { ok, usingCdn: g.usingCdn, delegate: g._delegate };
  })()`);
  console.log('手势(本地 wasm):', JSON.stringify(gesture));

  console.log('页面错误:', errors.length);
  errors.slice(0, 5).forEach((e) => console.log(' ', e));
  ws.close();
  process.exit(0);
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
})().catch((e) => { console.error(e); process.exit(1); });
