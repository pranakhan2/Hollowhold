# Hollowhold: project briefing

Hollowhold is a browser-based voxel colony game in the spirit of Dwarf Fortress. A small crew of citizens digs,
fells trees, forages and hauls goods to stockpiles on a procedurally generated block world. The player gives
area orders (dig, flatten, fell, forage, stockpile) and the crew decides who does what.

The owner plays mostly on a **phone**, so every UI change must work at 390 px wide with touch, and performance
on a mid-range phone matters. He prefers direct, honest feedback: say plainly when something is a bad idea or
when a trade-off exists.

## Running it

- `npm run serve` (`scripts/serve.mjs`), then open http://localhost:8000. No build step and nothing to install:
  the one library, three.js, is checked in under `vendor/`. WebGL2 is required. The server sends `Cache-Control: no-cache` so the browser never mixes old and new files after an edit
  (Python's `http.server`, used before, didn't, and new shader code ran with stale settings).
  Opening `index.html` from disk (`file://`) no longer works: browsers won't load ES modules from it.
- `npm test` runs the Node test suite (about 40 s, Node 22 or later). It must pass before every commit.
- `npm run smoke` is the browser smoke test (`scripts/smoke.mjs`): it serves the repo, opens the game in headless
  Chrome at 390x844 with a fresh profile, and fails on any console error, uncaught exception or blank canvas. It
  saves `test-results/smoke.png` (ignored by git). About 20 s. Run it after any change to rendering or startup,
  since `npm test` can't see those. No dependencies: it talks to Chrome over the DevTools protocol.
- Every push runs the tests on GitHub Actions. Pushes to `main` also publish the game to GitHub Pages.
- It installs as an app (PWA): `manifest.webmanifest`, `icons/`, and `sw.js`. The service worker fetches from the
  network first (always revalidating, `cache: 'no-cache'`) and only falls back to its cache offline, so new versions
  need no cache bump. A new top-level
  file or folder the game loads (as `vendor` was) must be added to the `cp` in `.github/workflows/ci.yml` (`tests/pwa.test.mjs` checks this).

## Code layout

`index.html` holds only the markup and CSS. `src/main.js` checks for WebGL2 and then loads `src/start.js`.
**Code style (the owner's rule, 2026-12-03): formatted, human-readable, self-documenting code.** One statement per
line, normal indentation, descriptive names for functions, variables and parameters, small functions, and comments
that explain why rather than what. The whole code base (src, tests, scripts, the CSS) was reformatted this way on
2026-12-03, behaviour-neutral; keep it that way. Exported names were kept, so a few short shared names remain from
the prototype (`W`, `K`, `OP`, `D8`, `TK`, the mesh buffer's `p c n i nv ni`, uniform names like `uTer`); renaming
them is a possible later pass.

- **Engine core, no DOM or WebGL** (the tests import these directly through `tests/core.mjs`):
  `util/math.js`, `world/noise.js`, `world/blocks.js` (ids, colours, dig times and drops), `world/gen.js`,
  `world/mesh.js`, `sim/path.js` (standable cells, A*), `sim/items.js` (catalogue, stockpile tiles),
  `sim/jobs.js` (designations, `dig`, `safeDig`, `topFirst`, goal tests), `sim/build.js` (build marks, `place`,
  `safeBuild`, build and material goal tests), `sim/crew.js` (the crew's behaviour:
  `createCrew(W, hooks)` spawns people and returns `update`, `think`, `step`...), `sim/events.js` (event queue),
  `sim/save.js` (snapshot and restore), `models.js` (low-poly builders).
- **Game shell:** `game/state.js` (shared state), `game/crew.js` (wraps `sim/crew.js` with 3D models, redraws and
  the status pill),
  `game/world.js` (`build`, cut level), `render/` (the three.js scene, shaders, camera, chunks, overlays, people,
  picking, doors and windows (`fittings.js`), the frame loop; see "Rendering notes") and `ui/` (status pill, card, sheets, tools, input, control wiring).
- **Shared state:** `W`, `cut`, `sel`, `follow`, `cits`, `tool`, `drag`, `speed`, `depth`, `msg` live in
  `game/state.js`. Other modules import and read them directly (ES live bindings), but must change them
  through `set.<name>(value)`, because imported bindings are read-only. Module-private state (camera, chunks,
  open sheet) is changed only inside its own module.
- **Sound:** the crew code calls `emit(type, x, y, z, kind)` (`sim/events.js`); `audio/audio.js` drains that queue
  each frame and synthesises every sound with Web Audio; only the background music (`audio/`) is a file. To add a sound, emit a new
  event, add a recipe in `RECIPES` and an entry in `config/audio.json` (`tests/audio.test.mjs` checks they match).
  Sound starts on the first tap (browsers require it) and pauses when the page is hidden.
- **Saves:** `sim/save.js` turns a world and its people into plain data and back (a full snapshot, not seed plus
  changes, so saves survive changes to world generation); people load idle and pick their work up again.
  `game/saves.js` keeps slots in IndexedDB (`auto` every minute and when the app is hidden, plus slots 1 to 3), and
  the game opens on the autosave if there is one. Any change to what a save holds must bump `SAVE_VERSION` and keep
  loading the previous version, or players lose their colonies; `tests/save.test.mjs` checks a save round trip.
  Format 2 (2026-12-03) added build marks, format 3 closed shutters; `restore` loads formats `OLDEST_LOADABLE` (1)
  to `SAVE_VERSION`.
- `window.__lab` (in `start.js`) is a debug hook for poking at the game from the console or a browser test.

## Config

Tunable game settings are JSON files in `config/`, loaded by `src/config.js` as `CFG` with JSON module imports.
`config/README.md` explains every field. `tests/config.test.mjs` checks the files for mistakes that would
otherwise only show up as a broken game (an unknown item in a drop, too few names for the crew...). Put new
tuning values there rather than as literals in code; keep structural constants (world height, block ids) in code.

## World and data model

- Voxel grid `W.vox` (Uint8Array), index `x + N*(z + N*y)`, height `H = 96`, sizes 64/96/128/192 (default 192).
  Block ids: `AIR STONE DIRT GRASS SAND GRAVEL SNOW WATER COAL IRON GOLD BEDROCK CLAY BRICK WOOD DOOR WINDOW`;
  `OP[b]` is 1 for opaque solids, `PASS[b]` 1 for what people walk through (air and doors). `BRICK` (stone bricks)
  and `WOOD` (wooden planks) are only ever built, never generated; the shader draws them as brick courses and boards.
  `DOOR` and `WINDOW` are neither opaque nor solid: the mesher skips them and `render/fittings.js` draws them as
  models. A window can't be walked through or stood on.
- Generation is deterministic per seed: domain-warped fbm continents, broad two-octave hills, ridged mountains,
  slope- and height-based surface blocks, caves, ore blobs. Defaults: mountains 20, water 25, forest 40, rivers 70.
  The lowlands are shaped for building room (2026-12-22, tuned in `config/world.json` `terrain`): a plains curve
  presses small relief flat, `terraced()` gathers heights into plateaus three blocks apart (not in mountains), and
  each river gets a wide valley down to a flood plain two blocks above the water before its channel is cut, so
  rivers no longer sit in canyons. Same seed, different world than before that date; saves are snapshots, so unaffected.
- Trees, berry bushes, items and citizens are **entities, not voxels**. Trees are instanced low-poly models
  (`W.trees`, `W.tgrid` column index); bushes are single-cell textured cut-out cubes (`W.bushes`, `W.bushAt`).
- `W.hm` is the column surface height and must be kept updated when blocks are dug.

## Rules that must not be broken

These came out of real bugs. The tests in `tests/jobs.test.mjs` guard most of them.

- **Movement:** a cell is standable when it is air (not water), the block below is solid, and no tree stands
  there. People step up or down at most one block; diagonals only on the level, without cutting corners.
  Headroom is one block, so a one-level dig makes a walkable tunnel (the owner chose this, matching DF, and
  confirmed it on 2026-12-03 before building, after considering two).
- **Swimming:** the top layer of water (air right above a water block, `swimmable`) can be crossed but not stood on
  (`walkable` = standable or swimmable). Swimming is slower (`swimSpeed`) and costs more in pathfinding (`swimCost`),
  so short bridges win. Nobody drowns. Nobody digs, fells, forages or picks things up from the water, and stockpiles
  need standable ground. `c.sink` (0 to 1) eases a person down into the water for drawing. The Debug sheet can
  switch swimming off (`setSwim` in `sim/path.js`, saved in localStorage, applied only with `?debug`): then nothing is swimmable and paths stay on land.
- **Dig safety (`safeDig`):** digging block B removes only the walkable cell on top of B, and every path through
  that cell enters and leaves through cells from B's level to two above it. So a dig is allowed only if every
  one of those neighbouring cells reachable before is still reachable afterwards. This exactly preserves global
  connectivity. It is checked when a job is chosen **and again when the dig completes**, because two separately
  safe digs can together strand someone.
- **Top-down digging (`topFirst`):** a marked block waits while a higher marked block in its 3x3 columns is
  still workable. Blocks nobody can reach, or currently judged unsafe (`isBad`, expires after 4 s), don't block.
- Never dig the block under someone; idle people step off marked blocks; a worker blocked for 3 s gives the job up.
- A failed search for work floods everywhere that person can reach, so it backs off (`rescanSeconds` doubling up to
  `maxRescanSeconds`), and wandering doesn't cut it short. Player orders reset it (`c.scan=c.miss=0`). Nobody
  searches when no job is open to them (`anyWorkFor`), and the work search gives up (`GIVE_UP`) once every open block
  has been judged unsafe.
- **Movement rules live in one place:** `listMoves` in `sim/path.js`, shared by `search` and the reach flood. `search`
  keeps its bookkeeping in typed arrays reused between searches (one set per nesting level, since the work search's
  goal test runs `safeDig` searches). `W.reach` is refreshed by a breadth-first flood spread over updates
  (`reachCellsPerUpdate`). Performance changes to the sim must keep results identical: compare a crew trace before
  and after.
- Deep digs keep a planned one-wide staircase (`stairPlan`). Blocks kept as steps can be forced with "Dig anyway".
- **Claims:** blocks (`W.claim`), build marks, trees and bushes (`.claim`), items (`.res`) and stockpile tiles (`res`
  count plus `rtype`) are reserved by whoever is heading there. Always release on abort.
- **Building (`sim/build.js`):** `W.build` maps an air cell to `{ type, claim }` (stone builds `BRICK`, logs `WOOD`;
  `builds` in `items.json`, `BUILDS` in code). A block needs support: a solid block below it or on one of its four
  sides, not one marked for digging (so steps, ledges and bridges can be built out from a wall or cliff; blocks
  don't fall). Never into water, trees, bushes or stockpile tiles. `place()` keeps `W.hm` and `W.skyT` (`skyPlaced`) exact and
  lifts loose items onto the new block. **Safety (`safeBuild`) differs from digging on purpose:** a block may cut a
  nearby cell off from the builder only if its pocket is small (400 cells) and holds no person, item, stockpile
  tile, bush or marked work, so wall tops get finished and rings close into sealed rooms, but nobody and nothing is
  walled in and the world is never split. Checked when chosen and again when the block goes down. Built blocks give
  their item back every time they are dug.
- **Doors and windows** are decorations (`DECORATIONS`, `blockFor` in `sim/build.js`): marked like other builds
  (type `door` or `window`) but fitted without material. A door needs a floor under it; a window, like a block,
  support below or beside it. They don't count as solid for `W.hm` or sky light. `W.decor` is the set of door and
  window cells (rebuilt from `vox` on load) and `W.shut` the windows with closed shutters (saved, format 3); `dig()`
  clears both. Which way a fitting faces is not stored: `facing()` in `render/fittings.js` works it out each frame
  from the wall around it (a window's outside is its more open side). Door swings are drawing state only.
- **Stockpiles:** one item type per tile, up to that item's `cap` (logs 3, berries 4, stone and ore 5). Haulers fill
  partly used tiles of the same type first.

## Items

The catalogue is a category tree in `config/items.json`; leaves inherit their ancestors' properties (`cap`,
`edible`, `nutrition`, `spoils`...). `ITEMS[id].path` lists the categories and `isA(type, cat)` tests membership.
To add a food, add a leaf in the right branch with a `name` and a model index `m`. Empty branches (vegetables, grain, meat, fish,
prepared meals) are placeholders.

## Rendering notes

- **three.js (since 2026-12-22)** draws everything: r185, vendored in `vendor/three/` (see `vendor/README.md`) and
  imported only through `render/three.js`. `render/scene.js` holds the renderer, the camera, the `world` group, the
  draw order (`ORDER`, used as `renderOrder`), the materials and the mesh classes (`ChunkMesh`, `InstancedModel`,
  `RebuiltMesh`); `overlays.js` the marks, shadows and selection boxes (three's basic materials); `people.js` each
  person as a tree of hinged parts; `sky.js` a full-screen triangle; `frame.js` updates them and calls
  `renderer.render`. three.js owns GL state, buffers, sorting and frustum culling of chunks.
  - **The look is still our own shader** (`render/shaders.js`), wrapped as a `RawShaderMaterial` by
    `worldMaterial()`. So three.js lights, shadows and fog do **not** affect the world by themselves: light is
    `sky.sun` plus baked AO and sky light, as before. Using three's lights or shadow maps (torches, day and night)
    means feeding them into this shader, or moving terrain to a built-in material and re-creating the surface
    detail on it.
  - Uniforms shared by every world material (`shared` in `scene.js`: time, eye, sun, fog, cut, the noise cube) are
    the same `{ value }` objects, set once per frame. Per-material switches (`uTer`, `uWater`, `uTex`, `uGhost`...)
    are fixed when the material is made.
  - Vertex data keeps its packed layout as custom attributes: `position`, `aC` (colour, alpha is AO), `aN` (normal,
    4th byte is a flag or material), and for instanced models `aI` and `aJ` (8 floats per copy).
  - See-through things blend their alpha too (`SEE_THROUGH`), so the page's sky-coloured background shows faintly
    through water and overlays. That was an accident of the old renderer that the look was tuned with; it is kept.
  - A chunk's arrays are dropped once uploaded (`freeAfterUpload`), and a remesh replaces the geometry and disposes
    the old one. `__lab.renderInfo` gives draw calls, triangles and live geometries, to check for leaks.
  - The port was checked against the old renderer scene by scene (same seed, marks, follow, cut, water, drag):
    six of ten scenes differed in under 1% of pixels and the rest in up to 6%, where the camera was still easing
    or people were mid-step; side by side they look the same.
- 16x16-column chunks, remeshed only when something in them changes (`markDirty`). Per-vertex AO, flat colours.
- **Smoothed terrain (2026-12-22, `view.smoothing.strength`):** the mesher moves each corner toward its neighbours
  on the surface, so one-block steps are drawn as slopes and diagonal banks lose their zigzag. The move and the
  rounded normal depend only on which of the 8 blocks around the corner are solid (`CORNER_SHIFT`, `CORNER_NORMAL`
  in `world/mesh.js`, 256 cases), so chunks meet without seams. Corners touching water or built blocks stay square.
  Turf is carried over rounded brows and slopes (`turfed`), and moved corners keep a third of their AO. **Drawing
  only:** the voxel grid, paths, picking, overlays and drops are unchanged, so a person or mark can sit up to
  about a third of a block off the drawn ground at a step. About 15% more meshing time, no extra vertices.
- Terrain surface detail: for terrain faces the normal's 4th byte is the material (block id; grass and snow sides
  are dirt and stone), and the shader's `surface()` shades each material from a tileable 32³ noise cube
  (`noiseVolume` in `world/noise.js`, a `Data3DTexture`) sampled in world space, so it has no seams between blocks.
  All its texture reads happen before it branches on the material, because mip selection is undefined inside
  branches that differ between neighbouring pixels. The per-block colour jitter is kept small (±2.5%) for the same reason.
- Water surface: ripples tilt the normal with two drifting noise layers (faded with distance), so the sheen and
  sun highlight glint. Shore foam: water has no AO, so on water top faces the colour's alpha byte is a mask of which
  sides and corners touch non-water at the same level (`shoreMask` in `world/mesh.js`); the shader draws a lapping
  band at that distance. The normal's 4th byte on water tops is how open the water is (`openness`, share of water in
  the 5x5 around), and the band narrows on one- and two-wide rivers.
- Sky light (`world/light.js`), a larger-scale AO baked into vertex colours: how much of the space in front of each
  corner is solid (a near and a far box). `W.skyT` is a per-layer running total of solids, built once per world and
  updated by `dig()` through `skyDug`. **Anything new that changes blocks (building) must update it too.** It ignores
  the cut level. Meshing a full 192 world went from about 280 to 420 ms with it.
- Tree shade (`computeShade`) is cast away from `view.sky.sunDirection`; it is baked, so a moving sun needs it redone.
- Sky (`render/sky.js`): a full-screen pass drawn first, with a gradient, a sun disc and glow, and noise clouds. The `sky`
  object (from `config/view.json` `sky`) is the one source of sun direction and fog colour for everything drawn.
  The clouds and sun disc are drawn lower than they really are (`cloudDrop`, `sunDrop`), because the camera looks
  down and the sky on screen is mostly below the horizon; the sky colours, the fog and the light stay true.
- The normal attribute's 4th byte flags "leaf" geometry, which the shader cuts out with a 16 px texture using
  triplanar, model-space projection (trees) or world projection (bushes).
- Above the cut level, terrain is drawn as a one-layer ghost: depth-only pass, then a blended pass with `EQUAL`.
- Foliage turns see-through only along the line from the camera to each visible citizen.
- Camera: `cam.dist` is the zoom the player asked for; `camD` is where it actually sits after ray and clearance
  checks against visible solid blocks. The focus point follows the ground (`groundAt`) and is never allowed below
  the ground directly beneath it; that was the cause of the camera ending up inside hills.
  Zooming out stops where the view across the focus point is just narrower than the map, and the focus point is kept
  far enough in that the map's sides stay off-screen (`keepMapEdgesOffScreen`). Seen diagonally the square map is a
  diamond, so its corners still show toward the top and bottom of the screen.

## How the crew and tools behave

- **Crew:** four human citizens with first names, one of six hairstyles (`HAIRS`) and random skin, hair and clothing
  colours. They still hold an axe or pick in their hands.
- **Job order per person (`think`):** move orders from the player, then building with or delivering what they carry,
  then the nearest unclaimed dig, fell or forage job, then fetching material for building (only once a buildable
  cell is known to be within reach, and no more fetchers than open cells per type), then hauling loose items to a
  stockpile, then wandering. Big digs are split into
  strips (`W.part`, `W.owner`), one per person, so the crew spreads out.
- **Dig** goes down N blocks (1, 2, 3 or 5) from the top of each column, or from the cut level when the cut is
  lowered. To cut a tunnel, lower the cut and dig at depth 1. **Flatten** clears everything above the level where the
  drag started. One tap marks a single block.
- **Build** marks 1, 2 or 3 cells above the ground in each column of the area (Walls: only its edge columns), from
  stone or wood; marks show as faint blue boxes. A single tap marks the cell in front of the tapped face (picking
  reports `face`, the outward normal), so tapping the side of a wall or cliff builds against it: that is how stairs
  are made by hand. Cancel unmarks them, Stop all clears them. A height-3 wall needs
  somewhere higher to stand: people reach one block up. Build with Door or Window marks one block (the height
  chips are ignored); tap the floor of a gap in a wall. A door opens for whoever walks through, away from them. A
  window's card has Open shutters / Close shutters; a door's or window's card offers Take out (it drops nothing).
- **Fell:** trees come down in one piece and leave logs. **Forage:** marked bushes stay marked, so the crew comes back
  to each bush when it ripens again (`REGROW` 90 s; picking takes 1.6 s and gives one basket of berries).
- **Drops:** stone gives a stone item half the time, ore always drops, dirt, sand, grass and clay drop nothing. Stone
  is drawn as brick layers, logs as criss-cross piles, ore as heaps.
- **UI:** opening World, Jobs or Zones turns off the active tool; View, People and Debug can stay open while working.
  Debug holds test switches (for now: swimming) and a frame-time readout (`ui/perf.js`: fps, and the average ms
  spent on the sim, meshing and drawing; a frame much longer than those together means the GPU is the limit). It is in the dock only with `?debug` in the address
  (http://localhost:8000/?debug), and its saved settings only apply then. With someone
  followed, tapping a block offers to send them there; otherwise the nearest free person goes.

## Known problems and limits

- Rivers are carved down to water level, not run downhill, so some stop dead at the foot of a mountain. All water
  shares one level, so raising it floods everywhere at once.
- Water doesn't flow and blocks don't fall: dig beside a lake and the water stays put; undercut blocks float.
- With one block of headroom, heads clip through the ceiling at tunnel mouths.
- Doors and windows let sky light through whether shutters are open or closed, so closing them changes only the
  look. A door or window set in the corner of a wall may face the wrong way (facing() guesses from its neighbours).
- Tapping a block under water selects the water; the selection box is hard to see when zoomed far out.
- Ghost view: water above the cut is left out, and trees, bushes and items above the cut are hidden rather than ghosted.
- Tree canopies have three times the triangles and read the texture three times per pixel. If dense forest stutters
  on a phone, drop the outer leaf shell on distant trees first. Up close the shells look faceted.
- Camera: in very tight spots (looking at a cliff face from the cliff side) it can end up close to the ground. The
  focus point rises and falls with the ground while panning; stiffen the smoothing if it feels floaty.
- Size 192 takes about twice as long to generate as 128 (around 1 s in Node on a Mac, more on a phone), and moving the
  cut level redraws more terrain.
- With water level 25, below the terrain base of 30, only about 4% of a map is water. 28 to 30 gives more lakes.
- Only the engine core, including the crew loop, has automated tests. The game shell (UI, input, rendering) is
  covered only by the smoke test (does it start without errors) and otherwise checked by hand in a browser.

## Conventions

- Never read `index.html` whole. Search it, or read only the lines you need.
- Plain modern JavaScript, no bundler and nothing to install. three.js is the one library (the owner's decision,
  2026-12-22), vendored so the game still runs from a plain file server; no other dependency without a clear reason.
- Keep engine logic free of DOM and WebGL so it stays testable in Node. Add a test for every bug fixed.
- UI text is short, sentence case, and works on a phone. Touch: one finger orbits or draws a region, two fingers
  pan, pinch and twist.
- Small, focused commits with clear messages.

## Roadmap

1. ~~Split into modules~~ (done 2026-12-02; tuning values moved to `config/`; crew loop moved to `sim/crew.js`,
   which the jobs tests now run directly). Browser smoke test: done (`npm run smoke`). Still open: browser tests that
   drive the game through `__lab` (give orders, check the crew does them).
2. **Stockpile filters** by category (wood only, food only...), built on `isA`.
3. **Building:** placed blocks stay blocks so they can be reshaped. Open questions: roofs (build from walls
   inward, with the same safety check as digging). Headroom stays one block (decided 2026-12-03).
   - ~~First, simple building~~ (done 2026-12-03): the Build tool, stone bricks and wooden planks (see "Building"
     under the rules). Blocks attach to the side of others (2026-12-03), so stairs, ledges and bridges are built
     by hand. ~~Doors and windows with shutters~~ (done 2026-12-03, decorations that cost nothing for now).
   - **Later, decorations and fittings:**
     - **Torches** to light dark areas: a placed item on a wall or floor. They need local light; the simplest fit is
       still baking it into vertex colours like sky light (three.js point lights would need shader work, see
       "Rendering notes") (spread a few blocks, redone when a torch is placed or removed),
       plus a warm flicker in the shader. They matter most once day and night (5) makes nights dark.
     - **Flooring:** planks or paving laid on the top face of a floor block, changing how it looks (and perhaps
       walking speed) without changing the block grid.
     - Further fittings (furniture) later. Each new kind of placed object goes into the save (bump `SAVE_VERSION`).
   - **Hit points (planned, the owner's note of 2026-12-03):** every block type will get hit points, so enemies can
     attack and destroy walls, doors and windows once enemies exist. Likely shape: an `hp` per block in
     `config/blocks.json`, and a sparse damage map (cell to damage taken) in the world and the save, so undamaged
     blocks cost nothing. Doors and windows may then need a material cost too.
4. Water flow, falling unsupported blocks, more citizens and skills. (Saving and loading: done 2026-12-02.)
5. **Day and night, weather** (planned, not started). Hook: `updateSky(t)` in `render/sky.js`. Day and night moves
   `sky.sun` and blends `zenith`, `horizon` and `sunColour` over the day, and the terrain lighting and fog follow
   automatically. Night also needs a moon or ambient floor and maybe lit torches. Weather raises `sky.cover`; rain
   and snow would be a particle pass, and wind could drive `sky.wind`. A clock would live in the sim (`W.time`) and
   go into the save.
6. **Fishing and trapping small game:** more food sources. Both fill the empty `fish` and `meat` branches in
   `config/items.json`. Until needs (7) arrive, food is only gathered and stockpiled; it starts to matter then.
   - **Fishing:** a person stands on the shore next to open water (they can't work from the water) and fishes for a
     while, with a catch chance per attempt; the shore `openness` value from the mesher suggests deeper, fishier
     water. A fishing-spot zone, or a Fish tool like Forage.
   - **Trapping:** small animals (rabbits, birds) as wandering entities like trees and bushes, not voxels. Set traps
     as a zone or placed item; a trap catches what passes over it, and someone checks it and hauls the catch. Needs
     a small animal model, simple wandering, and trap state in the save (bump `SAVE_VERSION`).
7. **Needs and psychology** (moved later on purpose: the world, building and food sources come first). Each new
   per-person value goes into the save (bump `SAVE_VERSION`).
   - **Hunger:** a need meter per citizen; eat the nearest edible item; slow down when starving. Uses `nutrition`.
   - **Happiness:** a mood that rises and falls with how life goes: food (and its variety), rest, light versus
     darkness, comfortable rooms, decorations and flooring, hard or pleasant work.
   - **Psychology:** personalities with likes and dislikes, relationships between citizens, stress that builds and
     needs relief; unhappy or stressed people work slower or take breaks.

**Decisions still open**

- Roofs: build from the walls inward with the dig safety check (simple), or scaffolding (more work).

**Parked ideas** (offered earlier, not asked for yet)

- Rivers that flow downhill, and separate water levels per lake.
- A ghost-opacity slider in View; ghosting trees, bushes and items above the cut.
- Narrowing only the trees next to the followed citizen.
- Real stairs or ramps, so blocks kept as steps can be removed properly.
- Browser tests that drive the game through `window.__lab`.

The prototype was built in a claude.ai chat as an artifact (https://claude.ai/artifact/VRZKKoX2WCeS33vzCS6KoR). This
repo is now the source of truth; the artifact is not updated.
