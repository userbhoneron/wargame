import * as THREE from 'three';
import { BUILDING_SPECS, NATIONS } from './catalog';
import { getBridgeDefs, isBridgeAt, TERRAIN_EXTENT, terrainHeightAt, terrainNormalAt, WATER_LEVEL } from './terrain';
import type { BuildingKind, NationId, ProjectileKind, UnitKind } from './types';

export interface UnitVisualRefs {
  root: THREE.Group;
  body: THREE.Group;
  turret?: THREE.Object3D;
  barrel?: THREE.Object3D;
  rotor?: THREE.Object3D;
  tailRotor?: THREE.Object3D;
  afterburners: THREE.Mesh[];
  selectRing: THREE.Mesh;
  hpBarBg: THREE.Mesh;
  hpBarFill: THREE.Mesh;
  bodyMaterials: THREE.MeshStandardMaterial[];
}

export interface BuildingVisualRefs {
  root: THREE.Group;
  turret?: THREE.Object3D;
  hpBarBg: THREE.Mesh;
  hpBarFill: THREE.Mesh;
  radarDish?: THREE.Object3D;
  bodyMaterials: THREE.MeshStandardMaterial[];
}

// Shared material caches for crisp draw-call reuse
const metalDark = new THREE.MeshStandardMaterial({ color: 0x262c34, roughness: 0.36, metalness: 0.82 });
const rubberDark = new THREE.MeshStandardMaterial({ color: 0x1b1e22, roughness: 0.92, metalness: 0.05 });
const steelTrim = new THREE.MeshStandardMaterial({ color: 0x6b7685, roughness: 0.3, metalness: 0.85 });
const concreteMat = new THREE.MeshStandardMaterial({ color: 0x8b8e8c, roughness: 0.88, metalness: 0.05 });
const canopyGlass = new THREE.MeshPhysicalMaterial({
  color: 0x0f2537,
  roughness: 0.12,
  metalness: 0.15,
  clearcoat: 1.0,
  clearcoatRoughness: 0.08,
});
const flameMat = new THREE.MeshBasicMaterial({
  color: 0xff9f2e,
  transparent: true,
  opacity: 0.92,
  depthWrite: false,
});
const contactShadowGeo = new THREE.CircleGeometry(1, 16);
contactShadowGeo.rotateX(-Math.PI / 2);
const contactShadowMat = new THREE.MeshBasicMaterial({
  color: 0x090d12,
  transparent: true,
  opacity: 0.36,
  depthWrite: false,
});
const hpBgGeo = new THREE.PlaneGeometry(1, 0.16);
const hpFillGeo = new THREE.PlaneGeometry(1, 0.12);
const hpBgMat = new THREE.MeshBasicMaterial({ color: 0x0b0f14, side: THREE.DoubleSide, transparent: true, opacity: 0.78 });

const nationMatCache = new Map<string, THREE.MeshStandardMaterial>();
function getNationMat(nation: NationId, variant: 'hull' | 'accent'): THREE.MeshStandardMaterial {
  const key = `${nation}_${variant}`;
  const existing = nationMatCache.get(key);
  if (existing) return existing;
  const cfg = NATIONS[nation];
  const baseColor = new THREE.Color(variant === 'hull' ? cfg.hex : cfg.accentHex);
  if (variant === 'hull') {
    baseColor.lerp(new THREE.Color(0x4b5358), 0.38); // Realistic desaturated military armor paint
  }
  const mat = new THREE.MeshStandardMaterial({
    color: baseColor,
    roughness: variant === 'hull' ? 0.78 : 0.42,
    metalness: variant === 'hull' ? 0.22 : 0.45,
  });
  nationMatCache.set(key, mat);
  return mat;
}

function makeHpBar(width: number, y: number): { bg: THREE.Mesh; fill: THREE.Mesh } {
  const bg = new THREE.Mesh(hpBgGeo, hpBgMat);
  bg.scale.set(width, width * 0.65, 1);
  bg.position.set(0, y, 0);
  bg.renderOrder = 6;
  const fillMat = new THREE.MeshBasicMaterial({ color: 0x4ade80, side: THREE.DoubleSide });
  const fill = new THREE.Mesh(hpFillGeo, fillMat);
  fill.scale.set(width * 0.96, width * 0.56, 1);
  fill.position.set(0, y, 0.05);
  fill.renderOrder = 7;
  return { bg, fill };
}

function makeSelectRing(radius: number, nation: NationId): THREE.Mesh {
  const geo = new THREE.RingGeometry(radius * 0.85, radius, 28);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: NATIONS[nation].accentHex,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(geo, mat);
  ring.position.y = 0.35;
  ring.visible = false;
  return ring;
}

export function createTerrainMesh(renderer: THREE.WebGLRenderer): THREE.Mesh {
  const segs = 136;
  const geo = new THREE.PlaneGeometry(TERRAIN_EXTENT * 2, TERRAIN_EXTENT * 2, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const color = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = terrainHeightAt(x, z);
    pos.setY(i, h);

    const norm = terrainNormalAt(x, z);
    const slope = 1 - norm.ny;

    if (isBridgeAt(x, z) && h > 8) {
      color.setHex(0x4b525a); // Asphalt concrete causeway road
    } else if (h < WATER_LEVEL - 1) {
      color.setHex(0x213a4b); // Deep submerged riverbed
    } else if (h < WATER_LEVEL + 4.8) {
      color.setHex(0x9a8d6e); // Damp coastal sand & gravel
    } else if (h > 140) {
      color.setHex(0xd4dce3); // High alpine snow crests
    } else if (h > 72 || slope > 0.22) {
      color.setHex(0x5c5e58); // Exposed granite ridge rock
    } else if (h > 38) {
      color.setHex(0x425638); // Upland pine forest ground
    } else {
      color.setHex(0x4c663c); // Rich temperate valley grass
    }

    // Stronger tactical ground color variation & contour breakup
    const macro = Math.sin(x * 0.0042 + z * 0.0031) * 0.05;
    const jitter = Math.sin(x * 0.019) * Math.cos(z * 0.017) * 0.055;
    color.offsetHSL(0, 0.02, macro + jitter);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  // Procedural subtle micro-detail albedo + bump map for realistic ground grain
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#dadada';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 420; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 12 + Math.random() * 34;
    const v = 185 + Math.floor(Math.random() * 55);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${v},${v},${v},0.35)`);
    g.addColorStop(1, `rgba(${v},${v},${v},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 9000; i++) {
    const v = 165 + Math.floor(Math.random() * 75);
    ctx.fillStyle = `rgba(${v},${v},${v},0.28)`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
  }
  const detailTex = new THREE.CanvasTexture(c);
  detailTex.colorSpace = THREE.SRGBColorSpace;
  detailTex.wrapS = detailTex.wrapT = THREE.RepeatWrapping;
  detailTex.repeat.set(32, 32);
  detailTex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: detailTex,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    bumpMap: detailTex,
    bumpScale: 0.52,
    flatShading: true,
  });

  const terrain = new THREE.Mesh(geo, mat);
  terrain.receiveShadow = true;
  return terrain;
}

export function createWaterMesh(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(TERRAIN_EXTENT * 1.9, TERRAIN_EXTENT * 1.9, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1d5f7a,
    roughness: 0.18,
    metalness: 0.35,
    transparent: true,
    opacity: 0.84,
  });
  const water = new THREE.Mesh(geo, mat);
  water.position.y = WATER_LEVEL;
  water.receiveShadow = true;
  return water;
}

export function createSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(5200, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x3a6a9c) },
      midColor: { value: new THREE.Color(0x88adc7) },
      horizonColor: { value: new THREE.Color(0xd7d2c6) },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.25, h));
        col = mix(col, topColor, smoothstep(0.22, 0.78, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

export function createEnvironmentProps(scene: THREE.Scene): void {
  // Reinforced bridge side-rails along the causeways
  const railGeo = new THREE.BoxGeometry(3, 4.2, 1);
  for (const b of getBridgeDefs()) {
    const isEW = b.halfW > b.halfL;
    const len = (isEW ? b.halfW : b.halfL) * 1.9;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(b.halfW * 2, 1.8, b.halfL * 2), concreteMat);
    deck.position.set(b.x, 11.4, b.z);
    deck.receiveShadow = true;
    scene.add(deck);

    const railA = new THREE.Mesh(railGeo, steelTrim);
    const railB = new THREE.Mesh(railGeo, steelTrim);
    if (isEW) {
      railA.scale.set(len / 3, 1, 2);
      railB.scale.set(len / 3, 1, 2);
      railA.position.set(b.x, 13.8, b.z - b.halfL + 2);
      railB.position.set(b.x, 13.8, b.z + b.halfL - 2);
    } else {
      railA.scale.set(1, 1, len);
      railB.scale.set(1, 1, len);
      railA.position.set(b.x - b.halfW + 2, 13.8, b.z);
      railB.position.set(b.x + b.halfW - 2, 13.8, b.z);
    }
    scene.add(railA, railB);
  }

  // Instanced pine trees scattered along valleys & ridges (zero per-tree draw call overhead)
  const treeCount = 260;
  const trunkGeo = new THREE.CylinderGeometry(0.9, 1.4, 9, 6);
  trunkGeo.translate(0, 4.5, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.92, metalness: 0 });
  const crownGeo = new THREE.ConeGeometry(7.5, 22, 7);
  crownGeo.translate(0, 17, 0);
  const crownMat = new THREE.MeshStandardMaterial({ color: 0x2d4c32, roughness: 0.88, metalness: 0, flatShading: true });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, treeCount);
  trunks.castShadow = true;
  crowns.castShadow = true;

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  let placed = 0;
  let seed = 9182;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let attempts = 0;
  while (placed < treeCount && attempts < 2200) {
    attempts++;
    const x = (rand() - 0.5) * 3800;
    const z = (rand() - 0.5) * 3800;
    const h = terrainHeightAt(x, z);
    if (h < 10 || h > 85 || isBridgeAt(x, z)) continue;
    // Keep base plateaus clear
    if (Math.hypot(x + 1250, z - 1200) < 380) continue;
    if (Math.hypot(x - 1250, z + 1200) < 380) continue;
    if (Math.hypot(x + 1220, z + 1150) < 340) continue;
    if (Math.hypot(x - 1220, z - 1180) < 340) continue;

    const s = 0.78 + rand() * 0.65;
    dummy.position.set(x, h - 0.6, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(s, s * (0.85 + rand() * 0.4), s);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);
    crowns.setMatrixAt(placed, dummy.matrix);
    tint.setHex(0x3a5f3b).offsetHSL((rand() - 0.5) * 0.04, 0, (rand() - 0.5) * 0.1);
    crowns.setColorAt(placed, tint);
    placed++;
  }
  trunks.count = placed;
  crowns.count = placed;
  trunks.computeBoundingSphere();
  crowns.computeBoundingSphere();
  scene.add(trunks, crowns);

  // Instanced boulders for natural perimeter outcrops
  const rockCount = 90;
  const rockGeo = new THREE.DodecahedronGeometry(8, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6b6f6c, roughness: 0.92, metalness: 0.04, flatShading: true });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  let rPlaced = 0;
  for (let i = 0; i < 600 && rPlaced < rockCount; i++) {
    const x = (rand() - 0.5) * 3800;
    const z = (rand() - 0.5) * 3800;
    const h = terrainHeightAt(x, z);
    if (h < 18 || isBridgeAt(x, z)) continue;
    if (Math.hypot(x + 1250, z - 1200) < 360 || Math.hypot(x - 1250, z + 1200) < 360) continue;
    dummy.position.set(x, h - 1, z);
    dummy.rotation.set(rand(), rand() * 3, rand());
    dummy.scale.set(0.8 + rand() * 1.4, 0.5 + rand() * 0.9, 0.8 + rand() * 1.3);
    dummy.updateMatrix();
    rocks.setMatrixAt(rPlaced, dummy.matrix);
    rPlaced++;
  }
  rocks.count = rPlaced;
  rocks.computeBoundingSphere();
  scene.add(rocks);
}

export function createResourceNodeMesh(kind: 'oil' | 'ore', x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const y = Math.max(WATER_LEVEL, terrainHeightAt(x, z));
  g.position.set(x, y, z);

  if (kind === 'oil') {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(14, 16, 1.5, 10), concreteMat);
    pad.position.y = 0.75;
    const derrick = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 4.5, 18, 4), metalDark);
    derrick.position.y = 10;
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 6, 10), new THREE.MeshStandardMaterial({ color: 0xd9a13b, roughness: 0.45, metalness: 0.35 }));
    tank.position.set(7.5, 3, 2);
    g.add(pad, derrick, tank);
  } else {
    const oreMat = new THREE.MeshStandardMaterial({ color: 0x67b8de, roughness: 0.3, metalness: 0.65, flatShading: true });
    for (let i = 0; i < 4; i++) {
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(4.5 + (i % 2) * 2, 0), oreMat);
      crystal.position.set((i - 1.5) * 4.5, 3.5, (i % 2 - 0.5) * 4);
      crystal.rotation.set(i * 0.4, i * 1.1, 0.25);
      crystal.scale.set(1, 1.6, 0.9);
      g.add(crystal);
    }
  }
  return g;
}

export function createUnitVisual(kind: UnitKind, nation: NationId): UnitVisualRefs {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const hullMat = getNationMat(nation, 'hull').clone();
  const accentMat = getNationMat(nation, 'accent');
  const bodyMaterials: THREE.MeshStandardMaterial[] = [hullMat];
  const afterburners: THREE.Mesh[] = [];
  let turret: THREE.Object3D | undefined;
  let barrel: THREE.Object3D | undefined;
  let rotor: THREE.Object3D | undefined;
  let tailRotor: THREE.Object3D | undefined;

  const isAir = kind === 'fighter' || kind === 'heli' || kind === 'bomber';
  const selectRadius = isAir ? 15 : 9;

  // Soft contact shadow disc on ground units
  if (!isAir) {
    const sh = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    sh.scale.set(7.5, 1, 9.5);
    sh.position.y = 0.22;
    root.add(sh);
  }

  if (kind === 'mbt') {
    // M1A3-style Main Battle Tank (9 parts)
    const hull = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.0, 10.6), hullMat);
    hull.position.y = 1.8;
    hull.castShadow = true;
    const trackL = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.8, 10.4), rubberDark);
    trackL.position.set(-2.6, 1.1, 0);
    const trackR = trackL.clone();
    trackR.position.x = 2.6;
    const glacis = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.65, 2.4), accentMat);
    glacis.position.set(0, 2.35, 3.8);
    glacis.rotation.x = 0.3;
    const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.7, 2.8), metalDark);
    rearDeck.position.set(0, 2.65, -3.5);
    body.add(hull, trackL, trackR, glacis, rearDeck);

    const tGroup = new THREE.Group();
    tGroup.position.set(0, 3.05, 0.2);
    const tCore = new THREE.Mesh(new THREE.BoxGeometry(3.9, 1.4, 5.2), hullMat);
    tCore.castShadow = true;
    const tBustle = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.0, 2.0), accentMat);
    tBustle.position.set(0, 0.2, -2.5);
    const optic = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.9), canopyGlass);
    optic.position.set(1.1, 0.9, 1.3);
    const bGroup = new THREE.Group();
    bGroup.position.set(0, 0.1, 2.4);
    const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 7.6, 8), steelTrim);
    gun.rotation.x = Math.PI / 2;
    gun.position.z = 3.5;
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.1, 8), metalDark);
    bore.rotation.x = Math.PI / 2;
    bore.position.z = 3.2;
    bGroup.add(gun, bore);
    tGroup.add(tCore, tBustle, optic, bGroup);
    body.add(tGroup);
    turret = tGroup;
    barrel = bGroup;
  } else if (kind === 'ifv') {
    // Wheeled/tracked fast IFV (8 parts)
    const hull = new THREE.Mesh(new THREE.BoxGeometry(4.3, 1.9, 8.6), hullMat);
    hull.position.y = 1.65;
    hull.castShadow = true;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.45, 0.42, 7.8), accentMat);
    stripe.position.set(0, 2.1, 0);
    for (let i = 0; i < 3; i++) {
      const wL = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.85, 10), rubberDark);
      wL.rotation.z = Math.PI / 2;
      wL.position.set(-2.3, 0.95, -2.6 + i * 2.6);
      const wR = wL.clone();
      wR.position.x = 2.3;
      body.add(wL, wR);
    }
    const tGroup = new THREE.Group();
    tGroup.position.set(0, 2.85, 0.4);
    const tBox = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.1, 2.9), hullMat);
    const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 4.6, 6), steelTrim);
    gun.rotation.x = Math.PI / 2;
    gun.position.set(0, 0.05, 2.8);
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.9, 1.4), metalDark);
    pod.position.set(1.5, 0.3, -0.2);
    tGroup.add(tBox, gun, pod);
    body.add(hull, stripe, tGroup);
    turret = tGroup;
    barrel = gun;
  } else if (kind === 'arty') {
    // Self-propelled 155mm Howitzer (7 parts)
    const hull = new THREE.Mesh(new THREE.BoxGeometry(5.0, 2.1, 11.4), hullMat);
    hull.position.y = 1.75;
    hull.castShadow = true;
    const trackL = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.65, 11.0), rubberDark);
    trackL.position.set(-2.5, 1.0, 0);
    const trackR = trackL.clone();
    trackR.position.x = 2.5;
    const tGroup = new THREE.Group();
    tGroup.position.set(0, 3.3, -1.6);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.2, 5.2), hullMat);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.45, 5.3), accentMat);
    trim.position.y = 0.8;
    const bGroup = new THREE.Group();
    bGroup.position.set(0, 0.5, 2.2);
    bGroup.rotation.x = -0.45; // Elevated artillery barrel silhouette
    const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 9.6, 8), steelTrim);
    cannon.rotation.x = Math.PI / 2;
    cannon.position.z = 4.6;
    const muzzleBrake = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 1.1), metalDark);
    muzzleBrake.position.z = 9.4;
    bGroup.add(cannon, muzzleBrake);
    tGroup.add(cab, trim, bGroup);
    body.add(hull, trackL, trackR, tGroup);
    turret = tGroup;
    barrel = bGroup;
  } else if (kind === 'sam') {
    // Mobile Radar & Quad SAM Launcher (8 parts)
    const hull = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.9, 9.8), hullMat);
    hull.position.y = 1.6;
    hull.castShadow = true;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.7, 2.6), canopyGlass);
    cab.position.set(0, 2.4, 3.3);
    const trackL = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.4, 9.4), rubberDark);
    trackL.position.set(-2.3, 0.9, 0);
    const trackR = trackL.clone();
    trackR.position.x = 2.3;
    const tGroup = new THREE.Group();
    tGroup.position.set(0, 3.0, -1.2);
    const mount = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.8, 1.1, 8), metalDark);
    const launcher = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.6, 4.8), accentMat);
    launcher.position.set(0, 1.6, 0.2);
    launcher.rotation.x = -0.55;
    const radar = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.8, 0.4), steelTrim);
    radar.position.set(0, 2.6, -1.8);
    tGroup.add(mount, launcher, radar);
    body.add(hull, cab, trackL, trackR, tGroup);
    turret = tGroup;
  } else if (kind === 'eng') {
    // Armored Combat Engineer & Repair Rig (7 parts)
    const hull = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.0, 9.0), hullMat);
    hull.position.y = 1.65;
    hull.castShadow = true;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(5.8, 1.6, 0.8), accentMat);
    blade.position.set(0, 1.1, 4.9);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.4, 2.8), canopyGlass);
    cab.position.set(0, 2.8, 1.5);
    const crane = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.9, 5.2), new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.45, metalness: 0.4 }));
    crane.position.set(0, 3.2, -1.4);
    crane.rotation.x = -0.35;
    const trackL = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.4, 8.6), rubberDark);
    trackL.position.set(-2.2, 0.9, 0);
    const trackR = trackL.clone();
    trackR.position.x = 2.2;
    body.add(hull, blade, cab, crane, trackL, trackR);
  } else if (kind === 'fighter') {
    // F-22 Talon Stealth Multirole Jet (10 parts + twin afterburners)
    const fuselage = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.6, 18.5), hullMat);
    fuselage.castShadow = true;
    const nose = new THREE.Mesh(new THREE.ConeGeometry(2.1, 6.5, 6), hullMat);
    nose.rotation.x = Math.PI / 2;
    nose.scale.set(1.1, 1, 0.55);
    nose.position.set(0, -0.1, 12.2);
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.65, 10, 8), canopyGlass);
    canopy.scale.set(0.95, 0.65, 2.5);
    canopy.position.set(0, 1.1, 5.2);
    const wingShape = new THREE.Shape();
    wingShape.moveTo(-8.8, -4.5);
    wingShape.lineTo(-1.8, 3.5);
    wingShape.lineTo(1.8, 3.5);
    wingShape.lineTo(8.8, -4.5);
    wingShape.lineTo(8.8, -5.8);
    wingShape.lineTo(0, -2.5);
    wingShape.lineTo(-8.8, -5.8);
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.45, bevelEnabled: false });
    wingGeo.rotateX(Math.PI / 2);
    const wings = new THREE.Mesh(wingGeo, hullMat);
    wings.position.set(0, 0.1, 1.5);
    const stripeL = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.55, 1.2), accentMat);
    stripeL.position.set(-5.2, 0.15, -2.2);
    const stripeR = stripeL.clone();
    stripeR.position.x = 5.2;
    const vTailL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.6, 4.4), accentMat);
    vTailL.position.set(-1.9, 1.9, -6.8);
    vTailL.rotation.z = 0.42;
    const vTailR = vTailL.clone();
    vTailR.position.x = 1.9;
    vTailR.rotation.z = -0.42;
    const nozzleL = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.85, 2.2, 8), metalDark);
    nozzleL.rotation.x = Math.PI / 2;
    nozzleL.position.set(-1.05, 0, -9.8);
    const nozzleR = nozzleL.clone();
    nozzleR.position.x = 1.05;

    const burnGeo = new THREE.ConeGeometry(0.78, 8.5, 8);
    burnGeo.rotateX(-Math.PI / 2);
    burnGeo.translate(0, 0, -4.25);
    const burnL = new THREE.Mesh(burnGeo, flameMat);
    burnL.position.set(-1.05, 0, -10.8);
    const burnR = new THREE.Mesh(burnGeo, flameMat);
    burnR.position.set(1.05, 0, -10.8);
    afterburners.push(burnL, burnR);
    body.add(fuselage, nose, canopy, wings, stripeL, stripeR, vTailL, vTailR, nozzleL, nozzleR, burnL, burnR);
  } else if (kind === 'heli') {
    // AH-64 Attack Helicopter (9 parts + spinning main & tail rotors)
    const fuselage = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.6, 9.8), hullMat);
    fuselage.castShadow = true;
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.6, 4.2), canopyGlass);
    canopy.position.set(0, 0.9, 3.6);
    canopy.rotation.x = 0.25;
    const boom = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.2, 8.5), hullMat);
    boom.position.set(0, 0.5, -8.5);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.2, 2.2), accentMat);
    fin.position.set(0, 1.4, -12.4);
    const stubWing = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.5, 2.0), accentMat);
    stubWing.position.set(0, -0.2, 0.8);
    const podL = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 2.8, 8), metalDark);
    podL.rotation.x = Math.PI / 2;
    podL.position.set(-3.4, -0.8, 1.2);
    const podR = podL.clone();
    podR.position.x = 3.4;
    const mainMast = new THREE.Group();
    mainMast.position.set(0, 2.2, 0.2);
    const blade1 = new THREE.Mesh(new THREE.BoxGeometry(17.5, 0.14, 0.7), rubberDark);
    const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.14, 17.5), rubberDark);
    mainMast.add(blade1, blade2);
    const tRotor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.8, 0.45), rubberDark);
    tRotor.position.set(0.6, 1.8, -12.6);
    body.add(fuselage, canopy, boom, fin, stubWing, podL, podR, mainMast, tRotor);
    rotor = mainMast;
    tailRotor = tRotor;
  } else {
    // B-2 Spectral Flying-Wing Stealth Bomber (5 parts + exhaust glow)
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 9.5);
    wingShape.lineTo(18.5, -6.5);
    wingShape.lineTo(12.5, -8.5);
    wingShape.lineTo(5.5, -4.5);
    wingShape.lineTo(0, -8.2);
    wingShape.lineTo(-5.5, -4.5);
    wingShape.lineTo(-12.5, -8.5);
    wingShape.lineTo(-18.5, -6.5);
    const bGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 1.6, bevelEnabled: true, bevelThickness: 0.35, bevelSize: 0.45 });
    bGeo.rotateX(Math.PI / 2);
    const wing = new THREE.Mesh(bGeo, hullMat);
    wing.castShadow = true;
    const cockpit = new THREE.Mesh(new THREE.SphereGeometry(2.3, 8, 6), canopyGlass);
    cockpit.scale.set(1.2, 0.65, 1.9);
    cockpit.position.set(0, 1.15, 3.2);
    const markL = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.35, 1.6), accentMat);
    markL.position.set(-9.5, 0.35, -3.5);
    const markR = markL.clone();
    markR.position.x = 9.5;
    const burnGeo = new THREE.ConeGeometry(1.1, 6.5, 8);
    burnGeo.rotateX(-Math.PI / 2);
    burnGeo.translate(0, 0, -3.25);
    const burnL = new THREE.Mesh(burnGeo, flameMat);
    burnL.position.set(-2.5, 0, -7.2);
    const burnR = new THREE.Mesh(burnGeo, flameMat);
    burnR.position.set(2.5, 0, -7.2);
    afterburners.push(burnL, burnR);
    body.add(wing, cockpit, markL, markR, burnL, burnR);
  }

  const selectRing = makeSelectRing(selectRadius, nation);
  root.add(selectRing);

  const hp = makeHpBar(isAir ? 13 : 9, isAir ? 8.5 : 8.2);
  root.add(hp.bg, hp.fill);

  return {
    root,
    body,
    turret,
    barrel,
    rotor,
    tailRotor,
    afterburners,
    selectRing,
    hpBarBg: hp.bg,
    hpBarFill: hp.fill,
    bodyMaterials,
  };
}

export function createBuildingVisual(kind: BuildingKind, nation: NationId): BuildingVisualRefs {
  const root = new THREE.Group();
  const spec = BUILDING_SPECS[kind];
  const hullMat = getNationMat(nation, 'hull').clone();
  const accentMat = getNationMat(nation, 'accent');
  const bodyMaterials = [hullMat];
  let turret: THREE.Object3D | undefined;
  let radarDish: THREE.Object3D | undefined;

  // Grounded concrete foundation pad
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(spec.radiusM * 0.96, spec.radiusM * 1.04, 3.2, 10), concreteMat);
  pad.position.y = 0.6;
  pad.receiveShadow = true;
  root.add(pad);

  if (kind === 'hq') {
    const core = new THREE.Mesh(new THREE.BoxGeometry(46, 22, 46), hullMat);
    core.position.y = 12;
    core.castShadow = true;
    const crown = new THREE.Mesh(new THREE.BoxGeometry(34, 12, 34), metalDark);
    crown.position.y = 26;
    const band = new THREE.Mesh(new THREE.BoxGeometry(48, 3.2, 48), accentMat);
    band.position.y = 19;
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.2, 22, 8), steelTrim);
    tower.position.set(-14, 34, -14);
    const dish = new THREE.Mesh(new THREE.BoxGeometry(14, 3.5, 1.5), accentMat);
    dish.position.set(-14, 44, -14);
    const flag = new THREE.Mesh(new THREE.BoxGeometry(12, 6, 0.8), accentMat);
    flag.position.set(16, 40, 14);
    const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 18, 6), steelTrim);
    flagPole.position.set(10, 34, 14);
    const tGroup = new THREE.Group();
    tGroup.position.set(0, 33, 0);
    const tGun = new THREE.Mesh(new THREE.BoxGeometry(7, 4, 12), steelTrim);
    tGroup.add(tGun);
    root.add(core, crown, band, tower, dish, flag, flagPole, tGroup);
    turret = tGroup;
    radarDish = dish;
  } else if (kind === 'refinery') {
    const silo1 = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9, 24, 12), hullMat);
    silo1.position.set(-11, 13, -6);
    const silo2 = silo1.clone();
    silo2.position.set(10, 11, -7);
    silo2.scale.y = 0.85;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 9.2, 2.5, 12), accentMat);
    cap.position.set(-11, 24, -6);
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.2, 32, 8), metalDark);
    stack.position.set(12, 17, 10);
    const mainHall = new THREE.Mesh(new THREE.BoxGeometry(24, 12, 18), steelTrim);
    mainHall.position.set(-2, 7, 9);
    root.add(silo1, silo2, cap, stack, mainHall);
  } else if (kind === 'factory') {
    const hall = new THREE.Mesh(new THREE.BoxGeometry(46, 15, 34), hullMat);
    hall.position.y = 8.5;
    hall.castShadow = true;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(48, 3, 36), accentMat);
    roof.position.y = 17;
    const bay = new THREE.Mesh(new THREE.BoxGeometry(24, 10, 4), metalDark);
    bay.position.set(0, 6, 16);
    const gantry = new THREE.Mesh(new THREE.BoxGeometry(10, 20, 6), steelTrim);
    gantry.position.set(16, 11, -12);
    root.add(hall, roof, bay, gantry);
  } else if (kind === 'at_turret') {
    const bunker = new THREE.Mesh(new THREE.CylinderGeometry(11, 14, 7, 8), concreteMat);
    bunker.position.y = 4.5;
    const tGroup = new THREE.Group();
    tGroup.position.set(0, 9.5, 0);
    const head = new THREE.Mesh(new THREE.BoxGeometry(10, 5.5, 12), hullMat);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(10.5, 1.5, 12.2), accentMat);
    trim.position.y = 2.0;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.85, 14, 8), steelTrim);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.5, 10);
    tGroup.add(head, trim, barrel);
    root.add(bunker, tGroup);
    turret = tGroup;
  } else if (kind === 'aa_turret') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(9, 12, 7.5, 8), concreteMat);
    base.position.y = 4.5;
    const tGroup = new THREE.Group();
    tGroup.position.set(0, 10, 0);
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(5, 6.2, 5, 8), hullMat);
    const rack = new THREE.Mesh(new THREE.BoxGeometry(10.5, 3.6, 8.5), accentMat);
    rack.position.set(0, 4.2, 0);
    rack.rotation.x = -0.58;
    const radar = new THREE.Mesh(new THREE.BoxGeometry(8, 3.5, 1.0), steelTrim);
    radar.position.set(0, 7.2, -3.5);
    tGroup.add(ped, rack, radar);
    root.add(base, tGroup);
    turret = tGroup;
    radarDish = radar;
  } else {
    // Ballistic Missile Silo
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(16, 19, 10, 12), concreteMat);
    collar.position.y = 5;
    const hatch = new THREE.Mesh(new THREE.CylinderGeometry(11.5, 11.5, 2.2, 12), metalDark);
    hatch.position.y = 10.6;
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(13.5, 1.3, 6, 18), accentMat);
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = 10.8;
    // Tip of ready SRBM peeking inside silo
    const tip = new THREE.Mesh(new THREE.ConeGeometry(3.2, 11, 8), new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3, metalness: 0.5 }));
    tip.position.y = 15.5;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.0, 26, 6), steelTrim);
    mast.position.set(-16, 14, -10);
    root.add(collar, hatch, stripe, tip, mast);
  }

  const hp = makeHpBar(kind === 'hq' ? 38 : 22, kind === 'hq' ? 50 : 28);
  root.add(hp.bg, hp.fill);

  return { root, turret, hpBarBg: hp.bg, hpBarFill: hp.fill, radarDish, bodyMaterials };
}

export function createProjectileVisual(kind: ProjectileKind, nation: NationId): THREE.Group {
  const g = new THREE.Group();
  const accent = NATIONS[nation].accentHex;
  if (kind === 'ballistic_missile' || kind === 'cruise_missile') {
    const isBig = kind === 'ballistic_missile';
    const r = isBig ? 1.85 : 1.0;
    const len = isBig ? 18 : 10.5;
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.85, r, len, 8),
      new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.32, metalness: 0.55 }),
    );
    body.rotation.x = Math.PI / 2;
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(r * 0.85, len * 0.38, 8),
      new THREE.MeshStandardMaterial({ color: accent, roughness: 0.35, metalness: 0.4 }),
    );
    nose.rotation.x = Math.PI / 2;
    nose.position.z = len * 0.68;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(r * 5.2, 0.35, r * 2.8), metalDark);
    fin.position.z = -len * 0.32;
    const plume = new THREE.Mesh(new THREE.ConeGeometry(r * 1.15, len * 0.9, 8), flameMat);
    plume.rotation.x = -Math.PI / 2;
    plume.position.z = -len * 0.95;
    g.add(body, nose, fin, plume);
  } else if (kind === 'sam_missile' || kind === 'atgm' || kind === 'rocket') {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 5.2, 6), steelTrim);
    body.rotation.x = Math.PI / 2;
    const plume = new THREE.Mesh(new THREE.ConeGeometry(0.6, 3.8, 6), flameMat);
    plume.rotation.x = -Math.PI / 2;
    plume.position.z = -4.2;
    g.add(body, plume);
  } else if (kind === 'bomb') {
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.1, 3.8, 4, 8), metalDark);
    body.rotation.x = Math.PI / 2;
    g.add(body);
  } else {
    // Glowing tracer shell for cannons/artillery/autocannon
    const scale = kind === 'artillery' ? 2.1 : kind === 'shell' ? 1.35 : 0.7;
    const tracer = new THREE.Mesh(
      new THREE.SphereGeometry(scale, 6, 6),
      new THREE.MeshBasicMaterial({ color: kind === 'artillery' ? 0xffb347 : 0xffe484 }),
    );
    tracer.scale.set(0.7, 0.7, 2.4);
    g.add(tracer);
  }
  return g;
}
