import { BUILDING_SPECS, NATION_ORDER, NATIONS, STRIKE_SPECS, UNIT_SPECS } from './catalog';
import { predictBombSolution, predictInterceptPoint } from './selection';
import { isBuildableAt, isWaterAt, MAP_HALF_SIZE, terrainHeightAt, WATER_LEVEL } from './terrain';
import type {
  BuildingKind,
  BuildingState,
  DiplomaticStatus,
  HudSnapshot,
  NationId,
  NationState,
  PilotInput,
  ProjectileKind,
  ProjectileState,
  ResourceNode,
  SimEvent,
  StrikeKind,
  UnitKind,
  UnitState,
  WorldSnapshot,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function distSq2(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return dx * dx + dz * dz;
}

export class GameSimulation {
  public time = 0;
  public phase: 'active' | 'victory' | 'defeat' = 'active';
  public winner: NationId | null = null;
  public playerNation: NationId = 'aurelia';
  public nations: Record<NationId, NationState>;
  public units: UnitState[] = [];
  public buildings: BuildingState[] = [];
  public projectiles: ProjectileState[] = [];
  public resources: ResourceNode[] = [];
  public events: SimEvent[] = [];
  public pilotUnitId: string | null = null;
  public guidedMissileId: string | null = null;
  public pilotInput: PilotInput = {
    throttle: 0,
    turn: 0,
    climb: 0,
    aimYaw: 0,
    aimPitch: 0,
    fire: false,
    ability: false,
    afterburner: false,
  };
  private pilotInputsByNation: Partial<Record<NationId, { unitId: string | null; input: PilotInput }>> = {};
  private nextId = 1;
  private isMultiplayer = false;
  private seed = 1337;

  constructor(options?: { playerNation?: NationId; isMultiplayer?: boolean; humanNations?: NationId[] }) {
    this.playerNation = options?.playerNation ?? 'aurelia';
    this.isMultiplayer = options?.isMultiplayer ?? false;
    this.nations = this.createInitialNations(options?.humanNations ?? [this.playerNation]);
    this.setupInitialWorld();
  }

  private rand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private makeId(prefix: string): string {
    return `${prefix}_${this.nextId++}`;
  }

  private createInitialNations(humanNations: NationId[]): Record<NationId, NationState> {
    const out = {} as Record<NationId, NationState>;
    for (const id of NATION_ORDER) {
      const relations: Record<NationId, number> = {
        aurelia: id === 'aurelia' ? 100 : id === 'directorate' ? -80 : id === 'valkyr' ? 28 : 10,
        directorate: id === 'directorate' ? 100 : id === 'aurelia' ? -80 : id === 'valkyr' ? -15 : 15,
        valkyr: id === 'valkyr' ? 100 : id === 'aurelia' ? 28 : id === 'directorate' ? -15 : -25,
        nordic: id === 'nordic' ? 100 : id === 'aurelia' ? 10 : id === 'directorate' ? 15 : -25,
      };
      const status: Record<NationId, DiplomaticStatus> = {
        aurelia: id === 'aurelia' ? 'allied' : id === 'directorate' ? 'war' : 'neutral',
        directorate: id === 'directorate' ? 'allied' : id === 'aurelia' ? 'war' : 'neutral',
        valkyr: id === 'valkyr' ? 'allied' : 'neutral',
        nordic: id === 'nordic' ? 'allied' : 'neutral',
      };
      out[id] = {
        id,
        credits: 1650,
        fuel: 420,
        creditRate: 22,
        fuelRate: 8,
        defeated: false,
        isHuman: humanNations.includes(id),
        relations,
        status,
        strikeCooldowns: { cruise: 0, ballistic: 0, airstrike: 0 },
        kills: 0,
        losses: 0,
        score: 0,
        aiBuildTimer: 3 + (NATION_ORDER.indexOf(id) * 1.5),
        aiAttackTimer: 18 + (NATION_ORDER.indexOf(id) * 4),
        aiStrikeTimer: 40 + (NATION_ORDER.indexOf(id) * 8),
      };
    }
    return out;
  }

  public reset(playerNation: NationId = 'aurelia'): void {
    this.time = 0;
    this.phase = 'active';
    this.winner = null;
    this.playerNation = playerNation;
    this.nextId = 1;
    this.seed = 1337;
    this.units = [];
    this.buildings = [];
    this.projectiles = [];
    this.resources = [];
    this.events = [];
    this.pilotUnitId = null;
    this.guidedMissileId = null;
    this.pilotInputsByNation = {};
    this.nations = this.createInitialNations([playerNation]);
    this.setupInitialWorld();
  }

  private setupInitialWorld(): void {
    // Strategic oil & ore nodes across the valley
    const nodeCoords: Array<[number, number, 'oil' | 'ore']> = [
      [-1020, 960, 'ore'],
      [-1480, 980, 'oil'],
      [1020, -960, 'ore'],
      [1480, -980, 'oil'],
      [-980, -920, 'ore'],
      [980, 920, 'oil'],
      [0, 0, 'oil'],
      [-420, 420, 'ore'],
      [420, -420, 'ore'],
      [-440, -440, 'oil'],
      [440, 440, 'oil'],
    ];
    for (const [x, z, kind] of nodeCoords) {
      this.resources.push({ id: this.makeId('res'), x, z, kind, owner: null });
    }

    // Spawn each nation with a realistic starter base & combined-arms task force
    for (const id of NATION_ORDER) {
      const cfg = NATIONS[id];
      const signX = cfg.spawnX < 0 ? 1 : -1;
      const signZ = cfg.spawnZ < 0 ? 1 : -1;

      this.spawnBuilding(id, 'hq', cfg.spawnX, cfg.spawnZ, Math.atan2(-cfg.spawnX, -cfg.spawnZ));
      this.spawnBuilding(id, 'refinery', cfg.spawnX + signX * 155, cfg.spawnZ - signZ * 85, 0);
      this.spawnBuilding(id, 'factory', cfg.spawnX - signX * 140, cfg.spawnZ + signZ * 105, Math.atan2(-cfg.spawnX, -cfg.spawnZ));
      this.spawnBuilding(id, 'aa_turret', cfg.spawnX + signX * 210, cfg.spawnZ + signZ * 40, 0);
      this.spawnBuilding(id, 'at_turret', cfg.spawnX + signX * 185, cfg.spawnZ - signZ * 205, 0);

      // Give Aurelia & Directorate a starter silo so missile gameplay is immediately accessible!
      if (id === 'aurelia' || id === 'directorate') {
        this.spawnBuilding(id, 'silo', cfg.spawnX - signX * 165, cfg.spawnZ - signZ * 125, 0);
      }

      const fwdHeading = Math.atan2(-cfg.spawnX, -cfg.spawnZ);
      // Armored vanguard positioned cleanly on open plateau facing toward the valley center
      this.spawnUnit(id, 'mbt', cfg.spawnX + signX * 230, cfg.spawnZ - signZ * 140, fwdHeading);
      this.spawnUnit(id, 'mbt', cfg.spawnX + signX * 265, cfg.spawnZ - signZ * 100, fwdHeading);
      this.spawnUnit(id, 'ifv', cfg.spawnX + signX * 290, cfg.spawnZ - signZ * 170, fwdHeading);
      this.spawnUnit(id, 'arty', cfg.spawnX + signX * 120, cfg.spawnZ - signZ * 220, fwdHeading);
      this.spawnUnit(id, 'sam', cfg.spawnX + signX * 95, cfg.spawnZ + signZ * 160, fwdHeading);
      this.spawnUnit(id, 'eng', cfg.spawnX + signX * 65, cfg.spawnZ - signZ * 125, fwdHeading);

      // Combat Air Patrol orbiting over home territory
      this.spawnUnit(id, 'fighter', cfg.spawnX + signX * 140, cfg.spawnZ - signZ * 80, fwdHeading);
      this.spawnUnit(id, 'heli', cfg.spawnX + signX * 210, cfg.spawnZ - signZ * 190, fwdHeading);
    }

    this.recomputeIncome();
  }

  public spawnBuilding(nation: NationId, kind: BuildingKind, x: number, z: number, heading = 0): BuildingState {
    const spec = BUILDING_SPECS[kind];
    const y = Math.max(WATER_LEVEL + 0.5, terrainHeightAt(x, z));
    const b: BuildingState = {
      id: this.makeId(kind),
      nation,
      kind,
      x,
      y,
      z,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      heading,
      turretYaw: 0,
      fireTimer: 0.4,
      hitFlash: 0,
      queue: [],
      alive: true,
    };
    this.buildings.push(b);
    return b;
  }

  public spawnUnit(nation: NationId, kind: UnitKind, x: number, z: number, heading = 0): UnitState {
    const spec = UNIT_SPECS[kind];
    const cx = clamp(x, -MAP_HALF_SIZE + 80, MAP_HALF_SIZE - 80);
    const cz = clamp(z, -MAP_HALF_SIZE + 80, MAP_HALF_SIZE - 80);
    const groundY = Math.max(WATER_LEVEL, terrainHeightAt(cx, cz));
    const y = spec.category === 'air' ? groundY + spec.cruiseAltM : groundY;
    const u: UnitState = {
      id: this.makeId(kind),
      nation,
      kind,
      x: cx,
      y,
      z: cz,
      vx: spec.category === 'air' ? Math.sin(heading) * spec.speedMs * 0.7 : 0,
      vy: 0,
      vz: spec.category === 'air' ? Math.cos(heading) * spec.speedMs * 0.7 : 0,
      heading,
      pitch: 0,
      roll: 0,
      turretYaw: 0,
      speed: spec.category === 'air' ? spec.speedMs * 0.7 : 0,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      autoMode: true,
      orderX: null,
      orderZ: null,
      orderTargetId: null,
      fireTimer: 0.2 + this.rand() * 0.4,
      abilityTimer: 0,
      abilityActiveTimer: 0,
      hitFlash: 0,
      burstLeft: 0,
      burstTimer: 0,
      rotorPhase: this.rand() * Math.PI * 2,
      recoil: 0,
      throttle: spec.category === 'air' ? 0.75 : 0,
      selected: false,
      alive: true,
      koTimer: 0,
    };
    this.units.push(u);
    return u;
  }

  public isHostile(a: NationId, b: NationId): boolean {
    if (a === b) return false;
    return this.nations[a].status[b] === 'war';
  }

  public isAllied(a: NationId, b: NationId): boolean {
    if (a === b) return true;
    return this.nations[a].status[b] === 'allied';
  }

  public recomputeIncome(): void {
    for (const id of NATION_ORDER) {
      this.nations[id].creditRate = 0;
      this.nations[id].fuelRate = 0;
    }
    for (const b of this.buildings) {
      if (!b.alive) continue;
      const spec = BUILDING_SPECS[b.kind];
      this.nations[b.nation].creditRate += spec.creditIncome;
      this.nations[b.nation].fuelRate += spec.fuelIncome;
    }
    // Bonus income from refineries near resource nodes
    for (const node of this.resources) {
      let bestNation: NationId | null = null;
      let bestDist = 180 * 180;
      for (const b of this.buildings) {
        if (!b.alive || (b.kind !== 'refinery' && b.kind !== 'hq')) continue;
        const d2 = distSq2(node.x, node.z, b.x, b.z);
        if (d2 < bestDist) {
          bestDist = d2;
          bestNation = b.nation;
        }
      }
      node.owner = bestNation;
      if (bestNation) {
        if (node.kind === 'oil') this.nations[bestNation].fuelRate += 10;
        else this.nations[bestNation].creditRate += 18;
      }
    }
  }

  // Player / network commands
  public issueOrder(nation: NationId, unitIds: string[], x: number, z: number, targetId?: string | null): number {
    const cx = clamp(x, -MAP_HALF_SIZE + 90, MAP_HALF_SIZE - 90);
    const cz = clamp(z, -MAP_HALF_SIZE + 90, MAP_HALF_SIZE - 90);
    let count = 0;
    const valid = this.units.filter((u) => u.alive && u.nation === nation && unitIds.includes(u.id));
    const cols = Math.ceil(Math.sqrt(Math.max(1, valid.length)));
    valid.forEach((u, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const spacing = UNIT_SPECS[u.kind].category === 'air' ? 58 : 28;
      u.orderX = clamp(cx + (col - (cols - 1) / 2) * spacing, -MAP_HALF_SIZE + 90, MAP_HALF_SIZE - 90);
      u.orderZ = clamp(cz + (row - (cols - 1) / 2) * spacing, -MAP_HALF_SIZE + 90, MAP_HALF_SIZE - 90);
      u.orderTargetId = targetId ?? null;
      count++;
    });
    return count;
  }

  public toggleAutoMode(nation: NationId, unitIds: string[], auto: boolean): void {
    for (const u of this.units) {
      if (u.alive && u.nation === nation && unitIds.includes(u.id)) {
        u.autoMode = auto;
      }
    }
  }

  public queueUnit(nation: NationId, kind: UnitKind): boolean {
    const n = this.nations[nation];
    if (!n || n.defeated) return false;
    const spec = UNIT_SPECS[kind];
    if (n.credits < spec.costCredits || n.fuel < spec.costFuel) return false;
    const producers = this.buildings.filter((b) => b.alive && b.nation === nation && (b.kind === 'factory' || b.kind === 'hq'));
    if (producers.length === 0) return false;
    // Prefer factory with shortest queue
    producers.sort((a, b) => {
      const biasA = a.kind === 'factory' ? 0 : 2;
      const biasB = b.kind === 'factory' ? 0 : 2;
      return a.queue.length + biasA - (b.queue.length + biasB);
    });
    const prod = producers[0];
    if (prod.queue.length >= 6) return false;
    n.credits -= spec.costCredits;
    n.fuel -= spec.costFuel;
    const speedMult = prod.kind === 'factory' ? 0.85 : 1.0;
    prod.queue.push({ kind, remaining: spec.buildTime * speedMult, total: spec.buildTime * speedMult });
    return true;
  }

  public placeBuilding(nation: NationId, kind: BuildingKind, x: number, z: number): BuildingState | null {
    const n = this.nations[nation];
    if (!n || n.defeated || kind === 'hq') return null;
    const spec = BUILDING_SPECS[kind];
    if (n.credits < spec.costCredits || n.fuel < spec.costFuel) return null;
    if (!isBuildableAt(x, z)) return null;

    // Must be clear of existing buildings
    for (const b of this.buildings) {
      if (!b.alive) continue;
      const minD = BUILDING_SPECS[b.kind].radiusM + spec.radiusM + 14;
      if (distSq2(x, z, b.x, b.z) < minD * minD) return null;
    }

    // Must be within 1350m of an existing friendly building/engineer (or HQ)
    const nearFriendly =
      this.buildings.some((b) => b.alive && b.nation === nation && distSq2(x, z, b.x, b.z) < 1350 * 1350) ||
      this.units.some((u) => u.alive && u.nation === nation && u.kind === 'eng' && distSq2(x, z, u.x, u.z) < 420 * 420);
    if (!nearFriendly) return null;

    n.credits -= spec.costCredits;
    n.fuel -= spec.costFuel;
    const created = this.spawnBuilding(nation, kind, x, z, 0);
    this.recomputeIncome();
    this.pushEvent({ kind: 'alert', x, y: created.y, z, nation, label: `${spec.name} constructed` });
    return created;
  }

  public launchStrike(nation: NationId, kind: StrikeKind, targetX: number, targetZ: number): ProjectileState | null {
    const n = this.nations[nation];
    if (!n || n.defeated) return null;
    const spec = STRIKE_SPECS[kind];
    if (n.strikeCooldowns[kind] > 0) return null;
    if (n.credits < spec.costCredits || n.fuel < spec.costFuel) return null;

    // Cruise and ballistic require a Missile Silo (airstrike launches from off-map carrier!)
    let originX = NATIONS[nation].spawnX;
    let originZ = NATIONS[nation].spawnZ;
    let originY = 45;

    if (kind === 'cruise' || kind === 'ballistic') {
      const silo = this.buildings.find((b) => b.alive && b.nation === nation && b.kind === 'silo');
      if (!silo) return null;
      originX = silo.x;
      originZ = silo.z;
      originY = silo.y + 24;
    } else {
      // Tactical airstrike calls a fast bomber jet passing through target
      const edgeX = originX < 0 ? -MAP_HALF_SIZE + 120 : MAP_HALF_SIZE - 120;
      const edgeZ = clamp(targetZ + 380, -MAP_HALF_SIZE + 120, MAP_HALF_SIZE - 120);
      const bomber = this.spawnUnit(nation, 'bomber', edgeX, edgeZ, Math.atan2(targetX - edgeX, targetZ - edgeZ));
      bomber.orderX = targetX;
      bomber.orderZ = targetZ;
      bomber.throttle = 1.3;
      n.credits -= spec.costCredits;
      n.fuel -= spec.costFuel;
      n.strikeCooldowns[kind] = spec.cooldown;
      this.pushEvent({
        kind: 'alert',
        x: targetX,
        y: terrainHeightAt(targetX, targetZ),
        z: targetZ,
        nation,
        label: 'Airstrike flight inbound',
      });
      return null;
    }

    n.credits -= spec.costCredits;
    n.fuel -= spec.costFuel;
    n.strikeCooldowns[kind] = spec.cooldown;

    const projKind: ProjectileKind = kind === 'ballistic' ? 'ballistic_missile' : 'cruise_missile';
    const targetY = Math.max(WATER_LEVEL, terrainHeightAt(targetX, targetZ));
    const dx = targetX - originX;
    const dz = targetZ - originZ;
    const dist = Math.sqrt(dx * dx + dz * dz) || 1;
    const yaw = Math.atan2(dx, dz);
    const flightTime = dist / spec.speedMs;

    const gravity = 115;
    const ballisticFlightTime = Math.max(5.5, dist / spec.speedMs);
    const bVx = dx / ballisticFlightTime;
    const bVz = dz / ballisticFlightTime;
    const bVy = (targetY - originY + 0.5 * gravity * ballisticFlightTime * ballisticFlightTime) / ballisticFlightTime;

    const p: ProjectileState = {
      id: this.makeId(kind),
      nation,
      kind: projKind,
      x: originX,
      y: originY,
      z: originZ,
      vx: kind === 'ballistic' ? bVx : (dx / dist) * spec.speedMs,
      vy: kind === 'ballistic' ? bVy : 55,
      vz: kind === 'ballistic' ? bVz : (dz / dist) * spec.speedMs,
      targetX,
      targetY,
      targetZ,
      targetId: null,
      damage: spec.damage,
      splashM: spec.splashM,
      age: 0,
      maxAge: Math.max(18, ballisticFlightTime * 1.8),
      steerable: true,
      pitch: kind === 'ballistic' ? Math.atan2(bVy, Math.hypot(bVx, bVz)) : 0.35,
      yaw,
      alive: true,
      isGuidedByPlayer: false,
      trailTimer: 0,
    };
    this.projectiles.push(p);
    this.pushEvent({ kind: 'missile_launch', x: originX, y: originY, z: originZ, nation, scale: kind === 'ballistic' ? 1.8 : 1.0 });
    return p;
  }

  public diplomacyAction(
    actor: NationId,
    target: NationId,
    action: 'alliance' | 'war' | 'truce' | 'aid' | 'joint_strike',
    x?: number,
    z?: number,
  ): boolean {
    if (actor === target) return false;
    const nA = this.nations[actor];
    const nT = this.nations[target];
    if (!nA || !nT || nA.defeated || nT.defeated) return false;

    if (action === 'war') {
      nA.status[target] = 'war';
      nT.status[actor] = 'war';
      nA.relations[target] = Math.min(nA.relations[target], -75);
      nT.relations[actor] = Math.min(nT.relations[actor], -75);
      this.pushEvent({ kind: 'alert', x: 0, y: 0, z: 0, nation: actor, label: `War declared on ${NATIONS[target].shortName}` });
      return true;
    }

    if (action === 'truce') {
      if (nA.relations[target] >= -65 || nA.credits >= 250) {
        if (nA.relations[target] < -65) nA.credits -= 250;
        nA.status[target] = 'truce';
        nT.status[actor] = 'truce';
        nA.relations[target] = clamp(nA.relations[target] + 35, -100, 100);
        nT.relations[actor] = clamp(nT.relations[actor] + 35, -100, 100);
        this.pushEvent({ kind: 'alert', x: 0, y: 0, z: 0, nation: actor, label: `Truce signed with ${NATIONS[target].shortName}` });
        return true;
      }
      return false;
    }

    if (action === 'aid') {
      if (nA.credits < 250) return false;
      nA.credits -= 250;
      nT.credits += 250;
      nA.relations[target] = clamp(nA.relations[target] + 28, -100, 100);
      nT.relations[actor] = clamp(nT.relations[actor] + 28, -100, 100);
      this.pushEvent({ kind: 'alert', x: 0, y: 0, z: 0, nation: actor, label: `Sent 250 credits to ${NATIONS[target].shortName}` });
      return true;
    }

    if (action === 'alliance') {
      if (nA.relations[target] >= 40) {
        nA.status[target] = 'allied';
        nT.status[actor] = 'allied';
        nA.relations[target] = Math.max(nA.relations[target], 80);
        nT.relations[actor] = Math.max(nT.relations[actor], 80);
        // Ally joins player's wars!
        for (const other of NATION_ORDER) {
          if (other !== actor && other !== target && nA.status[other] === 'war') {
            nT.status[other] = 'war';
            this.nations[other].status[target] = 'war';
          }
        }
        this.pushEvent({ kind: 'alert', x: 0, y: 0, z: 0, nation: actor, label: `Alliance formed with ${NATIONS[target].shortName}` });
        return true;
      }
      return false;
    }

    if (action === 'joint_strike') {
      if (nA.status[target] !== 'allied') return false;
      const enemyHq = this.buildings.find((b) => b.alive && b.kind === 'hq' && this.isHostile(actor, b.nation));
      const tx = x ?? enemyHq?.x ?? 0;
      const tz = z ?? enemyHq?.z ?? 0;
      const allyUnits = this.units.filter((u) => u.alive && u.nation === target);
      this.issueOrder(target, allyUnits.map((u) => u.id), tx, tz, null);
      this.pushEvent({ kind: 'alert', x: tx, y: 0, z: tz, nation: target, label: `${NATIONS[target].shortName} launching joint offensive` });
      return true;
    }

    return false;
  }

  public setPilotUnit(unitId: string | null): void {
    if (unitId === null) {
      this.pilotUnitId = null;
      return;
    }
    const u = this.units.find((x) => x.alive && x.id === unitId && x.nation === this.playerNation);
    if (u) {
      this.pilotUnitId = u.id;
      this.guidedMissileId = null;
      u.autoMode = false;
    }
  }

  public setGuidedMissile(missileId: string | null): void {
    if (this.guidedMissileId) {
      const old = this.projectiles.find((p) => p.id === this.guidedMissileId);
      if (old) old.isGuidedByPlayer = false;
    }
    if (!missileId) {
      this.guidedMissileId = null;
      return;
    }
    const p = this.projectiles.find((m) => m.alive && m.steerable && m.id === missileId && m.nation === this.playerNation);
    if (p) {
      p.isGuidedByPlayer = true;
      this.guidedMissileId = p.id;
      this.pilotUnitId = null;
    }
  }

  public setNetworkPilotInput(nation: NationId, unitId: string | null, input?: PilotInput): void {
    if (!unitId) {
      delete this.pilotInputsByNation[nation];
      return;
    }
    this.pilotInputsByNation[nation] = {
      unitId,
      input: input ?? {
        throttle: 0,
        turn: 0,
        climb: 0,
        aimYaw: 0,
        aimPitch: 0,
        fire: false,
        ability: false,
        afterburner: false,
      },
    };
  }

  public triggerUnitAbility(unit: UnitState): boolean {
    if (!unit.alive || unit.abilityTimer > 0) return false;
    const spec = UNIT_SPECS[unit.kind];
    unit.abilityTimer = spec.abilityCooldown;

    switch (unit.kind) {
      case 'mbt':
        unit.abilityActiveTimer = 5.0;
        this.pushEvent({ kind: 'smoke_screen', x: unit.x, y: unit.y + 2, z: unit.z, scale: 1.5 });
        break;
      case 'ifv': {
        const tgt = this.findBestTargetForUnit(unit, spec.rangeM * 1.15);
        const aimX = tgt ? tgt.x : unit.x + Math.sin(unit.heading + unit.turretYaw) * 320;
        const aimY = tgt ? tgt.y + 3 : unit.y + 2;
        const aimZ = tgt ? tgt.z : unit.z + Math.cos(unit.heading + unit.turretYaw) * 320;
        this.fireProjectile(unit.nation, 'atgm', unit.x, unit.y + 4, unit.z, aimX, aimY, aimZ, tgt?.id ?? null, 95, 16);
        this.fireProjectile(unit.nation, 'atgm', unit.x + 2, unit.y + 4.5, unit.z - 2, aimX + 4, aimY, aimZ + 4, tgt?.id ?? null, 95, 16);
        break;
      }
      case 'arty': {
        unit.burstLeft = 3;
        unit.burstTimer = 0.05;
        break;
      }
      case 'sam': {
        unit.abilityActiveTimer = 6.0;
        this.pushEvent({ kind: 'radar_ping', x: unit.x, y: unit.y + 6, z: unit.z, scale: 1 });
        break;
      }
      case 'eng': {
        this.pushEvent({ kind: 'repair_pulse', x: unit.x, y: unit.y + 3, z: unit.z, scale: 1.4 });
        for (const u of this.units) {
          if (u.alive && this.isAllied(unit.nation, u.nation) && distSq2(unit.x, unit.z, u.x, u.z) < 190 * 190) {
            u.hp = Math.min(u.maxHp, u.hp + 160);
          }
        }
        for (const b of this.buildings) {
          if (b.alive && this.isAllied(unit.nation, b.nation) && distSq2(unit.x, unit.z, b.x, b.z) < 220 * 220) {
            b.hp = Math.min(b.maxHp, b.hp + 260);
          }
        }
        break;
      }
      case 'fighter': {
        unit.abilityActiveTimer = 4.5;
        this.pushEvent({ kind: 'flare', x: unit.x, y: unit.y - 2, z: unit.z, nation: unit.nation });
        // Drop flares divert incoming SAM missiles!
        for (const p of this.projectiles) {
          if (p.alive && p.targetId === unit.id && p.kind === 'sam_missile') {
            p.targetId = null;
            p.targetX += (this.rand() - 0.5) * 180;
            p.targetY -= 40;
            p.targetZ += (this.rand() - 0.5) * 180;
          }
        }
        break;
      }
      case 'heli': {
        unit.burstLeft = 6;
        unit.burstTimer = 0.04;
        break;
      }
      case 'bomber': {
        unit.burstLeft = 4;
        unit.burstTimer = 0.1;
        break;
      }
    }
    return true;
  }

  /**
   * Fires the piloted fixed-wing aircraft's dedicated weapon (`V` key / HUD button):
   * - Fighter: launches a homing missile at a nearby in-range hostile (or ahead if none locked)
   * - Bomber: drops a heavy bomb led onto a nearby in-range hostile (or ahead along flight path)
   */
  public firePilotWeapon(nation: NationId = this.playerNation, unitId: string | null = this.pilotUnitId): 'missile' | 'bomb' | null {
    if (!unitId) return null;
    const u = this.units.find((x) => x.alive && x.id === unitId && x.nation === nation);
    if (!u || u.fireTimer > 0) return null;
    if (u.kind !== 'fighter' && u.kind !== 'bomber') return null;

    const spec = UNIT_SPECS[u.kind];
    if (u.kind === 'fighter') {
      const tgt =
        this.findBestTargetInCone(u, u.heading, spec.rangeM * 1.25, 0.9)
        ?? this.findBestTargetForUnit(u, spec.rangeM * 1.15);
      const tx = tgt ? tgt.x : u.x + Math.sin(u.heading) * 520;
      const tz = tgt ? tgt.z : u.z + Math.cos(u.heading) * 520;
      const ty = tgt ? tgt.y + (tgt.isAir ? 0 : 3) : u.y;
      this.fireProjectile(
        u.nation,
        'sam_missile',
        u.x + Math.sin(u.heading) * 9,
        u.y - 2,
        u.z + Math.cos(u.heading) * 9,
        tx,
        ty,
        tz,
        tgt?.id ?? null,
        spec.damage * 1.25,
        Math.max(spec.splashM, 20),
      );
      u.fireTimer = Math.max(0.95, spec.fireInterval * 1.1);
      return 'missile';
    }

    // Bomber drops its configured bomb weapon
    const tgt =
      this.findBestTargetInCone(u, u.heading, spec.rangeM * 1.25, 0.85)
      ?? this.findBestTargetForUnit(u, spec.rangeM * 1.15);
    const tx = tgt ? tgt.x : u.x + Math.sin(u.heading) * 180;
    const tz = tgt ? tgt.z : u.z + Math.cos(u.heading) * 180;
    const ty = tgt ? tgt.y + 1.5 : Math.max(WATER_LEVEL, terrainHeightAt(tx, tz));
    this.fireProjectile(
      u.nation,
      'bomb',
      u.x,
      u.y - 2.5,
      u.z,
      tx,
      ty,
      tz,
      tgt?.id ?? null,
      spec.damage,
      spec.splashM,
    );
    u.fireTimer = Math.max(1.2, spec.fireInterval * 0.9);
    return 'bomb';
  }

  private pushEvent(e: SimEvent): void {
    if (this.events.length < 180) {
      this.events.push(e);
    }
  }

  public drainEvents(): SimEvent[] {
    if (this.events.length === 0) return [];
    const copy = this.events;
    this.events = [];
    return copy;
  }

  public step(rawDt: number): void {
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    if (dt === 0 || this.phase !== 'active') return;
    this.time += dt;

    // 1. Economy & cooldowns
    for (const id of NATION_ORDER) {
      const n = this.nations[id];
      if (n.defeated) continue;
      n.credits += n.creditRate * dt;
      n.fuel += n.fuelRate * dt;
      for (const s of ['cruise', 'ballistic', 'airstrike'] as StrikeKind[]) {
        if (n.strikeCooldowns[s] > 0) n.strikeCooldowns[s] = Math.max(0, n.strikeCooldowns[s] - dt);
      }
    }

    // 2. Building production queues & defense turrets
    this.stepBuildings(dt);

    // 3. AI nation commanders
    for (const id of NATION_ORDER) {
      const n = this.nations[id];
      if (n.defeated || n.isHuman) continue;
      this.stepAiCommander(n, dt);
    }

    // 4. Units (direct piloting OR autonomous AI combat & movement)
    this.stepUnits(dt);

    // 5. Projectiles & guided missiles
    this.stepProjectiles(dt);

    // 6. Cleanup & check victory/defeat
    this.checkDefeatAndVictory();
  }

  private stepBuildings(dt: number): void {
    for (const b of this.buildings) {
      if (!b.alive) continue;
      if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt * 5);
      if (b.fireTimer > 0) b.fireTimer -= dt;

      // Unit production queue
      if (b.queue.length > 0) {
        const item = b.queue[0];
        item.remaining -= dt;
        if (item.remaining <= 0) {
          b.queue.shift();
          const ang = this.rand() * Math.PI * 2;
          const dist = BUILDING_SPECS[b.kind].radiusM + 34;
          const sx = b.x + Math.cos(ang) * dist;
          const sz = b.z + Math.sin(ang) * dist;
          const spawned = this.spawnUnit(b.nation, item.kind, sx, sz, Math.atan2(-sx, -sz));
          // Move slightly outward to avoid stacking
          if (UNIT_SPECS[item.kind].category === 'ground') {
            spawned.orderX = sx + Math.cos(ang) * 45;
            spawned.orderZ = sz + Math.sin(ang) * 45;
          }
        }
      }

      // Defensive weapon fire
      const spec = BUILDING_SPECS[b.kind];
      if (spec.damage > 0 && spec.projectileKind && b.fireTimer <= 0) {
        const target = this.findBestTargetForBuilding(b, spec);
        if (target) {
          const dx = target.x - b.x;
          const dz = target.z - b.z;
          b.turretYaw = Math.atan2(dx, dz) - b.heading;
          this.fireProjectile(
            b.nation,
            spec.projectileKind,
            b.x,
            b.y + spec.heightM * 0.78,
            b.z,
            target.x,
            target.y + (target.isAir ? 0 : 3),
            target.z,
            target.id,
            spec.damage,
            spec.projectileKind === 'sam_missile' ? 22 : 12,
          );
          b.fireTimer = spec.fireInterval;
        }
      }
    }
  }

  private stepAiCommander(n: NationState, dt: number): void {
    const hq = this.buildings.find((b) => b.alive && b.nation === n.id && b.kind === 'hq');
    if (!hq) return;

    n.aiBuildTimer -= dt;
    if (n.aiBuildTimer <= 0) {
      n.aiBuildTimer = 6.5 + this.rand() * 3.5;
      const myRef = this.buildings.filter((b) => b.alive && b.nation === n.id && b.kind === 'refinery').length;
      const myAa = this.buildings.filter((b) => b.alive && b.nation === n.id && b.kind === 'aa_turret').length;
      const myAt = this.buildings.filter((b) => b.alive && b.nation === n.id && b.kind === 'at_turret').length;
      const myUnits = this.units.filter((u) => u.alive && u.nation === n.id).length;

      // Expand economy & defenses first
      if (myRef < 2 && n.credits >= 420) {
        const ang = this.rand() * Math.PI * 2;
        this.placeBuilding(n.id, 'refinery', hq.x + Math.cos(ang) * 230, hq.z + Math.sin(ang) * 230);
      } else if (myAa < 2 && n.credits >= 360) {
        const ang = this.rand() * Math.PI * 2;
        this.placeBuilding(n.id, 'aa_turret', hq.x + Math.cos(ang) * 260, hq.z + Math.sin(ang) * 260);
      } else if (myAt < 2 && n.credits >= 340) {
        const ang = Math.atan2(-hq.x, -hq.z) + (this.rand() - 0.5) * 1.1;
        this.placeBuilding(n.id, 'at_turret', hq.x + Math.sin(ang) * 290, hq.z + Math.cos(ang) * 290);
      }

      // Queue combined arms up to cap so performance remains buttery
      if (myUnits < 18) {
        const roll = this.rand();
        if (roll < 0.28) this.queueUnit(n.id, 'mbt');
        else if (roll < 0.48) this.queueUnit(n.id, 'ifv');
        else if (roll < 0.62) this.queueUnit(n.id, 'arty');
        else if (roll < 0.74) this.queueUnit(n.id, 'sam');
        else if (roll < 0.88) this.queueUnit(n.id, 'fighter');
        else this.queueUnit(n.id, 'heli');
      }
    }

    // Periodic offensive raids against hostile nations
    n.aiAttackTimer -= dt;
    if (n.aiAttackTimer <= 0) {
      n.aiAttackTimer = 18 + this.rand() * 10;
      const hostileHq = this.buildings.find((b) => b.alive && b.kind === 'hq' && this.isHostile(n.id, b.nation));
      if (hostileHq) {
        const combatUnits = this.units.filter((u) => u.alive && u.nation === n.id && u.kind !== 'eng');
        // Send a probing wave rather than emptying home defense
        const wave = combatUnits.slice(0, Math.max(3, Math.floor(combatUnits.length * 0.6)));
        if (wave.length > 0) {
          this.issueOrder(
            n.id,
            wave.map((u) => u.id),
            hostileHq.x + (this.rand() - 0.5) * 320,
            hostileHq.z + (this.rand() - 0.5) * 320,
          );
        }
      }
    }

    // Occasional dramatic cruise missile launches from Directorate (telegraphed!)
    n.aiStrikeTimer -= dt;
    if (n.aiStrikeTimer <= 0 && n.id === 'directorate') {
      n.aiStrikeTimer = 46 + this.rand() * 20;
      const hasSilo = this.buildings.some((b) => b.alive && b.nation === n.id && b.kind === 'silo');
      if (hasSilo && n.credits >= 520 && n.fuel >= 90) {
        const hostile = this.buildings.find((b) => b.alive && b.kind === 'hq' && this.isHostile(n.id, b.nation));
        if (hostile) {
          this.launchStrike(n.id, 'cruise', hostile.x + (this.rand() - 0.5) * 180, hostile.z + (this.rand() - 0.5) * 180);
        }
      }
    }
  }

  private stepUnits(dt: number): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!u.alive) {
        if (u.koTimer > 0) u.koTimer -= dt;
        continue;
      }

      const spec = UNIT_SPECS[u.kind];
      if (u.hitFlash > 0) u.hitFlash = Math.max(0, u.hitFlash - dt * 5);
      if (u.fireTimer > 0) u.fireTimer -= dt;
      if (u.abilityTimer > 0) u.abilityTimer = Math.max(0, u.abilityTimer - dt);
      if (u.abilityActiveTimer > 0) u.abilityActiveTimer = Math.max(0, u.abilityActiveTimer - dt);
      if (u.recoil > 0) u.recoil = Math.max(0, u.recoil - dt * 4.5);
      if (u.kind === 'heli') u.rotorPhase += dt * 26;

      // Active burst volley handling (Arty Barrage / Heli Rocket Pod / Bomber Carpet Bomb)
      if (u.burstLeft > 0) {
        u.burstTimer -= dt;
        if (u.burstTimer <= 0) {
          u.burstLeft--;
          u.burstTimer = u.kind === 'arty' ? 0.35 : u.kind === 'heli' ? 0.14 : 0.25;
          const tgt = this.findBestTargetForUnit(u, spec.rangeM * 1.15);
          const fwdX = Math.sin(u.heading + u.turretYaw);
          const fwdZ = Math.cos(u.heading + u.turretYaw);
          const tx = tgt ? tgt.x : u.x + fwdX * (u.kind === 'bomber' ? 80 : 420);
          const tz = tgt ? tgt.z : u.z + fwdZ * (u.kind === 'bomber' ? 80 : 420);
          this.fireProjectile(
            u.nation,
            spec.projectileKind,
            u.x,
            u.y + (spec.category === 'air' ? -2 : 4),
            u.z,
            tx + (this.rand() - 0.5) * (u.kind === 'arty' ? 85 : 35),
            Math.max(WATER_LEVEL, terrainHeightAt(tx, tz)),
            tz + (this.rand() - 0.5) * (u.kind === 'arty' ? 85 : 35),
            tgt?.id ?? null,
            spec.damage * 0.9,
            spec.splashM,
          );
        }
      }

      // Check if directly piloted (local player OR networked player)
      const isLocalPilot = this.pilotUnitId === u.id;
      const netPilot = this.pilotInputsByNation[u.nation];
      const isNetPilot = netPilot && netPilot.unitId === u.id;

      if (isLocalPilot || isNetPilot) {
        const input = isLocalPilot ? this.pilotInput : netPilot!.input;
        this.stepPilotedUnit(u, spec, input, dt);
        continue;
      }

      // Autonomous AI movement & combat
      if (spec.category === 'air') {
        this.stepAiAircraft(u, spec, dt);
      } else {
        this.stepAiGroundUnit(u, spec, dt);
      }

      // Engineer passive repair aura
      if (u.kind === 'eng' && u.autoMode && Math.floor(this.time * 2) !== Math.floor((this.time - dt) * 2)) {
        for (const ally of this.units) {
          if (ally.alive && ally.id !== u.id && this.isAllied(u.nation, ally.nation) && ally.hp < ally.maxHp) {
            if (distSq2(u.x, u.z, ally.x, ally.z) < 160 * 160) {
              ally.hp = Math.min(ally.maxHp, ally.hp + 12);
            }
          }
        }
      }
    }
  }

  private stepPilotedUnit(u: UnitState, spec: typeof UNIT_SPECS[UnitKind], input: PilotInput, dt: number): void {
    if (input.ability) {
      this.triggerUnitAbility(u);
    }

    if (spec.category === 'ground') {
      // Realistic ground driving with turning inertia and terrain slope grounding
      u.heading = wrapAngle(u.heading - input.turn * spec.turnRate * dt);
      const maxSpd = input.afterburner ? spec.boostSpeedMs : spec.speedMs;
      const targetSpd = input.throttle * maxSpd;
      u.speed += (targetSpd - u.speed) * Math.min(1, dt * 3.8);
      u.throttle = Math.abs(u.speed) / maxSpd;

      const nx = clamp(u.x + Math.sin(u.heading) * u.speed * dt, -MAP_HALF_SIZE + 60, MAP_HALF_SIZE - 60);
      const nz = clamp(u.z + Math.cos(u.heading) * u.speed * dt, -MAP_HALF_SIZE + 60, MAP_HALF_SIZE - 60);
      // Avoid deep water (allows shallow crossing)
      if (terrainHeightAt(nx, nz) > -3.5) {
        u.x = nx;
        u.z = nz;
      } else {
        u.speed *= 0.2;
      }
      u.y = Math.max(WATER_LEVEL, terrainHeightAt(u.x, u.z));
      u.vx = Math.sin(u.heading) * u.speed;
      u.vz = Math.cos(u.heading) * u.speed;

      // Turret tracks aim yaw smoothly
      const desiredRel = wrapAngle(input.aimYaw - u.heading);
      const yawDiff = wrapAngle(desiredRel - u.turretYaw);
      u.turretYaw = wrapAngle(u.turretYaw + clamp(yawDiff, -3.2 * dt, 3.2 * dt));

      if (input.fire && u.fireTimer <= 0 && spec.damage > 0) {
        const worldYaw = u.heading + u.turretYaw;
        const dist = spec.kind === 'arty' ? 680 : spec.rangeM * 0.85;
        const tx = u.x + Math.sin(worldYaw) * dist;
        const tz = u.z + Math.cos(worldYaw) * dist;
        const tgt = this.findBestTargetInCone(u, worldYaw, spec.rangeM * 1.1, 0.35);
        this.fireProjectile(
          u.nation,
          spec.projectileKind,
          u.x + Math.sin(worldYaw) * 5,
          u.y + spec.heightM * 0.72,
          u.z + Math.cos(worldYaw) * 5,
          tgt ? tgt.x : tx,
          tgt ? tgt.y + 3 : terrainHeightAt(tx, tz) + 2,
          tgt ? tgt.z : tz,
          tgt?.id ?? null,
          spec.damage,
          spec.splashM,
        );
        u.fireTimer = u.kind === 'sam' && u.abilityActiveTimer > 0 ? spec.fireInterval * 0.5 : spec.fireInterval;
        u.recoil = 1.0;
      }
    } else {
      // Responsive arcade-realistic aircraft flight physics (banked turns, throttle, afterburner, altitude)
      const isFixedWing = u.kind === 'fighter' || u.kind === 'bomber';
      const effectiveClimb = isFixedWing ? 0 : input.climb;
      const isBoost = input.afterburner || (u.kind === 'fighter' && u.abilityActiveTimer > 0);
      const minSpd = u.kind === 'heli' ? 0 : spec.speedMs * 0.48;
      const maxSpd = isBoost ? spec.boostSpeedMs : spec.speedMs * 1.15;
      const targetSpd = u.kind === 'heli'
        ? clamp(input.throttle * maxSpd, -25, maxSpd)
        : clamp(spec.speedMs * 0.8 + input.throttle * (maxSpd - spec.speedMs * 0.6), minSpd, maxSpd);

      u.speed += (targetSpd - u.speed) * Math.min(1, dt * 2.8);
      u.throttle = clamp(u.speed / spec.speedMs, 0.1, 1.8);

      u.heading = wrapAngle(u.heading - input.turn * spec.turnRate * dt);
      const desiredRoll = input.turn * (u.kind === 'fighter' ? 0.68 : 0.35);
      u.roll += (desiredRoll - u.roll) * Math.min(1, dt * 6);
      const desiredPitch = clamp(effectiveClimb * 0.35 + (u.kind === 'heli' ? -input.throttle * 0.14 : 0), -0.45, 0.45);
      u.pitch += (desiredPitch - u.pitch) * Math.min(1, dt * 5);

      u.x = clamp(u.x + Math.sin(u.heading) * u.speed * dt, -MAP_HALF_SIZE - 260, MAP_HALF_SIZE + 260);
      u.z = clamp(u.z + Math.cos(u.heading) * u.speed * dt, -MAP_HALF_SIZE - 260, MAP_HALF_SIZE + 260);

      const minAlt = Math.max(WATER_LEVEL, terrainHeightAt(u.x, u.z)) + 28;
      const maxAlt = 480;
      const climbRate = u.kind === 'fighter' ? 95 : 52;
      if (isFixedWing) {
        const cruiseY = Math.max(WATER_LEVEL, terrainHeightAt(u.x, u.z)) + spec.cruiseAltM;
        u.y += (cruiseY - u.y) * Math.min(1, dt * 2.2);
        u.vy = (cruiseY - u.y) * 2.2;
      } else {
        u.y = clamp(u.y + effectiveClimb * climbRate * dt, minAlt, maxAlt);
        u.vy = effectiveClimb * climbRate;
      }
      u.vx = Math.sin(u.heading) * u.speed;
      u.vz = Math.cos(u.heading) * u.speed;

      if (input.pilotWeapon) {
        this.firePilotWeapon(u.nation, u.id);
      }

      if (input.fire && u.fireTimer <= 0) {
        const tgt = isFixedWing
          ? this.findBestTargetInCone(u, u.heading, spec.rangeM * 1.2, 0.78) ?? this.findBestTargetForUnit(u, spec.rangeM)
          : this.findBestTargetInCone(u, u.heading, spec.rangeM * 1.15, 0.55);
        const tx = tgt ? tgt.x : u.x + Math.sin(u.heading) * 420;
        const tz = tgt ? tgt.z : u.z + Math.cos(u.heading) * 420;
        const ty = tgt ? tgt.y + (tgt.isAir ? 0 : 2) : Math.max(WATER_LEVEL, terrainHeightAt(tx, tz));
        this.fireProjectile(
          u.nation,
          spec.projectileKind,
          u.x + Math.sin(u.heading) * 9,
          u.y - 2,
          u.z + Math.cos(u.heading) * 9,
          tx,
          ty,
          tz,
          tgt?.id ?? null,
          spec.damage,
          spec.splashM,
        );
        u.fireTimer = spec.fireInterval;
      }
    }
  }

  private stepAiGroundUnit(u: UnitState, spec: typeof UNIT_SPECS[UnitKind], dt: number): void {
    const target = u.autoMode ? this.findBestTargetForUnit(u, spec.rangeM) : null;
    const sightTarget = u.autoMode && !target ? this.findBestTargetForUnit(u, spec.visionM) : null;

    let moveX = u.orderX;
    let moveZ = u.orderZ;

    // Auto engage if no move order (units stay within tactical leash!)
    if (moveX === null && moveZ === null && sightTarget && u.kind !== 'arty' && u.kind !== 'sam' && u.kind !== 'eng') {
      const d = Math.sqrt(distSq2(u.x, u.z, sightTarget.x, sightTarget.z));
      if (d > spec.rangeM * 0.72) {
        moveX = sightTarget.x;
        moveZ = sightTarget.z;
      }
    }

    // Soft separation from nearby ground units
    let sepX = 0;
    let sepZ = 0;
    for (let j = 0; j < this.units.length; j++) {
      const o = this.units[j];
      if (!o.alive || o.id === u.id || UNIT_SPECS[o.kind].category !== 'ground') continue;
      const dx = u.x - o.x;
      const dz = u.z - o.z;
      const d2 = dx * dx + dz * dz;
      const minSep = 20;
      if (d2 > 0.1 && d2 < minSep * minSep) {
        const d = Math.sqrt(d2);
        const push = (minSep - d) / minSep;
        sepX += (dx / d) * push;
        sepZ += (dz / d) * push;
      }
    }

    let desiredSpd = 0;
    if (moveX !== null && moveZ !== null) {
      const dx = moveX - u.x;
      const dz = moveZ - u.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < 18) {
        u.orderX = null;
        u.orderZ = null;
      } else {
        const targetHeading = Math.atan2(dx + sepX * 26, dz + sepZ * 26);
        const diff = wrapAngle(targetHeading - u.heading);
        u.heading = wrapAngle(u.heading + clamp(diff, -spec.turnRate * dt, spec.turnRate * dt));
        desiredSpd = spec.speedMs * (Math.abs(diff) > 1.2 ? 0.35 : 1.0);
        // Stop to shoot if holding within weapon range of order target
        if (target && u.orderTargetId === target.id && dist < spec.rangeM * 0.85) {
          desiredSpd = 0;
        }
      }
    } else if (Math.abs(sepX) + Math.abs(sepZ) > 0.15) {
      u.x = clamp(u.x + sepX * 14 * dt, -MAP_HALF_SIZE + 60, MAP_HALF_SIZE - 60);
      u.z = clamp(u.z + sepZ * 14 * dt, -MAP_HALF_SIZE + 60, MAP_HALF_SIZE - 60);
    }

    u.speed += (desiredSpd - u.speed) * Math.min(1, dt * 4.5);
    u.throttle = u.speed / spec.speedMs;

    if (u.speed > 0.2) {
      const nx = clamp(u.x + Math.sin(u.heading) * u.speed * dt, -MAP_HALF_SIZE + 60, MAP_HALF_SIZE - 60);
      const nz = clamp(u.z + Math.cos(u.heading) * u.speed * dt, -MAP_HALF_SIZE + 60, MAP_HALF_SIZE - 60);
      const hNext = terrainHeightAt(nx, nz);
      if (hNext > -3.5) {
        u.x = nx;
        u.z = nz;
      } else if (moveX !== null && moveZ !== null) {
        // Steer gently around deep river toward nearest bridge!
        const bridgeTargetX = Math.abs(u.x) < 300 ? 0 : u.x < 0 ? -650 : 650;
        const bridgeTargetZ = 0;
        const steerH = Math.atan2(bridgeTargetX - u.x, bridgeTargetZ - u.z);
        u.heading = wrapAngle(u.heading + clamp(wrapAngle(steerH - u.heading), -spec.turnRate * 1.4 * dt, spec.turnRate * 1.4 * dt));
      }
    }
    u.y = Math.max(WATER_LEVEL, terrainHeightAt(u.x, u.z));
    u.vx = Math.sin(u.heading) * u.speed;
    u.vz = Math.cos(u.heading) * u.speed;

    // Turret aiming & firing
    if (target && spec.damage > 0) {
      const aimYaw = Math.atan2(target.x - u.x, target.z - u.z);
      const diff = wrapAngle(wrapAngle(aimYaw - u.heading) - u.turretYaw);
      u.turretYaw = wrapAngle(u.turretYaw + clamp(diff, -2.6 * dt, 2.6 * dt));

      if (u.fireTimer <= 0 && Math.abs(diff) < 0.35) {
        const muzzleX = u.x + Math.sin(aimYaw) * 5;
        const muzzleZ = u.z + Math.cos(aimYaw) * 5;
        this.fireProjectile(
          u.nation,
          spec.projectileKind,
          muzzleX,
          u.y + spec.heightM * 0.75,
          muzzleZ,
          target.x,
          target.y + (target.isAir ? 0 : 3),
          target.z,
          target.id,
          spec.damage,
          spec.splashM,
        );
        u.fireTimer = u.kind === 'sam' && u.abilityActiveTimer > 0 ? spec.fireInterval * 0.5 : spec.fireInterval;
        u.recoil = 1.0;
      }

      // Smart AI ability use
      if (u.abilityTimer <= 0 && u.nation !== this.playerNation && this.rand() < dt * 0.35) {
        this.triggerUnitAbility(u);
      }
    } else {
      u.turretYaw = wrapAngle(u.turretYaw * (1 - Math.min(1, dt * 2.5)));
    }
  }

  private stepAiAircraft(u: UnitState, spec: typeof UNIT_SPECS[UnitKind], dt: number): void {
    const target = u.autoMode ? this.findBestTargetForUnit(u, spec.rangeM * 1.45) : null;
    const anchorX = u.orderX ?? (target ? target.x : NATIONS[u.nation].spawnX * 0.85);
    const anchorZ = u.orderZ ?? (target ? target.z : NATIONS[u.nation].spawnZ * 0.85);

    const dx = anchorX - u.x;
    const dz = anchorZ - u.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    let desiredHeading = Math.atan2(dx, dz);
    // Fighters orbit smoothly around patrol/target point instead of stopping
    const orbitRadius = u.kind === 'fighter' ? 280 : u.kind === 'bomber' ? 160 : 120;
    if (dist < orbitRadius) {
      desiredHeading = wrapAngle(Math.atan2(dx, dz) + Math.PI * 0.55);
      if (u.orderX !== null && u.kind === 'bomber' && dist < 120) {
        // Drop carpet bomb on pass!
        if (u.abilityTimer <= 0 && target) {
          this.triggerUnitAbility(u);
        }
      }
    }

    const diff = wrapAngle(desiredHeading - u.heading);
    const turnStep = clamp(diff, -spec.turnRate * dt, spec.turnRate * dt);
    u.heading = wrapAngle(u.heading + turnStep);
    u.roll += (clamp(-turnStep * 12, -0.72, 0.72) - u.roll) * Math.min(1, dt * 5);

    const targetSpd = u.kind === 'heli' && target && dist < 240 ? spec.speedMs * 0.45 : spec.speedMs;
    u.speed += (targetSpd - u.speed) * Math.min(1, dt * 2.5);
    u.throttle = u.speed / spec.speedMs;

    u.x = clamp(u.x + Math.sin(u.heading) * u.speed * dt, -MAP_HALF_SIZE - 180, MAP_HALF_SIZE + 180);
    u.z = clamp(u.z + Math.cos(u.heading) * u.speed * dt, -MAP_HALF_SIZE - 180, MAP_HALF_SIZE + 180);
    const desiredY = Math.max(WATER_LEVEL, terrainHeightAt(u.x, u.z)) + spec.cruiseAltM;
    u.y += (desiredY - u.y) * Math.min(1, dt * 2.5);
    u.pitch = clamp((desiredY - u.y) * 0.004, -0.2, 0.2);
    u.vx = Math.sin(u.heading) * u.speed;
    u.vz = Math.cos(u.heading) * u.speed;

    if (target && dist < spec.rangeM * 1.15 && u.fireTimer <= 0) {
      this.fireProjectile(
        u.nation,
        spec.projectileKind,
        u.x,
        u.y - 2.5,
        u.z,
        target.x,
        target.y + (target.isAir ? 0 : 3),
        target.z,
        target.id,
        spec.damage,
        spec.splashM,
      );
      u.fireTimer = spec.fireInterval;
    }
  }

  private getTargetVelocity(targetId: string | null): { vx: number; vy: number; vz: number } {
    if (!targetId) return { vx: 0, vy: 0, vz: 0 };
    const tu = this.units.find((u) => u.alive && u.id === targetId);
    if (tu) return { vx: tu.vx, vy: tu.vy, vz: tu.vz };
    const tm = this.projectiles.find((m) => m.alive && m.id === targetId);
    if (tm) return { vx: tm.vx, vy: tm.vy, vz: tm.vz };
    return { vx: 0, vy: 0, vz: 0 };
  }

  private fireProjectile(
    nation: NationId,
    kind: ProjectileKind,
    x: number,
    y: number,
    z: number,
    targetX: number,
    targetY: number,
    targetZ: number,
    targetId: string | null,
    damage: number,
    splashM: number,
  ): void {
    const tVel = this.getTargetVelocity(targetId);

    let aimX = targetX;
    let aimY = targetY;
    let aimZ = targetZ;

    let speed = 320;
    let vx = 0;
    let vy = 0;
    let vz = 0;
    let maxAge = 6;

    if (kind === 'shell') {
      speed = 380;
      const lead = predictInterceptPoint(x, y, z, targetX, targetY, targetZ, tVel.vx, tVel.vy, tVel.vz, speed, 0.05, 8);
      aimX = lead.x;
      aimY = lead.y;
      aimZ = lead.z;
      const t = Math.max(0.08, Math.hypot(aimX - x, aimZ - z) / speed);
      vx = (aimX - x) / t;
      vz = (aimZ - z) / t;
      vy = (aimY - y) / t + 0.5 * 45 * t;
      maxAge = t + 1.5;
    } else if (kind === 'autocannon') {
      speed = 460;
      const lead = predictInterceptPoint(x, y, z, targetX, targetY, targetZ, tVel.vx, tVel.vy, tVel.vz, speed, 0.05, 4);
      aimX = lead.x;
      aimY = lead.y;
      aimZ = lead.z;
      const dx = aimX - x;
      const dy = aimY - y;
      const dz = aimZ - z;
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      vx = (dx / len) * speed;
      vy = (dy / len) * speed;
      vz = (dz / len) * speed;
      maxAge = 2.6;
    } else if (kind === 'artillery') {
      speed = 210;
      const lead = predictInterceptPoint(x, y, z, targetX, targetY, targetZ, tVel.vx, tVel.vy, tVel.vz, speed, 1.2, 12);
      aimX = lead.x;
      aimY = lead.y;
      aimZ = lead.z;
      const t = Math.max(1.2, Math.hypot(aimX - x, aimZ - z) / speed);
      vx = (aimX - x) / t;
      vz = (aimZ - z) / t;
      vy = (aimY - y) / t + 0.5 * 98 * t;
      maxAge = t + 2.5;
    } else if (kind === 'sam_missile') {
      speed = 360;
      const lead = predictInterceptPoint(x, y, z, targetX, targetY, targetZ, tVel.vx, tVel.vy, tVel.vz, speed, 0.05, 6);
      aimX = lead.x;
      aimY = lead.y;
      aimZ = lead.z;
      const dx = aimX - x;
      const dy = aimY - y;
      const dz = aimZ - z;
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      vx = (dx / len) * speed;
      vy = (dy / len) * speed;
      vz = (dz / len) * speed;
      maxAge = 6.5;
    } else if (kind === 'atgm' || kind === 'rocket') {
      speed = kind === 'atgm' ? 280 : 250;
      const lead = predictInterceptPoint(x, y, z, targetX, targetY, targetZ, tVel.vx, tVel.vy, tVel.vz, speed, 0.05, 6);
      aimX = lead.x;
      aimY = lead.y;
      aimZ = lead.z;
      const dx = aimX - x;
      const dy = aimY - y;
      const dz = aimZ - z;
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      vx = (dx / len) * speed;
      vy = (dy / len) * speed;
      vz = (dz / len) * speed;
      maxAge = 5.5;
    } else if (kind === 'bomb') {
      const sol = predictBombSolution(x, y, z, targetX, targetY, targetZ, tVel.vx, tVel.vz, 72, -12);
      aimX = sol.targetX;
      aimY = sol.targetY;
      aimZ = sol.targetZ;
      vx = sol.vx;
      vy = sol.vy;
      vz = sol.vz;
      maxAge = Math.max(8, sol.flightTime + 2.5);
    }

    const dx = aimX - x;
    const dz = aimZ - z;
    const horiz = Math.sqrt(dx * dx + dz * dz) || 1;
    const yaw = Math.atan2(dx, dz);

    const p: ProjectileState = {
      id: this.makeId('prj'),
      nation,
      kind,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      targetX: aimX,
      targetY: aimY,
      targetZ: aimZ,
      targetId,
      damage,
      splashM,
      age: 0,
      maxAge,
      steerable: false,
      pitch: Math.atan2(vy, Math.sqrt(vx * vx + vz * vz)),
      yaw,
      alive: true,
      isGuidedByPlayer: false,
      trailTimer: 0,
    };
    this.projectiles.push(p);

    if (kind === 'shell' || kind === 'artillery' || kind === 'autocannon') {
      this.pushEvent({
        kind: 'muzzle',
        x,
        y,
        z,
        dirX: dx / horiz,
        dirY: 0,
        dirZ: dz / horiz,
        scale: kind === 'artillery' ? 1.5 : kind === 'shell' ? 1.0 : 0.45,
      });
    }
  }

  private stepProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!p.alive) {
        this.projectiles.splice(i, 1);
        continue;
      }

      p.age += dt;
      if (p.age >= p.maxAge) {
        this.detonateProjectile(p);
        this.projectiles.splice(i, 1);
        continue;
      }

      // Gravity for ballistic ordnance
      if (p.kind === 'shell') {
        p.vy -= 45 * dt;
      } else if (p.kind === 'artillery') {
        p.vy -= 98 * dt;
      } else if (p.kind === 'bomb') {
        p.vy -= 72 * dt;
      } else if (p.kind === 'sam_missile' || p.kind === 'atgm') {
        // Predictive homing guidance toward locked target (both moving units & moving cruise missiles)
        const speed = p.kind === 'sam_missile' ? 370 : 290;
        let tx = p.targetX;
        let ty = p.targetY;
        let tz = p.targetZ;
        let directDist = Infinity;
        if (p.targetId) {
          const tu = this.units.find((u) => u.alive && u.id === p.targetId);
          if (tu) {
            const baseTy = tu.y + (UNIT_SPECS[tu.kind].category === 'air' ? 0 : 2.5);
            directDist = Math.hypot(tu.x - p.x, baseTy - p.y, tu.z - p.z);
            const lead = predictInterceptPoint(p.x, p.y, p.z, tu.x, baseTy, tu.z, tu.vx, tu.vy, tu.vz, speed, 0.02, 4);
            tx = lead.x;
            ty = lead.y;
            tz = lead.z;
            p.targetX = tu.x;
            p.targetY = baseTy;
            p.targetZ = tu.z;
          } else {
            const tm = this.projectiles.find((m) => m.alive && m.id === p.targetId);
            if (tm) {
              directDist = Math.hypot(tm.x - p.x, tm.y - p.y, tm.z - p.z);
              const lead = predictInterceptPoint(p.x, p.y, p.z, tm.x, tm.y, tm.z, tm.vx, tm.vy, tm.vz, speed, 0.02, 4);
              tx = lead.x;
              ty = lead.y;
              tz = lead.z;
              p.targetX = tm.x;
              p.targetY = tm.y;
              p.targetZ = tm.z;
            }
          }
        }
        const dx = tx - p.x;
        const dy = ty - p.y;
        const dz = tz - p.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const steer = p.kind === 'sam_missile' ? 8.5 : 5.0;
        p.vx += ((dx / d) * speed - p.vx) * Math.min(1, dt * steer);
        p.vy += ((dy / d) * speed - p.vy) * Math.min(1, dt * steer);
        p.vz += ((dz / d) * speed - p.vz) * Math.min(1, dt * steer);
        const detonateDist = Number.isFinite(directDist) ? directDist : d;
        if (detonateDist < (p.kind === 'sam_missile' ? 28 : 16)) {
          this.detonateProjectile(p);
          this.projectiles.splice(i, 1);
          continue;
        }
      } else if (p.kind === 'cruise_missile') {
        const spec = STRIKE_SPECS.cruise;
        if (p.isGuidedByPlayer && this.guidedMissileId === p.id) {
          p.yaw = wrapAngle(p.yaw - this.pilotInput.turn * 1.9 * dt);
          const climb = this.pilotInput.climb * 90;
          p.vx = Math.sin(p.yaw) * spec.speedMs;
          p.vz = Math.cos(p.yaw) * spec.speedMs;
          p.vy += (climb - p.vy) * Math.min(1, dt * 4);
          if (this.pilotInput.fire) {
            this.detonateProjectile(p);
            this.projectiles.splice(i, 1);
            continue;
          }
        } else {
          // Autonomous terrain-hugging cruise flight
          const dx = p.targetX - p.x;
          const dz = p.targetZ - p.z;
          const dist = Math.sqrt(dx * dx + dz * dz) || 1;
          const groundY = Math.max(WATER_LEVEL, terrainHeightAt(p.x, p.z));
          const cruiseY = dist < 240 ? groundY + 4 : groundY + spec.altitudeM;
          p.vx = (dx / dist) * spec.speedMs;
          p.vz = (dz / dist) * spec.speedMs;
          p.vy = clamp((cruiseY - p.y) * 2.5, -135, 110);
          if (dist < 28) {
            this.detonateProjectile(p);
            this.projectiles.splice(i, 1);
            continue;
          }
        }
      } else if (p.kind === 'ballistic_missile') {
        const dx = p.targetX - p.x;
        const dz = p.targetZ - p.z;
        const dist = Math.sqrt(dx * dx + dz * dz) || 1;
        if (p.isGuidedByPlayer && this.guidedMissileId === p.id) {
          p.yaw = wrapAngle(p.yaw - this.pilotInput.turn * 1.4 * dt);
          const spd = Math.sqrt(p.vx * p.vx + p.vz * p.vz) || 260;
          p.vx = Math.sin(p.yaw) * spd;
          p.vz = Math.cos(p.yaw) * spd;
        }
        // Parabolic gravity curve for dramatic SRBM trajectory
        p.vy -= 115 * dt;
        if (p.y < terrainHeightAt(p.x, p.z) + 5 && p.age > 1.2) {
          this.detonateProjectile(p);
          this.projectiles.splice(i, 1);
          continue;
        }
        if (dist < 32 && p.y < terrainHeightAt(p.x, p.z) + 45 && p.age > 1.5) {
          this.detonateProjectile(p);
          this.projectiles.splice(i, 1);
          continue;
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.yaw = Math.atan2(p.vx, p.vz);
      p.pitch = Math.atan2(p.vy, Math.sqrt(p.vx * p.vx + p.vz * p.vz));

      // Terrain / water collision
      const groundH = terrainHeightAt(p.x, p.z);
      if (p.y <= Math.max(WATER_LEVEL, groundH)) {
        if (isWaterAt(p.x, p.z) && p.kind !== 'ballistic_missile' && p.kind !== 'cruise_missile') {
          this.pushEvent({ kind: 'splash', x: p.x, y: WATER_LEVEL + 0.5, z: p.z, scale: p.splashM > 20 ? 1.5 : 0.8 });
        }
        this.detonateProjectile(p);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private detonateProjectile(p: ProjectileState): void {
    p.alive = false;
    if (this.guidedMissileId === p.id) {
      this.guidedMissileId = null;
    }

    const isBig = p.kind === 'ballistic_missile' || p.kind === 'cruise_missile' || p.kind === 'bomb';
    this.pushEvent({
      kind: isBig ? 'big_explosion' : 'explosion',
      x: p.x,
      y: Math.max(WATER_LEVEL + 1, p.y),
      z: p.z,
      scale: p.kind === 'ballistic_missile' ? 3.2 : p.kind === 'cruise_missile' ? 2.1 : p.kind === 'bomb' ? 1.9 : p.kind === 'artillery' ? 1.4 : p.kind === 'autocannon' ? 0.35 : 0.9,
      nation: p.nation,
    });

    if (p.kind === 'artillery' || isBig) {
      this.pushEvent({
        kind: 'crater',
        x: p.x,
        y: Math.max(WATER_LEVEL, terrainHeightAt(p.x, p.z)) + 0.25,
        z: p.z,
        scale: p.kind === 'ballistic_missile' ? 36 : p.kind === 'cruise_missile' ? 22 : 12,
      });
    }

    const rad = Math.max(p.splashM, 14);
    const radSq = rad * rad;

    // Damage enemy units
    for (const u of this.units) {
      if (!u.alive || this.isAllied(p.nation, u.nation)) continue;
      if (p.kind === 'shell' && UNIT_SPECS[u.kind].category === 'air' && Math.abs(u.y - p.y) > 16) continue;
      const dx = u.x - p.x;
      const dy = u.y - p.y;
      const dz = u.z - p.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq <= radSq) {
        const d = Math.sqrt(dSq);
        const falloff = clamp(1 - (d / rad) * 0.72, 0.25, 1);
        const armor = UNIT_SPECS[u.kind].armor;
        const smokeMit = u.kind === 'mbt' && u.abilityActiveTimer > 0 ? 0.4 : 1.0;
        const dmg = p.damage * falloff * (1 - armor) * smokeMit;
        u.hp -= dmg;
        u.hitFlash = 1;
        if (u.hp <= 0) {
          u.hp = 0;
          u.alive = false;
          u.koTimer = 0.7;
          this.nations[p.nation].kills++;
          this.nations[p.nation].score += Math.round(UNIT_SPECS[u.kind].costCredits * 0.6);
          this.nations[u.nation].losses++;
          if (this.pilotUnitId === u.id) this.pilotUnitId = null;
          this.pushEvent({ kind: 'explosion', x: u.x, y: u.y + 3, z: u.z, scale: 1.45, nation: u.nation });
        }
      }
    }

    // Damage enemy buildings
    for (const b of this.buildings) {
      if (!b.alive || this.isAllied(p.nation, b.nation)) continue;
      const bRad = BUILDING_SPECS[b.kind].radiusM + rad;
      const dSq = distSq2(b.x, b.z, p.x, p.z);
      if (dSq <= bRad * bRad) {
        const d = Math.sqrt(dSq);
        const falloff = clamp(1 - (d / bRad) * 0.68, 0.3, 1);
        const dmg = p.damage * falloff * (1 - BUILDING_SPECS[b.kind].armor * 0.7);
        b.hp -= dmg;
        b.hitFlash = 1;
        if (b.hp <= 0) {
          b.hp = 0;
          b.alive = false;
          this.nations[p.nation].kills++;
          this.nations[p.nation].score += b.kind === 'hq' ? 1200 : 350;
          this.recomputeIncome();
          this.pushEvent({
            kind: 'big_explosion',
            x: b.x,
            y: b.y + 10,
            z: b.z,
            scale: b.kind === 'hq' ? 2.8 : 1.8,
            nation: b.nation,
          });
        }
      }
    }

    // SAM interception of enemy cruise missiles!
    if (p.kind === 'sam_missile') {
      for (const m of this.projectiles) {
        if (!m.alive || m.id === p.id || m.kind !== 'cruise_missile' || this.isAllied(p.nation, m.nation)) continue;
        const dSq = (m.x - p.x) ** 2 + (m.y - p.y) ** 2 + (m.z - p.z) ** 2;
        if (dSq < 58 * 58) {
          m.alive = false;
          if (this.guidedMissileId === m.id) this.guidedMissileId = null;
          this.nations[p.nation].score += 180;
          this.pushEvent({ kind: 'explosion', x: m.x, y: m.y, z: m.z, scale: 1.5, label: 'Cruise missile intercepted!' });
        }
      }
    }
  }

  private findBestTargetForUnit(
    u: UnitState,
    rangeM: number,
  ): { id: string; x: number; y: number; z: number; isAir: boolean } | null {
    const spec = UNIT_SPECS[u.kind];
    if (!spec.canHitAir && !spec.canHitGround) return null;
    let best: { id: string; x: number; y: number; z: number; isAir: boolean } | null = null;
    let bestScore = Infinity;
    const rangeSq = rangeM * rangeM;

    // Intercept enemy cruise missiles with SAMs
    if (spec.canHitAir && u.kind === 'sam') {
      for (const m of this.projectiles) {
        if (!m.alive || m.kind !== 'cruise_missile' || !this.isHostile(u.nation, m.nation)) continue;
        const dSq = distSq2(u.x, u.z, m.x, m.z);
        if (dSq < rangeSq && dSq * 0.4 < bestScore) {
          bestScore = dSq * 0.4;
          best = { id: m.id, x: m.x, y: m.y, z: m.z, isAir: true };
        }
      }
    }

    // Check explicit order target first
    if (u.orderTargetId) {
      const tu = this.units.find((x) => x.alive && x.id === u.orderTargetId && this.isHostile(u.nation, x.nation));
      if (tu && distSq2(u.x, u.z, tu.x, tu.z) <= rangeSq) {
        const isAir = UNIT_SPECS[tu.kind].category === 'air';
        if ((isAir && spec.canHitAir) || (!isAir && spec.canHitGround)) {
          return { id: tu.id, x: tu.x, y: tu.y, z: tu.z, isAir };
        }
      }
      const tb = this.buildings.find((x) => x.alive && x.id === u.orderTargetId && this.isHostile(u.nation, x.nation));
      if (tb && spec.canHitGround && distSq2(u.x, u.z, tb.x, tb.z) <= rangeSq) {
        return { id: tb.id, x: tb.x, y: tb.y, z: tb.z, isAir: false };
      }
    }

    for (const o of this.units) {
      if (!o.alive || !this.isHostile(u.nation, o.nation)) continue;
      const isAir = UNIT_SPECS[o.kind].category === 'air';
      if (isAir && !spec.canHitAir) continue;
      if (!isAir && !spec.canHitGround) continue;
      const dSq = distSq2(u.x, u.z, o.x, o.z);
      if (dSq < rangeSq && dSq < bestScore) {
        bestScore = dSq;
        best = { id: o.id, x: o.x, y: o.y, z: o.z, isAir };
      }
    }

    if (spec.canHitGround) {
      for (const b of this.buildings) {
        if (!b.alive || !this.isHostile(u.nation, b.nation)) continue;
        const dSq = distSq2(u.x, u.z, b.x, b.z);
        const weight = b.kind === 'hq' ? 0.9 : 1.05;
        if (dSq < rangeSq && dSq * weight < bestScore) {
          bestScore = dSq * weight;
          best = { id: b.id, x: b.x, y: b.y, z: b.z, isAir: false };
        }
      }
    }
    return best;
  }

  private findBestTargetInCone(
    u: UnitState,
    worldYaw: number,
    rangeM: number,
    halfConeRad: number,
  ): { id: string; x: number; y: number; z: number; isAir: boolean } | null {
    const spec = UNIT_SPECS[u.kind];
    let best: { id: string; x: number; y: number; z: number; isAir: boolean } | null = null;
    let bestDist = rangeM * rangeM;
    for (const o of this.units) {
      if (!o.alive || !this.isHostile(u.nation, o.nation)) continue;
      const isAir = UNIT_SPECS[o.kind].category === 'air';
      if (isAir && !spec.canHitAir) continue;
      if (!isAir && !spec.canHitGround) continue;
      const dSq = distSq2(u.x, u.z, o.x, o.z);
      if (dSq > bestDist) continue;
      const ang = Math.atan2(o.x - u.x, o.z - u.z);
      if (Math.abs(wrapAngle(ang - worldYaw)) <= halfConeRad) {
        bestDist = dSq;
        best = { id: o.id, x: o.x, y: o.y, z: o.z, isAir };
      }
    }
    return best;
  }

  private findBestTargetForBuilding(
    b: BuildingState,
    spec: typeof BUILDING_SPECS[BuildingKind],
  ): { id: string; x: number; y: number; z: number; isAir: boolean } | null {
    const rangeSq = spec.rangeM * spec.rangeM;
    let best: { id: string; x: number; y: number; z: number; isAir: boolean } | null = null;
    let bestDist = rangeSq;

    // SAM batteries prioritize incoming cruise missiles!
    if (spec.canHitAir) {
      for (const m of this.projectiles) {
        if (!m.alive || m.kind !== 'cruise_missile' || !this.isHostile(b.nation, m.nation)) continue;
        const dSq = distSq2(b.x, b.z, m.x, m.z);
        if (dSq < bestDist) {
          bestDist = dSq;
          best = { id: m.id, x: m.x, y: m.y, z: m.z, isAir: true };
        }
      }
      if (best) return best;
    }

    for (const u of this.units) {
      if (!u.alive || !this.isHostile(b.nation, u.nation)) continue;
      const isAir = UNIT_SPECS[u.kind].category === 'air';
      if (isAir && !spec.canHitAir) continue;
      if (!isAir && !spec.canHitGround) continue;
      const dSq = distSq2(b.x, b.z, u.x, u.z);
      if (dSq < bestDist) {
        bestDist = dSq;
        best = { id: u.id, x: u.x, y: u.y, z: u.z, isAir };
      }
    }
    return best;
  }

  private checkDefeatAndVictory(): void {
    for (const id of NATION_ORDER) {
      const n = this.nations[id];
      if (n.defeated) continue;
      const hasHq = this.buildings.some((b) => b.alive && b.nation === id && b.kind === 'hq');
      if (!hasHq) {
        n.defeated = true;
        // Destroy remaining buildings on HQ loss for dramatic finale
        for (const b of this.buildings) {
          if (b.alive && b.nation === id) {
            b.alive = false;
            this.pushEvent({ kind: 'explosion', x: b.x, y: b.y + 8, z: b.z, scale: 1.5, nation: id });
          }
        }
      }
    }

    if (this.nations[this.playerNation].defeated) {
      this.phase = 'defeat';
      this.winner = 'directorate';
      return;
    }

    // Do NOT grant victory via truce/peace alone while enemy HQs still stand!
    const defeatedOthers = NATION_ORDER.filter((id) => id !== this.playerNation && this.nations[id].defeated);
    const nonAlliedAlive = NATION_ORDER.filter(
      (id) => id !== this.playerNation && !this.nations[id].defeated && this.nations[this.playerNation].status[id] !== 'allied',
    );
    const enemyWarAlive = NATION_ORDER.filter(
      (id) => id !== this.playerNation && !this.nations[id].defeated && this.isHostile(this.playerNation, id),
    );
    if (!this.isMultiplayer && enemyWarAlive.length === 0 && (nonAlliedAlive.length === 0 || (defeatedOthers.includes('directorate') && defeatedOthers.length > 0 && nonAlliedAlive.every((id) => this.nations[this.playerNation].status[id] === 'neutral')))) {
      this.phase = 'victory';
      this.winner = this.playerNation;
    }
  }

  public getWorldSnapshot(): WorldSnapshot {
    return {
      time: this.time,
      phase: this.phase,
      winner: this.winner,
      nations: structuredClone(this.nations),
      units: this.units.filter((u) => u.alive || u.koTimer > 0).map((u) => ({ ...u })),
      buildings: this.buildings.filter((b) => b.alive).map((b) => ({ ...b, queue: b.queue.map((q) => ({ ...q })) })),
      projectiles: this.projectiles.filter((p) => p.alive).map((p) => ({ ...p })),
      resources: this.resources.map((r) => ({ ...r })),
    };
  }

  public applyWorldSnapshot(snap: WorldSnapshot): void {
    this.time = snap.time;
    this.phase = snap.phase;
    this.winner = snap.winner;
    this.nations = snap.nations;
    // Preserve local unit selection state across server snapshots
    const selectedSet = new Set(this.units.filter((u) => u.selected).map((u) => u.id));
    this.units = snap.units.map((u) => ({ ...u, selected: selectedSet.has(u.id) }));
    this.buildings = snap.buildings;
    this.projectiles = snap.projectiles;
    this.resources = snap.resources;
  }

  public getHudSnapshot(alerts: HudSnapshot['alerts']): HudSnapshot {
    const p = this.nations[this.playerNation];
    const selectedUnits = this.units.filter((u) => u.alive && u.nation === this.playerNation && u.selected);
    const primaryUnit = this.pilotUnitId
      ? this.units.find((u) => u.alive && u.id === this.pilotUnitId) ?? selectedUnits[0] ?? null
      : selectedUnits[0] ?? null;

    const guided = this.guidedMissileId
      ? this.projectiles.find((m) => m.alive && m.id === this.guidedMissileId) ?? null
      : null;

    const hasSilo = this.buildings.some((b) => b.alive && b.nation === this.playerNation && b.kind === 'silo');
    const hasFactory = this.buildings.some((b) => b.alive && b.nation === this.playerNation && b.kind === 'factory');
    const selectedBuilding = this.buildings.find((b) => b.alive && b.nation === this.playerNation && b.kind === 'factory')
      ?? this.buildings.find((b) => b.alive && b.nation === this.playerNation && b.kind === 'hq')
      ?? null;

    return {
      time: this.time,
      phase: this.phase,
      winner: this.winner,
      playerNation: this.playerNation,
      credits: Math.floor(p.credits),
      fuel: Math.floor(p.fuel),
      creditRate: Math.round(p.creditRate),
      fuelRate: Math.round(p.fuelRate),
      score: Math.round(p.score),
      kills: p.kills,
      losses: p.losses,
      nations: NATION_ORDER.map((id) => {
        const cfg = NATIONS[id];
        const st = this.nations[id];
        const hq = this.buildings.find((b) => b.alive && b.nation === id && b.kind === 'hq');
        return {
          id,
          name: cfg.name,
          shortName: cfg.shortName,
          color: cfg.color,
          status: p.status[id],
          relation: Math.round(p.relations[id]),
          units: this.units.filter((u) => u.alive && u.nation === id).length,
          buildings: this.buildings.filter((b) => b.alive && b.nation === id).length,
          credits: Math.floor(st.credits),
          defeated: st.defeated,
          hqHpPct: hq ? Math.round((hq.hp / hq.maxHp) * 100) : 0,
        };
      }),
      selectedIds: selectedUnits.map((u) => u.id),
      selectedPrimary: primaryUnit
        ? {
            id: primaryUnit.id,
            kind: primaryUnit.kind,
            name: UNIT_SPECS[primaryUnit.kind].name,
            role: UNIT_SPECS[primaryUnit.kind].role,
            hp: Math.round(primaryUnit.hp),
            maxHp: primaryUnit.maxHp,
            speedKmh: Math.round(Math.abs(primaryUnit.speed) * 3.6),
            altM: Math.max(0, Math.round(primaryUnit.y - Math.max(WATER_LEVEL, terrainHeightAt(primaryUnit.x, primaryUnit.z)))),
            headingDeg: Math.round(((primaryUnit.heading * 180) / Math.PI + 360) % 360),
            autoMode: primaryUnit.autoMode,
            abilityName: UNIT_SPECS[primaryUnit.kind].abilityName,
            abilityKey: UNIT_SPECS[primaryUnit.kind].abilityKey,
            abilityCd: Number(primaryUnit.abilityTimer.toFixed(1)),
            abilityMaxCd: UNIT_SPECS[primaryUnit.kind].abilityCooldown,
            abilityActive: primaryUnit.abilityActiveTimer > 0,
            category: UNIT_SPECS[primaryUnit.kind].category,
            canClimb: primaryUnit.kind === 'heli',
            pilotWeaponName: primaryUnit.kind === 'fighter' ? 'Missile' : primaryUnit.kind === 'bomber' ? 'Drop Bomb' : null,
            throttlePct: Math.round(primaryUnit.throttle * 100),
            rangeM: UNIT_SPECS[primaryUnit.kind].rangeM,
          }
        : null,
      selectedBuilding: selectedBuilding
        ? {
            id: selectedBuilding.id,
            kind: selectedBuilding.kind,
            name: BUILDING_SPECS[selectedBuilding.kind].name,
            hp: Math.round(selectedBuilding.hp),
            maxHp: selectedBuilding.maxHp,
            queue: selectedBuilding.queue.map((q) => ({ ...q })),
          }
        : null,
      pilotUnitId: this.pilotUnitId,
      guidedMissileId: this.guidedMissileId,
      guidedMissileInfo: guided
        ? {
            kind: guided.kind,
            speedKmh: Math.round(Math.sqrt(guided.vx ** 2 + guided.vy ** 2 + guided.vz ** 2) * 3.6),
            altM: Math.max(0, Math.round(guided.y - Math.max(WATER_LEVEL, terrainHeightAt(guided.x, guided.z)))),
            distM: Math.round(Math.sqrt(distSq2(guided.x, guided.z, guided.targetX, guided.targetZ))),
            fuelPct: Math.round(clamp((1 - guided.age / guided.maxAge) * 100, 0, 100)),
          }
        : null,
      hasSilo,
      hasFactory,
      strikeCooldowns: { ...p.strikeCooldowns },
      unitCount: this.units.filter((u) => u.alive && u.nation === this.playerNation).length,
      buildingCount: this.buildings.filter((b) => b.alive && b.nation === this.playerNation).length,
      activeMissileCount: this.projectiles.filter(
        (m) => m.alive && m.nation === this.playerNation && (m.kind === 'cruise_missile' || m.kind === 'ballistic_missile'),
      ).length,
      alerts,
      minimapUnits: this.units
        .filter((u) => u.alive)
        .map((u) => ({
          x: u.x,
          z: u.z,
          nation: u.nation,
          isAir: UNIT_SPECS[u.kind].category === 'air',
          selected: u.selected,
        })),
      minimapBuildings: this.buildings
        .filter((b) => b.alive)
        .map((b) => ({ x: b.x, z: b.z, nation: b.nation, isHq: b.kind === 'hq' })),
      minimapMissiles: this.projectiles
        .filter((m) => m.alive && (m.kind === 'cruise_missile' || m.kind === 'ballistic_missile'))
        .map((m) => ({ x: m.x, z: m.z, nation: m.nation })),
      minimapResources: this.resources.map((r) => ({ x: r.x, z: r.z, kind: r.kind })),
    };
  }
}
