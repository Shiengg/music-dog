# CLAUDE.md

Project **Lounge** (folder `music-dog`): a shared 3D music-listening room. Client is Three.js + Vite; server is Express + Socket.IO (TypeScript). See `README.md` for features and deployment.

## Most important rule: use the Three.js skills for game work

Any work on the game, 3D, graphics, or in-game UI in this project **must use the `threejs-*` skill set** installed in `.claude/skills/` (versions pinned in `skills-lock.json`). Don't fall back to ad-hoc habits when a matching skill exists.

**Default entrypoint:** invoke the `threejs-game-director` skill (via the Skill tool) for any whole-game request to build, upgrade, polish, or ship. The director routes to the other skills. For narrow edits, load the matching specialist skill directly:

| Task | Skill |
| --- | --- |
| Core loop, levels, entities, input, camera, collision/physics, game feel | `threejs-gameplay-systems` |
| Visual upgrades: procedural models, PBR materials, lighting, shaders, LOD, scorecard | `threejs-aaa-graphics-builder` |
| VFX: abilities/spells, explosions, trails, shields, portals, optical post passes | `threejs-aaa-vfx-builder` |
| HUD, menus, overlays, chat/queue panels, responsive and touch UI | `threejs-game-ui-designer` |
| Blank canvas, render/shader/NaN bugs, draw calls, FPS, bundle size | `threejs-debug-profiler` |
| Playtests, mobile QA, screenshots, canvas pixel checks, release builds | `threejs-qa-release` |
| Generate 3D models (characters, props, rigging, animation) via Tripo | `threejs-3d-generator` |
| Generate 2D images (concepts, textures, skies, icons, logos) via Gemini | `threejs-image-generator` |
| Generate audio (SFX, music, ambience, voice) via ElevenLabs | `threejs-audio-generator` |

How to use them:
- Load a skill and its reference files only when that phase begins; don't load everything up front.
- Small requests: touch only what was asked. Don't pull in the full "premium" pipeline.
- When reporting, state which skills/references were actually loaded and what you ran and observed. If something couldn't be run, say so.
- For large tasks, keep progress notes in `artifacts/game-progress.md` (`artifacts/` is gitignored) and re-read them after any interruption.
- Asset-generation skills need their own API keys (Tripo, Gemini, ElevenLabs). Ask the user or read them from `.env` (gitignored). Never hard-code or commit keys.

## Common commands

```bash
npm run dev            # Vite web :5188 + server :3001 (add ?debug to the URL for sync/draw-call stats)
npm run typecheck      # tsc --noEmit
npm test               # vitest (tests/unit)
npm run test:e2e       # playwright (tests/e2e)
npm run build          # typecheck + vite build
npm start              # production, single process on port 3001
npm run inspect:canvas # scripts/inspect-threejs-canvas.mjs: measure canvas pixels for visual QA
```

## Structure

- `src/client/`: browser game and UI
  - `world/` lounge scene, stage, effects; `entities/` avatars, accessories, emotes; `game/LoungeGame.ts` main loop
  - `media/` synced playback (YouTube/SoundCloud, SyncEngine); `net/` socket + ClockSync; `ui/` HUD and panels
- `src/server/`: Express + Socket.IO, room management (in RAM, no DB)
- `src/shared/`: protocol and types shared by client and server
- `src/core/Loop.ts`: loop
- `tests/unit`, `tests/e2e`: vitest / playwright

## Conventions

- The app UI and user-facing text are in Vietnamese; keep new UI strings in Vietnamese. Code, comments, and docs are in English.
- Strict TypeScript. Run `npm run typecheck` and `npm test` before calling work done.
- The server is the source of truth for the playback clock (`startedAt`); never trust the client's `ended` event.
- Visual and gameplay changes must be verified in a real browser (`threejs-qa-release`), not just by typechecking.
- Run a single server instance (rooms live in RAM).
