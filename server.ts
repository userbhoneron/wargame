import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { WebSocketServer, WebSocket } from 'ws';
import { NATION_ORDER } from './src/game/catalog';
import { GameSimulation } from './src/game/simulation';
import type { ClientWsMessage, NationId, ServerWsMessage } from './src/game/types';

interface RoomPlayer {
  id: string;
  name: string;
  nation: NationId;
  ws: WebSocket;
}

interface GameRoom {
  id: string;
  sim: GameSimulation;
  players: RoomPlayer[];
  started: boolean;
  interval: ReturnType<typeof setInterval>;
}

const rooms = new Map<string, GameRoom>();

function broadcastRoomState(room: GameRoom): void {
  const players = room.players.map((p) => ({ id: p.id, name: p.name, nation: p.nation }));
  for (const p of room.players) {
    if (p.ws.readyState === WebSocket.OPEN) {
      const msg: ServerWsMessage = {
        type: 'room:state',
        roomId: room.id,
        assignedNation: p.nation,
        players,
        started: room.started,
      };
      p.ws.send(JSON.stringify(msg));
    }
  }
}

function getOrCreateRoom(rawRoomId: string): GameRoom {
  const roomId = rawRoomId.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'ALPHA';
  const existing = rooms.get(roomId);
  if (existing) return existing;

  const sim = new GameSimulation({ isMultiplayer: true, humanNations: [] });
  let tickCount = 0;

  const interval = setInterval(() => {
    const room = rooms.get(roomId);
    if (!room) {
      clearInterval(interval);
      return;
    }
    if (!room.started || room.players.length === 0) return;

    room.sim.step(0.05);
    tickCount++;

    // Broadcast authoritative snapshot at ~10 Hz to stay lean & smooth
    if (tickCount % 2 === 0) {
      const events = room.sim.drainEvents();
      const snapshot = room.sim.getWorldSnapshot();
      const payload = JSON.stringify({ type: 'sim:snapshot', snapshot, events } satisfies ServerWsMessage);
      for (const p of room.players) {
        if (p.ws.readyState === WebSocket.OPEN) {
          p.ws.send(payload);
        }
      }
    }
  }, 50);

  const created: GameRoom = { id: roomId, sim, players: [], started: false, interval };
  rooms.set(roomId, created);
  return created;
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  app.use(express.json());

  app.get('/api/rooms', (_req, res) => {
    const list = Array.from(rooms.values()).map((r) => ({
      id: r.id,
      players: r.players.length,
      started: r.started,
    }));
    res.json({ rooms: list });
  });

  wss.on('connection', (ws) => {
    let activeRoom: GameRoom | null = null;
    let activePlayer: RoomPlayer | null = null;

    ws.on('message', (raw) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientWsMessage;
      } catch {
        return;
      }

      if (msg.type === 'action:ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong' } satisfies ServerWsMessage));
        }
        return;
      }

      if (msg.type === 'room:join') {
        if (activeRoom && activePlayer) {
          activeRoom.players = activeRoom.players.filter((p) => p.id !== activePlayer!.id);
          activeRoom.sim.nations[activePlayer.nation].isHuman = false;
        }
        const room = getOrCreateRoom(msg.roomId);
        const taken = new Set(room.players.map((p) => p.nation));
        const freeNation = NATION_ORDER.find((n) => !taken.has(n));
        if (!freeNation) {
          ws.send(JSON.stringify({ type: 'error', message: 'Room is full (4/4 nations).' } satisfies ServerWsMessage));
          return;
        }
        activeRoom = room;
        activePlayer = {
          id: `p_${Math.random().toString(36).slice(2, 8)}`,
          name: String(msg.playerName || 'Commander').slice(0, 20),
          nation: freeNation,
          ws,
        };
        room.players.push(activePlayer);
        room.sim.nations[freeNation].isHuman = true;
        broadcastRoomState(room);

        if (room.started && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'sim:snapshot',
            snapshot: room.sim.getWorldSnapshot(),
            events: [],
          } satisfies ServerWsMessage));
        }
        return;
      }

      if (!activeRoom || !activePlayer) return;
      const nation = activePlayer.nation;

      switch (msg.type) {
        case 'room:start':
          activeRoom.started = true;
          broadcastRoomState(activeRoom);
          break;
        case 'action:order':
          activeRoom.sim.issueOrder(nation, msg.unitIds, msg.x, msg.z, msg.targetId ?? null);
          break;
        case 'action:build_unit':
          activeRoom.sim.queueUnit(nation, msg.kind);
          break;
        case 'action:place_building':
          activeRoom.sim.placeBuilding(nation, msg.kind, msg.x, msg.z);
          break;
        case 'action:strike':
          activeRoom.sim.launchStrike(nation, msg.kind, msg.x, msg.z);
          break;
        case 'action:toggle_auto':
          activeRoom.sim.toggleAutoMode(nation, msg.unitIds, msg.auto);
          break;
        case 'action:diplomacy':
          activeRoom.sim.diplomacyAction(nation, msg.target, msg.action, msg.x, msg.z);
          break;
        case 'action:pilot':
          activeRoom.sim.setNetworkPilotInput(nation, msg.unitId, msg.input);
          break;
      }
    });

    ws.on('close', () => {
      if (!activeRoom || !activePlayer) return;
      activeRoom.players = activeRoom.players.filter((p) => p.id !== activePlayer!.id);
      activeRoom.sim.nations[activePlayer.nation].isHuman = false;
      activeRoom.sim.setNetworkPilotInput(activePlayer.nation, null);
      if (activeRoom.players.length === 0) {
        clearInterval(activeRoom.interval);
        rooms.delete(activeRoom.id);
      } else {
        broadcastRoomState(activeRoom);
      }
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const idx = path.join(distPath, 'index.html');
      if (fs.existsSync(idx)) res.sendFile(idx);
      else res.status(404).send('Build missing');
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Iron Horizon server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
