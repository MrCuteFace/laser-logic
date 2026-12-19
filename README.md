# Laser Logic

A first-person laser puzzle game that runs in the browser, built with TypeScript, Three.js and Vite. You redirect laser beams with rotatable cubes, hit receivers, hold down pressure plates and open doors to get through each test chamber.

**Play it:** https://mrcuteface.github.io/laser-logic/ (click to lock the mouse)
Controls: `WASD` move, mouse look, `Space` jump, `Shift` sprint, `E` grab / press, `R` rotate cube, `T` restart the level.

## What's in it

- **Three levels** (`public/levels/*.json`): Redirection, Clearance and Separation.
- **Laser simulation** (`src/game/laser.ts`): beams are raycast and reflected off redirect cubes. The beam is drawn as geometry, not a pre-made asset.
- **Puzzle mechanics** (`src/game/mechanics.ts`): emitters, receivers, pressure plates and doors linked by IDs. Doors animate open on a single model.
- **First-person controller** (`src/game/player.ts`) with collision, jumping and sprinting.
- **Level editor**: open the page with `?editor` to build levels in the browser. Running locally, a "Publish" button writes the level JSON into `public/levels` through a dev-only Vite plugin.
- **AI asset pipeline** (`scripts/generate-asset.mjs`): `npm run generate -- "<prompt>" <name>` turns a text prompt into a concept image (fal.ai Flux), then into a 3D model (Hunyuan3D image-to-3D). `npm run optimize` compresses the GLBs with glTF-Transform and meshoptimizer. All the props in the game (emitters, receivers, cubes, doors, buttons) came from this pipeline. `?viewer` opens an asset viewer.

## How it was built

I built it with AI-assisted development (Claude Code) as an experiment: can a small team make a coherent-looking 3D game with generated art? The genre was picked so that generated static props are enough, with no rigged characters needed.

## Run locally

```
npm install
npm run dev
```
To generate new assets, copy `.env.example` to `.env` and add a fal.ai key.
