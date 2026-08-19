/**
 * main.js —— 竹知了 3D 仿真 · 主入口
 *
 * 组装:3D 场景 + 旋转物理 + 实时合成音效 + 多通道输入 + 挑战玩法
 */
import { World } from './scene.js';
import { SpinPhysics } from './physics.js';
import { BambooCicadaAudio } from './audio.js';
import { InputManager } from './controls.js';
import { HandGesture } from './gesture.js';
import { ChallengeGame } from './game.js';

const $ = (id) => document.getElementById(id);

class App {
  constructor() {
    this.world = null;
    this.physics = new SpinPhysics();
    this.audio = new BambooCicadaAudio();
    this.game = new ChallengeGame({
      onStats: (s) => this._renderStats(s),
      onRecord: (msg) => this._toast(msg),
      onToast: (msg) => this._toast(msg),
    });
    this.gesture = new HandGesture({
      onState: (text, on) => this._setCameraStatus(text, on),
    });
    this.muted = false;
    this._lastT = performance.now();
    this._elapsed = 0;

    this._bindUI();
  }

  /** 用户点击"进入"后启动一切(必须用户手势以解锁音频) */
  start() {
    $('start-overlay').classList.add('hidden');
    this.world = new World($('scene-container'));
    this.input = new InputManager(this.world, this.physics, {
      onTorque: () => {},
    });

    this.audio.ensure();
    this._lastT = performance.now();
    requestAnimationFrame((t) => this._loop(t));
    this._toast('🪈 开始搓动竹签吧!按住画面快速来回拖动');
  }

  _loop(now) {
    const dt = Math.min((now - this._lastT) / 1000, 0.05);
    this._lastT = now;
    this._elapsed += dt;

    // 1) 输入 → 扭矩
    if (this.input) this.input.update(dt);

    // 2) 手势驱动
    if (this.gesture.active && this.gesture.torque > 0) {
      this.physics.applyImpulse(this.gesture.torque * dt * 0.9);
    }

    // 3) 物理推进(空气阻力衰减)
    this.physics.step(dt);

    // 4) 声音跟随转速
    const rpm = this.physics.rpm;
    this.audio.update(rpm);

    // 5) 视觉
    this.world.update(dt, this._elapsed, this.physics.omega);

    // 6) 游戏统计
    this.game.update(dt, rpm);

    // 7) 吹气轮询
    this._pollMic();

    // 8) HUD
    this._renderRpm(rpm);

    requestAnimationFrame((t) => this._loop(t));
  }

  // ================= UI =================

  _bindUI() {
    $('btn-start').addEventListener('click', () => this.start());

    $('btn-camera').addEventListener('click', () => this._toggleCamera());
    $('btn-shake').addEventListener('click', () => this._toggleShake());
    $('btn-mic').addEventListener('click', () => this._toggleMic());
    $('btn-close-camera').addEventListener('click', () => this._toggleCamera());

    $('btn-reset').addEventListener('click', () => {
      this.game.reset();
      this._toast('🔄 本次成绩已重置');
    });
    $('btn-howto').addEventListener('click', () => $('howto-overlay').classList.remove('hidden'));
    $('btn-close-howto').addEventListener('click', () => $('howto-overlay').classList.add('hidden'));

    document.querySelectorAll('.challenge-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.challenge-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.game.setMode(btn.dataset.mode);
        this._renderStats(); // 立即刷新文案
      });
    });

    $('sound-state').addEventListener('click', () => this._toggleMute());
  }

  _toggleMute() {
    this.muted = !this.muted;
    this.audio.setMuted(this.muted);
    $('sound-state').textContent = this.muted ? '🔇' : '🔊';
  }

  async _toggleCamera() {
    const btn = $('btn-camera');
    const view = $('camera-view');
    if (this.gesture.active) {
      this.gesture.stop();
      if (this._camStream) {
        this._camStream.getTracks().forEach((t) => t.stop());
        this._camStream = null;
      }
      $('camera-video').srcObject = null;
      view.classList.add('hidden');
      btn.classList.remove('active');
      this._toast('📷 手势控制已关闭');
      return;
    }
    btn.classList.add('active');
    view.classList.remove('hidden');
    view.classList.remove('ready');
    $('camera-status').textContent = '正在加载手势模型…';
    try {
      // 先确保模型就绪(可能耗时,先提示)
      const modelOk = await this.gesture.ensureModel();
      if (!modelOk) throw new Error('model');
      $('camera-status').textContent = '正在连接摄像头…';
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      this._camStream = stream;
      const video = $('camera-video');
      video.srcObject = stream;
      await video.play();
      view.classList.add('ready');
      const ok = await this.gesture.start(video, stream);
      if (!ok) {
        view.classList.add('hidden');
        btn.classList.remove('active');
      }
    } catch (err) {
      console.error(err);
      $('camera-status').textContent = err.message === 'model' ? '手势模型加载失败' : '摄像头授权失败';
      view.classList.add('hidden');
      btn.classList.remove('active');
      if (this._camStream) {
        this._camStream.getTracks().forEach((t) => t.stop());
        this._camStream = null;
      }
      this._toast('❌ 无法启动手势控制');
    }
  }

  async _toggleShake() {
    const btn = $('btn-shake');
    if (!this.input) { this._toast('⚠️ 请先点击「进入」'); return; }
    if (this.input.shakeEnabled) {
      this.input.shakeEnabled = false;
      btn.classList.remove('active');
      this._toast('📳 摇一摇已关闭');
      return;
    }
    // iOS 13+ 需要用户授权 devicemotion
    try {
      if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        const perm = await DeviceMotionEvent.requestPermission();
        if (perm !== 'granted') {
          this._toast('❌ 摇一摇权限被拒绝');
          return;
        }
      }
      this.input.shakeEnabled = true;
      btn.classList.add('active');
      this._toast('📳 摇一摇已开启:摇晃手机驱动旋转');
    } catch (err) {
      this._toast('❌ 无法开启摇一摇');
    }
  }

  async _toggleMic() {
    const btn = $('btn-mic');
    if (this._micAnalyser) {
      this._micStream.getTracks().forEach((t) => t.stop());
      this._micAnalyser = null;
      btn.classList.remove('active');
      if (this.input) this.input.setBlowLevel(0);
      this._toast('🎤 吹气控制已关闭');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = this.audio.ctx || new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      this._micStream = stream;
      this._micAnalyser = analyser;
      this._micBuf = new Uint8Array(analyser.frequencyBinCount);
      btn.classList.add('active');
      this._toast('🎤 吹气控制已开启:对着麦克风吹气驱动');
    } catch (err) {
      this._toast('❌ 无法使用麦克风');
    }
  }

  _setCameraStatus(text, on) {
    const el = $('camera-status');
    if (!el) return;
    el.textContent = text;
    el.parentElement.classList.toggle('pulse', on);
  }

  _renderRpm(rpm) {
    $('rpm-value').textContent = Math.round(Math.abs(rpm));
    // 声音状态灯
    $('sound-state').textContent = this.muted ? '🔇' : (Math.abs(rpm) > 500 ? '🔊' : '🔉');
  }

  _renderStats(s) {
    if (!s) s = this.game; // fallback
    const isSpin = s.mode === 'spin';
    $('stat-label').textContent = isSpin ? '本次峰值转速' : '累计鸣响';
    $('stat-value').textContent = isSpin
      ? `${Math.round(s.peakRpm)} RPM`
      : `${s.totalSing.toFixed(1)}s`;
    $('stat-streak-label').textContent = isSpin ? '剩余时间' : '当前连鸣';
    $('stat-streak').textContent = isSpin
      ? (s.spinLeft != null ? `${Math.ceil(s.spinLeft)}s` : '已结束')
      : `${s.streak.toFixed(1)}s`;
    $('stat-best').textContent = isSpin
      ? `${Math.round(s.bestSpin)} RPM`
      : `${s.bestSing.toFixed(1)}s`;
  }

  _toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden', 'show');
    // 强制重启动画
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.add('hidden'), 3100);
  }

  /** 每帧读取麦克风吹气强度并注入 */
  _pollMic() {
    if (!this._micAnalyser || !this.input) return;
    this._micAnalyser.getByteFrequencyData(this._micBuf);
    let sum = 0;
    for (let i = 0; i < this._micBuf.length; i++) sum += this._micBuf[i];
    const avg = sum / this._micBuf.length;
    // 低频段权重更大(吹气主要是低频能量)
    const level = Math.max(0, (avg - 14) / 90);
    this.input.setBlowLevel(Math.min(level, 1));
  }
}

// ---- 启动 ----
window.addEventListener('DOMContentLoaded', () => {
  window.__APP__ = new App();
  // 检测 WebGL 支持
  const test = document.createElement('canvas');
  const gl = test.getContext('webgl2') || test.getContext('webgl');
  if (!gl) {
    document.getElementById('start-overlay').innerHTML =
      '<div id="start-card"><h1>😢</h1><p>当前浏览器不支持 WebGL,无法运行 3D 仿真。<br>请更换 Chrome / Edge / Safari 最新版。</p></div>';
  }
});
