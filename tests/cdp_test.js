// cdp_test.js —— 通过 CDP 驱动 headless Edge 做端到端验证
// 用法: node cdp_test.js [port] [url]
const http = require('http');

const PORT = process.argv[2] || 9222;
const URL = process.argv[3] || 'http://127.0.0.1:8899/index.html';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpGetJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

let msgId = 0;
const pending = new Map();

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.events = [];
  }
  async open() {
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      } else if (msg.method) {
        this.events.push(msg);
      }
    };
  }
  send(method, params = {}) {
    return new Promise((resolve) => {
      const id = ++msgId;
      pending.set(id, resolve);
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evalExpr(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.result && res.result.exceptionDetails) {
      return { error: res.result.exceptionDetails.text + ' ' + (res.result.exceptionDetails.exception?.description || '') };
    }
    return { value: res.result?.result?.value };
  }
  close() { try { this.ws.close(); } catch (e) {} }
}

(async () => {
  // 获取可用 tab
  const tabs = await httpGetJson('/json');
  if (!tabs.length) { console.error('No tabs'); process.exit(1); }
  const cdp = new CDP(tabs[0].webSocketDebuggerUrl);
  await cdp.open();

  const errors = [];
  const consoleMsgs = [];

  // 监听控制台与异常
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  // 手动转发事件
  const origOnMessage = cdp.ws.onmessage;
  cdp.ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg); pending.delete(msg.id);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      consoleMsgs.push(`[console.${msg.params.type}] ${txt}`);
      if (msg.params.type === 'error' || msg.params.type === 'warning') errors.push(`console: ${txt}`);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push(`exception: ${d.text} ${d.exception?.description || ''}`);
    } else if (msg.method === 'Log.entryAdded') {
      const t = msg.params.entry.text;
      if (msg.params.entry.level === 'error') errors.push(`log: ${t}`);
    }
  };

  // 导航到页面
  await cdp.send('Page.navigate', { url: URL });
  await sleep(3000);

  // 点击"进入"按钮
  const clickRes = await cdp.evalExpr(`(() => {
    const btn = document.getElementById('btn-start');
    if (!btn) return 'no-start-btn';
    btn.click();
    return 'clicked';
  })()`);
  console.log('Click start:', clickRes);

  await sleep(4000); // 等 3D 场景渲染 + 音频初始化

  // 检查 3D 场景状态
  const sceneCheck = await cdp.evalExpr(`(() => {
    const app = window.__APP__;
    if (!app) return { error: 'no app' };
    return {
      hasWorld: !!app.world,
      hasPhysics: !!app.physics,
      physicsRpm: app.physics ? Math.round(app.physics.rpm) : null,
      audioStarted: !!(app.audio && app.audio.ctx),
      gameMode: app.game ? app.game.mode : null,
      canvasCount: document.querySelectorAll('#scene-container canvas').length,
      canvasSize: (() => { const c = document.querySelector('#scene-container canvas'); return c ? [c.width, c.height] : null; })(),
    };
  })()`);
  console.log('Scene check:', JSON.stringify(sceneCheck));

  // 模拟搓动:注入扭矩并推进几秒,检查转速变化与声音参数
  const spinTest = await cdp.evalExpr(`(async () => {
    const app = window.__APP__;
    const p = app.physics;
    // 模拟鼠标快速来回搓动 2 秒
    const t0 = performance.now();
    let i = 0;
    while (performance.now() - t0 < 2000) {
      p.applyImpulse(90 * (1/60));
      await new Promise(r => setTimeout(r, 16));
      i++;
    }
    const rpmAfter = Math.round(p.rpm);
    // 停止搓动,观察 3 秒自然衰减
    const rpmDecay = [];
    const t1 = performance.now();
    while (performance.now() - t1 < 3000) {
      p.step(1/60);
      await new Promise(r => setTimeout(r, 16));
    }
    rpmDecay.push(Math.round(p.rpm));
    return { rpmAfter, rpmDecay, omega: p.omega.toFixed(2) };
  })()`);
  console.log('Spin test:', JSON.stringify(spinTest));

  // 检查音频参数是否随转速变化
  const audioCheck = await cdp.evalExpr(`(() => {
    const a = window.__APP__.audio;
    if (!a || !a.ctx) return { error: 'audio not init' };
    return {
      masterGain: a.masterGain.gain.value.toFixed(3),
      bpFreq: a.bp.frequency.value.toFixed(1),
      oscFreq: a.osc.frequency.value.toFixed(1),
      lfoFreq: a.lfo.frequency.value.toFixed(1),
    };
  })()`);
  console.log('Audio state:', JSON.stringify(audioCheck));

  // 截图
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  if (shot.result && shot.result.data) {
    require('fs').writeFileSync('shot2.png', Buffer.from(shot.result.data, 'base64'));
    console.log('Screenshot saved: shot2.png');
  }

  console.log('\n--- Console messages ---');
  consoleMsgs.slice(0, 40).forEach((m) => console.log(m));
  console.log('\n--- Errors (' + errors.length + ') ---');
  errors.slice(0, 20).forEach((e) => console.log(e));

  if (errors.length) {
    console.log('\nRESULT: FAIL (errors found)');
  } else {
    console.log('\nRESULT: PASS (no console errors)');
  }

  cdp.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error('CDP test crashed:', e); process.exit(1); });
