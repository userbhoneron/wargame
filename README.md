# Iron Horizon

Real-time 3D nation war RTS and direct-control combat simulator built with Three.js, React, TypeScript, and an Express + WebSocket multiplayer server.

## Run Locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. The dev server runs both Vite and the `/ws` WebSocket multiplayer server through `server.ts`.

For production:

```bash
npm run build
npm start
```

## Run Tests

```bash
npx tsx --test src/game/sim.test.ts
```

## Controls

- **RTS View**: `WASD` / Arrows pan · Left-click selects air or ground units (projected screen position) · Left-drag draws a box selection (hold `Shift` to add) · Right-click issues move/attack orders · Right-drag or middle-drag pans/orbits · Scroll or pinch zooms.
- **Direct Control (`F`)**: `W/S` throttle · `A/D` steer (mouse offset also steers fixed-wing aircraft when touch/keyboard turn isn't active) · `Q/C` climb/descend (helicopters) · `Shift` afterburner · `V` fires fighter missile or bomber bomb · `E` unit ability · `R` gunner zoom.
- **Missiles (`G`)**: Guide active cruise/ballistic missiles (`A/D` steer, `Space` detonate).
- **Audio & Pause**: `M` mute · `P` / `Esc` pause (in multiplayer, pausing only opens the local menu while the live server match continues).

## Multiplayer Hosting Note

Multiplayer connects to `/ws` on the current host by default, served by `server.ts` (`express` + `ws`). Static-only hosts (such as GitHub Pages) cannot run WebSocket servers; deploy `server.ts` on a WebSocket-capable host and set `VITE_WS_URL` at build time (e.g., `wss://your-server.example.com/ws`) to point the static client at it.
