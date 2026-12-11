# RALLY FRONTIER

A 3D rally racing game for the browser, built with **Three.js + TypeScript + Vite**.
No game engine, no binary art assets — the cars, terrain, road and surfaces are all
generated procedurally at runtime so the whole download stays tiny.

![stack](https://img.shields.io/badge/three.js-0.187-0b0d10) ![ts](https://img.shields.io/badge/TypeScript-5.7-3178c6) ![vite](https://img.shields.io/badge/Vite-6-646cff)

---

## Requirements

| Tool   | Version   |
| ------ | --------- |
| Node.js | 20.11+ (tested on 24.11) |
| npm     | 10+ (tested on 11.6)     |

---

## Local development

```bash
npm install
npm run dev          # http://localhost:5173
```

Other scripts:

```bash
npm run typecheck    # tsc --noEmit (strict, noUnusedLocals)
npm run build        # typecheck + production bundle into dist/
npm run preview      # serve the production build locally
npm run test:smoke   # headless Playwright check (see below)
npm run server       # multiplayer backend (see Backend)
```

### Smoke test

```bash
npx playwright install chromium   # once
npm run build
npm run preview                   # terminal 1
npm run test:smoke                # terminal 2
```

The test fails on any page or console error, and asserts that
`renderer.info.render.calls > 0`, the canvas has non-zero size and the boot
overlay was dismissed. It also force-loses and restores the WebGL context and
re-checks that the scene still renders.

---

## Controls

| Action            | Keys                          |
| ----------------- | ----------------------------- |
| Throttle / Brake  | `W` / `S` (or `↑` / `↓`)      |
| Steer             | `A` / `D` (or `←` / `→`)      |
| Handbrake         | `Space`                       |
| Shift up / down   | `E` / `Q`                     |
| Cycle camera      | `C`  *(Chase → Rally Wide → Bonnet → Bumper)* |
| Recover car       | `R`                           |

---

## Deploying to Vercel

The repo is already configured — `vercel.json` pins the framework, build command
and output directory, so Vercel needs no configuration.

### Option A — import the GitHub repo (recommended)

1. Push this repository to GitHub (see below).
2. Go to <https://vercel.com/new> → **Import Git Repository** → pick `game`.
3. Vercel detects Vite automatically. Because `vercel.json` sets
   `buildCommand: npm run build` and `outputDirectory: dist`, you can accept every
   default and press **Deploy**.
4. Every push to `main` redeploys automatically.

### Option B — Vercel CLI

```bash
npm i -g vercel
vercel            # first run: link the project
vercel --prod     # deploy the production build
```

### Why it works as a static site

`vite.config.ts` sets `base: './'`, so every asset URL is relative. The build
output in `dist/` is pure static files with no server-side runtime — the
Node/WebSocket backend is a **separate deployable** (see below) and is not
required for single-player, career or local modes.

> **Note:** the CrazyGames SDK is loaded from `https://sdk.crazygames.com/…`.
> That is fine on Vercel, but the game only *needs* it when embedded on
> CrazyGames — `initCrazyGames()` degrades gracefully when the global is absent.

---

## Deploying the multiplayer backend

The backend is deliberately independent of the front end so it can live on any
Node host (Railway, Fly.io, Render, a VPS) while the game itself stays on
Vercel's free static tier.

```bash
cd server            # or wherever server/index.mjs lives
npm install           # only `ws` is required
node index.mjs
```

Set `PORT` (default `8080`) and `CORS_ORIGIN` to the Vercel deployment URL, then
point the client at it with `VITE_SERVER_URL`:

```bash
VITE_SERVER_URL=https://your-backend.example.com npm run build
```

---

## Publishing to CrazyGames

1. `npm run build` → produces `dist/`.
2. Zip the **contents** of `dist/` (so `index.html` is at the zip root).
3. Upload the zip in the CrazyGames developer portal.

Hard limits this project is designed to stay inside:

| Limit                     | This build |
| ------------------------- | ---------- |
| Initial download (desktop) | **~152 KB gzipped** (budget: 50 MB) |
| Initial download (mobile)  | **~152 KB gzipped** (budget: 20 MB) |
| Total upload               | well under 250 MB |
| File count                 | 3 files |
| Asset paths                | all relative (`base: './'`) |

The SDK script tag in `index.html` loads **before** game code, and
`gameplayStart()` / `gameplayStop()` bracket the driving so CrazyGames knows
when the game is playable (which is what defines the initial-download budget).

---

## Project structure

```
rally-frontier/
├─ index.html              entry, CrazyGames SDK tag, boot + fatal overlays
├─ vite.config.ts          base: './' (required for relative asset paths)
├─ vercel.json             Vercel framework/build/output/headers
├─ scripts/
│  └─ smoke.mjs            headless Playwright smoke test
└─ src/
   ├─ main.ts              boot, renderer, scene, fixed-step loop, HUD
   ├─ core/noise.ts        deterministic value noise / fBm (client == server)
   ├─ physics/
   │  ├─ rigidbody.ts      rigid body + world inverse inertia
   │  └─ vehicle.ts        raycast suspension, tire model, drivetrain
   ├─ track/
   │  ├─ spline.ts         arc-length Catmull-Rom centreline + spatial index
   │  ├─ track.ts          ground query, road/terrain meshes, checkpoints
   │  ├─ surfaces.ts       asphalt/gravel/mud/snow/ice/grass property table
   │  ├─ environments.ts   the 5 locations (lighting, biome, weather)
   │  └─ catalog.ts        stage layouts + track construction
   ├─ vehicles/catalog.ts  6 vehicles across 6 categories + body profiles
   ├─ render/carBuilder.ts procedural lofted body, wheels, lights, aero
   └─ game/
      ├─ input.ts          keyboard bindings
      └─ cameraRig.ts      4 camera modes, 1-exp(-rate·dt) follow
```

### Design notes

- **The spline is the single source of truth.** One arc-length-parameterised
  centreline generates the road mesh, the AI racing line, checkpoints, the
  minimap, track boundaries and the surface type under each wheel.
- **Fixed 120 Hz physics** with a clamped accumulator (max 6 substeps), so
  handling is identical regardless of frame rate.
- **No physics engine dependency.** A raycast suspension + magic-formula tire
  model is ~600 lines and avoids shipping a ~1.5 MB wasm blob against a 20 MB
  mobile budget.
- **Procedural everything.** Cars are lofted from a `BodyProfile`, terrain comes
  from seeded fBm, and audio is synthesised with the Web Audio API — there are no
  third-party art or sound assets to license.

---

## Asset licensing

There are **no third-party assets** in this repository. Every mesh, texture and
sound is generated at runtime from code in `src/`.

| Dependency | License | Used for |
| ---------- | ------- | -------- |
| [`three`](https://github.com/mrdoob/three.js) 0.187.0 | MIT | rendering |
| [`vite`](https://github.com/vitejs/vite) 6          | MIT | bundling |
| [`typescript`](https://github.com/microsoft/TypeScript) | Apache-2.0 | types |
| [`ws`](https://github.com/websockets/ws)            | MIT | multiplayer server |
| [`playwright`](https://github.com/microsoft/playwright) | Apache-2.0 | smoke test only (dev) |

None of these are redistributed inside `dist/` beyond the bundled MIT/Apache
code itself. No fonts, music, models or textures are bundled.

---

## Status

Foundation phase complete: track generation, raycast vehicle physics, procedural
cars, camera rig, render loop and HUD. AI opponents, garage/progression,
multiplayer, audio and the full menu set are in progress.
