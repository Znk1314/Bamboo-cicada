// cdp_cdn3d_long.js —— 长等待验证 CDN 3D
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
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evl = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
  await send('Runtime.enable');
  await send('Page.enable');

  // 重新导航(干净加载)
  await send('Page.navigate', { url: 'http://127.0.0.1:8899/index.html' });
  await sleep(4000);
  await evl(`document.getElementById('btn-start').click()`);
  console.log('等待 CDN three 加载(20s)…');
  await sleep(20000);
  const s = await evl(`({ hasWorld: !!window.__APP__?.world, canvas: !!document.querySelector('#scene-container canvas') })`);
  console.log('CDN 3D(20s 等待):', JSON.stringify(s));
  ws.close();
  process.exit(0);
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
})().catch((e) => { console.error(e); process.exit(1); });
