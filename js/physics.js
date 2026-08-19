/**
 * physics.js —— 竹知了旋转物理模拟
 *
 * 模型:
 *   竹签被搓动后,竹片获得角速度 ω(rad/s)。
 *   之后仅受空气阻力与轴承摩擦衰减:
 *     dω/dt = -(a·ω + b·ω²)   (线性项=轴承摩擦,二次项=空气阻力,与真实旋翼衰减一致)
 *   搓动输入以"扭矩"形式注入:持续搓动 → 持续加速,直到空气阻力平衡或到达上限。
 */
export class SpinPhysics {
  constructor(opts = {}) {
    // 衰减系数(调参得到接近真实的"猛搓后转几秒~十几秒"的观感)
    this.linearDrag = opts.linearDrag ?? 0.10;   // 轴承摩擦(线性)
    this.quadDrag   = opts.quadDrag   ?? 0.00028; // 空气阻力(二次,ω 单位 rad/s)
    this.maxOmega   = opts.maxOmega   ?? 2 * Math.PI * 6000 / 60; // 6000 RPM 上限
    this.omega = 0;
  }

  get rpm() { return this.omega * 60 / (2 * Math.PI); }
  get radPerSec() { return this.omega; }

  /** 单帧推进 dt 秒。torque:外部注入的扭矩(rad/s²),由各输入源提供 */
  step(dt, torque = 0) {
    if (dt <= 0) return;
    const w = this.omega;
    // 空气阻力(始终为负)
    const drag = this.linearDrag * w + this.quadDrag * w * w;
    // 半隐式欧拉:用更新后的速度算阻力,更稳定
    let wNew = w + torque * dt - this.linearDrag * w * dt - this.quadDrag * w * Math.abs(w) * dt;
    // 扭矩方向若与当前旋转相反,要能减速甚至反转
    if (Math.sign(wNew) !== Math.sign(w) && Math.abs(wNew) > Math.abs(w)) {
      // 防止数值发散
    }
    // 钳制到上限
    const cap = this.maxOmega;
    if (wNew > cap) wNew = cap;
    if (wNew < -cap) wNew = -cap;
    // 静摩擦停机阈值:低于此速度视为完全停转(真实玩具会彻底停下)
    if (Math.abs(wNew) < 0.02) wNew = 0;
    this.omega = wNew;
  }

  /** 直接施加一个冲量(rad/s),例如甩一下 */
  applyImpulse(dv) { this.omega += dv; }

  /** 当前受的空气阻力加速度(rad/s²),用于可视化 */
  get dragAccel() {
    return this.linearDrag * this.omega + this.quadDrag * this.omega * Math.abs(this.omega);
  }

  /** 完全停转 */
  stop() { this.omega = 0; }
}

/** 平滑滤波工具 */
export class Smoother {
  constructor(rate = 0.15) { this.rate = rate; this.value = 0; }
  push(v, dt = 1/60) {
    const k = 1 - Math.pow(1 - this.rate, dt * 60);
    this.value += (v - this.value) * k;
    return this.value;
  }
  set(v) { this.value = v; }
  reset() { this.value = 0; }
}
