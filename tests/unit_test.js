// unit_test.js —— 对物理与计分逻辑做无 DOM 依赖的单元验证
const assert = require('assert');

(async () => {
  // ---- 物理模块 ----
  const { SpinPhysics, Smoother } = await import('../js/physics.js');
  const p = new SpinPhysics();
  assert.strictEqual(p.rpm, 0, '初始转速应为0');
  assert.ok(Math.abs(p.maxOmega - 2 * Math.PI * 100) < 1e-6, '6000 RPM = 628.3 rad/s');

  // 施加冲量后转速上升
  p.applyImpulse(100);
  assert.ok(p.radPerSec > 0, '施加冲量后应旋转');
  const rpmAfter = p.rpm;

  // 无外部扭矩时,空气阻力应使转速单调衰减到 0
  let prev = p.omega;
  let mono = true;
  for (let i = 0; i < 6000; i++) {
    p.step(1 / 60);
    if (p.omega > prev + 1e-9) mono = false;
    prev = p.omega;
    if (p.omega === 0) break;
  }
  assert.ok(mono, '无扭矩时转速应单调衰减');
  assert.strictEqual(p.omega, 0, '长时间后应完全停止');
  console.log('PASS physics: 冲量 -> 单调衰减 -> 停转');

  // 衰减曲线:二次阻力主导 → 高速衰减快,低速衰减慢
  const p2 = new SpinPhysics();
  p2.applyImpulse(600); // 接近上限
  let t = 0, rpmAt1s = null, rpmAt3s = null, rpmAt6s = null;
  while (t < 6) {
    p2.step(1 / 60);
    t += 1 / 60;
    if (Math.abs(t - 1) < 0.01) rpmAt1s = p2.rpm;
    if (Math.abs(t - 3) < 0.01) rpmAt3s = p2.rpm;
    if (Math.abs(t - 6) < 0.01) rpmAt6s = p2.rpm;
  }
  console.log(`      衰减曲线: 1s=${rpmAt1s.toFixed(0)}RPM 3s=${rpmAt3s.toFixed(0)}RPM 6s=${rpmAt6s.toFixed(0)}RPM`);
  assert.ok(rpmAt1s > rpmAt3s && rpmAt3s > rpmAt6s, '随时间单调下降');
  assert.ok(rpmAt6s > 0, '6秒后仍在转(符合真实玩具十几秒的观感)');
  assert.ok(rpmAt1s < 5800, '1秒后应明显衰减');

  // 扭矩加速
  const p3 = new SpinPhysics();
  for (let i = 0; i < 120; i++) p3.step(1 / 60, 120); // 持续扭矩 120 rad/s^2
  assert.ok(p3.rpm > 1500 && p3.rpm < 6100, `持续扭矩应提速且被上限/阻力约束,rpm=${p3.rpm.toFixed(0)}`);
  console.log(`PASS physics: 持续扭矩驱动到 ${p3.rpm.toFixed(0)} RPM(被阻力平衡)`);

  // 反转支持
  const p4 = new SpinPhysics();
  p4.applyImpulse(-100);
  assert.ok(p4.omega < 0, '负冲量应反向旋转');
  p4.step(1 / 60);
  console.log('PASS physics: 反向旋转');

  // ---- 计分模块 ----
  const stats = [];
  const records = [];
  const { ChallengeGame } = await import('../js/game.js');
  // localStorage 不存在时不应报错
  const g = new ChallengeGame({
    onStats: (s) => stats.push(s),
    onRecord: (m) => records.push(m),
    onToast: () => {},
  });
  assert.strictEqual(g.best.sing, 0, '初始最好成绩为0');
  g.update(0.5, 1500);
  g.update(0.5, 1500);
  g.update(0.5, 300);
  assert.ok(Math.abs(g.totalSing - 1.0) < 1e-6, '转速>900持续1秒 → 累计鸣响1秒');
  assert.strictEqual(g.streak, 0, '跌破阈值连鸣归零');
  g.update(0.5, 2000);
  assert.ok(g.totalSing >= 1.5, '再次鸣叫继续累计');
  g.commitSing();
  assert.ok(g.best.sing >= 1.5, '提交后最好成绩更新');
  g.update(0.5, 2000); // 再来一段
  g.update(0.5, 2000);
  g.commitSing();
  assert.ok(g.best.sing >= 2.5, '更长一段刷新纪录');
  console.log('PASS game: 连鸣累计/断档/纪录刷新');

  // 极速模式
  const g2 = new ChallengeGame({ onStats: () => {}, onRecord: (m) => records.push(m), onToast: () => {} });
  g2.setMode('spin');
  for (let i = 0; i < 60 * 60; i++) g2.update(1 / 60, 3000 + i * 0.01);
  assert.ok(g2.best.spin >= 3000, '极速挑战记录峰值转速');
  assert.ok(records.some((r) => r.includes('极速挑战')), '结束后弹出结果');
  console.log('PASS game: 极速挑战 60s 计时与峰值记录');

  // Smoother
  const s = new Smoother(0.5);
  for (let i = 0; i < 8; i++) s.push(10);
  assert.ok(s.value > 9.5, '平滑器趋近目标值');
  console.log('PASS smoother');

  console.log('\nALL UNIT TESTS PASSED');
})().catch((e) => { console.error('TEST FAILED:', e); process.exit(1); });
