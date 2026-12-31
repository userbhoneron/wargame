import * as THREE from 'three';

const MAX_PARTICLES = 1200;
const MAX_SHOCKWAVES = 24;
const MAX_CRATERS = 40;
const MAX_FLASH_LIGHTS = 4;

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  gravity: number;
  drag: number;
  r: number;
  g: number;
  b: number;
  endR: number;
  endG: number;
  endB: number;
}

interface Shockwave {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  maxRadius: number;
  active: boolean;
}

interface FlashLight {
  light: THREE.PointLight;
  age: number;
  life: number;
  peak: number;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export class EffectsManager {
  private scene: THREE.Scene;
  private mesh: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private cursor = 0;
  private shockwaves: Shockwave[] = [];
  private craters: THREE.Mesh[] = [];
  private craterCursor = 0;
  private craterGeo: THREE.CircleGeometry;
  private craterMat: THREE.MeshStandardMaterial;
  private flashes: FlashLight[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // Low-poly faceted sphere particle geometry for crisp medium-poly fireball/smoke plumes
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PARTICLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -500,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1,
        startScale: 1,
        endScale: 0,
        gravity: 0,
        drag: 1,
        r: 1,
        g: 1,
        b: 1,
        endR: 0.2,
        endG: 0.2,
        endB: 0.2,
      });
      _dummy.position.set(0, -500, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);
      this.mesh.setColorAt(i, _color.setRGB(1, 1, 1));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    scene.add(this.mesh);

    // Shockwave ring pool
    const ringGeo = new THREE.RingGeometry(0.75, 1.0, 28);
    ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: 0xffd28a,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const rMesh = new THREE.Mesh(ringGeo, rMat);
      rMesh.visible = false;
      rMesh.renderOrder = 3;
      scene.add(rMesh);
      this.shockwaves.push({ mesh: rMesh, mat: rMat, age: 0, life: 0.8, maxRadius: 40, active: false });
    }

    // Scorch crater decal pool
    this.craterGeo = new THREE.CircleGeometry(1, 14);
    this.craterGeo.rotateX(-Math.PI / 2);
    this.craterMat = new THREE.MeshStandardMaterial({
      color: 0x1c1917,
      roughness: 0.96,
      metalness: 0,
      transparent: true,
      opacity: 0.72,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    for (let i = 0; i < MAX_CRATERS; i++) {
      const c = new THREE.Mesh(this.craterGeo, this.craterMat);
      c.visible = false;
      c.receiveShadow = true;
      scene.add(c);
      this.craters.push(c);
    }

    // Pooled dynamic explosion point lights (capped at 4 for GPU/software speed)
    for (let i = 0; i < MAX_FLASH_LIGHTS; i++) {
      const light = new THREE.PointLight(0xff8c3a, 0, 260, 1.6);
      scene.add(light);
      this.flashes.push({ light, age: 1, life: 0.5, peak: 0 });
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    startScale: number,
    endScale: number,
    gravity: number,
    drag: number,
    r: number,
    g: number,
    b: number,
    endR: number,
    endG: number,
    endB: number,
  ): void {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.life = life;
    p.startScale = startScale;
    p.endScale = endScale;
    p.gravity = gravity;
    p.drag = drag;
    p.r = r;
    p.g = g;
    p.b = b;
    p.endR = endR;
    p.endG = endG;
    p.endB = endB;
  }

  public spawnExplosion(x: number, y: number, z: number, scale = 1, isBig = false): void {
    // Flash light
    const fl = this.flashes.find((f) => f.age >= f.life) ?? this.flashes[0];
    fl.light.position.set(x, y + 6 * scale, z);
    fl.age = 0;
    fl.life = isBig ? 0.75 : 0.38;
    fl.peak = isBig ? 9.5 : 5.5;
    fl.light.color.setHex(isBig ? 0xffb347 : 0xff7b29);

    // Expanding shockwave ring
    const sw = this.shockwaves.find((s) => !s.active);
    if (sw) {
      sw.active = true;
      sw.age = 0;
      sw.life = isBig ? 1.15 : 0.55;
      sw.maxRadius = (isBig ? 95 : 32) * scale;
      sw.mesh.position.set(x, y + 1.5, z);
      sw.mesh.visible = true;
      sw.mat.color.setHex(isBig ? 0xffe4b5 : 0xffb366);
    }

    // Core incandescent flash
    const fireCount = isBig ? 22 : Math.max(5, Math.round(10 * scale));
    for (let i = 0; i < fireCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (isBig ? 32 : 16) * scale * (0.3 + Math.random() * 0.9);
      const up = (isBig ? 42 : 18) * scale * (0.3 + Math.random() * 0.95);
      this.spawnParticle(
        x + (Math.random() - 0.5) * 4 * scale,
        y + Math.random() * 3 * scale,
        z + (Math.random() - 0.5) * 4 * scale,
        Math.cos(a) * spd,
        up,
        Math.sin(a) * spd,
        (isBig ? 1.1 : 0.55) * (0.7 + Math.random() * 0.6),
        (isBig ? 7 : 3.4) * scale,
        (isBig ? 22 : 9) * scale,
        isBig ? -18 : -6,
        1.8,
        1.0,
        0.92,
        0.58,
        0.95,
        0.26,
        0.04,
      );
    }

    // Rising billowing dark smoke / mushroom column
    const smokeCount = isBig ? 28 : Math.max(6, Math.round(9 * scale));
    for (let i = 0; i < smokeCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const isCap = isBig && i > smokeCount * 0.5;
      const spd = (isCap ? 26 : 10) * scale * (0.2 + Math.random() * 0.8);
      const up = (isBig ? 56 : 16) * scale * (isCap ? 0.85 : 0.3 + Math.random() * 0.8);
      this.spawnParticle(
        x + (Math.random() - 0.5) * 6 * scale,
        y + (isCap ? 14 * scale : 2),
        z + (Math.random() - 0.5) * 6 * scale,
        Math.cos(a) * spd,
        up,
        Math.sin(a) * spd,
        (isBig ? 3.2 : 1.7) * (0.8 + Math.random() * 0.5),
        (isBig ? 9 : 3.5) * scale,
        (isBig ? 30 : 12) * scale,
        -6,
        1.2,
        0.28,
        0.25,
        0.23,
        0.1,
        0.1,
        0.11,
      );
    }

    // Hot flying debris sparks
    const sparkCount = isBig ? 22 : 10;
    for (let i = 0; i < sparkCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (isBig ? 85 : 42) * scale * (0.4 + Math.random() * 0.9);
      this.spawnParticle(
        x,
        y + 2,
        z,
        Math.cos(a) * spd,
        (35 + Math.random() * 55) * scale,
        Math.sin(a) * spd,
        0.75 + Math.random() * 0.7,
        (isBig ? 1.8 : 0.9) * scale,
        0.2,
        65,
        0.4,
        1.0,
        0.85,
        0.35,
        0.8,
        0.2,
        0.02,
      );
    }
  }

  public spawnMuzzle(x: number, y: number, z: number, dirX = 0, dirY = 0, dirZ = 1, scale = 1): void {
    for (let i = 0; i < 4; i++) {
      this.spawnParticle(
        x,
        y,
        z,
        dirX * (22 + Math.random() * 14) + (Math.random() - 0.5) * 6,
        dirY * 18 + Math.random() * 4,
        dirZ * (22 + Math.random() * 14) + (Math.random() - 0.5) * 6,
        0.16 + Math.random() * 0.14,
        2.0 * scale,
        0.2,
        0,
        4,
        1.0,
        0.9,
        0.5,
        0.8,
        0.45,
        0.15,
      );
    }
  }

  public spawnContrail(x: number, y: number, z: number, scale = 1, isHot = false): void {
    this.spawnParticle(
      x,
      y,
      z,
      (Math.random() - 0.5) * 2.5,
      1.2 + Math.random() * 1.5,
      (Math.random() - 0.5) * 2.5,
      isHot ? 0.32 : 1.15,
      1.6 * scale,
      isHot ? 0.4 * scale : 4.8 * scale,
      0,
      0.8,
      isHot ? 1.0 : 0.86,
      isHot ? 0.65 : 0.88,
      isHot ? 0.2 : 0.9,
      isHot ? 0.95 : 0.65,
      isHot ? 0.28 : 0.67,
      isHot ? 0.05 : 0.7,
    );
  }

  public spawnDust(x: number, y: number, z: number, scale = 1): void {
    this.spawnParticle(
      x + (Math.random() - 0.5) * 2.5,
      y + 0.6,
      z + (Math.random() - 0.5) * 2.5,
      (Math.random() - 0.5) * 4,
      2.5 + Math.random() * 2,
      (Math.random() - 0.5) * 4,
      0.65,
      1.4 * scale,
      4.2 * scale,
      -1,
      1.5,
      0.66,
      0.59,
      0.47,
      0.58,
      0.53,
      0.45,
    );
  }

  public spawnSplash(x: number, y: number, z: number, scale = 1): void {
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (8 + Math.random() * 14) * scale;
      this.spawnParticle(
        x,
        y,
        z,
        Math.cos(a) * spd,
        (16 + Math.random() * 18) * scale,
        Math.sin(a) * spd,
        0.75,
        1.6 * scale,
        4.2 * scale,
        40,
        0.8,
        0.82,
        0.92,
        0.98,
        0.95,
        0.98,
        1.0,
      );
    }
  }

  public spawnFlare(x: number, y: number, z: number): void {
    for (let i = 0; i < 12; i++) {
      this.spawnParticle(
        x,
        y,
        z,
        (Math.random() - 0.5) * 42,
        -6 + (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 42,
        1.5,
        2.2,
        0.6,
        12,
        0.7,
        1.0,
        0.98,
        0.82,
        1.0,
        0.55,
        0.1,
      );
    }
  }

  public spawnSmokeScreen(x: number, y: number, z: number): void {
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 4 + Math.random() * 14;
      this.spawnParticle(
        x + Math.cos(a) * r,
        y + 1,
        z + Math.sin(a) * r,
        Math.cos(a) * 6,
        6 + Math.random() * 4,
        Math.sin(a) * 6,
        3.8,
        4.5,
        14,
        -1.5,
        1.1,
        0.82,
        0.86,
        0.9,
        0.72,
        0.75,
        0.79,
      );
    }
  }

  public spawnRepairPulse(x: number, y: number, z: number): void {
    const sw = this.shockwaves.find((s) => !s.active);
    if (sw) {
      sw.active = true;
      sw.age = 0;
      sw.life = 0.9;
      sw.maxRadius = 180;
      sw.mesh.position.set(x, y + 2, z);
      sw.mesh.visible = true;
      sw.mat.color.setHex(0x34d399);
    }
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawnParticle(
        x + Math.cos(a) * 14,
        y + 2,
        z + Math.sin(a) * 14,
        Math.cos(a) * 18,
        12 + Math.random() * 8,
        Math.sin(a) * 18,
        1.0,
        2.0,
        0.4,
        0,
        1.0,
        0.2,
        0.95,
        0.58,
        0.1,
        0.7,
        0.4,
      );
    }
  }

  public spawnRadarPing(x: number, y: number, z: number): void {
    const sw = this.shockwaves.find((s) => !s.active);
    if (sw) {
      sw.active = true;
      sw.age = 0;
      sw.life = 1.25;
      sw.maxRadius = 380;
      sw.mesh.position.set(x, y + 5, z);
      sw.mesh.visible = true;
      sw.mat.color.setHex(0x38bdf8);
    }
  }

  public spawnCrater(x: number, y: number, z: number, radius: number): void {
    const c = this.craters[this.craterCursor];
    this.craterCursor = (this.craterCursor + 1) % MAX_CRATERS;
    c.position.set(x, y, z);
    c.scale.setScalar(radius);
    c.visible = true;
  }

  public reset(): void {
    for (const p of this.particles) p.active = false;
    for (const s of this.shockwaves) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const c of this.craters) c.visible = false;
    for (const f of this.flashes) f.light.intensity = 0;
  }

  public update(dt: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        _dummy.position.set(0, -500, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        this.mesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      const t = p.age / p.life;
      p.vy -= p.gravity * dt;
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vz *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const s = p.startScale + (p.endScale - p.startScale) * t;
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(t * 2.1, t * 1.4, 0);
      _dummy.scale.setScalar(Math.max(0.01, s));
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);

      _color.setRGB(
        p.r + (p.endR - p.r) * t,
        p.g + (p.endG - p.g) * t,
        p.b + (p.endB - p.b) * t,
      );
      this.mesh.setColorAt(i, _color);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    for (const sw of this.shockwaves) {
      if (!sw.active) continue;
      sw.age += dt;
      if (sw.age >= sw.life) {
        sw.active = false;
        sw.mesh.visible = false;
        continue;
      }
      const t = sw.age / sw.life;
      const ease = 1 - Math.pow(1 - t, 3);
      sw.mesh.scale.setScalar(Math.max(1, sw.maxRadius * ease));
      sw.mat.opacity = (1 - t) * 0.72;
    }

    for (const fl of this.flashes) {
      if (fl.age < fl.life) {
        fl.age += dt;
        const t = fl.age / fl.life;
        fl.light.intensity = fl.peak * Math.max(0, 1 - t * t);
      } else {
        fl.light.intensity = 0;
      }
    }
  }
}
