/**
 * toy.js —— 竹知了 3D 模型(竹签 + 带缝竹片)
 *
 * 构造还原:一根竹签顶端串一片开缝的薄竹片(双叶瓣)。
 * 质感:程序化生成的竹纹纹理(纤维条纹 + 竹节),凹凸贴图增强立体感。
 * 特效:残影(ghost)叶片 —— 保留最近 N 帧的角度,以半透明叶片重绘,
 *       转速越快残影越长越明显,直观呈现"高速旋转"。
 */
import * as THREE from 'three';

/** 程序化生成竹纹贴图(横向条纹 + 竹节) */
export function makeBambooTexture({ base = '#c9a25c', dark = '#8a6428', light = '#e8cf8a', nodes = 5 } = {}) {
  const w = 256, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');

  // 底色
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);

  // 纵向纤维条纹
  for (let x = 0; x < w; x += 2) {
    const v = 0.6 + Math.random() * 0.5;
    const c = x % 6 < 2 ? dark : base;
    g.fillStyle = c;
    g.globalAlpha = v * 0.35;
    g.fillRect(x, 0, 1, h);
  }
  g.globalAlpha = 1;

  // 纵向高光纤维
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * w;
    const len = 40 + Math.random() * 200;
    g.strokeStyle = light;
    g.globalAlpha = 0.06 + Math.random() * 0.1;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, Math.random() * h);
    g.lineTo(x + (Math.random() - 0.5) * 6, (Math.random() * h + len) % h);
    g.stroke();
  }
  g.globalAlpha = 1;

  // 竹节(横向环)
  for (let i = 0; i < nodes; i++) {
    const y = (h / nodes) * (i + 0.5) + (Math.random() - 0.5) * 10;
    const grad = g.createLinearGradient(0, y - 6, 0, y + 6);
    grad.addColorStop(0, 'rgba(60,40,10,0)');
    grad.addColorStop(0.45, 'rgba(60,40,10,0.55)');
    grad.addColorStop(0.5, 'rgba(30,20,6,0.9)');
    grad.addColorStop(0.55, 'rgba(60,40,10,0.55)');
    grad.addColorStop(1, 'rgba(60,40,10,0)');
    g.fillStyle = grad;
    g.fillRect(0, y - 6, w, 12);
    // 节上细纹
    g.strokeStyle = 'rgba(120,90,40,0.5)';
    g.lineWidth = 1;
    for (let x = 0; x < w; x += 8) {
      g.beginPath();
      g.moveTo(x, y + 1);
      g.quadraticCurveTo(x + 4, y + 5, x + 8, y + 1);
      g.stroke();
    }
  }

  // 顶部渐暗
  const vg = g.createLinearGradient(0, 0, 0, h);
  vg.addColorStop(0, 'rgba(40,28,8,0.35)');
  vg.addColorStop(0.15, 'rgba(40,28,8,0)');
  vg.addColorStop(0.85, 'rgba(40,28,8,0)');
  vg.addColorStop(1, 'rgba(40,28,8,0.35)');
  g.fillStyle = vg;
  g.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 竹片叶片贴图(更浅的竹色) */
function makeBladeTexture() {
  const w = 256, h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  const base = '#e3c97e';
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 2) {
    g.fillStyle = (x % 8 < 3) ? '#caa85c' : base;
    g.globalAlpha = 0.15 + Math.random() * 0.25;
    g.fillRect(x, 0, 1, h);
  }
  g.globalAlpha = 1;
  // 中间开缝区域压暗(视觉提示)
  g.fillStyle = 'rgba(70,48,16,0.25)';
  g.fillRect(w * 0.42, 0, w * 0.16, h);
  // 边缘微卷高光
  const grad = g.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(255,240,200,0.5)');
  grad.addColorStop(0.5, 'rgba(255,240,200,0)');
  grad.addColorStop(1, 'rgba(255,240,200,0.5)');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class BambooCicada {
  constructor() {
    this.group = new THREE.Group();
    this.angle = 0;
    this.bladeAngle = 0;      // 竹片自身微摆动
    this.speedNorm = 0;

    const stickTex = makeBambooTexture();
    // 竹签:细长圆柱,带竹节
    const stickMat = new THREE.MeshStandardMaterial({
      map: stickTex,
      bumpMap: stickTex,
      bumpScale: 0.6,
      roughness: 0.72,
      metalness: 0.02,
    });
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 1.75, 20), stickMat);
    stick.position.y = 0.875;
    stick.castShadow = true;
    this.group.add(stick);

    // 竹签顶部略收细(小倒角圆台)
    const tipMat = new THREE.MeshStandardMaterial({
      map: stickTex, roughness: 0.7, metalness: 0.02, bumpMap: stickTex, bumpScale: 0.5,
    });
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.075, 0.16, 16), tipMat);
    tip.position.y = 1.83;
    this.group.add(tip);

    // ---- 竹片(可旋转部件) ----
    this.bladeGroup = new THREE.Group();
    this.bladeGroup.position.y = 1.9;
    this.group.add(this.bladeGroup);

    const bladeMat = new THREE.MeshStandardMaterial({
      map: makeBladeTexture(),
      roughness: 0.55,
      metalness: 0.03,
      side: THREE.DoubleSide,
      emissive: 0x33270f,
      emissiveIntensity: 0.25,
    });

    // 双叶瓣竹片:一片薄板从中间开缝 → 用两个半片 + 中缝
    const lobeGeo = new THREE.BoxGeometry(0.78, 0.02, 0.5);
    this.lobeL = new THREE.Mesh(lobeGeo, bladeMat);
    this.lobeL.position.x = -0.395;
    this.lobeL.rotation.z = -0.05;
    this.lobeL.castShadow = true;

    this.lobeR = new THREE.Mesh(lobeGeo, bladeMat);
    this.lobeR.position.x = 0.395;
    this.lobeR.rotation.z = 0.05;
    this.lobeR.castShadow = true;

    this.bladeGroup.add(this.lobeL, this.lobeR);

    // 中缝压条(竹片中央的小竹条)
    const midMat = new THREE.MeshStandardMaterial({ color: 0xb08a44, roughness: 0.7 });
    const mid = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.5), midMat);
    mid.position.y = -0.005;
    mid.castShadow = true;
    this.bladeGroup.add(mid);

    // 叶片轻微上翘(真实竹知了竹片微弧,切割空气更响)
    this.bladeGroup.rotation.x = 0.16;

    // ---- 残影系统 ----
    this._ghostCount = 7;
    this._ghostAngles = new Array(this._ghostCount).fill(0);
    this._ghosts = [];
    const ghostMatBase = new THREE.MeshStandardMaterial({
      map: makeBladeTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 0.5,
      emissive: 0x55431c,
      emissiveIntensity: 0.4,
    });
    for (let i = 0; i < this._ghostCount; i++) {
      const mat = ghostMatBase.clone();
      const m = new THREE.Mesh(lobeGeo, mat);
      m.position.x = i % 2 === 0 ? -0.395 : 0.395;
      m.rotation.z = i % 2 === 0 ? -0.05 : 0.05;
      m.visible = false;
      this.bladeGroup.add(m);
      this._ghosts.push(m);
    }
    // 高速模糊圆盘(纯视觉速度感)
    const discTex = this._makeBlurDiscTexture();
    this.blurDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.62, 40),
      new THREE.MeshBasicMaterial({
        map: discTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.blurDisc.rotation.x = Math.PI / 2;
    this.blurDisc.position.y = 0.01;
    this.blurDisc.renderOrder = 2;
    this.bladeGroup.add(this.blurDisc);
  }

  _makeBlurDiscTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d');
    const grad = g.createRadialGradient(size/2, size/2, 10, size/2, size/2, size/2);
    grad.addColorStop(0, 'rgba(255,225,160,0.55)');
    grad.addColorStop(0.4, 'rgba(240,205,130,0.22)');
    grad.addColorStop(0.75, 'rgba(200,160,90,0.08)');
    grad.addColorStop(1, 'rgba(180,140,70,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    // 放射状速度条纹
    g.strokeStyle = 'rgba(255,235,180,0.20)';
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      g.lineWidth = 1.5 + Math.random() * 2;
      g.beginPath();
      g.moveTo(size/2 + Math.cos(a) * 30, size/2 + Math.sin(a) * 30);
      g.lineTo(size/2 + Math.cos(a) * (90 + Math.random() * 40), size/2 + Math.sin(a) * (90 + Math.random() * 40));
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * 每帧调用(由外部主循环驱动)
   * @param omega  当前角速度(rad/s),可正可负
   * @param dt     帧间隔(秒)
   * @param elapsed 累计时间(秒)
   */
  update(omega, dt, elapsed) {
    this._omega = omega;
    this.speedNorm = Math.min(Math.abs(omega) / (2 * Math.PI * 6000 / 60), 1);
    // 驱动旋转
    this.angle += omega * dt;
    this.bladeGroup.rotation.y = this.angle;

    // 竹片因气流微颤(高速时更抖,模拟切割空气的振动)
    const wobble = 0.10 + this.speedNorm * 0.22;
    this.bladeGroup.rotation.x = 0.16 + Math.sin(elapsed * 31 + this.angle * 1.7) * wobble * 0.10;

    // ---- 残影更新 ----
    const n = this._ghostCount;
    // 环状缓冲:每个 ghost 持有"历史上滞后 i+1 帧"的角度
    const hist = this._ghostAngles;
    hist.push(this.angle);
    if (hist.length > n + 1) hist.shift();

    const speedAlpha = Math.min(this.speedNorm * 1.6, 1);
    for (let i = 0; i < n; i++) {
      const idx = Math.max(0, hist.length - 1 - (i + 1) * Math.floor(n / 2 + 1) * 1);
      // 用历史采样:越靠前的残影越旧
      const histIdx = Math.max(0, hist.length - 1 - (i + 1));
      const a = hist[histIdx] ?? this.angle;
      const g = this._ghosts[i];
      g.rotation.y = a;
      const fade = speedAlpha * Math.pow((n - i) / n, 1.6) * 0.32;
      g.material.opacity = fade;
      g.visible = fade > 0.012;
      if (g.visible) g.position.y = 0.002 + (i % 3) * 0.002;
    }

    // 模糊圆盘:高速才可见
    const discAlpha = THREE.MathUtils.smoothstep(this.speedNorm, 0.5, 1.0) * 0.55;
    this.blurDisc.material.opacity = discAlpha;
  }
}
