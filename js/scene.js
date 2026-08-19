/**
 * scene.js —— Three.js 场景、相机、灯光与氛围
 * 轨道视角:自定义(避免与"搓动"左键手势冲突)—— 右键/双指拖动旋转,滚轮/捏合缩放
 */
import * as THREE from 'three';
import { BambooCicada } from './toy.js';

export class World {
  constructor(container) {
    this.container = container;

    // ---- 渲染器 ----
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    // ---- 场景 ----
    this.scene = new THREE.Scene();
    // 暖色黄昏氛围
    this.scene.background = new THREE.Color(0x2a2418);
    this.scene.fog = new THREE.Fog(0x2a2418, 14, 30);

    // ---- 相机 ----
    const aspect = container.clientWidth / container.clientHeight;
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 100);
    this.camera.position.set(3.6, 2.6, 4.6);

    // 轨道参数
    this.orbit = { theta: 0.9, phi: 1.05, radius: 6.2, target: new THREE.Vector3(0, 1.15, 0) };
    this._applyOrbit();

    // ---- 灯光 ----
    const hemi = new THREE.HemisphereLight(0xfff2d0, 0x3a2f1c, 0.85);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffe3b0, 2.2);
    key.position.set(4, 6, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 20;
    key.shadow.camera.left = -4; key.shadow.camera.right = 4;
    key.shadow.camera.top = 4; key.shadow.camera.bottom = -4;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x8fd0ff, 0.9);
    rim.position.set(-3, 2.5, -4);
    this.scene.add(rim);

    const fill = new THREE.PointLight(0xffb35c, 12, 8, 2);
    fill.position.set(0, 2.2, 2);
    this.scene.add(fill);

    // ---- 环境:竹知了本体 ----
    this.toy = new BambooCicada();
    this.scene.add(this.toy.group);

    // ---- 地面阴影 ----
    this._buildGround();

    // ---- 漂浮尘粒(氛围) ----
    this._buildDust();

    // ---- 事件 ----
    this._bindResize();
  }

  _buildGround() {
    const geo = new THREE.CircleGeometry(8, 48);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1d1810,
      roughness: 0.95,
      metalness: 0,
      transparent: true,
      opacity: 0.92,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // 圆形渐变光晕
    const grad = document.createElement('canvas');
    grad.width = grad.height = 256;
    const g = grad.getContext('2d');
    const rg = g.createRadialGradient(128, 128, 10, 128, 128, 128);
    rg.addColorStop(0, 'rgba(255,214,140,0.28)');
    rg.addColorStop(0.5, 'rgba(255,190,110,0.10)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, 256, 256);
    const haloTex = new THREE.CanvasTexture(grad);
    const halo = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 6),
      new THREE.MeshBasicMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.02;
    this.scene.add(halo);
  }

  _buildDust() {
    const count = 90;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3]     = (Math.random() - 0.5) * 10;
      positions[i * 3 + 1] = Math.random() * 4.5;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 10;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffdca0,
      size: 0.03,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.dust = new THREE.Points(geo, mat);
    this.scene.add(this.dust);
    this._dustSeed = positions.map((_, i) => Math.random() * Math.PI * 2);
  }

  _applyOrbit() {
    const { theta, phi, radius } = this.orbit;
    const t = this.orbit.target;
    this.camera.position.set(
      t.x + radius * Math.sin(phi) * Math.cos(theta),
      t.y + radius * Math.cos(phi),
      t.z + radius * Math.sin(phi) * Math.sin(theta)
    );
    this.camera.lookAt(t);
  }

  /** 外部调用:每帧渲染 */
  update(dt, elapsed, omega) {
    this.toy.update(omega, dt, elapsed);
    // 尘埃缓慢漂浮
    if (this.dust) {
      const pos = this.dust.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const s = this._dustSeed[i];
        pos.array[i * 3] += Math.sin(elapsed * 0.3 + s) * 0.0004;
        pos.array[i * 3 + 1] += Math.cos(elapsed * 0.22 + s * 1.7) * 0.0003;
        if (pos.array[i * 3 + 1] > 4.6) pos.array[i * 3 + 1] = 0.1;
      }
      pos.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);
  }

  // ---- 轨道视角控制(右键/双指) ----
  rotateBy(dx, dy) {
    this.orbit.theta -= dx * 0.008;
    this.orbit.phi = Math.max(0.25, Math.min(1.55, this.orbit.phi - dy * 0.008));
    this._applyOrbit();
  }

  zoomBy(factor) {
    this.orbit.radius = Math.max(2.2, Math.min(11, this.orbit.radius * factor));
    this._applyOrbit();
  }

  _bindResize() {
    this._onResize = () => {
      const w = this.container.clientWidth, h = this.container.clientHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', this._onResize);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
    this.container.removeChild(this.renderer.domElement);
  }
}
