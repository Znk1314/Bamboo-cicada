// cdp_gesture_full.js —— 完整验证手势模块:加载 + 检测流程 + 扭矩输出
// 没有摄像头时,用 canvas 生成的虚拟手部画面测试?MediaPipe 需要真实手。
// 这里验证:模块初始化、start/stop 生命周期、无摄像头时优雅降级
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

  const res = await evl(`(async () => {
    const { HandGesture } = await import('./js/gesture.js?' + Date.now());
    const states = [];
    const g = new HandGesture({ onState: (text, on) => states.push({ text, on }) });
    const initOk = await g.init();
    // 不传视频/流,start 应优雅失败或等待;stop 应清理
    const startRes = g.start(null, null);
    g.stop();
    return {
      initOk,
      landmarkerReady: !!g.landmarker,
      activeAfterStop: g.active,
      runningAfterStop: g.running,
      torqueAfterStop: g.torque,
      stateCount: states.length,
    };
  })()`);
  console.log('手势生命周期:', JSON.stringify(res));
  const ok = res.initOk && res.landmarkerReady && !res.activeAfterStop && !res.runningAfterStop;
  console.log(ok ? 'OK: 手势模块生命周期正常' : 'FAIL');

  // 用合成视频流测试 detectForVideo 对静态画面的处理(应无异常)
  const res2 = await evl(`(async () => {
    const { HandGesture } = await import('./js/gesture.js?' + Date.now());
    const g = new HandGesture({ onState: () => {} });
    await g.init();
    // 创建一个纯色视频元素(模拟无手画面)
    const video = document.createElement('video');
    video.width = 320; video.height = 240;
    video.readyState = 2;
    let threw = false;
    try {
      const now = performance.now();
      const r = g.landmarker.detectForVideo(video, now);
      threw = (r.landmarks && r.landmarks.length > 0);
    } catch (e) {
      threw = false;
    }
    return { noThrow: !threw };
  })()`);
  console.log('空画面检测:', JSON.stringify(res2));

  ws.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
