import { useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { TitleOverlay } from './components/TitleOverlay';
import { TouchControls } from './components/TouchControls';
import { IronHorizonEngine, type EngineMode, type RoomInfo, type SelectionBox } from './game/engine';
import type { BuildingKind, HudSnapshot, StrikeKind } from './game/types';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<IronHorizonEngine | null>(null);

  const [mode, setMode] = useState<EngineMode>('title');
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [muted, setMuted] = useState(false);
  const [touchEnabled, setTouchEnabled] = useState(() =>
    typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0),
  );
  const [pendingBuilding, setPendingBuilding] = useState<BuildingKind | null>(null);
  const [pendingStrike, setPendingStrike] = useState<StrikeKind | null>(null);
  const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
  const [roomInfo, setRoomInfo] = useState<RoomInfo>({
    connected: false,
    roomId: '',
    assignedNation: 'aurelia',
    players: [],
    started: false,
    error: null,
  });

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    document.body.dataset.state = 'title';
    const engine = new IronHorizonEngine(el, {
      onHudUpdate: (snap) => setHud(snap),
      onModeChange: (m) => setMode(m),
      onRoomUpdate: (info) => setRoomInfo(info),
      onBuildModeChange: (b) => setPendingBuilding(b),
      onStrikeModeChange: (s) => setPendingStrike(s),
      onMuteChange: (m) => setMuted(m),
      onSelectionBoxChange: (box) => setSelectionBox(box),
    });
    engineRef.current = engine;

    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      engine.startSkirmish();
    }

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const isAirPilot = hud?.selectedPrimary?.category === 'air';
  const canClimbPilot = Boolean(hud?.selectedPrimary?.canClimb);
  const pilotWeaponName = hud?.selectedPrimary?.pilotWeaponName ?? null;
  const isMultiplayerSession = roomInfo.roomId.length > 0 && (roomInfo.connected || Boolean(roomInfo.error));

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#16202a]">
      {/* Dedicated isolated WebGL canvas container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {mode === 'title' && (
        <TitleOverlay
          onStartSkirmish={() => engineRef.current?.startSkirmish()}
          onJoinRoom={(roomId, name) => engineRef.current?.connectMultiplayer(roomId, name)}
          onStartMultiplayer={() => engineRef.current?.startMultiplayerMatch()}
          onTabChange={(tab) => engineRef.current?.setTitleTab(tab)}
          roomInfo={roomInfo}
        />
      )}

      {mode !== 'title' && hud && (
        <>
          <GameHud
            hud={hud}
            mode={mode}
            muted={muted}
            touchEnabled={touchEnabled}
            pendingBuilding={pendingBuilding}
            pendingStrike={pendingStrike}
            selectionBox={selectionBox}
            isMultiplayer={isMultiplayerSession}
            roomInfo={roomInfo}
            onQueueUnit={(kind) => engineRef.current?.queueUnit(kind)}
            onSetBuildMode={(kind) => engineRef.current?.setBuildMode(kind)}
            onSetStrikeMode={(kind) => engineRef.current?.setStrikeMode(kind)}
            onDiplomacy={(target, action) => engineRef.current?.diplomacyAction(target, action)}
            onTogglePilot={() => engineRef.current?.togglePilotMode()}
            onFirePilotWeapon={() => engineRef.current?.firePilotWeapon()}
            onGuideMissile={() => engineRef.current?.guideLatestMissile()}
            onToggleAuto={() => engineRef.current?.toggleAutoForSelected()}
            onTriggerAbility={() => engineRef.current?.triggerSelectedAbility()}
            onSelectAll={() => engineRef.current?.selectAllCombatUnits()}
            onJumpMinimap={(nx, nz) => engineRef.current?.focusMinimap(nx, nz)}
            onFocusHome={() => engineRef.current?.focusHome()}
            onToggleMute={() => engineRef.current?.toggleMute()}
            onToggleTouch={() => setTouchEnabled((v) => !v)}
            onTogglePause={() => engineRef.current?.togglePause()}
            onRestart={() => engineRef.current?.startSkirmish()}
            onReturnTitle={() => engineRef.current?.returnToTitle()}
          />
          {mode === 'playing' && (
            <TouchControls
              visible={touchEnabled}
              isPilotMode={Boolean(hud.pilotUnitId || hud.guidedMissileId)}
              isAir={Boolean(isAirPilot)}
              canClimb={canClimbPilot}
              pilotWeaponName={hud.pilotUnitId ? pilotWeaponName : null}
              onChange={(partial) => engineRef.current?.setTouchInput(partial)}
              onAbility={() => engineRef.current?.triggerSelectedAbility()}
              onPilotWeapon={() => engineRef.current?.firePilotWeapon()}
            />
          )}
        </>
      )}
    </main>
  );
}
