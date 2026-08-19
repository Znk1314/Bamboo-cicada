// cdp_test2.js —— 真实输入事件 + 音频联动验证
const http = require('http');
const fs = require('fs');

const PORT = process.argv[2] || 9222;
const URL = process.argv[3] || 'http://127.0.0.1:8899/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpGetJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

let msgId = 0;
const pending = new Map();

class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.events = []; }
  async open() {
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      else if (msg.method) this.events.push(msg);
    };
  }
  send(method, params = {}) {
    return new Promise((resolve) => { const id = ++msgId; pending.set(id, resolve); this.ws.send(JSON.stringify({ id, method, params })); });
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
  const tabs = await httpGetJson('/json');
  if (!tabs.length) { console.error('No tabs'); process.exit(1); }
  const cdp = new CDP(tabs[0].webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  const errors = [];
  cdp.ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push(`exception: ${d.text} ${d.exception?.description || ''}`);
    } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push(`log: ${msg.params.entry.text}`);
    }
  };

  await cdp.send('Page.navigate', { url: URL });
  await sleep(2500);
  await cdp.evalExpr(`document.getElementById('btn-start').click()`);
  await sleep(2500);

  // ---- 真实鼠标搓动:在画面中央按住左键,快速左右来回 3 秒 ----
  console.log('== 模拟鼠标搓动 3 秒 ==');
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 500, button: 'left', buttons: 1, clickCount: 1 });
  const rubStart = Date.now();
  let phase = 0;
  while (Date.now() - rubStart < 3000) {
    const x = 640 + Math.sin(phase * 0.35) * 220;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: 500, button: 'left', buttons: 1 });
    phase++;
    await sleep(16);
  }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 500, button: 'left', buttons: 0, clickCount: 1 });

  await sleep(300);
  const during = await cdp.evalExpr(`(() => {
    const a = window.__APP__.audio, p = window.__APP__.physics;
    return {
      rpm: Math.round(p.rpm),
      masterGain: a.masterGain ? +a.masterGain.gain.value.toFixed(3) : null,
      bpFreq: a.bp ? +a.bp.frequency.value.toFixed(0) : null,
      oscFreq: a.osc ? +a.osc.frequency.value.toFixed(0) : null,
      whistleFreq: a.whistle ? +a.whistle.frequency.value.toFixed(0) : null,
      lfoFreq: a.lfo ? +a.lfo.frequency.value.toFixed(1) : null,
      lfoDepth: a.lfoDepth ? +a.lfoDepth.gain.value.toFixed(3) : null,
    };
  })()`);
  console.log('搓动后(高速):', JSON.stringify(during.value));

  // ---- 停止搓动,等 6 秒观察衰减与音频回落 ----
  console.log('== 停止搓动,观察 6 秒衰减 ==');
  await sleep(6000);
  const decayed = await cdp.evalExpr(`(() => {
    const a = window.__APP__.audio, p = window.__APP__.physics;
    return {
      rpm: Math.round(p.rpm),
      masterGain: a.masterGain ? +a.masterGain.gain.value.toFixed(3) : null,
      bpFreq: a.bp ? +a.bp.frequency.value.toFixed(0) : null,
      lfoDepth: a.lfoDepth ? +a.lfoDepth.gain.value.toFixed(3) : null,
    };
  })()`);
  console.log('衰减后(低速):', JSON.stringify(decayed.value));

  // ---- 结论判定 ----
  const d = during.value, dc = decayed.value;
  let pass = true;
  if (!d || d.rpm < 1000) { console.log('FAIL: 搓动后转速应 > 1000 RPM, got', d?.rpm); pass = false; }
  if (!(dc.rpm < d.rpm)) { console.log('FAIL: 停止后转速应衰减'); pass = false; }
  if (errors.length) { console.log('FAIL: 存在异常', errors); pass = false; }

  // 音频断言:headless 无音频设备时 AudioContext 为 suspended,setTargetAtTime 不推进
  // (真实浏览器点击"进入"后 resume 生效)。音频正确性由 cdp_audio_render.js 离线渲染验证。
  const ctxState = await cdp.evalExpr(`window.__APP__.audio.ctx ? window.__APP__.audio.ctx.state : 'none'`);
  if (ctxState.value === 'suspended' || ctxState.value === 'none') {
    console.log(`NOTE: AudioContext=${ctxState.value}(headless 无音频设备),音频参数断言跳过 — 已由离线渲染测试覆盖`);
    if (d.masterGain > 0.05) console.log('OK: 音量>0');
  } else {
    if (!(d.masterGain > 0.05)) { console.log('FAIL: 高速时音量应明显 > 0'); pass = false; }
    if (!(d.bpFreq > dc.bpFreq)) { console.log('FAIL: 音调应随转速下降而下降'); pass = false; }
    if (d.masterGain > dc.masterGain) console.log('OK: 音量随转速下降');
  }

  // ---- 残影可见性:高转速时 ghost 透明度 ----
  const ghost = await cdp.evalExpr(`(() => {
    const toy = window.__APP__.world.toy;
    const ghosts = toy._ghosts.map(g => ({ vis: g.visible, op: +g.material.opacity.toFixed(3) }));
    const disc = +toy.blurDisc.material.opacity.toFixed(3);
    return { ghosts, disc };
  })()`);
  console.log('残影状态(高速后):', JSON.stringify(ghost.value));

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  if (shot.result?.data) { fs.writeFileSync('shot3.png', Buffer.from(shot.result.data, 'base64')); console.log('Screenshot: shot3.png'); }

  console.log(errors.length ? '\nRESULT: FAIL' : '\nRESULT: ' + (pass ? 'PASS' : 'FAIL'));
  cdp.close();
  process.exit(pass && !errors.length ? 0 : 1);
})().catch((e) => { console.error('crash:', e); process.exit(1); });
