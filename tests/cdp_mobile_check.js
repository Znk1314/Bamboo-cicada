// cdp_mobile_check.js —— 移动端视口与触摸交互验证
const http = require('http');
const fs = require('fs');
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
  await send('Page.enable');

  // iPhone 14 视口
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true, screenWidth: 390, screenHeight: 844 });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await sleep(300);

  // 刷新页面(移动视口下加载)
  await send('Page.navigate', { url: 'http://127.0.0.1:8899/index.html' });
  await sleep(2500);
  await evl(`document.getElementById('btn-start').click()`);
  await sleep(2500);

  // 检查移动视口布局
  const layout = await evl(`(() => {
    const inner = { w: window.innerWidth, h: window.innerHeight };
    const panel = document.getElementById('challenge-panel').getBoundingClientRect();
    const camPanel = document.getElementById('camera-panel').getBoundingClientRect();
    const hud = document.getElementById('hud-top').getBoundingClientRect();
    const canvas = document.querySelector('#scene-container canvas');
    return {
      inner,
      panel: { w: Math.round(panel.width), right: Math.round(panel.right), bottom: Math.round(panel.bottom) },
      camPanel: { left: Math.round(camPanel.left), bottom: Math.round(camPanel.bottom) },
      hudTop: Math.round(hud.top),
      canvasSize: [canvas.width, canvas.height],
      noHorizontalOverflow: document.documentElement.scrollWidth <= inner.w + 1,
    };
  })()`);
  console.log('移动布局:', JSON.stringify(layout));

  // 触摸搓动:模拟单指快速来回
  const t0 = Date.now();
  let phase = 0;
  while (Date.now() - t0 < 2000) {
    const x = 195 + Math.sin(phase * 0.5) * 100;
    const y = 500;
    await send('Input.dispatchTouchEvent', { type: phase === 0 ? 'touchStart' : 'touchMove', touchPoints: [{ x, y, id: 1 }] });
    phase++;
    await sleep(16);
  }
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(400);
  const touchRpm = await evl(`Math.round(window.__APP__.physics.rpm)`);
  console.log('触摸搓动 2 秒后 RPM:', touchRpm);
  console.log(touchRpm > 800 ? 'OK: 触摸搓动驱动有效' : 'FAIL: 触摸驱动无效');

  // 双指旋转视角
  await send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: 120, y: 300, id: 1 }, { x: 270, y: 300, id: 2 }],
  });
  await sleep(100);
  for (let i = 0; i < 8; i++) {
    await send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: 140 + i * 6, y: 300, id: 1 }, { x: 250 + i * 6, y: 300, id: 2 }],
    });
    await sleep(30);
  }
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(200);
  const orbit = await evl(`(() => { const o = window.__APP__.world.orbit; return { theta: +o.theta.toFixed(2), phi: +o.phi.toFixed(2) }; })()`);
  console.log('双指旋转后视角:', JSON.stringify(orbit));
  console.log(Math.abs(orbit.theta - 0.9) > 0.01 ? 'OK: 双指旋转视角有效' : 'FAIL: 双指旋转无效');

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot.result?.data) { fs.writeFileSync('shot_mobile.png', Buffer.from(shot.result.data, 'base64')); console.log('Screenshot: shot_mobile.png'); }

  ws.close();
  process.exit(0);

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
})().catch((e) => { console.error(e); process.exit(1); });
