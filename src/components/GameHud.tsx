import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Gamepad2,
  Handshake,
  Home,
  Map as MapIcon,
  Navigation,
  Pause,
  Play,
  Rocket,
  RotateCcw,
  Shield,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { BUILDABLE_LIST, STRIKE_LIST, UNIT_LIST } from '../game/catalog';
import type { RoomInfo, SelectionBox } from '../game/engine';
import type { BuildingKind, HudSnapshot, NationId, StrikeKind, UnitKind } from '../game/types';
import { Minimap } from './Minimap';

interface GameHudProps {
  hud: HudSnapshot;
  mode: 'playing' | 'paused' | 'gameover';
  muted: boolean;
  touchEnabled: boolean;
  pendingBuilding: BuildingKind | null;
  pendingStrike: StrikeKind | null;
  selectionBox: SelectionBox | null;
  isMultiplayer: boolean;
  roomInfo: RoomInfo;
  onQueueUnit: (kind: UnitKind) => void;
  onSetBuildMode: (kind: BuildingKind | null) => void;
  onSetStrikeMode: (kind: StrikeKind | null) => void;
  onDiplomacy: (target: NationId, action: 'alliance' | 'war' | 'truce' | 'aid' | 'joint_strike') => void;
  onTogglePilot: () => void;
  onFirePilotWeapon: () => void;
  onGuideMissile: () => void;
  onToggleAuto: () => void;
  onTriggerAbility: () => void;
  onSelectAll: () => void;
  onJumpMinimap: (nx: number, nz: number) => void;
  onFocusHome: () => void;
  onToggleMute: () => void;
  onToggleTouch: () => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
}

type DockTab = 'army' | 'build' | 'strikes' | 'diplomacy';

export function GameHud({
  hud,
  mode,
  muted,
  touchEnabled,
  pendingBuilding,
  pendingStrike,
  selectionBox,
  isMultiplayer,
  roomInfo,
  onQueueUnit,
  onSetBuildMode,
  onSetStrikeMode,
  onDiplomacy,
  onTogglePilot,
  onFirePilotWeapon,
  onGuideMissile,
  onToggleAuto,
  onTriggerAbility,
  onSelectAll,
  onJumpMinimap,
  onFocusHome,
  onToggleMute,
  onToggleTouch,
  onTogglePause,
  onRestart,
  onReturnTitle,
}: GameHudProps) {
  const [dockTab, setDockTab] = useState<DockTab>('army');
  const [dockOpen, setDockOpen] = useState(true);
  const [mobileMapOpen, setMobileMapOpen] = useState(false);

  const isPiloting = Boolean(hud.pilotUnitId);
  const isGuidingMissile = Boolean(hud.guidedMissileId);
  const mins = Math.floor(hud.time / 60);
  const secs = Math.floor(hud.time % 60).toString().padStart(2, '0');

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between">
      {/* Visible Box-Selection Rectangle */}
      {selectionBox && mode === 'playing' && (
        <div
          className="fixed border border-sky-400/90 bg-sky-400/15 pointer-events-none z-20"
          style={{
            left: Math.min(selectionBox.x1, selectionBox.x2),
            top: Math.min(selectionBox.y1, selectionBox.y2),
            width: Math.abs(selectionBox.x2 - selectionBox.x1),
            height: Math.abs(selectionBox.y2 - selectionBox.y1),
          }}
        />
      )}
      {/* Top Perimeter Group: Resource Bar + Utilities + Alerts */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2 p-2.5 md:p-3.5 pb-0">
          <div className="hud-surface rounded-md px-3 py-1.5 md:px-4 md:py-2 pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-1">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">Credits</span>
              <span className="text-lg md:text-xl font-bold text-amber-300 tabular-nums leading-none" style={{ fontFamily: 'Chakra Petch, sans-serif' }}>
                {hud.credits}
              </span>
              <span className="text-[10px] text-emerald-400 tabular-nums">+{hud.creditRate}</span>
            </div>
            <span className="text-slate-600 hidden sm:inline" aria-hidden="true">|</span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">Fuel</span>
              <span className="text-lg md:text-xl font-bold text-sky-300 tabular-nums leading-none" style={{ fontFamily: 'Chakra Petch, sans-serif' }}>
                {hud.fuel}
              </span>
              <span className="text-[10px] text-sky-400 tabular-nums">+{hud.fuelRate}</span>
            </div>
            <span className="text-slate-600 hidden sm:inline" aria-hidden="true">|</span>
            <div className="hidden sm:flex items-baseline gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">Score</span>
              <span className="text-lg font-bold text-slate-100 tabular-nums leading-none" style={{ fontFamily: 'Chakra Petch, sans-serif' }}>
                {hud.score}
              </span>
            </div>
            <span className="text-slate-600 hidden md:inline" aria-hidden="true">|</span>
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-300 tabular-nums">
              <span>{mins}:{secs}</span>
              <span aria-hidden="true">·</span>
              <span>{hud.unitCount} units</span>
              <span aria-hidden="true">·</span>
              <span>{hud.kills} kills</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 pointer-events-auto shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onSelectAll();
              }}
              className="hud-surface h-9 px-2.5 rounded-md text-xs font-medium text-slate-200 hover:text-white hover:bg-slate-800/90 hidden sm:flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="Select all combat units"
            >
              <Users className="w-3.5 h-3.5" />
              All
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onFocusHome();
              }}
              className="hud-surface w-9 h-9 rounded-md flex items-center justify-center text-slate-200 hover:text-white hover:bg-slate-800/90 cursor-pointer"
              aria-label="Center on Home HQ"
            >
              <Home className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                setMobileMapOpen((v) => !v);
              }}
              className={`hud-surface w-9 h-9 rounded-md flex sm:hidden items-center justify-center cursor-pointer ${
                mobileMapOpen ? 'text-sky-300 border-sky-400/60' : 'text-slate-200 hover:text-white'
              }`}
              aria-label="Toggle Minimap"
            >
              <MapIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleTouch();
              }}
              className={`hud-surface w-9 h-9 rounded-md flex items-center justify-center cursor-pointer ${
                touchEnabled ? 'text-blue-300 border-blue-400/60' : 'text-slate-200 hover:text-white'
              }`}
              aria-label="Toggle Touch Controls"
            >
              <Gamepad2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              className="hud-surface w-9 h-9 rounded-md flex items-center justify-center text-slate-200 hover:text-white hover:bg-slate-800/90 cursor-pointer"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onTogglePause();
              }}
              className="hud-surface w-9 h-9 rounded-md flex items-center justify-center text-slate-200 hover:text-white hover:bg-slate-800/90 cursor-pointer"
              aria-label="Pause Game"
            >
              <Pause className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Placement / Strike Targeting Prompt */}
        {(pendingBuilding || pendingStrike) && mode === 'playing' && (
          <div className="mx-auto hud-surface-strong rounded-md px-4 py-1.5 text-xs md:text-sm text-amber-200 font-medium flex items-center gap-3 pointer-events-auto">
            <span>
              {pendingBuilding
                ? `Click ground near base to build ${pendingBuilding.replace('_', ' ')}`
                : `Click enemy territory to launch ${pendingStrike} strike`}
            </span>
            <button
              type="button"
              onClick={() => {
                onSetBuildMode(null);
                onSetStrikeMode(null);
              }}
              className="text-slate-300 hover:text-white underline text-xs cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Alerts Stack directly below top bar (zero overlap on mobile) */}
        {!pendingBuilding && !pendingStrike && hud.alerts.length > 0 && mode === 'playing' && (
          <div className="px-2.5 md:px-3.5 space-y-1 max-w-[300px] pointer-events-none">
            {hud.alerts.slice(0, 2).map((a) => (
              <div
                key={a.id}
                className="text-[11px] font-medium px-2.5 py-1 rounded hud-surface truncate"
                style={{ color: a.tone === 'danger' ? '#fca5a5' : a.tone === 'warn' ? '#fcd34d' : '#cbd5e1' }}
              >
                {a.text}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Direct Control Center Crosshair & Telemetry */}
      {(isPiloting || isGuidingMissile) && mode === 'playing' && (
        <>
          <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none z-10">
            <svg width="46" height="46" viewBox="0 0 46 46" className="opacity-85">
              <circle cx="23" cy="23" r="14" fill="none" stroke={isGuidingMissile ? '#fb7185' : '#38bdf8'} strokeWidth="1.5" strokeDasharray="6 4" />
              <circle cx="23" cy="23" r="2" fill={isGuidingMissile ? '#fb7185' : '#38bdf8'} />
              <line x1="23" y1="3" x2="23" y2="11" stroke={isGuidingMissile ? '#fb7185' : '#38bdf8'} strokeWidth="1.5" />
              <line x1="23" y1="35" x2="23" y2="43" stroke={isGuidingMissile ? '#fb7185' : '#38bdf8'} strokeWidth="1.5" />
              <line x1="3" y1="23" x2="11" y2="23" stroke={isGuidingMissile ? '#fb7185' : '#38bdf8'} strokeWidth="1.5" />
              <line x1="35" y1="23" x2="43" y2="23" stroke={isGuidingMissile ? '#fb7185' : '#38bdf8'} strokeWidth="1.5" />
            </svg>
          </div>

          <div className="fixed top-16 left-1/2 -translate-x-1/2 hud-surface-strong rounded-md px-4 py-2 flex items-center gap-4 text-xs pointer-events-auto">
            {isGuidingMissile && hud.guidedMissileInfo ? (
              <>
                <span className="font-semibold text-rose-300">Missile Guidance</span>
                <span className="tabular-nums text-slate-200">{hud.guidedMissileInfo.speedKmh} km/h</span>
                <span className="tabular-nums text-slate-200">ALT {hud.guidedMissileInfo.altM}m</span>
                <span className="tabular-nums text-slate-200">DIST {hud.guidedMissileInfo.distM}m</span>
                <button
                  type="button"
                  onClick={onGuideMissile}
                  className="px-2.5 py-1 rounded bg-slate-700 hover:bg-slate-600 text-white cursor-pointer"
                >
                  Release
                </button>
              </>
            ) : (
              hud.selectedPrimary && (
                <>
                  <span className="font-semibold text-sky-300">{hud.selectedPrimary.name}</span>
                  <span className="tabular-nums text-slate-100">{hud.selectedPrimary.speedKmh} km/h</span>
                  {hud.selectedPrimary.category === 'air' && (
                    <span className="tabular-nums text-slate-100">ALT {hud.selectedPrimary.altM}m</span>
                  )}
                  <span className="tabular-nums text-slate-300">HDG {hud.selectedPrimary.headingDeg}°</span>
                  <span className="tabular-nums text-emerald-300">HP {hud.selectedPrimary.hp}/{hud.selectedPrimary.maxHp}</span>
                  {hud.selectedPrimary.pilotWeaponName && (
                    <button
                      type="button"
                      onClick={onFirePilotWeapon}
                      className="px-2.5 py-1 rounded bg-rose-700 hover:bg-rose-600 text-white font-semibold cursor-pointer whitespace-nowrap"
                    >
                      {hud.selectedPrimary.pilotWeaponName} [V]
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onTogglePilot}
                    className="px-2.5 py-1 rounded bg-slate-700 hover:bg-slate-600 text-white cursor-pointer"
                  >
                    Exit [F]
                  </button>
                </>
              )
            )}
          </div>
        </>
      )}

      {/* Compact mobile minimap popover */}
      {mobileMapOpen && mode === 'playing' && (
        <div className="fixed top-16 left-2.5 z-20 sm:hidden">
          <Minimap
            hud={hud}
            onJump={(nx, nz) => {
              onJumpMinimap(nx, nz);
              setMobileMapOpen(false);
            }}
          />
        </div>
      )}

      {/* Bottom Area: Minimap (Bottom-Left) + Unified Collapsible Command Dock (Bottom-Center) */}
      <div className="mt-auto flex items-end justify-between gap-2 p-2 md:p-3.5 min-w-0 w-full">
        <div className="hidden sm:block shrink-0">
          <Minimap hud={hud} onJump={onJumpMinimap} />
        </div>

        <div className="flex-1 min-w-0 max-w-[920px] mx-auto flex flex-col items-center">
          {/* Selected Unit Mini Action Strip + Collapse Toggle */}
          <div className="w-full flex items-center justify-center gap-1.5 mb-1 pointer-events-auto flex-wrap">
            {hud.selectedPrimary && !isPiloting && (
              <div className="hud-surface rounded-md px-2.5 py-1 flex items-center gap-2 text-xs max-w-full overflow-x-auto scrollbar-thin">
                <span className="font-semibold text-slate-100 whitespace-nowrap shrink-0">
                  {hud.selectedPrimary.name.split(' ')[0]} {hud.selectedPrimary.kind.toUpperCase()}
                </span>
                <span className="text-slate-400 tabular-nums hidden md:inline whitespace-nowrap shrink-0">
                  {hud.selectedPrimary.hp}/{hud.selectedPrimary.maxHp} HP · {hud.selectedPrimary.rangeM}m
                </span>
                <button
                  type="button"
                  onClick={onToggleAuto}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                    hud.selectedPrimary.autoMode
                      ? 'bg-emerald-700/80 text-emerald-100'
                      : 'bg-amber-700/80 text-amber-100'
                  }`}
                >
                  {hud.selectedPrimary.autoMode ? 'Auto' : 'Manual'}
                </button>
                <button
                  type="button"
                  onClick={onTriggerAbility}
                  disabled={hud.selectedPrimary.abilityCd > 0}
                  className="px-2 py-0.5 rounded bg-sky-700/80 hover:bg-sky-600 disabled:opacity-45 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Zap className="w-3 h-3" />
                  {hud.selectedPrimary.abilityCd > 0
                    ? `${hud.selectedPrimary.abilityCd.toFixed(1)}s`
                    : hud.selectedPrimary.abilityName}
                </button>
                <button
                  type="button"
                  onClick={onTogglePilot}
                  className="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Navigation className="w-3 h-3" />
                  Pilot [F]
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setDockOpen((v) => !v)}
              className="hud-surface rounded-md px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
              {dockOpen ? 'Hide Dock' : 'Command Dock'}
            </button>
          </div>

          {/* Collapsible Command Dock */}
          {dockOpen && (
            <div className="w-full hud-surface-strong rounded-lg p-2 pointer-events-auto">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1">
                  {([
                    { id: 'army', label: 'Army', icon: Shield },
                    { id: 'build', label: 'Build', icon: Crosshair },
                    { id: 'strikes', label: 'Strikes', icon: Rocket },
                    { id: 'diplomacy', label: 'Alliances', icon: Handshake },
                  ] as const).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setDockTab(t.id)}
                        className={`px-3 py-1 rounded text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          dockTab === t.id
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                {hud.selectedBuilding && hud.selectedBuilding.queue.length > 0 && (
                  <div className="text-[11px] text-amber-300 tabular-nums hidden md:block">
                    Queue: {hud.selectedBuilding.queue.length} ({hud.selectedBuilding.queue[0].remaining.toFixed(1)}s)
                  </div>
                )}
              </div>

              {dockTab === 'army' && (
                <div className="flex gap-1.5 overflow-x-auto scrollbar-thin pb-0.5">
                  {UNIT_LIST.map((spec) => {
                    const canAfford = hud.credits >= spec.costCredits && hud.fuel >= spec.costFuel;
                    return (
                      <button
                        key={spec.kind}
                        type="button"
                        disabled={!canAfford}
                        onClick={() => onQueueUnit(spec.kind)}
                        className="min-w-[104px] flex-1 text-left rounded-md px-2 py-1.5 bg-slate-900/90 border border-slate-700/70 hover:border-blue-400/70 disabled:opacity-45 transition-colors cursor-pointer shrink-0"
                      >
                        <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-100">
                          <span className="truncate">{spec.kind.toUpperCase()}</span>
                          <span className="text-[10px] text-slate-400">{spec.category === 'air' ? 'AIR' : 'GND'}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate mt-0.5">{spec.abilityName}</div>
                        <div className="text-[10px] tabular-nums mt-0.5 flex gap-1.5">
                          <span className="text-amber-300">{spec.costCredits}c</span>
                          <span className="text-sky-300">{spec.costFuel}f</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {dockTab === 'build' && (
                <div className="flex gap-1.5 overflow-x-auto scrollbar-thin pb-0.5">
                  {BUILDABLE_LIST.map((spec) => {
                    const canAfford = hud.credits >= spec.costCredits && hud.fuel >= spec.costFuel;
                    const active = pendingBuilding === spec.kind;
                    return (
                      <button
                        key={spec.kind}
                        type="button"
                        disabled={!canAfford}
                        onClick={() => onSetBuildMode(spec.kind)}
                        className={`min-w-[144px] text-left rounded-md px-2.5 py-1.5 border transition-colors cursor-pointer shrink-0 disabled:opacity-45 ${
                          active
                            ? 'bg-sky-900/80 border-sky-400 text-white'
                            : 'bg-slate-900/90 border-slate-700/70 hover:border-sky-400/70'
                        }`}
                      >
                        <div className="text-[11px] font-semibold text-slate-100 truncate">{spec.name}</div>
                        <div className="text-[10px] text-slate-400 truncate">{spec.role}</div>
                        <div className="text-[10px] tabular-nums mt-0.5 flex gap-2">
                          <span className="text-amber-300">{spec.costCredits}c</span>
                          {spec.costFuel > 0 && <span className="text-sky-300">{spec.costFuel}f</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {dockTab === 'strikes' && (
                <div className="flex gap-2 overflow-x-auto scrollbar-thin pb-0.5 items-stretch">
                  {STRIKE_LIST.map((spec) => {
                    const cd = hud.strikeCooldowns[spec.kind];
                    const needsSilo = (spec.kind === 'cruise' || spec.kind === 'ballistic') && !hud.hasSilo;
                    const canFire = cd <= 0 && !needsSilo && hud.credits >= spec.costCredits && hud.fuel >= spec.costFuel;
                    const active = pendingStrike === spec.kind;
                    return (
                      <button
                        key={spec.kind}
                        type="button"
                        disabled={!canFire}
                        onClick={() => onSetStrikeMode(spec.kind)}
                        className={`min-w-[172px] text-left rounded-md px-3 py-1.5 border transition-colors cursor-pointer shrink-0 disabled:opacity-45 ${
                          active
                            ? 'bg-red-900/80 border-red-400'
                            : 'bg-slate-900/90 border-slate-700/70 hover:border-red-400/70'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-100">
                          <span>{spec.name}</span>
                          <span className="text-rose-300 tabular-nums">
                            {needsSilo ? 'No Silo' : cd > 0 ? `${Math.ceil(cd)}s` : `${spec.damage} dmg`}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">{spec.role}</div>
                        <div className="text-[10px] tabular-nums mt-0.5 flex gap-2">
                          <span className="text-amber-300">{spec.costCredits}c</span>
                          <span className="text-sky-300">{spec.costFuel}f</span>
                          <span className="text-slate-400">{spec.splashM}m blast</span>
                        </div>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={onGuideMissile}
                    disabled={hud.activeMissileCount === 0 && !isGuidingMissile}
                    className="min-w-[132px] rounded-md px-3 py-1.5 border border-rose-500/60 bg-rose-950/60 hover:bg-rose-900/70 text-rose-100 text-xs font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {isGuidingMissile ? 'Release Cam' : `Guide Missile (${hud.activeMissileCount})`}
                  </button>
                </div>
              )}

              {dockTab === 'diplomacy' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {hud.nations
                    .filter((n) => n.id !== hud.playerNation)
                    .map((n) => (
                      <div
                        key={n.id}
                        className="rounded-md bg-slate-900/90 border border-slate-700/70 p-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-100 truncate">
                            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: n.color }} />
                            <span className="truncate">{n.shortName}</span>
                          </div>
                          <span className="text-[10px] uppercase text-slate-300 font-semibold">
                            {n.defeated ? 'Defeated' : n.status}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 tabular-nums mt-0.5 flex gap-2">
                          <span>Rel {n.relation}</span>
                          <span>·</span>
                          <span>{n.units} units</span>
                          <span>·</span>
                          <span>HQ {n.hqHpPct}%</span>
                        </div>
                        {!n.defeated && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            <button
                              type="button"
                              onClick={() => onDiplomacy(n.id, 'aid')}
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 text-[10px] font-medium cursor-pointer"
                            >
                              Aid 250c
                            </button>
                            {n.status !== 'allied' ? (
                              <button
                                type="button"
                                onClick={() => onDiplomacy(n.id, 'alliance')}
                                className="px-2 py-0.5 rounded bg-emerald-800/80 hover:bg-emerald-700 text-emerald-100 text-[10px] font-medium cursor-pointer"
                              >
                                Ally
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onDiplomacy(n.id, 'joint_strike')}
                                className="px-2 py-0.5 rounded bg-blue-700 hover:bg-blue-600 text-white text-[10px] font-medium cursor-pointer"
                              >
                                Joint Strike
                              </button>
                            )}
                            {n.status === 'war' ? (
                              <button
                                type="button"
                                onClick={() => onDiplomacy(n.id, 'truce')}
                                className="px-2 py-0.5 rounded bg-sky-800/80 hover:bg-sky-700 text-sky-100 text-[10px] font-medium cursor-pointer"
                              >
                                Truce
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onDiplomacy(n.id, 'war')}
                                className="px-2 py-0.5 rounded bg-red-800/80 hover:bg-red-700 text-red-100 text-[10px] font-medium cursor-pointer"
                              >
                                War
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Spacer to keep dock centered on desktop */}
        <div className="hidden lg:block w-[152px] shrink-0" aria-hidden="true" />
      </div>

      {/* Pause Modal */}
      {mode === 'paused' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/55 pointer-events-auto p-4">
          <div className="hud-surface-strong rounded-lg p-6 w-full max-w-sm text-center">
            <h2 className="text-2xl font-bold text-white tracking-wide" style={{ fontFamily: 'Chakra Petch, sans-serif' }}>
              Paused
            </h2>
            <div className="mt-3 flex justify-center gap-4 text-xs text-slate-300 tabular-nums">
              <span>Time {mins}:{secs}</span>
              <span>·</span>
              <span>Score {hud.score}</span>
              <span>·</span>
              <span>Kills {hud.kills}</span>
            </div>
            {isMultiplayer && roomInfo.connected && (
              <p className="mt-3 text-xs text-amber-300 bg-amber-950/50 border border-amber-500/40 rounded px-3 py-2">
                Local menu only — the live multiplayer match continues running on the server.
              </p>
            )}
            {roomInfo.error && (
              <p className="mt-3 text-xs text-red-300 bg-red-950/60 border border-red-500/50 rounded px-3 py-2">
                {roomInfo.error}
              </p>
            )}
            <div className="mt-5 flex flex-col gap-2">
              {(!isMultiplayer || roomInfo.connected) && (
                <button
                  type="button"
                  onClick={onTogglePause}
                  className="w-full py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Resume
                </button>
              )}
              <button
                type="button"
                onClick={onRestart}
                className="w-full py-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                {isMultiplayer ? 'Start Offline Skirmish' : 'Restart Skirmish'}
              </button>
              <button
                type="button"
                onClick={onReturnTitle}
                className="w-full py-2 rounded-md text-slate-300 hover:text-white text-sm cursor-pointer"
              >
                Return to Title
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Victory / Defeat Modal */}
      {mode === 'gameover' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/65 pointer-events-auto p-4">
          <div className="hud-surface-strong rounded-lg p-7 w-full max-w-md text-center">
            <h2
              className={`text-3xl font-bold tracking-wider ${hud.phase === 'victory' ? 'text-emerald-400' : 'text-rose-400'}`}
              style={{ fontFamily: 'Chakra Petch, sans-serif' }}
            >
              {hud.phase === 'victory' ? 'Victory' : 'Defeat'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-300">
              {hud.phase === 'victory'
                ? 'Enemy command headquarters neutralized across the Iron Horizon theater.'
                : 'Your Command HQ has fallen. Regroup and counter-attack.'}
            </p>
            <div className="mt-5 grid grid-cols-3 gap-2">
              <div className="rounded bg-slate-900/90 p-2.5 border border-slate-700/70">
                <div className="text-[10px] uppercase text-slate-400">Time</div>
                <div className="text-lg font-bold text-white tabular-nums">{mins}:{secs}</div>
              </div>
              <div className="rounded bg-slate-900/90 p-2.5 border border-slate-700/70">
                <div className="text-[10px] uppercase text-slate-400">Kills</div>
                <div className="text-lg font-bold text-amber-300 tabular-nums">{hud.kills}</div>
              </div>
              <div className="rounded bg-slate-900/90 p-2.5 border border-slate-700/70">
                <div className="text-[10px] uppercase text-slate-400">Score</div>
                <div className="text-lg font-bold text-sky-300 tabular-nums">{hud.score}</div>
              </div>
            </div>
            <div className="mt-6 flex gap-2.5">
              <button
                type="button"
                data-start="true"
                onClick={onRestart}
                className="flex-1 py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer"
              >
                Play Again
              </button>
              <button
                type="button"
                onClick={onReturnTitle}
                className="py-2.5 px-4 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer"
              >
                Title
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
