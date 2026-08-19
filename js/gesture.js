/**
 * gesture.js —— MediaPipe Hands 手势搓动控制
 *
 * 原理:通过摄像头检测手掌,把"手掌在画面中来回搓动/画圈"的速度映射为竹签扭矩。
 *   - 检测到手后,跟踪掌心(landmark 0)与中指根部(landmark 9)的位移速度;
 *   - 手掌快速来回移动 = 搓动 → 速度映射为扭矩;
 *   - 手掌画圈(角速度)也叠加进去,贴近真实"转手腕搓竹签"的动作;
 *   - 握拳(指尖弯曲)时视为"握住竹签搓",加成更高。
 * 模型加载失败/摄像头被拒时优雅降级,不影响其他控制方式。
 */
export class HandGesture {
  constructor(opts = {}) {
    this.onState = opts.onState || (() => {});   // (statusText, active)
    this.vision = null;
    this.landmarker = null;
    this.video = null;
    this.stream = null;
    this.active = false;
    this.running = false;
    this._torque = 0;
    this._lastTime = 0;
    this._lastPalm = null;
    this._angle = 0;
    this._fist = 0;

    // 资源策略(经实测确定):
    //   - 手势 bundle 与手部模型:CDN 优先(jsdelivr / Google Storage),本地 /vendor/ 回退 —— 均可跨域加载
    //   - MediaPipe wasm:必须同源本地加载(CDN 跨域 wasm 会被 Emscripten 实例化失败,已验证不可行)
    //     → wasm 从 /vendor/ 加载;若缺失(克隆后未运行 setup-vendor.js)则友好提示引导
    this._cdn = {
      visionUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs',
      modelUrl:  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    };
    this._local = {
      visionUrl: '/vendor/vision_bundle.mjs',
      wasmDir:   '/vendor/',
      modelUrl:  '/vendor/hand_landmarker.task',
    };
    this._visionUrl = this._cdn.visionUrl;
    this._modelUrl = this._cdn.modelUrl;
    this._wasmDir = this._local.wasmDir;   // wasm 恒走本地
    this._usedCdn = true;
  }

  /** 当前是否在使用 CDN 资源(供 UI 提示) */
  get usingCdn() { return this._usedCdn; }

  /** 检测本地 wasm 是否就绪(克隆后需运行 setup-vendor.js 生成 /vendor/) */
  async checkWasmReady() {
    try {
      const r = await fetch(this._local.wasmDir + 'vision_wasm_internal.wasm', { method: 'HEAD' });
      return r.ok;
    } catch (e) {
      return false;
    }
  }

  async init() {
    // 前置检查:wasm 必须本地可用(MediaPipe 硬限制)
    if (!(await this.checkWasmReady())) {
      console.warn('未找到本地 MediaPipe wasm(/vendor/),手势功能不可用');
      this.onState('⚠️ 手势需先运行:node setup-vendor.js(一次性下载约18MB)', false);
      return false;
    }
    // 加载策略:bundle 与模型先 CDN 后本地,各尝试 GPU → CPU 两次
    const sources = [
      { name: 'CDN',    urls: this._cdn,  usedCdn: true },
      { name: '本地',    urls: this._local, usedCdn: false },
    ];
    const delegates = ['GPU', 'CPU'];

    for (const src of sources) {
      for (const delegate of delegates) {
        try {
          // cache-bust:避免浏览器复用旧模块实例导致 wasm 加载错乱
          const bust = '?v=' + Date.now();
          this._visionUrl = src.urls.visionUrl;
          this._modelUrl = src.urls.modelUrl;
          this._wasmDir = this._local.wasmDir;  // wasm 恒为本地
          this._usedCdn = src.usedCdn;
          this.vision = await import(/* @vite-ignore */ this._visionUrl + bust);
          const { HandLandmarker, FilesetResolver } = this.vision;
          const fileset = await FilesetResolver.forVisionTasks(this._wasmDir);
          this.landmarker = await HandLandmarker.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath: this._modelUrl,
              delegate,
            },
            runningMode: 'VIDEO',
            numHands: 1,
            minHandDetectionConfidence: 0.5,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          });
          this._delegate = delegate;
          return true;
        } catch (err) {
          console.warn(`手势资源加载失败(${src.name}/${delegate}):`, err && err.message ? err.message : String(err));
          this.landmarker = null;
          this.vision = null;
        }
      }
    }
    this.onState('手势模型加载失败,请检查网络或浏览器兼容性', false);
    return false;
  }

  /** 传入外部 video 元素与流(由 main 统一管理摄像头) */
  start(video, stream) {
    if (this.running) return true;
    this.video = video;
    this.stream = stream;
    this.active = true;
    this.running = true;
    this._lastTime = performance.now();
    this._lastPalm = null;
    this._prevAngle = null;
    this._loop();
    this.onState('手势已启用:手掌来回搓动', true);
    return true;
  }

  async ensureModel() {
    if (this.landmarker) return true;
    return this.init();
  }

  stop() {
    this.running = false;
    this.active = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video = null;
    this._torque = 0;
  }

  _loop() {
    if (!this.running) return;
    const detect = async () => {
      if (!this.landmarker || !this.video || this.video.readyState < 2) return;
      const now = performance.now();
      try {
        const res = this.landmarker.detectForVideo(this.video, now);
        this._handleResult(res);
      } catch (err) {
        // 检测失败忽略,继续下一帧
      }
    };
    // 每 ~66ms 检测一次(约15fps),避免手机发热
    detect();
    this._timer = setTimeout(() => this._loop(), 66);
  }

  _handleResult(res) {
    const now = performance.now();
    const dt = Math.max((now - this._lastTime) / 1000, 0.016);
    this._lastTime = now;

    if (!res.landmarks || res.landmarks.length === 0) {
      // 手离开画面 → 扭矩清零
      this._torque = 0;
      this._lastPalm = null;
      this.onState('未检测到手', false);
      return;
    }

    const lm = res.landmarks[0];
    // 掌心:0=腕部,9=中指根部 → 取两者中点作为"手掌中心"
    const wrist = lm[0], mid = lm[9];
    const palmX = (wrist.x + mid.x) / 2;
    const palmY = (wrist.y + mid.y) / 2;

    // 位移速度(归一化坐标/秒,放大到屏幕速度)
    let speed = 0;
    if (this._lastPalm) {
      const dx = palmX - this._lastPalm.x;
      const dy = palmY - this._lastPalm.y;
      const dist = Math.hypot(dx, dy);
      speed = dist / dt; // normalized units per second
    }
    this._lastPalm = { x: palmX, y: palmY };

    // 画圈检测:掌心相对"最近若干帧质心"的角度变化率(角速度)
    this._angle = Math.atan2(palmY - 0.5, palmX - 0.5);
    if (this._prevAngle != null) {
      let da = this._angle - this._prevAngle;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      this._angularVel = da / dt; // rad/s
    }
    this._prevAngle = this._angle;

    // 握拳检测:指尖(8,12,16,20)到腕部的平均距离 / 掌宽
    const tipDists = [8, 12, 16, 20].map((i) => {
      const t = lm[i];
      return Math.hypot(t.x - wrist.x, t.y - wrist.y);
    });
    const avg = tipDists.reduce((a, b) => a + b, 0) / tipDists.length;
    const span = Math.hypot(lm[5].x - wrist.x, lm[5].y - wrist.y); // 掌宽参考
    const fist = Math.max(0, 1 - avg / Math.max(span, 0.05));      // 0=张开 1=握拳
    this._fist = fist;

    // 合成驱动速度:线性移动 + 画圈角速度(半径权重)
    const linearSpeed = speed * 8;                                  // 归一化→屏幕速度
    const circleSpeed = Math.abs(this._angularVel || 0) * 0.9;
    const drive = linearSpeed + circleSpeed;

    // 握拳加成:握拳视为"抓住竹签搓",驱动力 ×(1 + fist)
    const boost = 1 + fist * 1.2;

    // 映射为扭矩信号(与鼠标搓动同一量纲)
    this._torque = drive * 18 * boost;

    // 状态提示
    const stateText = fist > 0.6
      ? `✊ 握拳搓动中 · 驱动 ${Math.round(this._torque)}`
      : `🖐 手掌驱动 ${Math.round(this._torque)}`;
    this.onState(stateText, this._torque > 0);
  }

  /** 每帧由主循环取扭矩(rad/s² 量纲的冲量速率,乘以 dt 注入) */
  get torque() { return this._torque; }
}
