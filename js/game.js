/**
 * game.js —— 挑战玩法与计分
 *
 * 模式1「连鸣挑战」:累计竹知了"持续鸣叫"时长(转速 > 900 RPM 视为鸣叫)。
 *   得分 = 总鸣响秒数;断档(转速跌破阈值)时连鸣计时重置,但总分保留。
 *   最好成绩存 localStorage。
 *
 * 模式2「极速挑战」:60 秒内冲击最高转速,得分 = 峰值 RPM。
 *
 * 两个模式并行统计,切 tab 只看对应展示;任何模式破纪录都会弹提示。
 */
const BEST_KEY = 'zhuzhiliao_best_v1';

export class ChallengeGame {
  constructor({ onStats, onRecord, onToast }) {
    this.mode = 'sing';
    this.onStats = onStats || (() => {});
    this.onRecord = onRecord || (() => {});
    this.onToast = onToast || (() => {});

    // 鸣叫阈值(RPM):低于此转速竹片不发声
    this.singThreshold = 900;

    // 状态
    this.totalSing = 0;       // 累计鸣响秒数
    this.streak = 0;          // 当前连鸣
    this.maxStreak = 0;       // 本次历史最长连鸣
    this.peakRpm = 0;         // 本次峰值转速
    this.best = this._load();

    this._spinCountdown = 60;
    this._spinActive = false;
    this._singing = false;
  }

  _load() {
    try {
      const raw = localStorage.getItem(BEST_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        return { sing: d.sing || 0, spin: d.spin || 0, spinCount: d.spinCount || 0 };
      }
    } catch (e) { /* ignore */ }
    return { sing: 0, spin: 0, spinCount: 0 };
  }

  _save() {
    try { localStorage.setItem(BEST_KEY, JSON.stringify(this.best)); } catch (e) { /* ignore */ }
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'spin') this._spinActive = true;
    this._emit();
  }

  /** 每帧调用 */
  update(dt, rpm) {
    const abs = Math.abs(rpm);
    this.peakRpm = Math.max(this.peakRpm, abs);

    // ---- 连鸣统计 ----
    if (abs >= this.singThreshold) {
      this.totalSing += dt;
      this.streak += dt;
      this.maxStreak = Math.max(this.maxStreak, this.streak);
      if (!this._singing) {
        this._singing = true;
        this.onToast('🔊 竹知了叫起来啦!');
      }
    } else {
      this._singing = false;
      if (this.streak >= 3) this.onToast(`⏸️ 连鸣中断,本次共 ${this.streak.toFixed(1)}s`);
      this.streak = 0;
    }

    // ---- 极速计时 ----
    if (this._spinActive) {
      this._spinCountdown -= dt;
      if (this._spinCountdown <= 1e-6) {  // 容差,避免浮点误差卡住结束
        this._spinCountdown = 60;
        this._spinActive = false;
        const score = Math.round(this.peakRpm);
        this._finishSpin(score);
      }
    }

    this._emit();
  }

  _finishSpin(score) {
    this.best.spinCount += 1;
    const isRecord = score > this.best.spin;
    if (isRecord) {
      this.best.spin = score;
      this._save();
      this.onRecord(`⚡ 极速挑战新纪录:${score} RPM!`);
    } else {
      this.onRecord(`⚡ 极速挑战结束:峰值 ${score} RPM(最好 ${this.best.spin})`);
    }
    this.peakRpm = 0;
  }

  /** 重置本次成绩(不影响历史最好) */
  reset() {
    this.totalSing = 0;
    this.streak = 0;
    this.maxStreak = 0;
    this.peakRpm = 0;
    this._spinCountdown = 60;
    this._spinActive = false;
    this._emit();
  }

  _emit() {
    const spinLeft = this._spinActive ? Math.max(0, this._spinCountdown) : null;
    this.onStats({
      mode: this.mode,
      totalSing: this.totalSing,
      streak: this.streak,
      maxStreak: this.maxStreak,
      peakRpm: this.peakRpm,
      bestSing: this.best.sing,
      bestSpin: this.best.spin,
      spinLeft,
    });
  }

  /** 提交总鸣响成绩(破纪录时调用,由 main 在合适时机触发) */
  commitSing() {
    const score = this.totalSing;
    if (score > this.best.sing) {
      this.best.sing = score;
      this._save();
      this.onRecord(`🎵 连鸣挑战新纪录:${score.toFixed(1)}s!`);
    }
  }
}
