import test from 'node:test';
import assert from 'node:assert/strict';
import { UNIT_LIST, UNIT_SPECS } from './catalog';
import { isBridgeAt, isBuildableAt, isWaterAt, terrainHeightAt } from './terrain';
import { GameSimulation } from './simulation';
import {
  computeFixedWingTurn,
  pickProjectedUnitId,
  predictBombSolution,
  predictInterceptPoint,
  selectUnitsInScreenBox,
} from './selection';

test('every unit has unique stats and unique ability name', () => {
  const abilities = new Set(UNIT_LIST.map((u) => u.abilityName));
  assert.equal(abilities.size, UNIT_LIST.length, 'each unit should have a unique ability');
  const speeds = new Set(UNIT_LIST.map((u) => u.speedMs));
  assert.equal(speeds.size, UNIT_LIST.length, 'each unit should have a unique real-world speed');
  assert.ok(UNIT_SPECS.fighter.speedMs > UNIT_SPECS.heli.speedMs, 'fighter jet faster than helicopter');
  assert.ok(UNIT_SPECS.ifv.speedMs > UNIT_SPECS.mbt.speedMs, 'IFV faster than MBT');
  assert.ok(UNIT_SPECS.arty.rangeM > UNIT_SPECS.mbt.rangeM, 'artillery outranges tank');
});

test('terrain plateaus are buildable and central river channels contain water with bridges', () => {
  assert.equal(isBuildableAt(-1250, 1200), true, 'Aurelia plateau is buildable');
  assert.equal(isBuildableAt(1250, -1200), true, 'Directorate plateau is buildable');
  assert.equal(isBridgeAt(0, 0), true, 'Central causeway bridge exists');
  assert.ok(terrainHeightAt(0, 0) > 5, 'Central island stays above water');
  assert.equal(isWaterAt(-1100, 0), true, 'West river strait is below water level');
});

test('economy, production queue, and building placement work cleanly', () => {
  const sim = new GameSimulation();
  const initialCredits = sim.nations.aurelia.credits;
  const ok = sim.queueUnit('aurelia', 'ifv');
  assert.equal(ok, true);
  assert.equal(sim.nations.aurelia.credits, initialCredits - UNIT_SPECS.ifv.costCredits);

  // Advance simulation until IFV finishes building
  const beforeCount = sim.units.filter((u) => u.nation === 'aurelia' && u.kind === 'ifv').length;
  for (let i = 0; i < 160; i++) sim.step(0.05);
  const afterCount = sim.units.filter((u) => u.nation === 'aurelia' && u.kind === 'ifv').length;
  assert.ok(afterCount > beforeCount, 'queued IFV spawns after build timer completes');

  // Building a turret near base succeeds and increases defense count
  const turret = sim.placeBuilding('aurelia', 'at_turret', -1140, 1110);
  assert.ok(turret !== null, 'valid defense turret placement succeeds');
});

test('diplomacy transitions from neutral to alliance and war', () => {
  const sim = new GameSimulation();
  assert.equal(sim.nations.aurelia.status.valkyr, 'neutral');
  // Send aid twice to push relation >= 40
  assert.equal(sim.diplomacyAction('aurelia', 'valkyr', 'aid'), true);
  assert.equal(sim.diplomacyAction('aurelia', 'valkyr', 'alliance'), true);
  assert.equal(sim.nations.aurelia.status.valkyr, 'allied');
  // Ally joins existing war against Directorate
  assert.equal(sim.nations.valkyr.status.directorate, 'war');
  assert.equal(sim.diplomacyAction('aurelia', 'valkyr', 'joint_strike'), true);
});

test('truce with Directorate does not grant victory while enemy HQ stands', () => {
  const sim = new GameSimulation();
  sim.nations.aurelia.credits = 1000;
  const ok = sim.diplomacyAction('aurelia', 'directorate', 'truce');
  assert.equal(ok, true);
  assert.equal(sim.nations.aurelia.status.directorate, 'truce');
  sim.step(0.05);
  assert.equal(sim.phase, 'active', 'signing a truce must not end the match in victory');
});

test('missile launch flies and triggers explosion damage on hostile HQ', () => {
  const sim = new GameSimulation();
  sim.nations.aurelia.credits = 5000;
  sim.nations.aurelia.fuel = 1000;
  const enemyHq = sim.buildings.find((b) => b.nation === 'directorate' && b.kind === 'hq')!;
  const initialHp = enemyHq.hp;

  const missile = sim.launchStrike('aurelia', 'ballistic', enemyHq.x, enemyHq.z);
  assert.ok(missile !== null, 'ballistic missile launches from silo');

  // Step until missile lands
  let bigExplosionSeen = false;
  for (let i = 0; i < 360; i++) {
    sim.step(0.05);
    const evs = sim.drainEvents();
    if (evs.some((e) => e.kind === 'big_explosion')) bigExplosionSeen = true;
  }
  assert.equal(bigExplosionSeen, true, 'ballistic impact fires big_explosion event');
  assert.ok(enemyHq.hp < initialHp, 'ballistic missile damages hostile HQ');
});

test('defeat and victory trigger when HQ falls', () => {
  const sim = new GameSimulation();
  const enemyHq = sim.buildings.find((b) => b.nation === 'directorate' && b.kind === 'hq')!;
  enemyHq.hp = 0;
  enemyHq.alive = false;
  sim.step(0.05);
  assert.equal(sim.phase, 'victory');
  assert.equal(sim.winner, 'aurelia');

  const sim2 = new GameSimulation();
  const playerHq = sim2.buildings.find((b) => b.nation === 'aurelia' && b.kind === 'hq')!;
  playerHq.hp = 0;
  playerHq.alive = false;
  sim2.step(0.05);
  assert.equal(sim2.phase, 'defeat');
});

test('direct piloting responds to throttle and turn inputs', () => {
  const sim = new GameSimulation();
  const mbt = sim.units.find((u) => u.nation === 'aurelia' && u.kind === 'mbt')!;
  const startX = mbt.x;
  const startZ = mbt.z;
  sim.setPilotUnit(mbt.id);
  sim.pilotInput = { throttle: 1, turn: 0.4, climb: 0, aimYaw: mbt.heading, aimPitch: 0, fire: false, ability: false, afterburner: false };
  for (let i = 0; i < 40; i++) sim.step(0.05);
  const moved = Math.hypot(mbt.x - startX, mbt.z - startZ);
  assert.ok(moved > 10, 'piloted MBT accelerates and moves across terrain');
});

test('projected screen-space air selection and box selection helpers work cleanly', () => {
  const candidates = [
    { id: 'air_1', screenX: 200, screenY: 120, visible: true, isAir: true },
    { id: 'gnd_1', screenX: 200, screenY: 260, visible: true, isAir: false },
    { id: 'off_1', screenX: 210, screenY: 125, visible: false, isAir: true },
  ];
  assert.equal(pickProjectedUnitId(candidates, 208, 128, 30), 'air_1', 'clicking airborne sprite selects air unit');
  assert.equal(pickProjectedUnitId(candidates, 204, 255, 30), 'gnd_1');
  assert.deepEqual(selectUnitsInScreenBox(candidates, 180, 100, 240, 270), ['air_1', 'gnd_1']);
});

test('fixed-wing touch steering takes priority over mouse offset and ignores climb', () => {
  assert.equal(computeFixedWingTurn(0, 0.85, -0.9, true), 0.85, 'touch joystick overrides mouse offset');
  assert.equal(computeFixedWingTurn(-1, 0.85, 0.9, true), -1, 'keyboard turn overrides touch and mouse');
  assert.equal(computeFixedWingTurn(0, 0, 0.03, true), 0, 'mouse deadzone keeps aircraft level');

  const sim = new GameSimulation();
  const fighter = sim.units.find((u) => u.nation === 'aurelia' && u.kind === 'fighter')!;
  const startY = fighter.y;
  sim.setPilotUnit(fighter.id);
  sim.pilotInput = { throttle: 0.8, turn: 0, climb: 1, aimYaw: fighter.heading, aimPitch: 0, fire: false, ability: false, afterburner: false };
  sim.step(0.05);
  assert.ok(Math.abs(fighter.y - startY) < 2, 'fixed-wing aircraft ignores manual climb input');
});

test('projectile leading and bomb kinematics match moving targets', () => {
  // Moving unit heading +X at 25 m/s at distance 380m along +Z
  const lead = predictInterceptPoint(0, 0, 0, 0, 0, 380, 25, 0, 0, 380);
  assert.ok(lead.x > 20 && lead.x < 30, 'intercept leads moving target along velocity vector');
  assert.ok(lead.flightTime > 0.9 && lead.flightTime < 1.15);

  // Verify bomb kinematic prediction matches actual simulated landing position on a moving target
  const sol = predictBombSolution(0, 180, 0, 120, 0, 200, 18, 0, 72, -12);
  let bx = 0;
  let by = 180;
  let bz = 0;
  let bvy = sol.vy;
  const dt = 0.005;
  let t = 0;
  while (by > 0 && t < 15) {
    bvy -= 72 * dt;
    bx += sol.vx * dt;
    by += bvy * dt;
    bz += sol.vz * dt;
    t += dt;
  }
  const actualTargetX = 120 + 18 * t;
  const actualTargetZ = 200;
  assert.ok(Math.hypot(bx - actualTargetX, bz - actualTargetZ) < 6, 'bomb lands accurately on moving target');
});

test('fighter and bomber firePilotWeapon launch correct weapon types and respect cooldown', () => {
  const sim = new GameSimulation();
  const fighter = sim.units.find((u) => u.nation === 'aurelia' && u.kind === 'fighter')!;
  const enemy = sim.units.find((u) => u.nation === 'directorate' && u.kind === 'mbt')!;
  enemy.x = fighter.x + Math.sin(fighter.heading) * 260;
  enemy.z = fighter.z + Math.cos(fighter.heading) * 260;
  fighter.fireTimer = 0;
  sim.setPilotUnit(fighter.id);
  assert.equal(sim.firePilotWeapon('aurelia', fighter.id), 'missile');
  assert.equal(sim.firePilotWeapon('aurelia', fighter.id), null, 'respects cooldown');
  assert.equal(sim.projectiles.some((p) => p.kind === 'sam_missile'), true);

  const bomber = sim.spawnUnit('aurelia', 'bomber', enemy.x - 100, enemy.z, Math.PI * 0.5);
  bomber.fireTimer = 0;
  sim.setPilotUnit(bomber.id);
  assert.equal(sim.firePilotWeapon('aurelia', bomber.id), 'bomb');
  assert.equal(sim.projectiles.some((p) => p.kind === 'bomb'), true);
});

test('homing SAM leads moving cruise missile projectile target', () => {
  const sim = new GameSimulation();
  const sam = sim.units.find((u) => u.nation === 'aurelia' && u.kind === 'sam')!;
  const target = sim.buildings.find((b) => b.nation === 'aurelia' && b.kind === 'hq')!;
  sim.nations.directorate.credits = 2000;
  sim.nations.directorate.fuel = 500;
  const cruise = sim.launchStrike('directorate', 'cruise', target.x, target.z)!;
  assert.ok(cruise !== null);
  cruise.x = sam.x + 260;
  cruise.y = sam.y + 85;
  cruise.z = sam.z;
  cruise.vx = 0;
  cruise.vy = 0;
  cruise.vz = 140;
  sam.fireTimer = 0;
  for (let i = 0; i < 6; i++) sim.step(0.05);
  const samShot = sim.projectiles.find((p) => p.kind === 'sam_missile' && p.nation === 'aurelia' && p.targetId === cruise.id);
  assert.ok(samShot !== undefined, 'SAM locks onto moving cruise missile');
  assert.ok(samShot!.vz > 40, 'SAM missile actively leads moving cruise missile along +Z');
});
