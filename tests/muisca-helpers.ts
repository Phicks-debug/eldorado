// Shared setup for the Dangers & Muisca tests. Expected results in those tests come from research/muisca.md, cited as "M n".
import { SYMBOLS } from "../src/engine/cards.ts";
import { DEFAULT_RULINGS, applyAction, createGame, legalActions } from "../src/engine/game.ts";
import type { Action, Rulings, State } from "../src/engine/game.ts";
import { DIRS, key, parse } from "../src/engine/hex.ts";
import { buildMap, placeHexes } from "../src/engine/map.ts";
import type { GameMap, MapDef, Placement } from "../src/engine/map.ts";
import { OFFICIAL_MAPS, officialMap } from "../src/engine/maps.ts";
import { endOptions, joinOptions, overlayOptions } from "../src/mapgen/generate.ts";
import { expectIllegal, findChain, open } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";

const NAMES = ["Ann", "Ben", "Cas", "Dee"];
const LANDSCAPES = ["jungle", "village", "water"];
// How many ways of joining the piece after the skull strip are tried for each position of the strip.
const NEXT_TRIES = 4;

// The eight Muisca tribe cards by engine id (M 3.1) and the two kinds of Muisca cave token (M 3.2).
export const MUISCA_CARDS = [
  "sugamu",
  "tanduma",
  "motavita",
  "tesquesu",
  "nompani",
  "hanzahu",
  "quesusa",
  "nemequene",
];
export const MUISCA_TOKENS = ["t_muisca_any", "t_muisca_own"];

// The four shrine pieces by colour (M 5).
export const SHRINE_TILES: Record<string, string> = {
  yellow: "shrine_yellow",
  green: "shrine_green",
  blue: "shrine_blue",
  purple: "shrine_purple_face_1",
};

export interface MuiscaOptions {
  players?: number;
  seed?: number;
  rulings?: Partial<Rulings>;
  // Play with the Muisca tribe cards and cave tokens. Default: on.
  muisca?: boolean;
  heroes?: boolean;
  caves?: boolean;
  // Lay the piece next to the route instead of on top of a terrain tile (M 4.3 names both ways).
  beside?: boolean;
}

export interface MuiscaScene {
  state: State;
  cells: string[];
}

// Cell test: a space a piece can stand on with no skull, no current and no shrine, off the start and finish spaces.
export const calm: CellTest = (hex, cell, map, chain) =>
  open(hex, cell, map, chain) && !hex.skull && hex.arrow === undefined && !hex.shrine;

// Cell test: a space with a skull (M 4.1).
export const skull: CellTest = (hex) => hex.skull === true;

// Every placement of a piece next to the route: no space of it lies on the route and at least one touches it.
export function besideOptions(def: MapDef, tile: string): Placement[] {
  const map = buildMap(def);
  const seen = new Set<string>();
  const out: Placement[] = [];
  for (const cell of Object.keys(map.hexes)) {
    const { q, r } = parse(cell);
    for (let rot = 0; rot < 6; rot++) {
      for (const local of placeHexes({ tile: tile, q: 0, r: 0, rot: rot }, -3)) {
        for (const [dq, dr] of DIRS) {
          const placement = { tile: tile, q: q + dq - local.q, r: r + dr - local.r, rot: rot };
          const id = `${placement.q},${placement.r},${rot}`;
          if (seen.has(id)) continue;
          seen.add(id);
          const free = placeHexes(placement, -3).every(
            (hex) => map.hexes[key(hex.q, hex.r)] === undefined,
          );
          if (free) out.push(placement);
        }
      }
    }
  }

  return out;
}

// Cell test: a jungle, village or water cell of the given cost that passes `calm`.
export function calmLand(cost: number = 1): CellTest {
  return (hex, cell, map, chain) =>
    calm(hex, cell, map, chain) && LANDSCAPES.includes(hex.terrain) && hex.cost === cost;
}

// Asserts that the acting player may not end the turn now (M 4.1).
export function expectNoEnd(state: State): void {
  expectIllegal(state, { t: "end", discard: [] });
}

// Asserts that the card or token cannot move the piece onto `cell`, whichever symbol it is played as.
export function expectNoMove(state: State, id: string, cell: string, copy?: string): void {
  for (const sym of SYMBOLS) {
    expectIllegal(state, { t: "move", id: id, sym: sym, piece: 0, to: cell, copy: copy });
  }
}

// The cell the white arrow of a rapids space points to. It may lie off the map.
export function flow(map: GameMap, cell: string): string {
  const hex = map.hexes[cell];
  if (hex.arrow === undefined) throw new Error(`${cell} is not a rapids space`);
  const [dq, dr] = DIRS[hex.arrow];

  return key(hex.q + dq, hex.r + dr);
}

// Cell test: a rapids space whose arrow points to a cell that passes `test`, with no blockade spot between them.
export function flowsOnto(test: CellTest): CellTest {
  return (hex, cell, map, chain) => {
    if (hex.arrow === undefined) return false;
    const to = flow(map, cell);
    const next = map.hexes[to];
    if (!next || chain.includes(to) || map.edgeSpot[`${cell}|${to}`] !== undefined) return false;

    return test(next, to, map, [...chain, cell]);
  };
}

// Plays the card or cave token `id` to move the piece of the player to move onto `cell`, with the symbol the engine offers.
export function moveInto(state: State, cell: string, id: string): void {
  const moves = movesInto(state, cell, id);
  if (moves.length === 0) throw new Error(`${id} cannot move a piece onto ${cell}`);
  applyAction(state, moves[0]);
}

// Every legal move that puts a piece on `cell` by playing the card or cave token `id` for its power.
export function movesInto(state: State, cell: string, id: string): Action[] {
  return legalActions(state).filter(
    (action) => action.t === "move" && action.to === cell && action.id === id,
  );
}

// A new game with Dangers & Muisca. Defaults: 3 players, seed 1, default rulings, Muisca cards on, no caves.
export function muiscaGame(map: GameMap, options: MuiscaOptions = {}): State {
  return createGame(map, {
    players: NAMES.slice(0, options.players ?? 3).map((name) => ({ name: name, bot: null })),
    caves: options.caves ?? false,
    seed: options.seed ?? 1,
    rulings: { ...DEFAULT_RULINGS, ...options.rulings },
    log: false,
    heroes: options.heroes,
    muisca: options.muisca ?? true,
  });
}

// A game on an official layout with one Dangers & Muisca piece laid on it, on the first legal spot that gives a chain
// of cells passing the tests. Player 0's piece stands on the first cell of the chain.
export function overlayScene(
  tile: string,
  tests: CellTest[],
  options: MuiscaOptions = {},
): MuiscaScene {
  for (const def of OFFICIAL_MAPS) {
    for (const placement of spotsFor(def, tile, options.beside === true)) {
      const found = sceneOn({ ...def, overlays: [placement] }, tests, options);
      if (found) return found;
    }
  }
  throw new Error(`no official layout has a spot for ${tile} that gives the cells this test needs`);
}

// The first official layout with all four shrines laid on its terrain tiles, one per tile where the route is long enough.
export function shrineMap(): GameMap {
  const overlays: Placement[] = [];
  const def: MapDef = { ...officialMap("first-game"), overlays: overlays };
  Object.values(SHRINE_TILES).forEach((tile, at) => {
    const index = 1 + (at % (def.placements.length - 1));
    const spots = overlayOptions(def, tile, index);
    if (spots.length === 0) throw new Error(`no spot for ${tile}`);
    overlays.push(spots[0]);
  });

  return buildMap(def);
}

// A game on a route built with the skull strip as one of its terrain pieces (M 4.1 setup), without blockades, on the
// first such route that gives a chain of cells passing the tests. Player 0's piece stands on the first cell.
export function skullStripScene(tests: CellTest[], options: MuiscaOptions = {}): MuiscaScene {
  const start: Placement[] = [{ tile: "B", q: 0, r: 0, rot: 0 }];
  const first = joinsOf(start, "C")[0];
  for (const strip of joinsOf([...start, first], "skull_strip")) {
    for (const next of joinsOf([...start, first, strip], "K").slice(0, NEXT_TRIES)) {
      const placements = [...start, first, strip, next];
      const ends = endOptions(placements);
      if (ends.length === 0) continue;
      const def: MapDef = {
        id: "skull-strip-route",
        name: "Skull strip route",
        placements: placements,
        end: ends[0],
        blockadeSpots: [],
      };
      const found = sceneOn(def, tests, options);
      if (found) return found;
    }
  }
  throw new Error("no route with the skull strip gives the cells this test needs");
}

// A game on an official layout without any Dangers & Muisca piece, on the first layout with a chain of cells passing
// the tests. Player 0's piece stands on the first cell. Used for the Muisca tribe cards.
export function tribeScene(tests: CellTest[], options: MuiscaOptions = {}): MuiscaScene {
  for (const def of OFFICIAL_MAPS) {
    const found = sceneOn(def, tests, options);
    if (found) return found;
  }
  throw new Error("no official layout has the terrain this test needs");
}

// Every way to join `tile` to the last placed piece, over all six rotations.
function joinsOf(placements: Placement[], tile: string): Placement[] {
  const out: Placement[] = [];
  for (let rot = 0; rot < 6; rot++) out.push(...joinOptions(placements, tile, rot));

  return out;
}

// A game on the map of `def` when it has a chain of cells passing the tests, or null. Player 0 stands on the first cell.
function sceneOn(def: MapDef, tests: CellTest[], options: MuiscaOptions): MuiscaScene | null {
  let map: GameMap;
  try {
    map = buildMap(def);
  } catch {
    return null;
  }
  const cells = findChain(map, tests);
  if (!cells) return null;
  const state = muiscaGame(map, options);
  state.players[0].pieces[0].hex = cells[0];

  return { state: state, cells: cells };
}

// The places a piece is tried on: on top of each terrain piece after the start tile, or next to the route.
function spotsFor(def: MapDef, tile: string, beside: boolean): Placement[] {
  if (beside) return besideOptions(def, tile);
  const out: Placement[] = [];
  for (let index = 1; index < def.placements.length; index++)
    out.push(...overlayOptions(def, tile, index));

  return out;
}
