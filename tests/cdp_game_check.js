// cdp_game_check.js —— 验证挑战玩法计分与 localStorage 持久化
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

  // 1. 模拟长时间鸣叫(转速 2500 保持 5 秒)提交成绩
  const res1 = await evl(`(async () => {
    const app = window.__APP__;
    const g = app.game;
    g.reset();
    // 直接驱动游戏状态(等效于玩家搓到 2500 RPM 保持)
    for (let i = 0; i < 60 * 5; i++) g.update(1/60, 2500);
    g.commitSing();
    const best = g.best.sing;
    const saved = JSON.parse(localStorage.getItem('zhuzhiliao_best_v1') || '{}');
    return { best, savedBest: saved.sing, totalSing: +g.totalSing.toFixed(1) };
  })()`);
  console.log('连鸣成绩:', JSON.stringify(res1));
  console.log(res1.best >= 4.9 && res1.savedBest >= 4.9 ? 'OK: 成绩已持久化到 localStorage' : 'FAIL: 持久化失败');

  // 2. 切换到极速模式并跑完 60 秒
  const res2 = await evl(`(async () => {
    const app = window.__APP__;
    const g = app.game;
    g.setMode('spin');
    for (let i = 0; i < 60 * 60; i++) g.update(1/60, 2000 + (i % 4000));
    const saved = JSON.parse(localStorage.getItem('zhuzhiliao_best_v1') || '{}');
    return { bestSpin: g.best.spin, savedSpin: saved.spin };
  })()`);
  console.log('极速成绩:', JSON.stringify(res2));
  console.log(res2.bestSpin >= 4000 ? 'OK: 极速挑战记录峰值' : 'FAIL: 极速挑战未记录');

  // 3. 模拟页面刷新后最好成绩仍在(直接 new 一个实例验证加载)
  const res3 = await evl(`(async () => {
    const { ChallengeGame } = await import('./js/game.js?' + Date.now());
    const g2 = new ChallengeGame({ onStats: () => {}, onRecord: () => {}, onToast: () => {} });
    return { loadedBest: g2.best };
  })()`);
  console.log('刷新后加载:', JSON.stringify(res3));
  console.log(res3.loadedBest.sing >= 4.9 ? 'OK: 刷新后最好成绩保留' : 'FAIL: 成绩丢失');

  // 4. 重置按钮逻辑
  const res4 = await evl(`(() => {
    const g = window.__APP__.game;
    g.reset();
    return { totalSing: g.totalSing, peakRpm: g.peakRpm, bestStill: g.best.sing };
  })()`);
  console.log('重置后:', JSON.stringify(res4));
  console.log(res4.totalSing === 0 && res4.bestStill >= 4.9 ? 'OK: 重置本次但不丢历史纪录' : 'FAIL: 重置逻辑错误');

  ws.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
