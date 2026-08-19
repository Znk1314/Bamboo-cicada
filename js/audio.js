/**
 * audio.js —— Web Audio API 实时合成竹知了鸣声(零采样音频)
 *
 * 声学建模(依据调研):
 *   1) 旋转的带缝竹片切割空气 → 周期性压力脉动 → 宽带"咝咝"噪声通过带通滤波,
 *      带通中心频率 f_carrier 随转速连续上升(切割频率 ∝ 转速)。
 *   2) 竹片结构振动 → 锯齿波基频成分,提供"嗡鸣"的实体感,频率同样随转速上升。
 *   3) "哇呜——哇呜——" → 幅度调制(tremolo),调制速率与深度随转速增强。
 *   4) 响度 ≈ (rpm)^1.5,低于起振阈值(约 500 RPM)时无声,与真实玩具一致:
 *      搓得越猛越响越尖,慢下来就变闷变低直到消失。
 */
/**
 * 纯函数:转速 → 声音参数映射(可脱离 AudioContext 单元测试)
 * 返回 { vol, fCarrier, tremRate, tremDepth, slowRate, slowDepth, ... }
 */
export function computeAudioParams(rpm) {
  const maxRpm = 6000;
  const abs = Math.abs(rpm);
  const norm = Math.min(abs / maxRpm, 1);
  // 起振阈值 480 RPM;音量在 4500 RPM 左右饱和(再快主要体现为音调更高)
  const voiced = Math.max(0, (abs - 480) / (4500 - 480));
  const vol = Math.pow(Math.min(voiced, 1), 1.35);
  // 载波频率:切割频率随转速连续上升
  const fCarrier = 180 + Math.pow(norm, 1.25) * 2450;
  return {
    norm,
    vol,
    fCarrier,
    oscFreq: Math.max(30, fCarrier * 0.55),
    oscLP: 800 + norm * 5200,
    whistleFreq: Math.max(200, fCarrier * 1.9),
    tremRate: 3.5 + norm * 22,
    tremDepth: vol * (0.10 + norm * 0.28),
    slowRate: 1.8 + norm * 2.6,
    slowDepth: vol * norm * 0.12,
    noiseGain: vol * 0.55,
    oscGain: vol * 0.30,
    whistleGain: vol * Math.pow(norm, 2.2) * 0.10,
  };
}

export class BambooCicadaAudio {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.muted = false;
    this.masterGain = null;
    this.lastRpm = 0;
  }

  /** 必须在用户手势后调用(浏览器自动播放策略) */
  ensure() {
    if (!this.ctx) this._build();
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  _build() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { console.warn('Web Audio 不可用'); return; }
    const ctx = new Ctx();

    // ---- 主输出链:总增益 → 压缩器(防削波) → 扬声器 ----
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 18;
    comp.ratio.value = 8;
    comp.attack.value = 0.002;
    comp.release.value = 0.15;
    this.masterGain.connect(comp);
    comp.connect(ctx.destination);

    // ---- 层1:气流切割噪声(核心"咝咝/呜呜"体) ----
    const noiseBuf = this._makeNoiseBuffer(ctx, 1.0);
    this.noiseSrc = ctx.createBufferSource();
    this.noiseSrc.buffer = noiseBuf;
    this.noiseSrc.loop = true;
    this.bp = ctx.createBiquadFilter();
    this.bp.type = 'bandpass';
    this.bp.frequency.value = 400;
    this.bp.Q.value = 1.4;
    this.noiseGain = ctx.createGain();
    this.noiseGain.gain.value = 0;
    this.noiseSrc.connect(this.bp);
    this.bp.connect(this.noiseGain);
    this.noiseGain.connect(this.masterGain);
    this.noiseSrc.start();

    // ---- 层2:结构振动锯齿波("嗡"的实体感 + 谐波) ----
    this.osc = ctx.createOscillator();
    this.osc.type = 'sawtooth';
    this.osc.frequency.value = 40;
    this.oscLP = ctx.createBiquadFilter();
    this.oscLP.type = 'lowpass';
    this.oscLP.frequency.value = 3000;
    this.oscGain = ctx.createGain();
    this.oscGain.gain.value = 0;
    this.osc.connect(this.oscLP);
    this.oscLP.connect(this.oscGain);
    this.oscGain.connect(this.masterGain);
    this.osc.start();

    // ---- 层3:高频"哨音"泛音(高速时更尖亮的蝉鸣感) ----
    this.whistle = ctx.createOscillator();
    this.whistle.type = 'sine';
    this.whistle.frequency.value = 1200;
    this.whistleGain = ctx.createGain();
    this.whistleGain.gain.value = 0;
    this.whistle.connect(this.whistleGain);
    this.whistleGain.connect(this.masterGain);
    this.whistle.start();

    // ---- "哇呜——哇呜——"幅度调制 LFO ----
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfo.frequency.value = 5;
    this.lfoDepth = ctx.createGain();
    this.lfoDepth.gain.value = 0;   // 深度随转速
    this.lfo.connect(this.lfoDepth);
    this.lfoDepth.connect(this.masterGain.gain);
    this.lfo.start();

    // ---- 缓慢起伏(模仿手搓不均匀导致的"呜~呜~"大包络) ----
    this.lfoSlow = ctx.createOscillator();
    this.lfoSlow.type = 'sine';
    this.lfoSlow.frequency.value = 2.2;
    this.lfoSlowDepth = ctx.createGain();
    this.lfoSlowDepth.gain.value = 0;
    this.lfoSlow.connect(this.lfoSlowDepth);
    this.lfoSlowDepth.connect(this.masterGain.gain);
    this.lfoSlow.start();

    this.ctx = ctx;
    this.started = true;
  }

  _makeNoiseBuffer(ctx, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // 粉噪近似:低通白噪 → 更像风声/切割声
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }
    return buf;
  }

  /**
   * 每帧调用:根据当前转速更新音调/响度/调制
   * rpm: 当前转速(取绝对值,反转也一样叫)
   */
  update(rpm) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const p = computeAudioParams(rpm);

    // 平滑跟随,避免爆音
    const tc = 0.06;
    this.bp.frequency.setTargetAtTime(p.fCarrier, t, tc);
    this.bp.Q.setTargetAtTime(1.1 + p.norm * 0.6, t, tc);
    this.osc.frequency.setTargetAtTime(p.oscFreq, t, tc);
    this.oscLP.frequency.setTargetAtTime(p.oscLP, t, tc);
    this.whistle.frequency.setTargetAtTime(p.whistleFreq, t, tc);

    // 各层增益配比:噪声为主,锯齿为体,哨音高速时才明显
    this.noiseGain.gain.setTargetAtTime(p.noiseGain, t, tc);
    this.oscGain.gain.setTargetAtTime(p.oscGain, t, tc);
    this.whistleGain.gain.setTargetAtTime(p.whistleGain, t, tc);

    // "哇呜"调制:速率与深度随转速上升(4Hz→26Hz),高速时更急促
    this.lfo.frequency.setTargetAtTime(p.tremRate, t, tc);
    this.lfoDepth.gain.setTargetAtTime(p.tremDepth, t, tc);
    this.lfoSlow.frequency.setTargetAtTime(p.slowRate, t, tc);
    this.lfoSlowDepth.gain.setTargetAtTime(p.slowDepth, t, tc);

    // 总音量
    const target = this.muted ? 0 : p.vol * 0.9;
    this.masterGain.gain.setTargetAtTime(target, t, this.started ? 0.07 : 0.02);

    // 记录用于 UI 状态显示
    const wasOn = this.lastRpm > 500;
    const nowOn = Math.abs(rpm) > 500;
    this.lastRpm = Math.abs(rpm);
    return { on: nowOn, wasOn, vol: p.vol, norm: p.norm };
  }

  /** 停止(淡出) */
  stop() {
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
  }

  setMuted(m) {
    this.muted = m;
    if (!this.ctx) return;
    this.masterGain.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02);
  }
}
