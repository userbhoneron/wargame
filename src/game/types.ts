export type NationId = 'aurelia' | 'directorate' | 'valkyr' | 'nordic';

export type DiplomaticStatus = 'war' | 'neutral' | 'truce' | 'allied';

export type UnitKind =
  | 'mbt'
  | 'ifv'
  | 'arty'
  | 'sam'
  | 'eng'
  | 'fighter'
  | 'heli'
  | 'bomber';

export type BuildingKind =
  | 'hq'
  | 'refinery'
  | 'factory'
  | 'at_turret'
  | 'aa_turret'
  | 'silo';

export type StrikeKind = 'cruise' | 'ballistic' | 'airstrike';

export type UnitCategory = 'ground' | 'air';

export type ProjectileKind =
  | 'shell'
  | 'autocannon'
  | 'artillery'
  | 'sam_missile'
  | 'atgm'
  | 'rocket'
  | 'bomb'
  | 'cruise_missile'
  | 'ballistic_missile';

export interface UnitSpec {
  kind: UnitKind;
  name: string;
  role: string;
  category: UnitCategory;
  costCredits: number;
  costFuel: number;
  buildTime: number;
  maxHp: number;
  armor: number; // Damage reduction factor 0..0.6
  speedMs: number; // Real-world m/s (1 world unit = 1m)
  boostSpeedMs: number;
  turnRate: number; // rad/s
  rangeM: number; // Weapon effective range in meters
  damage: number;
  splashM: number;
  fireInterval: number;
  projectileKind: ProjectileKind;
  canHitGround: boolean;
  canHitAir: boolean;
  lengthM: number;
  widthM: number;
  heightM: number;
  cruiseAltM: number;
  abilityName: string;
  abilityKey: string;
  abilityCooldown: number;
  abilityDesc: string;
  hotkey: string;
  visionM: number;
}

export interface BuildingSpec {
  kind: BuildingKind;
  name: string;
  role: string;
  costCredits: number;
  costFuel: number;
  maxHp: number;
  armor: number;
  radiusM: number;
  heightM: number;
  creditIncome: number;
  fuelIncome: number;
  rangeM: number;
  damage: number;
  fireInterval: number;
  projectileKind?: ProjectileKind;
  canHitGround: boolean;
  canHitAir: boolean;
  hotkey: string;
}

export interface StrikeSpec {
  kind: StrikeKind;
  name: string;
  role: string;
  costCredits: number;
  costFuel: number;
  cooldown: number;
  damage: number;
  splashM: number;
  speedMs: number;
  altitudeM: number;
  hotkey: string;
}

export interface NationConfig {
  id: NationId;
  name: string;
  shortName: string;
  color: string;
  hex: number;
  accentHex: number;
  spawnX: number;
  spawnZ: number;
  isDefaultPlayer?: boolean;
}

export interface NationState {
  id: NationId;
  credits: number;
  fuel: number;
  creditRate: number;
  fuelRate: number;
  defeated: boolean;
  isHuman: boolean;
  relations: Record<NationId, number>; // -100 to 100
  status: Record<NationId, DiplomaticStatus>;
  strikeCooldowns: Record<StrikeKind, number>;
  kills: number;
  losses: number;
  score: number;
  aiBuildTimer: number;
  aiAttackTimer: number;
  aiStrikeTimer: number;
}

export interface ProductionItem {
  kind: UnitKind;
  remaining: number;
  total: number;
}

export interface UnitState {
  id: string;
  nation: NationId;
  kind: UnitKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number; // radians, 0 = +Z
  pitch: number;
  roll: number;
  turretYaw: number; // relative to heading
  speed: number;
  hp: number;
  maxHp: number;
  autoMode: boolean;
  orderX: number | null;
  orderZ: number | null;
  orderTargetId: string | null;
  fireTimer: number;
  abilityTimer: number;
  abilityActiveTimer: number;
  hitFlash: number;
  burstLeft: number;
  burstTimer: number;
  rotorPhase: number;
  recoil: number;
  throttle: number; // 0..1.5 (1.5 = afterburner)
  selected: boolean;
  alive: boolean;
  koTimer: number;
}

export interface BuildingState {
  id: string;
  nation: NationId;
  kind: BuildingKind;
  x: number;
  y: number;
  z: number;
  hp: number;
  maxHp: number;
  heading: number;
  turretYaw: number;
  fireTimer: number;
  hitFlash: number;
  queue: ProductionItem[];
  alive: boolean;
  captureProgress?: number;
}

export interface ProjectileState {
  id: string;
  nation: NationId;
  kind: ProjectileKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  targetId: string | null;
  damage: number;
  splashM: number;
  age: number;
  maxAge: number;
  steerable: boolean;
  pitch: number;
  yaw: number;
  alive: boolean;
  isGuidedByPlayer: boolean;
  trailTimer: number;
}

export interface ResourceNode {
  id: string;
  x: number;
  z: number;
  kind: 'oil' | 'ore';
  owner: NationId | null;
}

export type SimEventKind =
  | 'explosion'
  | 'big_explosion'
  | 'muzzle'
  | 'impact'
  | 'splash'
  | 'flare'
  | 'smoke_screen'
  | 'repair_pulse'
  | 'missile_launch'
  | 'radar_ping'
  | 'crater'
  | 'alert';

export interface SimEvent {
  kind: SimEventKind;
  x: number;
  y: number;
  z: number;
  scale?: number;
  nation?: NationId;
  dirX?: number;
  dirY?: number;
  dirZ?: number;
  label?: string;
}

export interface PilotInput {
  throttle: number; // -1..1
  turn: number; // -1..1 (A/D or Left/Right)
  climb: number; // -1..1 (Q/E or Shift/Space for aircraft)
  aimYaw: number; // world turret/nose yaw target
  aimPitch: number;
  fire: boolean;
  pilotWeapon?: boolean;
  ability: boolean;
  afterburner: boolean;
}

export interface WorldSnapshot {
  time: number;
  phase: 'active' | 'victory' | 'defeat';
  winner: NationId | null;
  nations: Record<NationId, NationState>;
  units: UnitState[];
  buildings: BuildingState[];
  projectiles: ProjectileState[];
  resources: ResourceNode[];
}

export interface HudSnapshot {
  time: number;
  phase: 'active' | 'victory' | 'defeat';
  winner: NationId | null;
  playerNation: NationId;
  credits: number;
  fuel: number;
  creditRate: number;
  fuelRate: number;
  score: number;
  kills: number;
  losses: number;
  nations: Array<{
    id: NationId;
    name: string;
    shortName: string;
    color: string;
    status: DiplomaticStatus;
    relation: number;
    units: number;
    buildings: number;
    credits: number;
    defeated: boolean;
    hqHpPct: number;
  }>;
  selectedIds: string[];
  selectedPrimary: {
    id: string;
    kind: UnitKind;
    name: string;
    role: string;
    hp: number;
    maxHp: number;
    speedKmh: number;
    altM: number;
    headingDeg: number;
    autoMode: boolean;
    abilityName: string;
    abilityKey: string;
    abilityCd: number;
    abilityMaxCd: number;
    abilityActive: boolean;
    category: UnitCategory;
    canClimb: boolean;
    pilotWeaponName: string | null;
    throttlePct: number;
    rangeM: number;
  } | null;
  selectedBuilding: {
    id: string;
    kind: BuildingKind;
    name: string;
    hp: number;
    maxHp: number;
    queue: ProductionItem[];
  } | null;
  pilotUnitId: string | null;
  guidedMissileId: string | null;
  guidedMissileInfo: {
    kind: ProjectileKind;
    speedKmh: number;
    altM: number;
    distM: number;
    fuelPct: number;
  } | null;
  hasSilo: boolean;
  hasFactory: boolean;
  strikeCooldowns: Record<StrikeKind, number>;
  unitCount: number;
  buildingCount: number;
  activeMissileCount: number;
  alerts: Array<{ id: number; text: string; tone: 'info' | 'warn' | 'danger'; time: number }>;
  minimapUnits: Array<{ x: number; z: number; nation: NationId; isAir: boolean; selected: boolean }>;
  minimapBuildings: Array<{ x: number; z: number; nation: NationId; isHq: boolean }>;
  minimapMissiles: Array<{ x: number; z: number; nation: NationId }>;
  minimapResources: Array<{ x: number; z: number; kind: 'oil' | 'ore' }>;
}

export type ClientWsMessage =
  | { type: 'room:join'; roomId: string; playerName: string }
  | { type: 'room:start' }
  | { type: 'action:order'; unitIds: string[]; x: number; z: number; targetId?: string | null }
  | { type: 'action:build_unit'; kind: UnitKind }
  | { type: 'action:place_building'; kind: BuildingKind; x: number; z: number }
  | { type: 'action:strike'; kind: StrikeKind; x: number; z: number }
  | { type: 'action:toggle_auto'; unitIds: string[]; auto: boolean }
  | { type: 'action:diplomacy'; target: NationId; action: 'alliance' | 'war' | 'truce' | 'aid' | 'joint_strike'; x?: number; z?: number }
  | { type: 'action:pilot'; unitId: string | null; input?: PilotInput }
  | { type: 'action:ping' };

export type ServerWsMessage =
  | { type: 'room:state'; roomId: string; assignedNation: NationId; players: Array<{ id: string; name: string; nation: NationId }>; started: boolean }
  | { type: 'sim:snapshot'; snapshot: WorldSnapshot; events: SimEvent[] }
  | { type: 'error'; message: string }
  | { type: 'pong' };
