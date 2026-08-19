// cdp_run.js —— 连接到指定类型的 tab(page)并执行测试
// 用法: node cdp_run.js <test-fn-file>
// 提供通用连接逻辑:找到 page 类型 tab → 导航 → 执行
const http = require('http');

async function getPageTab() {
  const tabs = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: 9222, path: '/json' }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
  const page = tabs.find((t) => t.type === 'page');
  if (!page) throw new Error('no page tab');
  return page;
}

class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.pending = new Map(); this.errors = []; this.console = []; }
  async open() {
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { this.pending.get(m.id)(m); this.pending.delete(m.id); }
      else if (m.method === 'Runtime.exceptionThrown') {
        this.errors.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      } else if (m.method === 'Runtime.consoleAPICalled') {
        const t = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
        this.console.push(`[${m.params.type}] ${t}`);
        if (m.params.type === 'error') this.errors.push('console: ' + t);
      } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
        this.errors.push('log: ' + m.params.entry.text);
      }
    };
  }
  send(method, params = {}) {
    return new Promise((r) => { const i = ++this._id || (this._id = 1); this.pending.set(i, r); this.ws.send(JSON.stringify({ id: i, method, params })); });
  }
  async evl(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
    return r.result?.result?.value;
  }
  async nav(url) {
    await this.send('Page.navigate', { url });
  }
  close() { try { this.ws.close(); } catch (e) {} }
}

(async () => {
  const page = await getPageTab();
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  // 导航到页面
  await cdp.nav('http://127.0.0.1:8899/index.html');
  await sleep(3000);
  const loaded = await cdp.evl(`({ title: document.title, hasStart: !!document.getElementById('btn-start') })`);
  console.log('页面加载:', JSON.stringify(loaded));

  // 点击进入
  await cdp.evl(`document.getElementById('btn-start').click()`);
  console.log('已点击进入,等待 CDN three 加载…');
  await sleep(6000);

  const state = await cdp.evl(`(() => {
    const app = window.__APP__;
    return {
      hasApp: !!app,
      hasWorld: !!app?.world,
      canvas: !!document.querySelector('#scene-container canvas'),
      rpm: app?.physics ? Math.round(app.physics.rpm) : null,
    };
  })()`);
  console.log('3D 状态:', JSON.stringify(state));

  // 手势模型
  const gesture = await cdp.evl(`(async () => {
    try {
      const { HandGesture } = await import('/js/gesture.js?v=' + Date.now());
      const g = new HandGesture({ onState: () => {} });
      const ok = await g.init();
      return { ok, usingCdn: g.usingCdn, delegate: g._delegate };
    } catch (e) {
      return { error: String(e).slice(0, 200) };
    }
  })()`);
  console.log('手势模型:', JSON.stringify(gesture));

  // 计分
  const game = await cdp.evl(`(async () => {
    const app = window.__APP__;
    const g = app.game;
    g.reset();
    for (let i = 0; i < 60 * 5; i++) g.update(1/60, 2500);
    g.commitSing();
    return { totalSing: +g.totalSing.toFixed(1) };
  })()`);
  console.log('计分:', JSON.stringify(game));

  // 模拟搓动
  await cdp.evl(`(() => { const p = window.__APP__.physics; for (let i = 0; i < 120; i++) p.applyImpulse(90*(1/60)); })()`);
  await sleep(200);
  const rpm = await cdp.evl(`Math.round(window.__APP__.physics.rpm)`);
  console.log('搓动后 RPM:', rpm);

  console.log('\n--- 页面错误(' + cdp.errors.length + ') ---');
  cdp.errors.slice(0, 10).forEach((e) => console.log(' ', e));
  console.log('\n--- 最近控制台 ---');
  cdp.console.slice(-8).forEach((c) => console.log(' ', c));

  const pass = state.hasWorld && state.canvas && gesture.ok && game.totalSing >= 4.9 && cdp.errors.length === 0;
  console.log('\nRESULT:', pass ? 'PASS(克隆后 CDN 模式正常运行)' : 'FAIL');
  cdp.close();
  process.exit(pass ? 0 : 1);
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
})().catch((e) => { console.error('crash:', e); process.exit(1); });
