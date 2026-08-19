// cdp_no_vendor2.js —— 更长等待 + 抓取 CDN three 加载日志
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
  const logs = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    else if (m.method === 'Runtime.consoleAPICalled') {
      logs.push(`[${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    } else if (m.method === 'Runtime.exceptionThrown') {
      logs.push('[exception] ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    }
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evl = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
  await send('Runtime.enable');
  await send('Page.enable');

  await send('Page.navigate', { url: 'http://127.0.0.1:8899/index.html' });
  await sleep(3000);
  await evl(`document.getElementById('btn-start').click()`);
  console.log('已点击进入,等待 15 秒(CDN 加载)…');
  await sleep(15000);

  const state = await evl(`(() => {
    const app = window.__APP__;
    return { hasApp: !!app, hasWorld: !!app?.world, canvas: !!document.querySelector('#scene-container canvas') };
  })()`);
  console.log('状态:', JSON.stringify(state));
  console.log('\n--- 日志 ---');
  logs.slice(0, 20).forEach((l) => console.log(l));
  ws.close();
  process.exit(0);
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
})().catch((e) => { console.error(e); process.exit(1); });
