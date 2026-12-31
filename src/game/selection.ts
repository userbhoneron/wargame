export interface ProjectedUnitCandidate {
  id: string;
  screenX: number;
  screenY: number;
  visible: boolean;
  isAir: boolean;
}

/**
 * Picks the unit closest to a screen-space click point within `pickRadiusPx`.
 * Works identically for ground and airborne units since it uses projected coordinates.
 */
export function pickProjectedUnitId(
  units: ProjectedUnitCandidate[],
  clickX: number,
  clickY: number,
  pickRadiusPx = 34,
): string | null {
  let bestId: string | null = null;
  let bestDistSq = pickRadiusPx * pickRadiusPx;

  for (const u of units) {
    if (!u.visible) continue;
    const dx = u.screenX - clickX;
    const dy = u.screenY - clickY;
    const dSq = dx * dx + dy * dy;
    // Slightly prioritize airborne silhouettes on very close overlap
    const effDistSq = u.isAir ? dSq * 0.9 : dSq;
    if (dSq <= bestDistSq && effDistSq <= bestDistSq) {
      bestDistSq = effDistSq;
      bestId = u.id;
    }
  }

  return bestId;
}

/**
 * Returns IDs of all visible units whose projected screen coordinates fall inside the given box.
 */
export function selectUnitsInScreenBox(
  units: ProjectedUnitCandidate[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): string[] {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);

  const selected: string[] = [];
  for (const u of units) {
    if (!u.visible) continue;
    if (u.screenX >= minX && u.screenX <= maxX && u.screenY >= minY && u.screenY <= maxY) {
      selected.push(u.id);
    }
  }
  return selected;
}

/**
 * Computes fixed-wing turn input with strict priority:
 * 1) Keyboard A/D/Left/Right
 * 2) Touch virtual joystick moveX
 * 3) Desktop mouse offset from screen center (only when actively steering with mouse)
 */
export function computeFixedWingTurn(
  keyTurn: number,
  touchMoveX: number,
  mouseOffsetNormX: number,
  useMouseSteering: boolean,
): number {
  if (Math.abs(keyTurn) > 0.01) return Math.max(-1, Math.min(1, keyTurn));
  if (Math.abs(touchMoveX) > 0.05) return Math.max(-1, Math.min(1, touchMoveX));
  if (!useMouseSteering) return 0;
  // Deadzone near center so aircraft flies straight cleanly
  if (Math.abs(mouseOffsetNormX) < 0.08) return 0;
  const scaled = (mouseOffsetNormX - Math.sign(mouseOffsetNormX) * 0.08) / 0.72;
  return Math.max(-1, Math.min(1, scaled));
}

export interface LeadResult {
  x: number;
  y: number;
  z: number;
  flightTime: number;
}

/**
 * Iteratively predicts where a moving target will be when a projectile of speed `projSpeed`
 * (optionally affected by downward gravity `gravity`) arrives.
 */
export function predictInterceptPoint(
  ox: number,
  oy: number,
  oz: number,
  tx: number,
  ty: number,
  tz: number,
  tvx: number,
  tvy: number,
  tvz: number,
  projSpeed: number,
  minTime = 0.05,
  maxTime = 12,
): LeadResult {
  const safeSpeed = Math.max(1, projSpeed);
  let t = Math.hypot(tx - ox, ty - oy, tz - oz) / safeSpeed;
  t = Math.max(minTime, Math.min(maxTime, t));

  for (let i = 0; i < 4; i++) {
    const px = tx + tvx * t;
    const py = ty + tvy * t;
    const pz = tz + tvz * t;
    const dist = Math.hypot(px - ox, py - oy, pz - oz);
    t = Math.max(minTime, Math.min(maxTime, dist / safeSpeed));
  }

  return {
    x: tx + tvx * t,
    y: ty + tvy * t,
    z: tz + tvz * t,
    flightTime: t,
  };
}

/**
 * Solves exact kinematic bomb flight time and required horizontal launch velocity so the
 * bomb hits a moving ground target at (tx, ty, tz) moving with (tvx, tvz).
 * Assumes vertical motion obeys: y(t) = oy + initialVy * t - 0.5 * gravity * t^2.
 */
export function predictBombSolution(
  ox: number,
  oy: number,
  oz: number,
  tx: number,
  ty: number,
  tz: number,
  tvx: number,
  tvz: number,
  gravity: number,
  initialVy = -12,
): { targetX: number; targetY: number; targetZ: number; vx: number; vy: number; vz: number; flightTime: number } {
  const drop = Math.max(1, oy - ty);
  // Solve: 0.5 * g * t^2 - initialVy * t - drop = 0
  const b = -initialVy;
  const disc = Math.max(0, b * b + 2 * gravity * drop);
  const t = Math.max(0.25, (-b + Math.sqrt(disc)) / Math.max(1, gravity));

  const targetX = tx + tvx * t;
  const targetZ = tz + tvz * t;
  const vx = (targetX - ox) / t;
  const vz = (targetZ - oz) / t;

  return {
    targetX,
    targetY: ty,
    targetZ,
    vx,
    vy: initialVy,
    vz,
    flightTime: t,
  };
}
