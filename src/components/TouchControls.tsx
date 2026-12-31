import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Crosshair, Flame, Rocket, Zap } from 'lucide-react';
import type { TouchInputState } from '../game/engine';

interface TouchControlsProps {
  visible: boolean;
  isPilotMode: boolean;
  isAir: boolean;
  canClimb: boolean;
  pilotWeaponName: string | null;
  onChange: (partial: Partial<TouchInputState>) => void;
  onAbility: () => void;
  onPilotWeapon: () => void;
}

export function TouchControls({
  visible,
  isPilotMode,
  isAir,
  canClimb,
  pilotWeaponName,
  onChange,
  onAbility,
  onPilotWeapon,
}: TouchControlsProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const activeIdRef = useRef<number | null>(null);

  if (!visible) return null;

  const updateStick = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.42;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const d = Math.hypot(dx, dy);
    if (d > maxR) {
      dx = (dx / d) * maxR;
      dy = (dy / d) * maxR;
    }
    setKnob({ x: dx, y: dy });
    onChange({ moveX: dx / maxR, moveY: -dy / maxR });
  };

  const resetStick = () => {
    activeIdRef.current = null;
    setKnob({ x: 0, y: 0 });
    onChange({ moveX: 0, moveY: 0 });
  };

  return (
    <div className="fixed inset-x-4 bottom-28 md:bottom-24 z-20 flex items-end justify-between pointer-events-none">
      {/* Virtual thumbstick (pans RTS camera or drives/steers piloted vehicle/aircraft) */}
      <div
        ref={padRef}
        onPointerDown={(e) => {
          e.stopPropagation();
          activeIdRef.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateStick(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (activeIdRef.current === e.pointerId) {
            e.stopPropagation();
            updateStick(e.clientX, e.clientY);
          }
        }}
        onPointerUp={(e) => {
          if (activeIdRef.current === e.pointerId) {
            e.stopPropagation();
            resetStick();
          }
        }}
        onPointerCancel={resetStick}
        className="w-24 h-24 rounded-full hud-surface pointer-events-auto relative flex items-center justify-center touch-none"
        aria-label="Movement Joystick"
      >
        <div
          className="w-10 h-10 rounded-full bg-blue-500/80 border border-blue-200/70 transition-transform duration-75"
          style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
        />
      </div>

      {/* Right-hand touch action buttons */}
      {isPilotMode && (
        <div className="flex flex-col items-end gap-2 pointer-events-auto">
          {(canClimb || isAir) && (
            <div className="flex gap-2">
              {canClimb && (
                <>
                  <button
                    type="button"
                    onPointerDown={() => onChange({ climb: 1 })}
                    onPointerUp={() => onChange({ climb: 0 })}
                    onPointerLeave={() => onChange({ climb: 0 })}
                    className="w-12 h-12 rounded-full hud-surface flex items-center justify-center text-slate-100 active:bg-blue-600"
                    aria-label="Climb"
                  >
                    <ArrowUp className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onPointerDown={() => onChange({ climb: -1 })}
                    onPointerUp={() => onChange({ climb: 0 })}
                    onPointerLeave={() => onChange({ climb: 0 })}
                    className="w-12 h-12 rounded-full hud-surface flex items-center justify-center text-slate-100 active:bg-blue-600"
                    aria-label="Descend"
                  >
                    <ArrowDown className="w-5 h-5" />
                  </button>
                </>
              )}
              {isAir && (
                <button
                  type="button"
                  onPointerDown={() => onChange({ afterburner: true })}
                  onPointerUp={() => onChange({ afterburner: false })}
                  onPointerLeave={() => onChange({ afterburner: false })}
                  className="w-12 h-12 rounded-full hud-surface flex items-center justify-center text-amber-300 active:bg-amber-600"
                  aria-label="Afterburner"
                >
                  <Flame className="w-5 h-5" />
                </button>
              )}
            </div>
          )}
          <div className="flex gap-2.5 items-end">
            {pilotWeaponName && (
              <button
                type="button"
                onClick={onPilotWeapon}
                className="w-13 h-13 rounded-full hud-surface border border-rose-400/60 flex items-center justify-center text-rose-300 active:bg-rose-600"
                aria-label={pilotWeaponName}
              >
                <Rocket className="w-5 h-5" />
              </button>
            )}
            <button
              type="button"
              onClick={onAbility}
              className="w-13 h-13 rounded-full hud-surface flex items-center justify-center text-sky-300 active:bg-sky-600"
              aria-label="Use Ability"
            >
              <Zap className="w-5 h-5" />
            </button>
            <button
              type="button"
              onPointerDown={() => onChange({ fire: true })}
              onPointerUp={() => onChange({ fire: false })}
              onPointerLeave={() => onChange({ fire: false })}
              className="w-16 h-16 rounded-full bg-red-600/90 border border-red-300/70 flex items-center justify-center text-white active:bg-red-500"
              aria-label="Fire Weapon"
            >
              <Crosshair className="w-7 h-7" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
