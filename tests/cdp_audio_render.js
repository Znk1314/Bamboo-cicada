// cdp_audio_render.js —— 在 headless 浏览器中用 OfflineAudioContext 离线渲染竹知了声
// 验证: (1) 有声输出(非静音) (2) 音调随 RPM 上升 (3) 响度随 RPM 上升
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
  let id = 0;
  const pend = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evl = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result && r.result.result ? r.result.result.value : null;
  };
  await send('Runtime.enable');

  // 注入一个离线渲染器:把 audio.js 的参数映射 + 音频图,用 OfflineAudioContext 渲染
  const result = await evl(`(async () => {
    const mod = await import('./js/audio.js?' + Date.now());
    const { computeAudioParams } = mod;

    // 分析工具:对时域信号做零交叉测基频、RMS 测响度
    function analyze(buffer, sampleRate) {
      const data = buffer.getChannelData(0);
      let rms = 0;
      let crossings = 0;
      let prev = data[0];
      for (let i = 1; i < data.length; i++) {
        rms += data[i] * data[i];
        if ((data[i] >= 0 && prev < 0) || (data[i] < 0 && prev >= 0)) crossings++;
        prev = data[i];
      }
      rms = Math.sqrt(rms / data.length);
      const zeroCrossFreq = (crossings / 2) / (data.length / sampleRate);
      // 峰值频率(粗略):过零频率代表主导周期
      return { rms: +rms.toFixed(4), zeroCrossFreq: +zeroCrossFreq.toFixed(1) };
    }

    // 用 OfflineAudioContext 渲染指定 RPM 的声音
    async function renderRpm(rpm, seconds = 2.0) {
      const sr = 44100;
      const ctx = new OfflineAudioContext(1, Math.floor(sr * seconds), sr);
      const p = computeAudioParams(rpm);

      // 重建与 audio.js 相同的音频图(简化版:噪声带通 + 锯齿 + 哨音 + LFO 调制)
      const master = ctx.createGain();
      master.gain.value = 0;
      // 噪声
      const noiseBuf = ctx.createBuffer(1, sr, sr);
      const nd = noiseBuf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < sr; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; nd[i] = last * 3.5; }
      const nSrc = ctx.createBufferSource(); nSrc.buffer = noiseBuf; nSrc.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = p.fCarrier; bp.Q.value = 1.1 + p.norm * 0.6;
      const nGain = ctx.createGain(); nGain.gain.value = p.noiseGain;
      nSrc.connect(bp); bp.connect(nGain); nGain.connect(master);

      // 锯齿
      const osc = ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = p.oscFreq;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = p.oscLP;
      const oGain = ctx.createGain(); oGain.gain.value = p.oscGain;
      osc.connect(lp); lp.connect(oGain); oGain.connect(master);

      // 哨音
      const wh = ctx.createOscillator(); wh.type = 'sine'; wh.frequency.value = p.whistleFreq;
      const wGain = ctx.createGain(); wGain.gain.value = p.whistleGain;
      wh.connect(wGain); wGain.connect(master);

      // 哇呜 LFO
      const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = p.tremRate;
      const lfoDepth = ctx.createGain(); lfoDepth.gain.value = p.tremDepth;
      lfo.connect(lfoDepth); lfoDepth.connect(master.gain);

      // 淡入淡出避免爆音
      master.gain.setValueAtTime(0, 0);
      master.gain.linearRampToValueAtTime(p.vol * 0.9, 0.15);
      master.gain.setValueAtTime(p.vol * 0.9, seconds - 0.2);
      master.gain.linearRampToValueAtTime(0, seconds);
      master.connect(ctx.destination);

      nSrc.start(); osc.start(); wh.start(); lfo.start();
      const rendered = await ctx.startRendering();
      return analyze(rendered, sr);
    }

    const r1500 = await renderRpm(1500);
    const r3000 = await renderRpm(3000);
    const r4500 = await renderRpm(4500);
    const r100 = await renderRpm(100);   // 低于阈值 → 应近静音
    return { r100, r1500, r3000, r4500 };
  })()`);

  console.log('离线渲染结果:');
  console.log('  100 RPM :', JSON.stringify(result.r100), '(应为静音)');
  console.log('  1500 RPM:', JSON.stringify(result.r1500));
  console.log('  3000 RPM:', JSON.stringify(result.r3000));
  console.log('  4500 RPM:', JSON.stringify(result.r4500));

  let pass = true;
  const { r100, r1500, r3000, r4500 } = result;
  if (r100.rms > 0.002) { console.log('FAIL: 低速应近静音'); pass = false; }
  if (!(r1500.rms > r100.rms * 10)) { console.log('FAIL: 1500RPM 应明显有声'); pass = false; }
  if (!(r3000.rms > r1500.rms * 3)) { console.log('FAIL: 响度应随转速上升 (1500<3000)'); pass = false; }
  if (!(r4500.rms > r3000.rms * 2)) { console.log('FAIL: 响度应随转速上升 (3000<4500)'); pass = false; }
  if (!(r3000.zeroCrossFreq > r1500.zeroCrossFreq)) { console.log('FAIL: 音调应随转速上升 (1500<3000)'); pass = false; }
  if (!(r4500.zeroCrossFreq > r3000.zeroCrossFreq)) { console.log('FAIL: 音调应随转速上升 (3000<4500)'); pass = false; }

  console.log('\nRESULT:', pass ? 'PASS' : 'FAIL');
  ws.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('crash:', e); process.exit(1); });
