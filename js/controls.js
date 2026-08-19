/**
 * controls.js —— 输入控制
 *
 * 操作映射:
 *  - 鼠标左键按住来回快速拖动  = 搓动竹签(驱动旋转)
 *  - 鼠标右键 / 中键 拖动      = 旋转视角
 *  - 滚轮 / 触摸双指捏合        = 缩放
 *  - 触摸单指来回快速划动      = 搓动
 *  - 触摸双指拖动              = 旋转视角
 *  - 摇一摇(手机)             = 摇晃驱动
 *  - 吹气(麦克风)             = 气流驱动(趣味)
 *
 * 搓动力学:检测指针位移速度,超过阈值后按速度线性注入扭矩;
 * 快速来回(正负交替)会被速度的绝对值自然吸收,搓得越快加得越猛。
 */
export class InputManager {
  constructor(world, physics, opts = {}) {
    this.world = world;
    this.physics = physics;
    this.onTorque = opts.onTorque || (() => {});   // (torqueRadPerSec2, source) 
    this.onGesture = opts.onGesture || (() => {});
    this.rubSensitivity = opts.rubSensitivity ?? 6.5;
    this.rubThreshold = opts.rubThreshold ?? 260;  // px/s,低于此速度视为没在搓

    this._pointer = null;         // 当前搓动指针 {id,x,y,t,lastX,lastY,lastT}
    this._rubSpeed = 0;
    this._orbitPointers = new Map();
    this._lastOrbit = null;
    this._pinchDist = 0;

    // 摇一摇
    this.shakeEnabled = false;
    this._shakeAcc = { x: 0, y: 0, z: 0 };
    this._shakeMag = 0;

    this._bind();
  }

  _bind() {
    const el = this.world.container;

    // ---- 鼠标 ----
    el.addEventListener('pointerdown', (e) => {
      if (e.button === 2 || e.button === 1) {
        // 右键/中键:旋转视角
        this._lastOrbit = { x: e.clientX, y: e.clientY };
        el.setPointerCapture(e.pointerId);
        return;
      }
      // 左键:搓动
      this._pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), lastX: e.clientX, lastY: e.clientY, lastT: performance.now() };
      el.setPointerCapture(e.pointerId);
    });

    el.addEventListener('pointermove', (e) => {
      if (this._lastOrbit && (e.buttons & 6)) {
        // 旋转视角
        const dx = e.clientX - this._lastOrbit.x;
        const dy = e.clientY - this._lastOrbit.y;
        if (Math.abs(dx) + Math.abs(dy) > 0) {
          this.world.rotateBy(dx, dy);
        }
        this._lastOrbit = { x: e.clientX, y: e.clientY };
        return;
      }
      if (this._pointer && e.pointerId === this._pointer.id) {
        const now = performance.now();
        const dt = Math.max(now - this._pointer.lastT, 1);
        const dx = e.clientX - this._pointer.lastX;
        const dy = e.clientY - this._pointer.lastY;
        // 用速度绝对值驱动(来回搓动都算)
        const speed = Math.sqrt(dx * dx + dy * dy) / dt * 1000; // px/s
        this._rubSpeed = speed * 0.75 + this._rubSpeed * 0.25;
        this._pointer.x = e.clientX; this._pointer.y = e.clientY;
        this._pointer.lastX = e.clientX; this._pointer.lastY = e.clientY;
        this._pointer.lastT = now;
        this._pointer.t = now;
      }
    });

    const endPointer = (e) => {
      if (this._pointer && e.pointerId === this._pointer.id) this._pointer = null;
      if (this._lastOrbit && (e.button === 2 || e.button === 1)) this._lastOrbit = null;
      this._orbitPointers.delete(e.pointerId);
      if (this._orbitPointers.size < 2) this._pinchDist = 0;
    };
    el.addEventListener('pointerup', endPointer);
    el.addEventListener('pointercancel', endPointer);

    // ---- 滚轮缩放 ----
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.world.zoomBy(Math.pow(1.0015, e.deltaY));
    }, { passive: false });

    // ---- 触摸(双指旋转/缩放,单指搓动) ----
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length >= 2) {
        this._pointer = null;
        this._orbitPointers.clear();
        for (const t of e.touches) this._orbitPointers.set(t.identifier, { x: t.clientX, y: t.clientY });
        const [a, b] = [...this._orbitPointers.values()];
        this._pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        this._lastOrbit = null;
      }
    }, { passive: true });

    el.addEventListener('touchmove', (e) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
        const cur = new Map();
        for (const t of e.touches) cur.set(t.identifier, { x: t.clientX, y: t.clientY });
        // 旋转
        let rotX = 0, rotY = 0;
        for (const [id, p] of cur) {
          const prev = this._orbitPointers.get(id);
          if (prev) { rotX += p.x - prev.x; rotY += p.y - prev.y; }
        }
        rotX /= cur.size; rotY /= cur.size;
        this.world.rotateBy(rotX, rotY);
        // 缩放
        const [a, b] = [...cur.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this._pinchDist > 0) this.world.zoomBy(this._pinchDist / d);
        this._pinchDist = d;
        this._orbitPointers = cur;
      }
    }, { passive: false });

    // ---- 摇一摇 ----
    window.addEventListener('devicemotion', (e) => {
      if (!this.shakeEnabled) return;
      const a = e.accelerationIncludingGravity || e.acceleration || { x: 0, y: 0, z: 0 };
      const mag = Math.hypot(a.x, a.y, a.z);
      this._shakeMag = mag;
      // 与重力基线(约9.8)的偏差越大=摇得越猛
      this._shakeDelta = Math.max(0, mag - 9.2) / 3;
    });

    // 键盘(桌面备用):按住空格/方向键加速
    this._keys = new Set();
    window.addEventListener('keydown', (e) => {
      if ([' ', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        this._keys.add(e.key);
        if (e.key === ' ') e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => this._keys.delete(e.key));

    // 阻止右键菜单
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** 每帧调用:根据输入计算并注入扭矩 */
  update(dt) {
    // 1) 鼠标/触摸搓动
    let rub = 0;
    if (this._pointer) {
      const since = performance.now() - this._pointer.t;
      // 停止移动 90ms 后认为搓动停止(避免捏着不动也加速)
      if (since < 90) rub = this._rubSpeed;
      else this._rubSpeed *= 0.85;
    }
    // 键盘
    if (this._keys.has(' ') || this._keys.has('ArrowUp')) rub = Math.max(rub, 900);
    if (this._keys.has('ArrowDown')) this.physics.applyImpulse(-this.physics.maxOmega * 0.02);

    // 2) 摇一摇
    let shake = 0;
    if (this.shakeEnabled) {
      shake = Math.min(this._shakeDelta || 0, 1.4);
      this._shakeDelta = 0;
    }

    // 3) 吹气
    let blow = 0;
    if (this.blowLevel) blow = Math.min(this.blowLevel, 1);

    const total = rub + shake * 1400 + blow * 1200;
    if (rub > this.rubThreshold || shake > 0.05 || blow > 0.02) {
      const torque = (rub > this.rubThreshold ? (rub - this.rubThreshold) * this.rubSensitivity * 0.6 : 0)
                   + shake * 1200 + blow * 1000;
      this.physics.applyImpulse(torque * dt);
      this.onTorque(torque, { rub, shake, blow });
    }
  }

  /** 由 main 注入麦克风吹气强度(0~1) */
  setBlowLevel(level) { this.blowLevel = level; }
}
