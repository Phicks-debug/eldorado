# El Dorado Simulator

A fan-made simulator of the board game The Quest for El Dorado (Reiner Knizia, Ravensburger). It has a rules engine for the base game and every expansion, a playable 2D board, scripted and neural bots, a map editor and generator with a balance score, and a batch simulator to find the best strategy on a map.

Not affiliated with or endorsed by Ravensburger or Reiner Knizia. You need the real game to know the cards and tiles by sight; this project models their rules.

## Features

- **Full rules**: base game with caves, Heroes & Hexes, Dangers & Muisca, and Dragons, Treasures & Mysteries. Pick expansions per game. Where printings disagree, the engine has a switch ("Rulebook readings").
- **Play**: you against bots, or bots only. Undo, restart with the same shuffle, saved games, adjustable bot speed.
- **Bots**: `rush`, `builder`, `thin`, `greedy`, `balanced` (searches its own turn), `tuned` (weights tuned by self-play) and `neural` (`balanced` with a deeper search plus a trained network that may overrule its discards and buys). On maps it never trained on, `neural` wins about 70% of games against `balanced`.
- **Maps**: the seven printed layouts, a tile-by-tile editor, a balance report for any map and a generator that searches for balanced maps. Heat-map layers show the best route, the cost of each space and the turns to El Dorado.
- **Simulate**: bots play a map many times and report rounds, win rate by bot and seat, and cards bought.
- **Checks**: about 1,100 tests that each cite the rule they check, and a Lean 4 model of the base rules that the engine is compared against.

## Quick start

Needs [bun](https://bun.sh) (tested with 1.4.2).

```sh
bun install
bun run start
```

Open http://localhost:4177 (`PORT=5000 bun run start` picks another port). Games and custom maps are saved in `eldorado.sqlite` next to the code; delete it to start clean.

## How to play

- **Play tab**: the map fills the screen, turned to fit, over a dock with your hand, the turn buttons and the market. Select a card, then click a highlighted space. Each hand card says what it can do now. Log opens the players, the last round and the log. "All actions" lists every legal action when the click flow does not cover one; point at a line and its spaces light up.
- **Controls**: Undo (also Ctrl+Z) takes back up to 60 actions, the end of your turn included. You may move after buying unless you switch that off in the New game dialog. Restart replays the game with the same or a new shuffle. Pause bots stops a bot game. Help lists the controls.
- **Seeds**: every new game gets its own shuffle seed. To replay one, set it under "Rulebook readings and seed" in the New game dialog.
- **Map editor**: the Maps tab shows the map over a tray of pieces. Every map can be changed, the official ones too: drag any piece on the map to move it, or drag a new one up from the tray. A terrain piece goes anywhere it covers no other piece. While you drag, the map, the route and the balance on the line over the board show the result. Click a piece to select it. R turns, F flips, Delete removes, the arrow keys move a terrain piece one space, Ctrl+Z takes a change back. Why opens the full report. An official map is saved as a copy.
- **Maps tab**: each Generate click moves to the next seed, and the bar under the board names the seed, so typing it back gives the same map. The generator skips a map with a passage one space wide, as no printed map has one.

## Expansions

- **Base game** with the Caves variant.
- **Heroes & Hexes**: familiars, heroes, curses, demons, the tavern and its terrain tiles.
- **Dangers & Muisca**: Muisca tribe cards and tokens, skulls, mountain passes, rapids, swamps and shrines. Lay the terrain pieces on a map in the Maps tab.
- **Dragons** and **Treasures**: switched on separately. Dragons needs a map with four terrain tiles besides the starting tile, one lair per dragon.
- **Mysteries**: a face-down valley tile on each terrain tile besides the start, turned face up when a piece stops next to it (or all face up, the rules' variant).

## Command line

```sh
bun run sim --map hills-of-gold --games 200 --bots balanced,rush,builder
```

- Add `--heroes on`, `--muisca on`, `--dragons on`, `--treasures on`, `--mysteries on`, `--valleys-up on`, `--caves off` or `--seed 7`.
- `--rulings polishDragons,sacrificeAnyTime` flips those readings, `--file map.json` plays a saved map, `--list` prints the map ids.
- `bun run train --generations 10 --games 280` tunes the `tuned` bot by self-play and writes `src/bot/tuned.json`.

### Neural bot

The shipped weights are in `src/bot/neural/weights.json`. To train again:

1. Make labels: `bun src/sim/rollouts.ts` (each label plays candidate moves out several times).
2. Export them: `bun src/sim/export-data.ts --labels <folders> --kinds end,buy --out <prefix>`.
3. Train: `tools/train/train.py` (PyTorch, training only; the bot itself runs in plain TypeScript).
4. Test against `balanced`: `bun src/sim/eval-net.ts --weights <file> --maps serpentine,swamplands --seeds 400`.

Training data and checkpoints are not in the repo. The method and every result are in the AI training doc.

## Development

```sh
bun test            # rulebook tests
bun run typecheck
bun run lint
bun run format
```

- `(cd lean && lake build) && bun scripts/lean-diff.ts` compares the engine with the Lean model of the base rules (movement, buying, cave tokens, end of turn) and builds its proofs. Needs Lean 4 from elan.
- `bun scripts/calibrate.ts deck|spaces|rounds [games]` re-measures the bot numbers the map rating is fitted to. Run it after a bot changes.
- `bun run data` rebuilds `src/data/` from `data/`.

## Layout

| Path | What |
| --- | --- |
| `src/engine/` | Cards, hex maps and the rules. `createGame`, `legalActions` and `applyAction` are the whole interface. |
| `src/bot/` | Scripted bots and the neural bot. |
| `src/mapgen/` | Map analysis, balance score and generator. |
| `src/sim/` | Batch simulation, command line and bot training. |
| `src/ui/`, `src/server.ts` | The web page and the small server that saves games and maps. |
| `data/` | Tile and layout data read from the rulebooks. |
| `tests/` | Rule tests; R, H, M and D cite the base, Heroes & Hexes, Muisca and Dragons docs. |
| `lean/` | Lean 4 model of the base rules. |
| `tools/train/` | PyTorch trainer for the neural bot. |

## Docs

The research and design docs are kept outside the repo: [index](https://qetx0vksgz8k.postplan.dev). Code comments cite them by their old paths:

| Cited as | Doc |
| --- | --- |
| `research/base-rules.md` | [Base game rules](https://erahfne2ghho.postplan.dev) |
| `research/base-tiles.md` | [Base tiles and printed layouts](https://8lewkt5da9oo.postplan.dev) |
| `research/heroes-hexes.md` | [Heroes & Hexes](https://xb9b6ecxpt8n.postplan.dev) |
| `research/muisca.md` | [Dangers & Muisca](https://jxcdfq3yjyur.postplan.dev) |
| `research/dragons.md` | [Dragons, Treasures & Mysteries](https://dy1jfmmw1fpr.postplan.dev) |
| `research/map-balance.md` | [Map balance score](https://j755reskiodc.postplan.dev) |
| `research/ai-training.md` | [AI training](https://tt8rmcua16r1.postplan.dev) and the [training progress report](https://a39dgftoqy1b.postplan.dev) |
| `research/REQUEST*.md` | The [original](https://9dk1mc9k4i7v.postplan.dev), [follow-up](https://pb2lmjfpql3d.postplan.dev) and [later](https://lmlxd1da5am7.postplan.dev) requests |
