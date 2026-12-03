# Hollowhold

A voxel colony game for the browser. Mark areas to dig, flatten, fell or forage, lay out stockpiles, and a
crew of four works it out between them.

**Play:** https://pranakhan2.github.io/Hollowhold/ in any browser with WebGL2 (desktop or phone). To run it
locally, `npm run serve` and open http://localhost:8000; opening `index.html` straight from disk doesn't work.

**Install as an app:** on Android, open the game in Chrome and choose *Install app* from the menu. On an
iPhone, open it in Safari, tap Share, then *Add to Home Screen*. It opens full screen and, after one visit online,
works offline.

**Controls:** one finger (or left mouse) orbits, two fingers pan, pinch to zoom, twist to turn. Pick a Jobs or
Zones tool and drag across the ground to mark an area. Lower the cut level in View to see inside the ground.

**Develop:** no build step. Code is in `src/` as ES modules; game settings are JSON in `config/` (see
`config/README.md`). `npm test` runs the tests (Node 22 or later). See `CLAUDE.md` for the architecture, the rules
the crew follows, and the roadmap.
