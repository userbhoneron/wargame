// Real-world scale theater: 4000m x 4000m playable valley (-2000..+2000)
// Extended visual horizon goes out to +/-3800m with natural alpine ridges & ocean strait.

export const MAP_HALF_SIZE = 2000;
export const MAP_SIZE = MAP_HALF_SIZE * 2;
export const TERRAIN_EXTENT = 3800;
export const WATER_LEVEL = 0;

// Nation spawn plateaus (flattened for clean base construction)
const PLATEAUS = [
  { x: -1250, z: 1200, r: 440, h: 28 }, // Aurelia (SW)
  { x: 1250, z: -1200, r: 440, h: 32 }, // Directorate (NE)
  { x: -1220, z: -1150, r: 400, h: 34 }, // Valkyr (NW)
  { x: 1220, z: 1180, r: 400, h: 26 }, // Nordic (SE)
  { x: 0, z: 0, r: 220, h: 18 }, // Central strategic island
];

// Bridge/causeway crossings across the river strait so ground units always have crisp paths
const BRIDGES = [
  { x: -650, z: 0, halfW: 65, halfL: 165 },
  { x: 0, z: 0, halfW: 90, halfL: 240 },
  { x: 650, z: 0, halfW: 65, halfL: 165 },
  { x: 0, z: -720, halfW: 165, halfL: 60 },
  { x: 0, z: 720, halfW: 165, halfL: 60 },
];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function isBridgeAt(x: number, z: number): boolean {
  for (let i = 0; i < BRIDGES.length; i++) {
    const b = BRIDGES[i];
    if (Math.abs(x - b.x) <= b.halfW && Math.abs(z - b.z) <= b.halfL) {
      return true;
    }
  }
  return false;
}

export function terrainHeightAt(x: number, z: number): number {
  // Multi-octave deterministic ridge noise (no external assets, fast pure math)
  const n1 = Math.sin(x * 0.00145 + 0.7) * Math.cos(z * 0.00135 - 0.3) * 48;
  const n2 = Math.sin(x * 0.0031 - z * 0.0024) * 20;
  const n3 = Math.cos(x * 0.0062 + z * 0.0055) * 9;
  const n4 = Math.sin(x * 0.011 - 0.9) * Math.sin(z * 0.0105 + 0.4) * 3.5;

  let h = 24 + n1 * 0.55 + n2 * 0.45 + n3 * 0.35 + n4 * 0.3;

  // Gentle cross-shaped river strait carving the theater into 4 strategic quadrants
  const riverEastWest = Math.abs(z + Math.sin(x * 0.0016) * 85);
  const riverNorthSouth = Math.abs(x + Math.sin(z * 0.0015) * 75);
  const distToChannel = Math.min(riverEastWest, riverNorthSouth);
  const channelCut = 1 - smoothstep(45, 190, distToChannel);
  h -= channelCut * 38;

  // Flatten tactical base plateaus and central island
  for (let i = 0; i < PLATEAUS.length; i++) {
    const p = PLATEAUS[i];
    const dx = x - p.x;
    const dz = z - p.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < p.r) {
      const blend = 1 - smoothstep(p.r * 0.58, p.r, d);
      h = h * (1 - blend) + p.h * blend;
    }
  }

  // Raise flat reinforced bridges/causeways over the river channels
  for (let i = 0; i < BRIDGES.length; i++) {
    const b = BRIDGES[i];
    const dx = Math.abs(x - b.x) / b.halfW;
    const dz = Math.abs(z - b.z) / b.halfL;
    const m = Math.max(dx, dz);
    if (m < 1.25) {
      const blend = 1 - smoothstep(0.85, 1.25, m);
      const bridgeH = 12;
      if (bridgeH > h) {
        h = h * (1 - blend) + bridgeH * blend;
      }
    }
  }

  // Natural alpine perimeter ridge ring outside playable theater
  const edgeDist = Math.max(Math.abs(x), Math.abs(z));
  if (edgeDist > 1800) {
    const ring = smoothstep(1800, 3100, edgeDist);
    const ridgeNoise =
      1 +
      0.38 * Math.sin(Math.atan2(z, x) * 9 + 0.8) +
      0.22 * Math.cos(Math.atan2(z, x) * 17 - 0.5);
    h += ring * 290 * ridgeNoise;
  }

  // Clamp deep seabed
  if (h < -18) h = -18;
  return h;
}

export function isWaterAt(x: number, z: number): boolean {
  return terrainHeightAt(x, z) < WATER_LEVEL - 0.3;
}

export function terrainNormalAt(x: number, z: number): { nx: number; ny: number; nz: number } {
  const eps = 6;
  const hL = terrainHeightAt(x - eps, z);
  const hR = terrainHeightAt(x + eps, z);
  const hD = terrainHeightAt(x, z - eps);
  const hU = terrainHeightAt(x, z + eps);
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  return { nx: nx / len, ny: ny / len, nz: nz / len };
}

export function isBuildableAt(x: number, z: number): boolean {
  if (Math.abs(x) > MAP_HALF_SIZE - 140 || Math.abs(z) > MAP_HALF_SIZE - 140) return false;
  const h = terrainHeightAt(x, z);
  if (h < WATER_LEVEL + 3) return false;
  const norm = terrainNormalAt(x, z);
  if (norm.ny < 0.88) return false;
  return true;
}

export function getBridgeDefs() {
  return BRIDGES;
}

export function getPlateauDefs() {
  return PLATEAUS;
}
