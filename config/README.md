# Game settings

Each file here is plain JSON (no comments allowed). Change a number, reload the page, and the game uses it.
`npm test` checks these files for the mistakes that would otherwise break the game quietly.

## world.json

- `defaults`: what the World panel starts on. `size` is the map width in blocks and must be one of `sizes`.
  `mountains`, `forest` and `rivers` are 0 to 100. `waterLevel` is a block height from 20 to 42; the land's base
  height is 30, so values below 30 give mostly dry maps and 28 to 30 gives more lakes.
- `sizes`: the choices in the World size menu. Bigger maps take longer to build, especially on a phone.
- `terrain`: the shape of the land. Changing these changes every new world (saved worlds are unaffected).
  - `hills`: the rolling of the lowlands. `height` in blocks, `frequency` (smaller is broader hills) and `octaves`
    (1 to 4; more adds smaller bumps, and with them more single-block steps).
  - `plains.reach`: rises and dips of less than about this many blocks around the base height are pressed flatter,
    which spreads the middle of the map into open country. 0 switches it off.
  - `plateaus`: gathers the land into flat levels. `step` is the height between levels in blocks, `rise` the share
    of the way between two levels that the climb takes (smaller is wider flats and steeper banks, 1 is no flats),
    `strength` from 0 (off) to 1. Mountains are left alone.
  - `rivers`: `valleyWidth` and `channelWidth` are multiples of the river's own width: the valley is the broad
    dip that brings the land down to a flood plain `plainHeight` blocks above the water (`valleyStrength` is how
    firmly, 1 or more), and the channel is the narrow cut that holds the water, `depth` blocks deep in the middle.
    A narrow valley with a high `plainHeight` gives rivers in canyons; a wide one gives low banks.

## blocks.json

One entry per diggable block: `stone`, `coal`, `iron`, `gold`, `snow`, `sand`, `gravel`, `dirt`, `grass`, `clay`,
and the two the crew builds, `brick` (stone bricks) and `wood` (wooden planks). Built blocks give back what they
were built from every time, so taking a wall down loses nothing. `door` and `window` are decorations: they cost
nothing to fit, so they drop nothing.

- `digTime`: seconds a person spends digging it.
- `drop`: the item it leaves behind, by its id in `items.json`. Leave it out for no drop.
- `dropChance`: from 0 to 1, default 1. Stone drops a stone half the time.

## items.json

The item catalogue as a tree of categories. An item (a leaf, with no `kids`) gets every property of the categories
above it, and its own values win. Properties:

- `name`: shown in the game.
- `cap`: how many piles of it fit on one stockpile tile.
- `m`: which 3D model draws it: 3 logs, 4 stone, 5 coal, 6 iron, 7 gold, 9 berries basket.
- `builds`: the block one of these makes when the crew builds with it (`brick` from stone, `wood` from logs), by
  its name in `blocks.json`. Items without it can't be built with.
- `edible`, `nutrition`, `spoils` (seconds): food properties, for hunger later. Not used yet.

To add a food, add a leaf in the right branch, for example in `vegetable`:
`"carrot": { "name": "Carrots", "m": 9 }`.

## nature.json

- `trees.heightScale`, `trees.canopyScale`: shrink every tree's height and canopy width, so people stay visible
  in dense forest.
- `trees.kinds`: height and canopy radius of pine, oak and birch. The three kinds and their order are fixed,
  because each has its own model.
- `bushes.regrowSeconds`: game seconds before a picked berry bush is ripe again.

## crew.json

- `size`: how many people start in a new world. `names` needs at least this many different names.
- `walkSpeed`: blocks per second. `drawScale`: how big people are drawn.
- `swimSpeed`: blocks per second across the top layer of water. `swimCost`: how much a swum step counts against a
  walked one when choosing a path (2.5 means a bridge up to two and a half times longer is taken instead).
  `swimSink`: how far a swimmer floats below their usual height, in blocks (0.85 puts the water line about chest-high).
- `work`: seconds to fell a tree, pick a bush, build a block, and dig a block that has no `digTime`.
- `jobs.giveUpSeconds`: how long a digger waits for someone to step off a block before giving the job up.
- `jobs.rescanSeconds`, `jobs.maxRescanSeconds`: when someone finds no work they can reach, they look again after
  `rescanSeconds`, then twice as long after each further miss, up to `maxRescanSeconds`. Any order from the player
  makes everyone look again at once. Each failed look searches everywhere that person can reach, which is costly on a phone.
- `jobs.maxMarkedBlocks`: the most blocks that can be marked for digging at once.
- `jobs.sectorArea`: big digs are split into one strip per person, one strip per this many columns.
- `jobs.reachCellsPerUpdate`: while digs are marked, the crew works out every few seconds where it can walk (to
  tell which marked blocks anyone can reach). That flood is spread over several frames, this many cells per
  update; higher finishes sooner, lower keeps each frame shorter on slow phones.
- `skins`, `hairColours`, `shirts`, `trousers`: colour choices as `[red, green, blue]`, each 0 to 255.

## view.json

- `ghostOpacity`: how visible the terrain above the cut level is, from 0 to 1.
- `maxPixelRatio`: the most screen pixels drawn per CSS pixel. 2 is sharp; 1 is faster on a weak phone.
- `smoothing.strength`: how much the corners of the terrain are eased toward their neighbours when it is drawn,
  from 0 (square blocks) to 1 (a one-block step melts into an even ramp). Around 0.7 steps become slopes while
  single blocks and holes can still be made out. It changes only the drawing: the blocks, where people can walk
  and what digging gives are the same at any value. Water banks and built blocks always stay square.
- `skyLight`: how much open sky darkens the terrain (baked into the blocks, like the corner shading). Each corner
  looks at the space in front of it; `openUpTo` is the share of that space that can be solid and still count as
  fully open (so ordinary hills stay lit), `enclosedFrom` the share at which it is fully enclosed and as dark as
  `darkest` (0.5 is half brightness). Tunnels, pits, gorges and the foot of cliffs fall in between.
- `sky`: the sky and the light. Colours are `[red, green, blue]` from 0 to 1.
  - `sunDirection`: where the sun is (it is normalised; y is up). It also lights the terrain, so moving it moves
    the shading too.
  - `sunColour`: the colour of the sun disc and its glow.
  - `zenith`, `horizon`: the sky straight up and at the horizon. Distant terrain fades into `horizon`.
  - `cloudCover`: 0 is a clear sky, 1 nearly overcast.
  - `cloudSpeed`: how fast clouds drift (1 is a gentle breeze, 0 stops them).
  - `cloudDrop`, `sunDrop`: how many degrees lower than they really are the clouds and the sun disc are drawn. The
    camera usually looks well down at the map (the top of the screen is about 16° below the horizon at the starting
    tilt), so without this the clouds and sun would only show when the camera is tilted up to the horizon. The light
    on the terrain still comes from `sunDirection`. With the sun about 40° up, a `sunDrop` of 66 puts the disc in the
    sky behind the map when you turn to face it.

## audio.json

Effects and ambience are made in code; only the music is a file. The player's own volume choices are saved on the
device and override `musicVolume`, `effectsVolume` and `ambienceVolume`, which only set the starting values (0 to 100).

- `music`: the track that loops in the background, as a path from the game's folder. Leave it out for no music.
  Music volume is linear: 25 plays it at a quarter of full volume.

- `hearingDistance`: how far from the camera, in blocks, a sound stays at full volume. Smaller makes the crew quieter
  when you zoom out.
- `pitchVariation`: random pitch change per sound (0.08 = up to 8%), so repeats don't sound mechanical.
- `maxVoices`: the most effects playing at once.
- `effects`: one entry per event: `dig` (each tool strike), `break` (block dug out), `chop` (axe strike), `creak`
  (tree starts to fall), `fall` (tree lands), `forage` (berries picked), `drop` (item set down). `volume` is 0 to 1,
  `cooldown` is the shortest gap in seconds between two of that sound, `maxVoices` is how many can overlap.
- `ambience`: loudness of the wind, the birds (more near forest) and the drips (only when the cut level is
  underground), each 0 to 1.
