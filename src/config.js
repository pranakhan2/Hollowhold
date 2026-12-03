// Game settings live in /config as JSON so they can be tuned without touching code. See config/README.md.
import world from '../config/world.json' with { type: 'json' };
import blocks from '../config/blocks.json' with { type: 'json' };
import items from '../config/items.json' with { type: 'json' };
import nature from '../config/nature.json' with { type: 'json' };
import crew from '../config/crew.json' with { type: 'json' };
import view from '../config/view.json' with { type: 'json' };
import audio from '../config/audio.json' with { type: 'json' };

export const CFG = { world, blocks, items, nature, crew, view, audio };
