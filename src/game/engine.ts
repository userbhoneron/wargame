import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SoundEngine } from './audio';
import { BUILDING_SPECS, NATIONS, STRIKE_SPECS, UNIT_SPECS } from './catalog';
import { EffectsManager } from './effects';
import {
  createBuildingVisual,
  createEnvironmentProps,
  createProjectileVisual,
  createResourceNodeMesh,
  createSkyDome,
  createTerrainMesh,
  createUnitVisual,
  createWaterMesh,
  type BuildingVisualRefs,
  type UnitVisualRefs,
} from './models';
import { GameSimulation } from './simulation';
import { isBuildableAt, MAP_HALF_SIZE, terrainHeightAt, WATER_LEVEL } from './terrain';
import {
  computeFixedWingTurn,
  pickProjectedUnitId,
  selectUnitsInScreenBox,
  type ProjectedUnitCandidate,
} from './selection';
import type {
  BuildingKind,
  ClientWsMessage,
  HudSnapshot,
  NationId,
  PilotInput,
  ServerWsMessage,
  SimEvent,
  StrikeKind,
  UnitKind,
} from './types';

export type EngineMode = 'title' | 'playing' | 'paused' | 'gameover';

export interface TouchInputState {
  moveX: number; // -1..1
  moveY: number; // -1..1
  fire: boolean;
  ability: boolean;
  afterburner: boolean;
  climb: number;
}

export interface RoomInfo {
  connected: boolean;
  roomId: string;
  assignedNation: NationId;
  players: Array<{ id: string; name: string; nation: NationId }>;
  started: boolean;
  error: string | null;
}

export interface SelectionBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface EngineCallbacks {
  onHudUpdate: (hud: HudSnapshot) => void;
  onModeChange: (mode: EngineMode) => void;
  onRoomUpdate: (info: RoomInfo) => void;
  onBuildModeChange: (kind: BuildingKind | null) => void;
  onStrikeModeChange: (kind: StrikeKind | null) => void;
  onMuteChange: (muted: boolean) => void;
  onSelectionBoxChange: (box: SelectionBox | null) => void;
}

const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _projVec = new THREE.Vector3();
const _desiredCamPos = new THREE.Vector3();
const _desiredLook = new THREE.Vector3();
const _curLook = new THREE.Vector3(-900, 30, 820);
const _targetHpColor = new THREE.Color();

export class IronHorizonEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private effects: EffectsManager;
  public audio = new SoundEngine();
  public sim: GameSimulation;
  private waterMesh: THREE.Mesh;

  private unitVisuals = new Map<string, UnitVisualRefs>();
  private buildingVisuals = new Map<string, BuildingVisualRefs>();
  private projectileVisuals = new Map<string, THREE.Group>();

  private ghostMesh: THREE.Mesh;
  private strikeRing: THREE.Mesh;
  private pendingBuilding: BuildingKind | null = null;
  private pendingStrike: StrikeKind | null = null;

  private mode: EngineMode = 'title';
  private rtsFocus = new THREE.Vector3(-960, 28, 920);
  private rtsDist = 640;
  private rtsYaw = 0.65;
  private rtsPitch = 0.72;
  private trauma = 0;
  private hitstop = 0;
  private titleTime = 0;
  private hudTimer = 0;
  private trailTimer = 0;
  private lastTime = 0;
  private frameId = 0;
  private disposed = false;
  private alerts: HudSnapshot['alerts'] = [];
  private nextAlertId = 1;

  private keys = new Set<string>();
  private mouseX = 0;
  private mouseY = 0;
  private mouseDownLeft = false;
  private mouseDownRight = false;
  private isDraggingCamera = false;
  private isBoxSelecting = false;
  private isTouchPanning = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lastPointerType = 'mouse';
  private mouseActiveForAim = false;
  private pilotAimYaw = 0;
  private pilotGunnerZoom = false;
  private pilotWeaponQueued = false;
  private titleTab: 'skirmish' | 'multiplayer' = 'skirmish';
  private touchState: TouchInputState = {
    moveX: 0,
    moveY: 0,
    fire: false,
    ability: false,
    afterburner: false,
    climb: 0,
  };
  private touchPinchDist: number | null = null;

  // Multiplayer WebSocket
  private ws: WebSocket | null = null;
  private isMultiplayer = false;
  private manualDisconnect = false;
  private roomInfo: RoomInfo = {
    connected: false,
    roomId: '',
    assignedNation: 'aurelia',
    players: [],
    started: false,
    error: null,
  };
  private netPilotTimer = 0;

  private resizeObserver: ResizeObserver;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private boundVisibility: () => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundWheel: (e: WheelEvent) => void;
  private boundContext: (e: MouseEvent) => void;
  private boundTouchMove: (e: TouchEvent) => void;
  private boundTouchEnd: () => void;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.setAttribute('data-testid', 'game-canvas');
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xb8c9d4);
    this.scene.fog = new THREE.FogExp2(0xc9d2d4, 0.00024);

    // Zero-dependency procedural studio PBR reflection map
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(52, w / h, 2.5, 9500);
    this.camera.position.set(-1650, 260, 1650);
    this.camera.lookAt(-900, 30, 820);

    // Warm golden-hour key light + cool sky/earth HemisphereLight fill
    const hemi = new THREE.HemisphereLight(0xaad0ee, 0x5c5b44, 0.85);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff0d4, 1.9);
    sun.position.set(-900, 1100, 650);
    sun.castShadow = !this.isSoftwareGl;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 200;
    sun.shadow.camera.far = 3600;
    const d = 1800;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 1.2;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x88b4dc, 0.45);
    rim.position.set(1100, 420, -1000);
    this.scene.add(rim);

    // Sky, Terrain, Water, Bridges, Trees & Rocks
    this.scene.add(createSkyDome());
    this.scene.add(createTerrainMesh(this.renderer));
    this.waterMesh = createWaterMesh();
    this.scene.add(this.waterMesh);
    createEnvironmentProps(this.scene);

    // Ghost placement preview & strike target ring
    this.ghostMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(28, 30, 14, 14),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    this.ghostMesh.visible = false;
    this.scene.add(this.ghostMesh);

    const sRingGeo = new THREE.RingGeometry(0.84, 1.0, 32);
    sRingGeo.rotateX(-Math.PI / 2);
    this.strikeRing = new THREE.Mesh(
      sRingGeo,
      new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.strikeRing.visible = false;
    this.scene.add(this.strikeRing);

    this.effects = new EffectsManager(this.scene);
    this.sim = new GameSimulation();

    for (const node of this.sim.resources) {
      this.scene.add(createResourceNodeMesh(node.kind, node.x, node.z));
    }

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Input listeners
    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundBlur = this.clearInputs.bind(this);
    this.boundVisibility = () => {
      if (document.hidden) this.clearInputs();
    };
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundWheel = this.handleWheel.bind(this);
    this.boundContext = (e: MouseEvent) => e.preventDefault();
    this.boundTouchMove = this.handleTouchMove.bind(this);
    this.boundTouchEnd = () => {
      this.touchPinchDist = null;
    };

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    document.addEventListener('visibilitychange', this.boundVisibility);

    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointermove', this.boundPointerMove);
    window.addEventListener('pointerup', this.boundPointerUp);
    canvas.addEventListener('wheel', this.boundWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.boundContext);
    canvas.addEventListener('touchmove', this.boundTouchMove, { passive: true });
    canvas.addEventListener('touchend', this.boundTouchEnd);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.lastTime = performance.now();
    this.syncWorldMeshes(0.016);
    this.pushHudSnapshot();
    this.renderer.render(this.scene, this.camera);
    this.scheduleNext();
  }

  private scheduleNext(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(() => this.tick(), 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private clearInputs(): void {
    this.keys.clear();
    this.mouseDownLeft = false;
    this.mouseDownRight = false;
    this.isDraggingCamera = false;
    this.isBoxSelecting = false;
    this.isTouchPanning = false;
    this.pilotWeaponQueued = false;
    this.callbacks.onSelectionBoxChange(null);
  }

  public setTitleTab(tab: 'skirmish' | 'multiplayer'): void {
    this.titleTab = tab;
  }

  public toggleMute(): void {
    const next = !this.audio.isMuted();
    this.audio.setMuted(next);
    this.callbacks.onMuteChange(next);
  }

  private setMode(next: EngineMode): void {
    this.mode = next;
    document.body.dataset.state = next;
    this.callbacks.onModeChange(next);
    if (next !== 'playing') {
      this.audio.updateEngineHum(false, false, 0);
    }
  }

  public startSkirmish(): void {
    this.audio.playClick();
    this.disconnectMultiplayer();
    this.isMultiplayer = false;
    this.clearVisualPools();
    this.effects.reset();
    this.alerts = [];
    this.sim.reset('aurelia');
    this.pendingBuilding = null;
    this.pendingStrike = null;
    this.callbacks.onBuildModeChange(null);
    this.callbacks.onStrikeModeChange(null);
    this.rtsFocus.set(-1060, 28, 1020);
    this.rtsDist = 560;
    this.rtsYaw = 0.72;
    this.rtsPitch = 0.68;
    // Pre-select the lead MBT so player sees live stats immediately
    const leadTank = this.sim.units.find((u) => u.nation === this.sim.playerNation && u.kind === 'mbt');
    if (leadTank) leadTank.selected = true;
    this.clearInputs();
    this.setMode('playing');
    this.addAlert('War active — Defeat the Iron Directorate HQ', 'warn');
    this.syncWorldMeshes(0.016);
    this.pushHudSnapshot();
  }

  public connectMultiplayer(roomId: string, playerName: string): void {
    this.audio.unlock();
    this.disconnectMultiplayer();
    const envWsUrl = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL;
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = envWsUrl && envWsUrl.trim().length > 0 ? envWsUrl.trim() : `${proto}://${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;
    this.isMultiplayer = true;
    this.manualDisconnect = false;
    this.roomInfo = { connected: false, roomId: roomId.toUpperCase(), assignedNation: 'aurelia', players: [], started: false, error: null };
    this.callbacks.onRoomUpdate({ ...this.roomInfo });

    ws.onopen = () => {
      this.roomInfo.connected = true;
      ws.send(JSON.stringify({ type: 'room:join', roomId: roomId.toUpperCase(), playerName } satisfies ClientWsMessage));
      this.callbacks.onRoomUpdate({ ...this.roomInfo });
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as ServerWsMessage;
        if (msg.type === 'room:state') {
          this.roomInfo = {
            connected: true,
            roomId: msg.roomId,
            assignedNation: msg.assignedNation,
            players: msg.players,
            started: msg.started,
            error: null,
          };
          this.sim.playerNation = msg.assignedNation;
          this.callbacks.onRoomUpdate({ ...this.roomInfo });
          if (msg.started && this.mode === 'title') {
            const cfg = NATIONS[msg.assignedNation];
            this.rtsFocus.set(cfg.spawnX * 0.85, 28, cfg.spawnZ * 0.85);
            this.setMode('playing');
            this.addAlert(`Joined room ${msg.roomId} as ${cfg.shortName}`, 'info');
          }
        } else if (msg.type === 'sim:snapshot') {
          this.sim.applyWorldSnapshot(msg.snapshot);
          this.processSimEvents(msg.events);
        } else if (msg.type === 'error') {
          this.roomInfo.error = msg.message;
          this.callbacks.onRoomUpdate({ ...this.roomInfo });
        }
      } catch {
        // Ignore malformed packets
      }
    };

    ws.onerror = () => {
      this.roomInfo.error = 'Could not reach multiplayer server. Static hosting needs a separate WebSocket backend (or try Offline Skirmish).';
      this.roomInfo.connected = false;
      this.callbacks.onRoomUpdate({ ...this.roomInfo });
    };

    ws.onclose = () => {
      if (this.ws === ws) {
        this.roomInfo.connected = false;
        if (!this.manualDisconnect && (this.mode === 'playing' || this.mode === 'paused')) {
          this.roomInfo.error = this.roomInfo.error ?? 'Disconnected from multiplayer server.';
          this.addAlert('Disconnected from multiplayer server', 'danger');
          this.setMode('paused');
        }
        this.callbacks.onRoomUpdate({ ...this.roomInfo });
      }
    };
  }

  public startMultiplayerMatch(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'room:start' } satisfies ClientWsMessage));
    }
  }

  public disconnectMultiplayer(): void {
    this.manualDisconnect = true;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.isMultiplayer = false;
  }

  private sendAction(msg: ClientWsMessage): void {
    if (this.isMultiplayer && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public togglePause(): void {
    if (this.mode === 'playing') this.setMode('paused');
    else if (this.mode === 'paused') {
      this.lastTime = performance.now();
      this.setMode('playing');
    }
  }

  public returnToTitle(): void {
    this.disconnectMultiplayer();
    this.clearInputs();
    this.pendingBuilding = null;
    this.pendingStrike = null;
    this.sim.setPilotUnit(null);
    this.sim.setGuidedMissile(null);
    this.callbacks.onBuildModeChange(null);
    this.callbacks.onStrikeModeChange(null);
    this.setMode('title');
  }

  public setTouchInput(partial: Partial<TouchInputState>): void {
    this.touchState = { ...this.touchState, ...partial };
  }

  public queueUnit(kind: UnitKind): void {
    this.audio.unlock();
    this.audio.playClick();
    if (this.isMultiplayer) {
      this.sendAction({ type: 'action:build_unit', kind });
    } else {
      const ok = this.sim.queueUnit(this.sim.playerNation, kind);
      if (!ok) this.addAlert(`Insufficient funds or queue full for ${UNIT_SPECS[kind].name}`, 'warn');
    }
    this.pushHudSnapshot();
  }

  public setBuildMode(kind: BuildingKind | null): void {
    this.audio.unlock();
    this.audio.playClick();
    this.pendingBuilding = this.pendingBuilding === kind ? null : kind;
    if (this.pendingBuilding) this.pendingStrike = null;
    this.callbacks.onBuildModeChange(this.pendingBuilding);
    this.callbacks.onStrikeModeChange(this.pendingStrike);
  }

  public setStrikeMode(kind: StrikeKind | null): void {
    this.audio.unlock();
    this.audio.playClick();
    if (kind && (kind === 'cruise' || kind === 'ballistic')) {
      const hasSilo = this.sim.buildings.some((b) => b.alive && b.nation === this.sim.playerNation && b.kind === 'silo');
      if (!hasSilo) {
        this.addAlert('Build a Ballistic Missile Silo first!', 'warn');
        return;
      }
    }
    this.pendingStrike = this.pendingStrike === kind ? null : kind;
    if (this.pendingStrike) this.pendingBuilding = null;
    this.callbacks.onBuildModeChange(this.pendingBuilding);
    this.callbacks.onStrikeModeChange(this.pendingStrike);
  }

  public togglePilotMode(unitId?: string): void {
    this.audio.unlock();
    this.audio.playClick();
    if (this.sim.pilotUnitId && (!unitId || unitId === this.sim.pilotUnitId)) {
      this.sim.setPilotUnit(null);
      if (this.isMultiplayer) this.sendAction({ type: 'action:pilot', unitId: null });
      this.pushHudSnapshot();
      return;
    }
    const chosen = unitId
      ?? this.sim.units.find((u) => u.alive && u.nation === this.sim.playerNation && u.selected)?.id
      ?? this.sim.units.find((u) => u.alive && u.nation === this.sim.playerNation && u.kind === 'fighter')?.id
      ?? this.sim.units.find((u) => u.alive && u.nation === this.sim.playerNation)?.id;

    if (chosen) {
      const u = this.sim.units.find((x) => x.id === chosen);
      if (u) {
        this.pilotAimYaw = u.heading;
        this.pilotGunnerZoom = false;
        this.sim.setPilotUnit(chosen);
        // Immediately place camera behind the piloted unit so transition feels crisp and visceral
        const isAir = UNIT_SPECS[u.kind].category === 'air';
        const dist = isAir ? 48 : 30;
        const height = isAir ? 13 : 11.8;
        this.camera.position.set(
          u.x - Math.sin(u.heading) * dist,
          Math.max(u.y + height, terrainHeightAt(u.x - Math.sin(u.heading) * dist, u.z - Math.cos(u.heading) * dist) + 4.5),
          u.z - Math.cos(u.heading) * dist,
        );
        _curLook.set(u.x + Math.sin(u.heading) * 90, u.y + (isAir ? 2 : 2.2), u.z + Math.cos(u.heading) * 90);
        this.camera.lookAt(_curLook);
        this.addAlert(`Direct control: ${UNIT_SPECS[u.kind].name} (F to exit)`, 'info');
      }
    }
    this.pushHudSnapshot();
  }

  public guideLatestMissile(): void {
    this.audio.unlock();
    if (this.sim.guidedMissileId) {
      this.sim.setGuidedMissile(null);
      this.pushHudSnapshot();
      return;
    }
    const m = this.sim.projectiles.find(
      (p) => p.alive && p.steerable && p.nation === this.sim.playerNation,
    );
    if (m) {
      this.sim.setGuidedMissile(m.id);
      this.addAlert('Missile Guidance Active — A/D steer · Space detonate', 'warn');
    } else {
      this.addAlert('No active steerable missile in flight', 'info');
    }
    this.pushHudSnapshot();
  }

  public toggleAutoForSelected(): void {
    this.audio.playClick();
    const sel = this.sim.units.filter((u) => u.alive && u.nation === this.sim.playerNation && u.selected);
    if (sel.length === 0) return;
    const nextAuto = !sel[0].autoMode;
    if (this.isMultiplayer) {
      this.sendAction({ type: 'action:toggle_auto', unitIds: sel.map((u) => u.id), auto: nextAuto });
    } else {
      this.sim.toggleAutoMode(this.sim.playerNation, sel.map((u) => u.id), nextAuto);
    }
    this.pushHudSnapshot();
  }

  public triggerSelectedAbility(): void {
    const target = this.sim.pilotUnitId
      ? this.sim.units.find((u) => u.alive && u.id === this.sim.pilotUnitId)
      : this.sim.units.find((u) => u.alive && u.nation === this.sim.playerNation && u.selected);
    if (target) {
      if (this.sim.triggerUnitAbility(target)) {
        this.audio.playRadarPing();
      }
    }
  }

  public firePilotWeapon(): void {
    if (!this.sim.pilotUnitId) return;
    if (this.isMultiplayer) {
      this.pilotWeaponQueued = true;
      return;
    }
    const fired = this.sim.firePilotWeapon(this.sim.playerNation, this.sim.pilotUnitId);
    if (fired === 'missile') {
      this.audio.playMissileLaunch(0.8);
      this.trauma = Math.min(1, this.trauma + 0.14);
    } else if (fired === 'bomb') {
      this.audio.playClick();
      this.trauma = Math.min(1, this.trauma + 0.1);
    }
    this.pushHudSnapshot();
  }

  public diplomacyAction(target: NationId, action: 'alliance' | 'war' | 'truce' | 'aid' | 'joint_strike'): void {
    this.audio.unlock();
    this.audio.playClick();
    if (this.isMultiplayer) {
      this.sendAction({ type: 'action:diplomacy', target, action });
    } else {
      const ok = this.sim.diplomacyAction(this.sim.playerNation, target, action);
      if (!ok) {
        if (action === 'alliance') this.addAlert(`Need +40 relation to ally with ${NATIONS[target].shortName} (send Aid first)`, 'warn');
        else if (action === 'aid') this.addAlert('Need 250 Credits to send economic aid', 'warn');
      }
    }
    this.pushHudSnapshot();
  }

  public focusMinimap(normX: number, normZ: number): void {
    this.rtsFocus.x = (normX - 0.5) * MAP_HALF_SIZE * 2;
    this.rtsFocus.z = (normZ - 0.5) * MAP_HALF_SIZE * 2;
    this.rtsFocus.y = Math.max(WATER_LEVEL, terrainHeightAt(this.rtsFocus.x, this.rtsFocus.z));
    if (this.sim.pilotUnitId) this.sim.setPilotUnit(null);
    if (this.sim.guidedMissileId) this.sim.setGuidedMissile(null);
  }

  public focusHome(): void {
    const cfg = NATIONS[this.sim.playerNation];
    this.rtsFocus.set(cfg.spawnX * 0.9, 28, cfg.spawnZ * 0.9);
    this.sim.setPilotUnit(null);
    this.sim.setGuidedMissile(null);
  }

  public selectAllCombatUnits(): void {
    for (const u of this.sim.units) {
      if (u.alive && u.nation === this.sim.playerNation && u.kind !== 'eng') {
        u.selected = true;
      }
    }
    this.pushHudSnapshot();
  }

  private addAlert(text: string, tone: 'info' | 'warn' | 'danger'): void {
    this.alerts.unshift({ id: this.nextAlertId++, text, tone, time: this.sim.time });
    if (this.alerts.length > 4) this.alerts.length = 4;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return;
    const code = e.code;
    this.keys.add(code);

    if (this.mode === 'title' && (code === 'Enter' || code === 'Space')) {
      const interactiveFocused =
        target instanceof HTMLButtonElement ||
        target instanceof HTMLAnchorElement ||
        document.activeElement instanceof HTMLButtonElement ||
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLSelectElement;
      if (this.titleTab === 'skirmish' && !interactiveFocused) {
        e.preventDefault();
        this.startSkirmish();
      }
      return;
    }

    if (code === 'KeyP' || code === 'Escape') {
      if (this.pendingBuilding || this.pendingStrike) {
        this.pendingBuilding = null;
        this.pendingStrike = null;
        this.callbacks.onBuildModeChange(null);
        this.callbacks.onStrikeModeChange(null);
        return;
      }
      if (this.mode === 'playing' || this.mode === 'paused') {
        e.preventDefault();
        this.togglePause();
      }
      return;
    }

    if (this.mode !== 'playing') return;

    if (code === 'KeyM') {
      this.toggleMute();
    } else if (code === 'KeyF') {
      this.togglePilotMode();
    } else if (code === 'KeyV') {
      this.firePilotWeapon();
    } else if (code === 'KeyG') {
      this.guideLatestMissile();
    } else if (code === 'KeyR' && this.sim.pilotUnitId) {
      this.pilotGunnerZoom = !this.pilotGunnerZoom;
    } else if (code === 'KeyE') {
      this.triggerSelectedAbility();
    } else if (code === 'KeyT') {
      this.toggleAutoForSelected();
    } else if (code === 'Space' && !this.sim.pilotUnitId && !this.sim.guidedMissileId) {
      this.focusHome();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private getGroundPoint(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_ndc, this.camera);

    // Raymarch gently against true terrain height for accurate clicking across hills
    const origin = _raycaster.ray.origin;
    const dir = _raycaster.ray.direction;
    let prevT = 0;
    for (let t = 20; t <= 4200; t += 28) {
      const px = origin.x + dir.x * t;
      const py = origin.y + dir.y * t;
      const pz = origin.z + dir.z * t;
      const h = Math.max(WATER_LEVEL, terrainHeightAt(px, pz));
      if (py <= h) {
        // One quick binary refine
        let lo = prevT;
        let hi = t;
        for (let i = 0; i < 4; i++) {
          const mid = (lo + hi) * 0.5;
          const mx = origin.x + dir.x * mid;
          const my = origin.y + dir.y * mid;
          const mz = origin.z + dir.z * mid;
          if (my <= Math.max(WATER_LEVEL, terrainHeightAt(mx, mz))) hi = mid;
          else lo = mid;
        }
        return new THREE.Vector3(origin.x + dir.x * hi, Math.max(WATER_LEVEL, terrainHeightAt(origin.x + dir.x * hi, origin.z + dir.z * hi)), origin.z + dir.z * hi);
      }
      prevT = t;
    }
    return null;
  }

  private projectFriendlyUnits(): ProjectedUnitCandidate[] {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const out: ProjectedUnitCandidate[] = [];
    for (const u of this.sim.units) {
      if (!u.alive || u.nation !== this.sim.playerNation) continue;
      _projVec.set(u.x, u.y + (UNIT_SPECS[u.kind].category === 'air' ? 0 : 2), u.z);
      _projVec.project(this.camera);
      const visible = _projVec.z >= -1 && _projVec.z <= 1;
      out.push({
        id: u.id,
        screenX: rect.left + ((_projVec.x + 1) * 0.5) * rect.width,
        screenY: rect.top + ((-_projVec.y + 1) * 0.5) * rect.height,
        visible,
        isAir: UNIT_SPECS[u.kind].category === 'air',
      });
    }
    return out;
  }

  private handlePointerDown(e: PointerEvent): void {
    this.audio.unlock();
    this.lastPointerType = e.pointerType || 'mouse';
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;

    if (this.mode !== 'playing') return;

    if (e.button === 1) {
      this.isDraggingCamera = true;
      return;
    }
    if (e.button === 2) {
      this.mouseDownRight = true;
      return;
    }

    this.mouseDownLeft = true;
    this.isBoxSelecting = false;
    this.isTouchPanning = false;
  }

  private handlePointerMove(e: PointerEvent): void {
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerType = e.pointerType || this.lastPointerType;
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (this.mode !== 'playing') return;

    if (this.sim.pilotUnitId) {
      if (e.pointerType === 'mouse') {
        this.mouseActiveForAim = true;
        this.pilotAimYaw -= dx * 0.0055;
      }
      return;
    }

    if (this.isDraggingCamera) {
      this.rtsYaw -= dx * 0.006;
      this.rtsPitch = THREE.MathUtils.clamp(this.rtsPitch + dy * 0.004, 0.38, 1.32);
    } else if (this.mouseDownRight && !this.sim.pilotUnitId && !this.sim.guidedMissileId) {
      const dragDist = Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY);
      if (dragDist > 8) {
        const panScale = this.rtsDist * 0.00145;
        const rightX = Math.cos(this.rtsYaw);
        const rightZ = -Math.sin(this.rtsYaw);
        const fwdX = -Math.sin(this.rtsYaw);
        const fwdZ = -Math.cos(this.rtsYaw);
        this.rtsFocus.x = THREE.MathUtils.clamp(this.rtsFocus.x - (dx * rightX - dy * fwdX) * panScale, -MAP_HALF_SIZE, MAP_HALF_SIZE);
        this.rtsFocus.z = THREE.MathUtils.clamp(this.rtsFocus.z - (dx * rightZ - dy * fwdZ) * panScale, -MAP_HALF_SIZE, MAP_HALF_SIZE);
      }
    } else if (
      this.mouseDownLeft &&
      !this.pendingBuilding &&
      !this.pendingStrike &&
      !this.sim.guidedMissileId &&
      Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY) > 10
    ) {
      if (e.pointerType === 'touch') {
        // On touch, single-finger drag pans smoothly across the map
        this.isTouchPanning = true;
        const panScale = this.rtsDist * 0.00145;
        const rightX = Math.cos(this.rtsYaw);
        const rightZ = -Math.sin(this.rtsYaw);
        const fwdX = -Math.sin(this.rtsYaw);
        const fwdZ = -Math.cos(this.rtsYaw);
        this.rtsFocus.x = THREE.MathUtils.clamp(this.rtsFocus.x - (dx * rightX - dy * fwdX) * panScale, -MAP_HALF_SIZE, MAP_HALF_SIZE);
        this.rtsFocus.z = THREE.MathUtils.clamp(this.rtsFocus.z - (dx * rightZ - dy * fwdZ) * panScale, -MAP_HALF_SIZE, MAP_HALF_SIZE);
      } else {
        // On desktop, ordinary left-drag draws a visible box selection rectangle!
        this.isBoxSelecting = true;
        this.callbacks.onSelectionBoxChange({
          x1: this.dragStartX,
          y1: this.dragStartY,
          x2: e.clientX,
          y2: e.clientY,
        });
      }
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    const moved = Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY);
    if (e.button === 1) this.isDraggingCamera = false;
    if (e.button === 2) {
      this.mouseDownRight = false;
      if (this.mode === 'playing' && !this.sim.pilotUnitId && !this.sim.guidedMissileId && moved <= 10) {
        const pt = this.getGroundPoint(e.clientX, e.clientY);
        if (pt) this.issueContextualOrder(pt.x, pt.z);
      }
    }
    if (e.button === 0) {
      const wasBox = this.isBoxSelecting;
      const wasTouchPan = this.isTouchPanning;
      this.mouseDownLeft = false;
      this.isBoxSelecting = false;
      this.isTouchPanning = false;
      this.callbacks.onSelectionBoxChange(null);

      if (this.mode === 'playing' && !this.sim.pilotUnitId && !this.sim.guidedMissileId) {
        if (wasBox) {
          const picked = selectUnitsInScreenBox(
            this.projectFriendlyUnits(),
            this.dragStartX,
            this.dragStartY,
            e.clientX,
            e.clientY,
          );
          if (picked.length > 0 || !e.shiftKey) {
            if (!e.shiftKey) {
              for (const u of this.sim.units) u.selected = false;
            }
            const pickSet = new Set(picked);
            for (const u of this.sim.units) {
              if (pickSet.has(u.id)) u.selected = true;
            }
            if (picked.length > 0) this.audio.playClick();
            this.pushHudSnapshot();
          }
        } else if (!wasTouchPan && moved <= 12) {
          this.handleRtsClick(e.clientX, e.clientY, e.shiftKey, e.pointerType === 'touch');
        }
      }
    }
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    if (this.mode !== 'playing') return;
    this.rtsDist = THREE.MathUtils.clamp(this.rtsDist + e.deltaY * 0.65, 130, 1650);
  }

  private handleTouchMove(e: TouchEvent): void {
    if (e.touches.length === 2 && this.mode === 'playing') {
      const d = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      if (this.touchPinchDist !== null) {
        this.rtsDist = THREE.MathUtils.clamp(this.rtsDist + (this.touchPinchDist - d) * 2.2, 130, 1650);
      }
      this.touchPinchDist = d;
    }
  }

  private handleRtsClick(clientX: number, clientY: number, additive: boolean, isTouch = false): void {
    if (this.pendingBuilding || this.pendingStrike) {
      const pt = this.getGroundPoint(clientX, clientY);
      if (!pt) return;

      if (this.pendingBuilding) {
        const kind = this.pendingBuilding;
        if (this.isMultiplayer) {
          this.sendAction({ type: 'action:place_building', kind, x: pt.x, z: pt.z });
        } else {
          const placed = this.sim.placeBuilding(this.sim.playerNation, kind, pt.x, pt.z);
          if (!placed) {
            this.addAlert('Invalid site — stay on flat land near base or engineer', 'warn');
            return;
          }
        }
        this.pendingBuilding = null;
        this.callbacks.onBuildModeChange(null);
        this.pushHudSnapshot();
        return;
      }

      if (this.pendingStrike) {
        const kind = this.pendingStrike;
        if (this.isMultiplayer) {
          this.sendAction({ type: 'action:strike', kind, x: pt.x, z: pt.z });
        } else {
          const missile = this.sim.launchStrike(this.sim.playerNation, kind, pt.x, pt.z);
          if (missile) {
            this.addAlert(`${STRIKE_SPECS[kind].name} launched! Press G to guide`, 'warn');
            this.trauma = Math.min(1, this.trauma + 0.3);
          }
        }
        this.pendingStrike = null;
        this.callbacks.onStrikeModeChange(null);
        this.pushHudSnapshot();
        return;
      }
    }

    // Use projected screen-space distance so airborne units select directly where drawn!
    const pickedFriendly = pickProjectedUnitId(
      this.projectFriendlyUnits(),
      clientX,
      clientY,
      isTouch ? 40 : 32,
    );

    if (pickedFriendly) {
      if (!additive) {
        for (const u of this.sim.units) u.selected = false;
      }
      const target = this.sim.units.find((u) => u.id === pickedFriendly);
      if (target) target.selected = true;
      this.audio.playClick();
      this.pushHudSnapshot();
      return;
    }

    // Otherwise issue contextual move/attack order if units are already selected (great for touch tap!)
    const pt = this.getGroundPoint(clientX, clientY);
    if (!pt) return;
    const anySelected = this.sim.units.some((u) => u.alive && u.nation === this.sim.playerNation && u.selected);
    if (anySelected) {
      this.issueContextualOrder(pt.x, pt.z);
    }
  }

  private issueContextualOrder(x: number, z: number): void {
    const selectedIds = this.sim.units.filter((u) => u.alive && u.nation === this.sim.playerNation && u.selected).map((u) => u.id);
    if (selectedIds.length === 0) return;

    // Check if clicking hostile unit/building
    let targetId: string | null = null;
    for (const u of this.sim.units) {
      if (u.alive && this.sim.isHostile(this.sim.playerNation, u.nation) && (u.x - x) ** 2 + (u.z - z) ** 2 < 45 * 45) {
        targetId = u.id;
        break;
      }
    }
    if (!targetId) {
      for (const b of this.sim.buildings) {
        if (b.alive && this.sim.isHostile(this.sim.playerNation, b.nation) && (b.x - x) ** 2 + (b.z - z) ** 2 < 65 * 65) {
          targetId = b.id;
          break;
        }
      }
    }

    if (this.isMultiplayer) {
      this.sendAction({ type: 'action:order', unitIds: selectedIds, x, z, targetId });
    } else {
      this.sim.issueOrder(this.sim.playerNation, selectedIds, x, z, targetId);
    }
    this.effects.spawnRadarPing(x, Math.max(WATER_LEVEL, terrainHeightAt(x, z)), z);
    this.audio.playClick();
  }

  private buildPilotInput(): PilotInput {
    const pu = this.sim.pilotUnitId ? this.sim.units.find((u) => u.id === this.sim.pilotUnitId) : null;
    const isFixedWing = Boolean(pu && (pu.kind === 'fighter' || pu.kind === 'bomber'));
    const canClimb = Boolean(pu && pu.kind === 'heli');

    let throttle = this.touchState.moveY;
    let keyTurn = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) keyTurn = -1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) keyTurn = 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle = 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle = -1;

    let turn: number;
    if (isFixedWing) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      const centerX = rect.left + rect.width * 0.5;
      const mouseOffsetNormX = rect.width > 0 ? (this.mouseX - centerX) / (rect.width * 0.5) : 0;
      turn = computeFixedWingTurn(
        keyTurn,
        this.touchState.moveX,
        mouseOffsetNormX,
        this.mouseActiveForAim && this.lastPointerType === 'mouse',
      );
    } else {
      turn = keyTurn !== 0 ? keyTurn : this.touchState.moveX;
    }

    let climb = canClimb || this.sim.guidedMissileId ? this.touchState.climb : 0;
    if (canClimb || this.sim.guidedMissileId) {
      if (this.keys.has('KeyQ')) climb = 1;
      if (this.keys.has('KeyC')) climb = -1;
      if (this.keys.has('Space') && canClimb) climb = 1;
    }

    const fire =
      this.touchState.fire ||
      this.mouseDownLeft ||
      (this.keys.has('Space') &&
        (!pu || UNIT_SPECS[pu.kind].category === 'ground' || Boolean(this.sim.guidedMissileId)));

    const afterburner = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchState.afterburner;
    const ability = this.touchState.ability;
    this.touchState.ability = false;
    const pilotWeapon = this.pilotWeaponQueued;
    this.pilotWeaponQueued = false;

    return {
      throttle,
      turn,
      climb,
      aimYaw: this.pilotAimYaw,
      aimPitch: 0,
      fire,
      pilotWeapon,
      ability,
      afterburner,
    };
  }

  private processSimEvents(events: SimEvent[]): void {
    const camPos = this.camera.position;
    for (const ev of events) {
      const dist = Math.hypot(ev.x - camPos.x, ev.y - camPos.y, ev.z - camPos.z);
      const distFactor = Math.max(0.08, Math.min(1, 950 / (dist + 200)));

      switch (ev.kind) {
        case 'explosion':
          this.effects.spawnExplosion(ev.x, ev.y, ev.z, ev.scale ?? 1, false);
          this.audio.playExplosion(ev.scale ?? 1, distFactor);
          if (dist < 650) this.trauma = Math.min(1, this.trauma + 0.22 * (ev.scale ?? 1) * distFactor);
          break;
        case 'big_explosion':
          this.effects.spawnExplosion(ev.x, ev.y, ev.z, ev.scale ?? 2, true);
          this.audio.playExplosion(ev.scale ?? 2.2, Math.min(1, distFactor * 1.4));
          this.trauma = Math.min(1, this.trauma + 0.75 * distFactor);
          if (dist < 900) this.hitstop = 0.04;
          break;
        case 'muzzle':
          this.effects.spawnMuzzle(ev.x, ev.y, ev.z, ev.dirX, ev.dirY, ev.dirZ, ev.scale ?? 1);
          this.audio.playCannon(ev.scale ?? 1, distFactor);
          break;
        case 'splash':
          this.effects.spawnSplash(ev.x, ev.y, ev.z, ev.scale ?? 1);
          break;
        case 'flare':
          this.effects.spawnFlare(ev.x, ev.y, ev.z);
          break;
        case 'smoke_screen':
          this.effects.spawnSmokeScreen(ev.x, ev.y, ev.z);
          break;
        case 'repair_pulse':
          this.effects.spawnRepairPulse(ev.x, ev.y, ev.z);
          break;
        case 'radar_ping':
          this.effects.spawnRadarPing(ev.x, ev.y, ev.z);
          this.audio.playRadarPing();
          break;
        case 'missile_launch':
          this.effects.spawnExplosion(ev.x, ev.y, ev.z, 0.9, false);
          this.audio.playMissileLaunch(ev.scale ?? 1);
          break;
        case 'crater':
          this.effects.spawnCrater(ev.x, ev.y, ev.z, ev.scale ?? 14);
          break;
        case 'alert':
          if (ev.label) this.addAlert(ev.label, 'info');
          break;
      }
    }
  }

  private tick(): void {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    // Gentle ocean ripple glow pulse
    this.waterMesh.position.y = WATER_LEVEL + Math.sin(now * 0.0011) * 0.32;

    if (this.mode === 'title') {
      this.titleTime += rawDt;
      // Dramatic low-angle alpine flyover framing Aurelia base & armored vanguard on the right two-thirds
      const orbitAng = 0.72 + Math.sin(this.titleTime * 0.14) * 0.28;
      const fx = -1050 + Math.cos(orbitAng) * 440;
      const fz = 1120 + Math.sin(orbitAng) * 440;
      this.camera.position.set(fx, 118 + Math.sin(this.titleTime * 0.22) * 14, fz);
      this.camera.lookAt(-1200, 42, 1080);
      this.sim.step(rawDt * 0.45);
      this.processSimEvents(this.sim.drainEvents());
      this.syncWorldMeshes(rawDt);
      this.effects.update(rawDt);
      this.renderer.render(this.scene, this.camera);
      this.scheduleNext();
      return;
    }

    if (this.mode === 'playing') {
      const pilotInput = this.buildPilotInput();
      this.sim.pilotInput = pilotInput;

      if (this.isMultiplayer && (this.sim.pilotUnitId || this.sim.guidedMissileId)) {
        this.netPilotTimer += rawDt;
        if (this.netPilotTimer >= 0.08) {
          this.netPilotTimer = 0;
          this.sendAction({ type: 'action:pilot', unitId: this.sim.pilotUnitId, input: pilotInput });
        }
      }

      if (this.hitstop > 0) {
        this.hitstop -= rawDt;
      } else if (!this.isMultiplayer) {
        this.sim.step(rawDt);
        this.processSimEvents(this.sim.drainEvents());
      }

      if (this.sim.phase !== 'active') {
        this.setMode('gameover');
        this.pushHudSnapshot();
      }

      this.updateCamera(rawDt);
      this.updatePlacementPreview();
      this.syncWorldMeshes(rawDt);
      this.effects.update(rawDt);

      // Update continuous engine hum for piloted vehicle/jet
      if (this.sim.pilotUnitId) {
        const pu = this.sim.units.find((u) => u.alive && u.id === this.sim.pilotUnitId);
        if (pu) {
          this.audio.updateEngineHum(true, UNIT_SPECS[pu.kind].category === 'air', pu.throttle);
        }
      } else {
        this.audio.updateEngineHum(false, false, 0);
      }

      // Throttled HUD updates (~8 Hz so React never stalls 60fps loop)
      this.hudTimer += rawDt;
      if (this.hudTimer >= 0.12) {
        this.hudTimer = 0;
        this.pushHudSnapshot();
      }
    }

    this.renderer.render(this.scene, this.camera);
    this.scheduleNext();
  }

  private updateCamera(dt: number): void {
    const damp = 1 - Math.exp(-7.5 * dt);

    // 1. Missile guidance chase camera
    if (this.sim.guidedMissileId) {
      const m = this.sim.projectiles.find((p) => p.alive && p.id === this.sim.guidedMissileId);
      if (m) {
        const backX = Math.sin(m.yaw) * -36;
        const backZ = Math.cos(m.yaw) * -36;
        _desiredCamPos.set(m.x + backX, m.y + 11, m.z + backZ);
        _desiredLook.set(m.x + Math.sin(m.yaw) * 85, m.y + Math.sin(m.pitch) * 35, m.z + Math.cos(m.yaw) * 85);
        this.camera.position.lerp(_desiredCamPos, Math.min(1, dt * 10));
        _curLook.lerp(_desiredLook, Math.min(1, dt * 12));
        this.camera.lookAt(_curLook);
        this.camera.fov += (64 - this.camera.fov) * damp;
        this.camera.updateProjectionMatrix();
        this.applyShake(dt, 0.35);
        return;
      }
    }

    // 2. Direct pilot / drive camera
    if (this.sim.pilotUnitId) {
      const u = this.sim.units.find((x) => x.alive && x.id === this.sim.pilotUnitId);
      if (u) {
        const isAir = UNIT_SPECS[u.kind].category === 'air';
        const dist = this.pilotGunnerZoom ? (isAir ? 24 : 11) : isAir ? 48 : 30;
        const height = this.pilotGunnerZoom ? (isAir ? 7 : 5.5) : isAir ? 13 : 11.8;
        const camYaw = isAir ? u.heading : this.pilotAimYaw;
        _desiredCamPos.set(u.x - Math.sin(camYaw) * dist, u.y + height, u.z - Math.cos(camYaw) * dist);
        const minGround = Math.max(WATER_LEVEL, terrainHeightAt(_desiredCamPos.x, _desiredCamPos.z)) + 4.5;
        if (_desiredCamPos.y < minGround) _desiredCamPos.y = minGround;

        _desiredLook.set(u.x + Math.sin(camYaw) * 95, u.y + (isAir ? 2 : 2.2), u.z + Math.cos(camYaw) * 95);
        this.camera.position.lerp(_desiredCamPos, Math.min(1, dt * 11));
        _curLook.lerp(_desiredLook, Math.min(1, dt * 14));
        this.camera.lookAt(_curLook);

        const targetFov = this.pilotGunnerZoom ? 34 : isAir && u.throttle > 1.1 ? 66 : 54;
        this.camera.fov += (targetFov - this.camera.fov) * damp;
        this.camera.updateProjectionMatrix();
        this.applyShake(dt, 0.65);
        return;
      }
    }

    // 3. Strategic RTS camera (keyboard + touch thumbstick pan)
    const panSpd = this.rtsDist * 1.15;
    let moveFwd = -this.touchState.moveY;
    let moveRight = this.touchState.moveX;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveFwd = 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveFwd = -1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveRight = 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveRight = -1;
    if (this.keys.has('KeyQ')) this.rtsYaw += 1.5 * dt;

    if (moveFwd !== 0 || moveRight !== 0) {
      const fwdX = -Math.sin(this.rtsYaw);
      const fwdZ = -Math.cos(this.rtsYaw);
      const rightX = Math.cos(this.rtsYaw);
      const rightZ = -Math.sin(this.rtsYaw);
      this.rtsFocus.x = THREE.MathUtils.clamp(
        this.rtsFocus.x + (fwdX * moveFwd + rightX * moveRight) * panSpd * dt,
        -MAP_HALF_SIZE,
        MAP_HALF_SIZE,
      );
      this.rtsFocus.z = THREE.MathUtils.clamp(
        this.rtsFocus.z + (fwdZ * moveFwd + rightZ * moveRight) * panSpd * dt,
        -MAP_HALF_SIZE,
        MAP_HALF_SIZE,
      );
    }
    this.rtsFocus.y = Math.max(WATER_LEVEL, terrainHeightAt(this.rtsFocus.x, this.rtsFocus.z));

    const horiz = Math.cos(this.rtsPitch) * this.rtsDist;
    const vert = Math.sin(this.rtsPitch) * this.rtsDist;
    _desiredCamPos.set(
      this.rtsFocus.x + Math.sin(this.rtsYaw) * horiz,
      this.rtsFocus.y + vert,
      this.rtsFocus.z + Math.cos(this.rtsYaw) * horiz,
    );
    this.camera.position.lerp(_desiredCamPos, damp);
    _curLook.lerp(this.rtsFocus, damp);
    this.camera.lookAt(_curLook);
    this.camera.fov += (52 - this.camera.fov) * damp;
    this.camera.updateProjectionMatrix();
    this.applyShake(dt, 1.0);
  }

  private applyShake(dt: number, scale = 1): void {
    if (this.trauma <= 0.001) {
      this.trauma = 0;
      return;
    }
    const mag = this.trauma * this.trauma * 7.5 * scale;
    this.camera.position.x += (Math.random() - 0.5) * mag;
    this.camera.position.y += (Math.random() - 0.5) * mag * 0.7;
    this.trauma = Math.max(0, this.trauma - Math.max(0.001, dt) * 1.45);
  }

  private updatePlacementPreview(): void {
    if (!this.pendingBuilding && !this.pendingStrike) {
      this.ghostMesh.visible = false;
      this.strikeRing.visible = false;
      return;
    }
    const pt = this.getGroundPoint(this.mouseX, this.mouseY);
    if (!pt) {
      this.ghostMesh.visible = false;
      this.strikeRing.visible = false;
      return;
    }
    if (this.pendingBuilding) {
      const spec = BUILDING_SPECS[this.pendingBuilding];
      this.ghostMesh.visible = true;
      this.strikeRing.visible = false;
      this.ghostMesh.position.set(pt.x, pt.y + 7, pt.z);
      this.ghostMesh.scale.set(spec.radiusM / 28, 1, spec.radiusM / 28);
      const valid = isBuildableAt(pt.x, pt.z);
      (this.ghostMesh.material as THREE.MeshBasicMaterial).color.setHex(valid ? 0x38bdf8 : 0xef4444);
    } else if (this.pendingStrike) {
      const spec = STRIKE_SPECS[this.pendingStrike];
      this.ghostMesh.visible = false;
      this.strikeRing.visible = true;
      this.strikeRing.position.set(pt.x, pt.y + 2.5, pt.z);
      this.strikeRing.scale.setScalar(spec.splashM);
    }
  }

  private syncWorldMeshes(dt: number): void {
    this.trailTimer += dt;
    const spawnTrails = this.trailTimer >= 0.075;
    if (spawnTrails) this.trailTimer = 0;

    // 1. Units
    const activeUnitIds = new Set<string>();
    for (const u of this.sim.units) {
      if (!u.alive && u.koTimer <= 0) continue;
      activeUnitIds.add(u.id);
      let vis = this.unitVisuals.get(u.id);
      if (!vis) {
        vis = createUnitVisual(u.kind, u.nation);
        this.scene.add(vis.root);
        this.unitVisuals.set(u.id, vis);
      }

      vis.root.position.set(u.x, u.y, u.z);
      vis.body.rotation.order = 'YXZ';
      if (!u.alive) {
        // Dramatic KO topple & sink transition
        vis.body.rotation.set(u.koTimer * 0.9, u.heading, 0.55);
        vis.root.position.y -= (0.7 - u.koTimer) * 4.5;
      } else {
        vis.body.rotation.set(u.pitch, u.heading, u.roll);
      }
      if (vis.turret) vis.turret.rotation.y = u.turretYaw;
      if (vis.barrel) vis.barrel.position.z = u.kind === 'mbt' || u.kind === 'arty' ? 2.4 - u.recoil * 1.15 : 2.8 - u.recoil * 0.5;
      if (vis.rotor) vis.rotor.rotation.y = u.rotorPhase;
      if (vis.tailRotor) vis.tailRotor.rotation.x = u.rotorPhase * 1.6;

      // Engine afterburner scaling
      if (vis.afterburners.length > 0) {
        const s = 0.55 + Math.max(0, u.throttle) * 0.85 + (u.abilityActiveTimer > 0 ? 0.65 : 0) + Math.random() * 0.12;
        for (const ab of vis.afterburners) {
          ab.scale.set(0.9, 0.9, s);
        }
      }

      // Hit flash emissive pulse
      const em = u.hitFlash * 0.75;
      for (const m of vis.bodyMaterials) {
        m.emissive.setRGB(em, em * 0.6, em * 0.3);
      }

      vis.selectRing.visible = u.selected && u.alive && this.sim.pilotUnitId !== u.id;
      const hpRatio = Math.max(0.01, u.hp / u.maxHp);
      vis.hpBarBg.visible = u.alive && (u.selected || hpRatio < 0.98) && this.sim.pilotUnitId !== u.id;
      vis.hpBarFill.visible = vis.hpBarBg.visible;
      if (vis.hpBarBg.visible) {
        vis.hpBarBg.quaternion.copy(this.camera.quaternion);
        vis.hpBarFill.quaternion.copy(this.camera.quaternion);
        vis.hpBarFill.scale.x = (UNIT_SPECS[u.kind].category === 'air' ? 12.5 : 8.6) * hpRatio;
        const fillMat = vis.hpBarFill.material as THREE.MeshBasicMaterial;
        fillMat.color.copy(_targetHpColor.setHex(hpRatio > 0.55 ? 0x4ade80 : hpRatio > 0.25 ? 0xfbbf24 : 0xef4444));
      }

      // Exhaust contrails & driving dust plumes
      if (spawnTrails && u.alive) {
        if (u.kind === 'fighter' || u.kind === 'bomber') {
          this.effects.spawnContrail(
            u.x - Math.sin(u.heading) * 11,
            u.y,
            u.z - Math.cos(u.heading) * 11,
            u.abilityActiveTimer > 0 ? 1.45 : 0.95,
            u.abilityActiveTimer > 0,
          );
        } else if (Math.abs(u.speed) > 9 && UNIT_SPECS[u.kind].category === 'ground') {
          this.effects.spawnDust(u.x - Math.sin(u.heading) * 5.5, u.y, u.z - Math.cos(u.heading) * 5.5, 0.9);
        }
      }
    }
    for (const [id, vis] of this.unitVisuals) {
      if (!activeUnitIds.has(id)) {
        this.scene.remove(vis.root);
        this.unitVisuals.delete(id);
      }
    }

    // 2. Buildings
    const activeBldIds = new Set<string>();
    for (const b of this.sim.buildings) {
      if (!b.alive) continue;
      activeBldIds.add(b.id);
      let vis = this.buildingVisuals.get(b.id);
      if (!vis) {
        vis = createBuildingVisual(b.kind, b.nation);
        this.scene.add(vis.root);
        this.buildingVisuals.set(b.id, vis);
      }
      vis.root.position.set(b.x, b.y, b.z);
      vis.root.rotation.y = b.heading;
      if (vis.turret) vis.turret.rotation.y = b.turretYaw;
      if (vis.radarDish) vis.radarDish.rotation.y += dt * 1.4;
      const em = b.hitFlash * 0.65;
      for (const m of vis.bodyMaterials) {
        m.emissive.setRGB(em, em * 0.55, em * 0.25);
      }
      const hpRatio = Math.max(0.01, b.hp / b.maxHp);
      vis.hpBarBg.visible = hpRatio < 0.99 || b.kind === 'hq';
      vis.hpBarFill.visible = vis.hpBarBg.visible;
      if (vis.hpBarBg.visible) {
        vis.hpBarBg.quaternion.copy(this.camera.quaternion);
        vis.hpBarFill.quaternion.copy(this.camera.quaternion);
        vis.hpBarFill.scale.x = (b.kind === 'hq' ? 36 : 21) * hpRatio;
        const fillMat = vis.hpBarFill.material as THREE.MeshBasicMaterial;
        fillMat.color.copy(_targetHpColor.setHex(hpRatio > 0.55 ? 0x4ade80 : hpRatio > 0.25 ? 0xfbbf24 : 0xef4444));
      }
    }
    for (const [id, vis] of this.buildingVisuals) {
      if (!activeBldIds.has(id)) {
        this.scene.remove(vis.root);
        this.buildingVisuals.delete(id);
      }
    }

    // 3. Projectiles & Missiles with continuous smoke contrails
    const activePrjIds = new Set<string>();
    for (const p of this.sim.projectiles) {
      if (!p.alive) continue;
      activePrjIds.add(p.id);
      let mesh = this.projectileVisuals.get(p.id);
      if (!mesh) {
        mesh = createProjectileVisual(p.kind, p.nation);
        this.scene.add(mesh);
        this.projectileVisuals.set(p.id, mesh);
      }
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.order = 'YXZ';
      mesh.rotation.set(-p.pitch, p.yaw, 0);

      if (spawnTrails && (p.kind === 'cruise_missile' || p.kind === 'ballistic_missile' || p.kind === 'sam_missile' || p.kind === 'atgm' || p.kind === 'rocket')) {
        const scale = p.kind === 'ballistic_missile' ? 2.1 : p.kind === 'cruise_missile' ? 1.4 : 0.7;
        this.effects.spawnContrail(p.x, p.y, p.z, scale, true);
        this.effects.spawnContrail(p.x, p.y, p.z, scale * 1.15, false);
      }
    }
    for (const [id, mesh] of this.projectileVisuals) {
      if (!activePrjIds.has(id)) {
        this.scene.remove(mesh);
        this.projectileVisuals.delete(id);
      }
    }
  }

  private clearVisualPools(): void {
    for (const v of this.unitVisuals.values()) this.scene.remove(v.root);
    this.unitVisuals.clear();
    for (const v of this.buildingVisuals.values()) this.scene.remove(v.root);
    this.buildingVisuals.clear();
    for (const m of this.projectileVisuals.values()) this.scene.remove(m);
    this.projectileVisuals.clear();
  }

  private pushHudSnapshot(): void {
    this.callbacks.onHudUpdate(this.sim.getHudSnapshot(this.alerts.slice(0, 4)));
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.disconnectMultiplayer();
    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    document.removeEventListener('visibilitychange', this.boundVisibility);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointermove', this.boundPointerMove);
    window.removeEventListener('pointerup', this.boundPointerUp);
    canvas.removeEventListener('wheel', this.boundWheel);
    canvas.removeEventListener('contextmenu', this.boundContext);
    canvas.removeEventListener('touchmove', this.boundTouchMove);
    canvas.removeEventListener('touchend', this.boundTouchEnd);
    this.renderer.dispose();
    if (canvas.parentElement === this.container) {
      this.container.removeChild(canvas);
    }
  }
}
