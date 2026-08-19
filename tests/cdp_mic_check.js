// cdp_mic_check.js —— 验证吹气控制逻辑(模拟麦克风分析器数据)
const http = require('http');
function httpGetJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: 9222, path }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
(async () => {
  const tabs = await httpGetJson('/json');
  const ws = new WebSocket(tabs[0].webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evl = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
  await send('Runtime.enable');

  // 直接注入吹气电平到输入管理器(模拟 _pollMic 的结果)
  const res = await evl(`(async () => {
    const app = window.__APP__;
    const p = app.physics;
    p.stop();
    // 模拟吹气 2 秒:blowLevel 0.8
    app.input.setBlowLevel(0.8);
    const t0 = performance.now();
    while (performance.now() - t0 < 2000) {
      app.input.update(1/60);
      p.step(1/60);
      await new Promise(r => setTimeout(r, 16));
    }
    const rpmDuring = Math.round(p.rpm);
    // 停止吹气
    app.input.setBlowLevel(0);
    const t1 = performance.now();
    while (performance.now() - t1 < 2500) {
      app.input.update(1/60);
      p.step(1/60);
      await new Promise(r => setTimeout(r, 16));
    }
    const rpmAfter = Math.round(p.rpm);
    return { rpmDuring, rpmAfter };
  })()`);
  console.log('吹气测试:', JSON.stringify(res));
  console.log(res.rpmDuring > 500 ? 'OK: 吹气驱动有效' : 'FAIL: 吹气未驱动');
  console.log(res.rpmAfter < res.rpmDuring ? 'OK: 停止吹气后衰减' : 'FAIL: 未衰减');

  ws.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
