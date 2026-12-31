import { useEffect, useRef } from 'react';
import { NATIONS } from '../game/catalog';
import { MAP_HALF_SIZE, MAP_SIZE } from '../game/terrain';
import type { HudSnapshot } from '../game/types';

interface MinimapProps {
  hud: HudSnapshot;
  onJump: (normX: number, normZ: number) => void;
}

export function Minimap({ hud, onJump }: MinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#1b2620';
    ctx.fillRect(0, 0, w, h);

    // Draw cross river strait for crisp geographical orientation
    ctx.fillStyle = '#1a4f66';
    ctx.fillRect(0, h * 0.46, w, h * 0.08);
    ctx.fillRect(w * 0.46, 0, w * 0.08, h);

    // Draw bridge crossings
    ctx.fillStyle = '#737d87';
    ctx.fillRect(w * 0.48, h * 0.45, w * 0.04, h * 0.1);
    ctx.fillRect(w * 0.32, h * 0.46, w * 0.03, h * 0.08);
    ctx.fillRect(w * 0.65, h * 0.46, w * 0.03, h * 0.08);
    ctx.fillRect(w * 0.46, h * 0.31, w * 0.08, h * 0.03);
    ctx.fillRect(w * 0.46, h * 0.66, w * 0.08, h * 0.03);

    // Tactical grid lines
    ctx.strokeStyle = 'rgba(148,163,184,0.14)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo((w * i) / 4, 0);
      ctx.lineTo((w * i) / 4, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, (h * i) / 4);
      ctx.lineTo(w, (h * i) / 4);
      ctx.stroke();
    }

    const toX = (x: number) => ((x + MAP_HALF_SIZE) / MAP_SIZE) * w;
    const toY = (z: number) => ((z + MAP_HALF_SIZE) / MAP_SIZE) * h;

    // Resource nodes
    for (const r of hud.minimapResources) {
      ctx.fillStyle = r.kind === 'oil' ? '#d9a13b' : '#56b4e9';
      ctx.fillRect(toX(r.x) - 2, toY(r.z) - 2, 4, 4);
    }

    // Buildings
    for (const b of hud.minimapBuildings) {
      ctx.fillStyle = NATIONS[b.nation].color;
      const sz = b.isHq ? 6 : 4;
      ctx.fillRect(toX(b.x) - sz / 2, toY(b.z) - sz / 2, sz, sz);
      if (b.isHq) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.strokeRect(toX(b.x) - sz / 2, toY(b.z) - sz / 2, sz, sz);
      }
    }

    // Units
    for (const u of hud.minimapUnits) {
      ctx.fillStyle = u.selected ? '#facc15' : NATIONS[u.nation].color;
      const x = toX(u.x);
      const y = toY(u.z);
      if (u.isAir) {
        ctx.beginPath();
        ctx.moveTo(x, y - 3);
        ctx.lineTo(x + 2.5, y + 2);
        ctx.lineTo(x - 2.5, y + 2);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(x - 1.8, y - 1.8, 3.6, 3.6);
      }
    }

    // Active missiles
    for (const m of hud.minimapMissiles) {
      ctx.fillStyle = '#fb7185';
      ctx.beginPath();
      ctx.arc(toX(m.x), toY(m.z), 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [hud]);

  const handlePointer = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    onJump(nx, ny);
  };

  return (
    <div className="hud-surface rounded-md p-1.5 pointer-events-auto">
      <div className="flex items-center justify-between text-[10px] font-medium text-slate-300 px-0.5 mb-1">
        <span>Theater 4km</span>
        <span className="tabular-nums">{hud.activeMissileCount > 0 ? `${hud.activeMissileCount} MSL` : 'Live'}</span>
      </div>
      <canvas
        ref={canvasRef}
        width={148}
        height={148}
        onClick={handlePointer}
        className="w-[128px] h-[128px] md:w-[148px] md:h-[148px] rounded-sm cursor-crosshair block border border-slate-700/70"
        aria-label="Tactical Minimap"
      />
    </div>
  );
}
