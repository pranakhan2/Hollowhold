# Vendored libraries

Third-party code the game loads, copied in so there is no build step and the installed app works offline.

- `three/`: [three.js](https://threejs.org) 0.185.0 (r185), MIT licence (`three/LICENSE`). The two minified files
  are `build/three.module.min.js` and `build/three.core.min.js` from the `three` package on npm, unchanged. r185 is
  the last release that ships minified builds; later ones would need a bundler to minify.
  To update: `npm pack three@<version>`, copy those two files and `LICENSE` here, then run `npm run smoke`.
  Only `src/render/three.js` imports it.
