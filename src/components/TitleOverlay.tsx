import { useState } from 'react';
import { Globe, Play, Users } from 'lucide-react';
import type { RoomInfo } from '../game/engine';

interface TitleOverlayProps {
  onStartSkirmish: () => void;
  onJoinRoom: (roomId: string, playerName: string) => void;
  onStartMultiplayer: () => void;
  onTabChange: (tab: 'skirmish' | 'multiplayer') => void;
  roomInfo: RoomInfo;
}

export function TitleOverlay({
  onStartSkirmish,
  onJoinRoom,
  onStartMultiplayer,
  onTabChange,
  roomInfo,
}: TitleOverlayProps) {
  const [tab, setTab] = useState<'skirmish' | 'multiplayer'>('skirmish');
  const [roomId, setRoomId] = useState('IRON1');
  const [playerName, setPlayerName] = useState('Commander');

  const switchTab = (next: 'skirmish' | 'multiplayer') => {
    setTab(next);
    onTabChange(next);
  };

  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-between pointer-events-none px-6 py-8 md:px-14 md:py-12">
      {/* Upper calm negative space with subtle tactical scrim */}
      <div className="pointer-events-auto max-w-lg">
        {/* Custom Inline SVG Title Emblem Lockup */}
        <svg
          viewBox="0 0 420 112"
          className="w-full max-w-[380px] drop-shadow-[0_6px_18px_rgba(0,0,0,0.65)]"
          aria-label="Iron Horizon"
          role="img"
        >
          <polygon
            points="6,24 22,12 38,24 38,54 22,68 6,54"
            fill="#1e293b"
            stroke="#3b82f6"
            strokeWidth="3"
          />
          <polygon points="22,22 31,38 22,56 13,38" fill="#60a5fa" />
          <line x1="22" y1="12" x2="22" y2="68" stroke="#0f172a" strokeWidth="1.5" />
          <text
            x="54"
            y="49"
            fill="#f8fafc"
            fontFamily="Chakra Petch, sans-serif"
            fontWeight="700"
            fontSize="44"
            letterSpacing="4"
            stroke="#0b1118"
            strokeWidth="4"
            paintOrder="stroke fill"
          >
            IRON
          </text>
          <text
            x="54"
            y="92"
            fill="#93c5fd"
            fontFamily="Chakra Petch, sans-serif"
            fontWeight="700"
            fontSize="42"
            letterSpacing="5"
            stroke="#0b1118"
            strokeWidth="4"
            paintOrder="stroke fill"
          >
            HORIZON
          </text>
          <line x1="56" y1="104" x2="310" y2="104" stroke="#60a5fa" strokeWidth="2" />
        </svg>

        {/* Compact Mode Selector & Primary CTA */}
        <div className="mt-6 w-full max-w-sm rounded-lg p-4 hud-surface-strong">
          <div className="flex gap-1 p-1 rounded-md bg-slate-900/90 border border-slate-700/60">
            <button
              type="button"
              onClick={() => switchTab('skirmish')}
              className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'skirmish'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              Skirmish
            </button>
            <button
              type="button"
              onClick={() => switchTab('multiplayer')}
              className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'multiplayer'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Multiplayer
            </button>
          </div>

          {tab === 'skirmish' ? (
            <div className="mt-4">
              <div className="text-xs text-slate-300 flex items-center gap-2 mb-3">
                <span>4 Nations</span>
                <span aria-hidden="true">·</span>
                <span>4km Valley</span>
                <span aria-hidden="true">·</span>
                <span>Air / Armor / Missiles</span>
              </div>
              <button
                type="button"
                data-start="true"
                onClick={onStartSkirmish}
                className="w-full py-3 px-6 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-semibold text-base tracking-wide transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
                style={{ fontFamily: 'Chakra Petch, sans-serif' }}
              >
                <Play className="w-4 h-4 fill-current" />
                Deploy
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[11px] text-slate-400 block mb-1">Room Code</span>
                  <input
                    type="text"
                    value={roomId}
                    onChange={(e) => setRoomId(e.target.value.toUpperCase().slice(0, 6))}
                    className="w-full px-2.5 py-2 rounded bg-slate-900 border border-slate-700 text-sm text-white font-mono uppercase focus:outline-none focus:border-blue-500"
                    placeholder="IRON1"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-400 block mb-1">Callsign</span>
                  <input
                    type="text"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value.slice(0, 18))}
                    className="w-full px-2.5 py-2 rounded bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
                    placeholder="Commander"
                  />
                </label>
              </div>

              {roomInfo.error && (
                <div className="text-xs text-red-400">{roomInfo.error}</div>
              )}

              {!roomInfo.connected ? (
                <button
                  type="button"
                  onClick={() => onJoinRoom(roomId || 'IRON1', playerName || 'Commander')}
                  className="w-full py-2.5 px-4 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Users className="w-4 h-4" />
                  Join Room
                </button>
              ) : (
                <div className="space-y-2 pt-1">
                  <div className="text-xs text-slate-300 flex items-center justify-between">
                    <span>Room {roomInfo.roomId}</span>
                    <span className="tabular-nums">{roomInfo.players.length}/4 Commanders</span>
                  </div>
                  <div className="text-xs text-slate-400 space-y-0.5 max-h-20 overflow-y-auto">
                    {roomInfo.players.map((p) => (
                      <div key={p.id} className="flex justify-between">
                        <span>{p.name}</span>
                        <span className="capitalize text-slate-200">{p.nation}</span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    data-start="true"
                    onClick={onStartMultiplayer}
                    className="w-full py-2.5 px-4 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition-colors cursor-pointer"
                  >
                    Start Match
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Quiet borderless bottom control hint line */}
      <div className="text-xs md:text-sm text-slate-100/90 font-medium tracking-wide drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
        WASD Pan · Drag Box-Select · Right-Click Command · F Pilot · V Air Weapon · G Guide Missile · E Ability · P Pause
      </div>
    </div>
  );
}
