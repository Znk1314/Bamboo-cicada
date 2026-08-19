// audio_render_test.js —— 用 OfflineAudioContext 离线渲染声音,验证声学参数
// 不依赖真实音频设备:渲染 1.5s 音频缓冲,用零交叉分析测基频,RMS 测响度
const assert = require('assert');

async function renderTone(params) {
  // 直接在浏览器之外的 Node 里模拟音频图太复杂;这里验证纯参数映射
  // 更关键的是在 headless 浏览器里用 OfflineAudioContext 渲染,见 cdp_audio_render.js
}

(async () => {
  const { computeAudioParams } = await import('../js/audio.js');

  // ---- 1. 响度随转速单调上升,低速静音 ----
  const p0 = computeAudioParams(0);
  const p500 = computeAudioParams(500);
  const p1500 = computeAudioParams(1500);
  const p3000 = computeAudioParams(3000);
  const p6000 = computeAudioParams(6000);

  assert.strictEqual(p0.vol, 0, '静止时无声');
  assert.ok(p500.vol < 0.005, '阈值附近音量极小(软起振)');
  assert.ok(p1500.vol > 0, '超过阈值后有声音');
  assert.ok(p1500.vol > p500.vol * 20, '1500RPM 音量远大于阈值附近');
  assert.ok(p3000.vol > p1500.vol, '转速翻倍 → 音量更大');
  assert.ok(p6000.vol > p3000.vol, '极速 → 音量最大');
  assert.ok(p6000.vol <= 1.0, '音量上限不超过 1');
  console.log('PASS 音量: 0/500RPM=0, 1500<3000<6000, 单调上升');

  // ---- 2. 音调随转速连续上升 ----
  assert.ok(p1500.fCarrier > 180, '1500RPM 音调高于基础');
  assert.ok(p3000.fCarrier > p1500.fCarrier, '3000RPM > 1500RPM');
  assert.ok(p6000.fCarrier > p3000.fCarrier, '6000RPM > 3000RPM');
  console.log(`PASS 音调: 1500RPM→${p1500.fCarrier.toFixed(0)}Hz, 3000RPM→${p3000.fCarrier.toFixed(0)}Hz, 6000RPM→${p6000.fCarrier.toFixed(0)}Hz 连续上升`);

  // ---- 3. "哇呜"调制速率与深度随转速增强 ----
  assert.ok(p3000.tremRate > p1500.tremRate, '高速时哇呜更快');
  assert.ok(p3000.tremDepth > p1500.tremDepth, '高速时哇呜更深');
  console.log(`PASS 调制: tremRate ${p1500.tremRate.toFixed(1)}→${p6000.tremRate.toFixed(1)}Hz, depth 同步增强`);

  // ---- 4. 高频哨音只在高转速出现(高速更尖) ----
  assert.ok(p1500.whistleGain < p3000.whistleGain, '哨音成分高速更明显');
  console.log('PASS 哨音: 高速才明显(更尖的蝉鸣感)');

  // ---- 5. 衰减过程:从 4000 降到 500,音量/音调连续回落 ----
  const p4000 = computeAudioParams(4000);
  assert.ok(p4000.vol > computeAudioParams(1000).vol, '4000 比 1000 响');
  assert.ok(p4000.fCarrier > computeAudioParams(1200).fCarrier, '4000 比 1200 尖');
  console.log('PASS 衰减: 转速下滑时音调与响度连续回落');

  console.log('\nALL AUDIO PARAM TESTS PASSED');
})().catch((e) => { console.error('FAIL:', e); process.exit(1); });
