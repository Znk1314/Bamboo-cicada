// cdp_shake_check.js —— 模拟 devicemotion 摇一摇驱动验证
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

  // 桌面视口重新加载
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await send('Page.navigate', { url: 'http://127.0.0.1:8899/index.html' });
  await sleep(2000);
  await evl(`document.getElementById('btn-start').click()`);
  await sleep(1500);

  // 开启摇一摇
  await evl(`window.__APP__._toggleShake()`);
  const enabled = await evl(`window.__APP__.input.shakeEnabled`);
  console.log('摇一摇开启:', enabled);

  // 模拟摇晃:连续发送高强度 devicemotion
  const t0 = Date.now();
  while (Date.now() - t0 < 2500) {
    const sway = Math.sin(Date.now() / 80) * 4;  // ±4 g 摇晃
    await evl(`window.dispatchEvent(new DeviceMotionEvent('devicemotion', {
      accelerationIncludingGravity: { x: ${9.8 + sway}, y: ${9.8 - sway * 0.7}, z: 9.8 },
    }))`);
    // 同时跑主循环推进
    await sleep(16);
  }
  await sleep(300);
  const rpm = await evl(`Math.round(window.__APP__.physics.rpm)`);
  console.log('摇晃 2.5 秒后 RPM:', rpm);
  console.log(rpm > 400 ? 'OK: 摇一摇驱动有效' : 'FAIL: 摇一摇未驱动');

  // 关闭摇一摇后应衰减
  await evl(`window.__APP__._toggleShake()`);
  await sleep(2500);
  const rpmAfter = await evl(`Math.round(window.__APP__.physics.rpm)`);
  console.log('关闭摇一摇 2.5 秒后 RPM:', rpmAfter);
  console.log(rpmAfter < rpm ? 'OK: 关闭后自然衰减' : 'WARN: 衰减未观察(可能仍有惯性)');

  ws.close();
  process.exit(0);
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
})().catch((e) => { console.error(e); process.exit(1); });
