// Shared setup for the Dragons and Treasures tests. Expected results in those tests come from research/dragons.md, cited as "D n".
import { expect } from "bun:test";
import { CARDS } from "../src/engine/cards.ts";
import {
  DEFAULT_RULINGS,
  applyAction,
  createGame,
  legalActions,
  terrainTiles,
} from "../src/engine/game.ts";
import type { Action, Dragon, Rulings, State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import type { GameMap, Terrain } from "../src/engine/map.ts";
import { OFFICIAL_MAPS } from "../src/engine/maps.ts";
import { overlayOptions } from "../src/mapgen/generate.ts";
import type { CellTest } from "./helpers.ts";

const NAMES = ["Ann", "Ben", "Cas", "Dee"];
const LANDSCAPES = ["jungle", "village", "water"];
const STANDABLE = ["jungle", "village", "water", "rubble", "basecamp"];
const OFFICIAL = OFFICIAL_MAPS.map((def) => buildMap(def));

// The four dragons (D 3.2), the terrain of each dragon's colour (D 4.1) and a plain card of each colour.
export const DRAGON_COLORS = ["purple", "green", "yellow", "blue"];
export const HOME: Record<string, Terrain> = {
  green: "jungle",
  yellow: "village",
  blue: "water",
  purple: "mountain",
};
export const CARD_OF: Record<string, string> = {
  green: "explorer",
  yellow: "traveler",
  blue: "sailor",
  purple: "cartographer",
};

// The new cards and cave tokens by engine id (D 3.1, D 3.4).
export const DRAGON_CARDS = ["flare_gun", "guide", "dragon_whisperer"];
export const TREASURE_CARDS = ["metal_detector"];
export const DRAGON_TOKENS = ["t_dragon", "t_vicinity"];
export const TREASURE_TOKENS = ["t_swap", "t_treasure2"];

// Official layouts built from terrain tiles only. D 4.1 and D 4.2 speak of terrain tiles at setup and do not say
// whether a terrain strip counts as one, so the setup tests stay off the layouts with strips.
export const PLAIN_MAPS = [
  "first-game",
  "hills-of-gold",
  "winding-paths",
  "witch-s-cauldron",
  "serpentine",
];

// A card with power 2 or more for each landscape, for a move of two spaces of cost 1.
export const TWO_STEPS: Record<string, string> = {
  jungle: "scout",
  village: "photographer",
  water: "captain",
};

// One place of a scene: a cell test, or a cell test with the earlier place the cell must touch. A plain cell test
// touches the place before it.
export type Place = CellTest | { touch: number; test: CellTest };

export interface DragonOptions {
  players?: number;
  seed?: number;
  rulings?: Partial<Rulings>;
  // The two modules. Default: both on.
  dragons?: boolean;
  treasures?: boolean;
  heroes?: boolean;
  caves?: boolean;
}

export interface DragonScene {
  state: State;
  cells: string[];
}

export interface SceneOptions extends DragonOptions {
  // The maps the scene is searched on. Default: the official layouts.
  maps?: Iterable<GameMap>;
  // The place player 0's piece stands on. Default: the first. null leaves every piece on its start space.
  stand?: number | null;
  // Let neighbouring places lie on two sides of a blockade spot. "open": every blockade was taken earlier by the last
  // player. "blocked": the blockades still stand.
  cross?: "open" | "blocked";
}

// Cell test: a space a piece can stand on, on a terrain tile after the starting tile, with no marker of another
// expansion on it.
export const ground: CellTest = (hex, _cell, map) =>
  STANDABLE.includes(hex.terrain) &&
  hex.piece >= 0 &&
  hex.piece !== startTile(map) &&
  !hex.finish &&
  hex.start === undefined &&
  !hex.skull &&
  hex.arrow === undefined &&
  !hex.shrine &&
  !hex.tavern;

// Cell test: a space a dragon can stand on, on a terrain tile after the starting tile: any terrain, mountains
// included (D 4.1), caves left out.
export const lair: CellTest = (hex, _cell, map) =>
  hex.piece >= 0 &&
  hex.piece !== startTile(map) &&
  !hex.finish &&
  hex.start === undefined &&
  !hex.cave &&
  !hex.tavern;

// Cell test: `test` passes and a blockade spot lies between the cell and place `index`.
export function across(test: CellTest, index: number): CellTest {
  return (hex, cell, map, chain) =>
    test(hex, cell, map, chain) && map.edgeSpot[`${chain[index]}|${cell}`] !== undefined;
}

// Switches the Dragons module on in a game set up without it, on a map with fewer terrain tiles than the four
// dragons need (D 4.1). The tests that use such a map place their dragons by hand.
export function addDragons(state: State): void {
  state.config.dragons = true;
  for (const id of DRAGON_CARDS) state.market.piles[id] = CARDS[id].copies;
}

// Cell test: `test` passes and the cell touches none of the places at `indexes`.
export function apart(test: CellTest, ...indexes: number[]): CellTest {
  return (hex, cell, map, chain) =>
    test(hex, cell, map, chain) &&
    indexes.every((index) => !map.adjacent[cell].includes(chain[index]));
}

// A place that must touch the earlier place `index` instead of the place before it.
export function at(index: number, test: CellTest): Place {
  return { touch: index, test: test };
}

// Cell test: a `ground` space that asks for 2 or more, so no starting card pays for it.
export function costly(): CellTest {
  return (hex, cell, map, chain) => ground(hex, cell, map, chain) && hex.cost >= 2;
}

// A new game with the Dragons and Treasures modules. Defaults: 3 players, seed 1, default rulings, both modules on.
export function dragonGame(map: GameMap, options: DragonOptions = {}): State {
  const dragons = options.dragons ?? true;
  const short = terrainTiles(map).length < DRAGON_COLORS.length;
  const state = createGame(map, {
    players: NAMES.slice(0, options.players ?? 3).map((name) => ({ name: name, bot: null })),
    caves: options.caves ?? false,
    seed: options.seed ?? 1,
    rulings: { ...DEFAULT_RULINGS, ...options.rulings },
    log: false,
    heroes: options.heroes,
    dragons: dragons && !short,
    treasures: options.treasures ?? true,
  });
  if (dragons && short) addDragons(state);

  return state;
}

// The legal actions that play a card to move the dragon of its colour.
export function dragonMoves(state: State): Extract<Action, { t: "dragon" }>[] {
  const out: Extract<Action, { t: "dragon" }>[] = [];
  for (const action of legalActions(state)) if (action.t === "dragon") out.push(action);

  return out;
}

// The legal action that plays the Dragon Whisperer, the Flare Gun or the dragon cave token `id` to put the dragon of
// one colour on `to`.
export function dragonPlay(state: State, id: string, color: string, to: string): Action {
  const found = legalActions(state).find(
    (action) => action.t === "play" && action.id === id && action.target === `${color}:${to}`,
  );
  if (!found) throw new Error(`${id} cannot move the ${color} dragon to ${to}`);

  return found;
}

// The spaces the card or cave token `id` may put the dragon of one colour on.
export function dragonPlays(state: State, id: string, color: string): string[] {
  const out: string[] = [];
  for (const action of legalActions(state)) {
    if (action.t !== "play" || action.id !== id || action.target === undefined) continue;
    const [aim, cell] = action.target.split(":");
    if (aim === color) out.push(cell);
  }

  return out;
}

// Asserts that the action is refused and that the refusal changes nothing on the table.
export function expectRefused(state: State, action: Action): void {
  const before = snapshot(state);
  expect(() => applyAction(state, action)).toThrow();
  expect(snapshot(state)).toBe(before);
}

// A space a dragon can stand on that is none of `from` and touches none of them, on the terrain tile `tile` when one
// is named.
export function farCell(map: GameMap, from: string[], tile?: number): string {
  const found = Object.keys(map.hexes).find(
    (cell) =>
      lair(map.hexes[cell], cell, map, []) &&
      (tile === undefined || map.hexes[cell].piece === tile) &&
      !from.includes(cell) &&
      !map.adjacent[cell].some((other) => from.includes(other)),
  );
  if (!found) throw new Error("no space lies far enough from the scene");

  return found;
}

// Cell test: a jungle, village or water space of the given cost that passes `ground`.
export function field(cost: number = 1): CellTest {
  return (hex, cell, map, chain) =>
    ground(hex, cell, map, chain) && LANDSCAPES.includes(hex.terrain) && hex.cost === cost;
}

// A space next to El Dorado and the El Dorado space it touches, off the cells in `avoid`.
export function gate(map: GameMap, avoid: string[]): [string, string] {
  for (const goal of map.finish) {
    for (const cell of map.adjacent[goal]) {
      if (!avoid.includes(cell) && ground(map.hexes[cell], cell, map, [])) return [cell, goal];
    }
  }
  throw new Error("no free space lies next to El Dorado");
}

// Puts treasure tokens in front of a player, as if lifted in earlier turns.
export function give(state: State, index: number, treasures: string[]): void {
  state.players[index].treasures = treasures.slice();
  state.players[index].lifted = treasures.length;
}

// The legal actions that lift a treasure by paying its cost.
export function lifts(state: State): Extract<Action, { t: "treasure" }>[] {
  const out: Extract<Action, { t: "treasure" }>[] = [];
  for (const action of legalActions(state)) if (action.t === "treasure") out.push(action);

  return out;
}

// The legal actions that move a piece of the acting player onto `cell`.
export function movesOnto(state: State, cell: string): Action[] {
  return pieceMoves(state).filter((action) => "to" in action && action.to === cell);
}

// Cell test: a space of any terrain but one that passes `test`. Default test: `lair`.
export function notTerrain(name: Terrain, test: CellTest = lair): CellTest {
  return (hex, cell, map, chain) => test(hex, cell, map, chain) && hex.terrain !== name;
}

// Cell test: `test` passes and the cell lies on another terrain tile than place `index`.
export function offTileOf(test: CellTest, index: number): CellTest {
  return (hex, cell, map, chain) =>
    test(hex, cell, map, chain) && hex.piece !== map.hexes[chain[index]].piece;
}

// Cell test: `test` passes and the cell lies on the same terrain tile as place `index`.
export function onTileOf(test: CellTest, index: number): CellTest {
  return (hex, cell, map, chain) =>
    test(hex, cell, map, chain) && hex.piece === map.hexes[chain[index]].piece;
}

// The legal actions that move a piece of the acting player onto another space.
export function pieceMoves(state: State): Action[] {
  return legalActions(state).filter((action) =>
    ["move", "native", "cards", "demon", "step"].includes(action.t),
  );
}

// A dragon colour of green, yellow or blue whose own terrain none of the cells has, so moving there gives no second step.
export function plainColor(map: GameMap, cells: string[]): string {
  const terrains = cells.map((cell) => map.hexes[cell].terrain);
  const found = ["green", "yellow", "blue"].find((color) => !terrains.includes(HOME[color]));
  if (!found) throw new Error("every dragon colour has its terrain among these cells");

  return found;
}

// The targets of the legal actions that play the card or cave token `id` for its text.
export function playsOf(state: State, id: string): string[] {
  const out: string[] = [];
  for (const action of legalActions(state)) {
    if (action.t === "play" && action.id === id) out.push(action.target ?? "");
  }

  return out;
}

// Puts a dragon on a space. Default: awake.
export function putDragon(
  state: State,
  color: string,
  cell: string,
  awake: boolean = true,
): Dragon {
  const dragon: Dragon = { color: color, hex: cell, awake: awake };
  state.dragons.push(dragon);

  return dragon;
}

// Puts a face-up treasure token on a space.
export function putTreasure(state: State, cell: string, id: string): void {
  state.treasures[cell] = id;
}

// Official layouts with a river of Dangers & Muisca laid on a terrain tile, one map per legal spot (D 4.4).
export function* riverMaps(): Generator<GameMap> {
  for (const def of OFFICIAL_MAPS) {
    for (let index = 1; index < def.placements.length; index++) {
      for (const placement of overlayOptions(def, "river_b", index)) {
        try {
          yield buildMap({ ...def, overlays: [placement] });
        } catch {
          continue;
        }
      }
    }
  }
}

// Cell test: `test` passes and the cell has the same terrain as place `index`.
export function sameTerrain(test: CellTest, index: number): CellTest {
  return (hex, cell, map, chain) =>
    test(hex, cell, map, chain) && hex.terrain === map.hexes[chain[index]].terrain;
}

// A game on the first map that has cells for every place, with no dragon and no treasure token on the route: each
// test puts its own. Player 0's piece stands on the first place unless `stand` says otherwise.
export function scene(places: Place[], options: SceneOptions = {}): DragonScene {
  for (const map of options.maps ?? OFFICIAL) {
    const cells = findCells(map, places, options.cross !== undefined);
    if (!cells) continue;
    const state = dragonGame(map, options);
    state.dragons = [];
    state.treasures = {};
    if (options.cross === "open") takeBlockades(state);
    const stand = options.stand === undefined ? 0 : options.stand;
    if (stand !== null) state.players[0].pieces[0].hex = cells[stand];

    return { state: state, cells: cells };
  }
  throw new Error("no map has the cells this test needs");
}

// The terrain tile the start spaces are on.
export function startTile(map: GameMap): number {
  return map.hexes[map.starts[0]].piece;
}

// Cell test: a space of one terrain that passes `test`. Default test: `lair`.
export function terrain(name: Terrain, test: CellTest = lair): CellTest {
  return (hex, cell, map, chain) => test(hex, cell, map, chain) && hex.terrain === name;
}

// The terrain tile a cell is on.
export function tileOf(map: GameMap, cell: string): number {
  return map.hexes[cell].piece;
}

// Cell test: `test` passes and the cell touches every place at `indexes`, with no blockade spot in between.
export function touching(test: CellTest, ...indexes: number[]): CellTest {
  return (hex, cell, map, chain) =>
    test(hex, cell, map, chain) &&
    indexes.every(
      (index) =>
        map.adjacent[cell].includes(chain[index]) &&
        map.edgeSpot[`${chain[index]}|${cell}`] === undefined,
    );
}

// Finds one cell per place. No cell repeats. Without `cross` no two touching places lie across a blockade spot.
function findCells(map: GameMap, places: Place[], cross: boolean): string[] | null {
  const extend = (found: string[]): string[] | null => {
    if (found.length === places.length) return found;
    const place = places[found.length];
    const test = typeof place === "function" ? place : place.test;
    const anchor =
      found.length === 0
        ? undefined
        : found[typeof place === "function" ? found.length - 1 : place.touch];
    for (const cell of anchor === undefined ? Object.keys(map.hexes) : map.adjacent[anchor]) {
      if (found.includes(cell)) continue;
      if (anchor !== undefined && !cross && map.edgeSpot[`${anchor}|${cell}`] !== undefined)
        continue;
      if (!test(map.hexes[cell], cell, map, found)) continue;
      const next = extend([...found, cell]);
      if (next) return next;
    }

    return null;
  };

  return extend([]);
}

// Everything on the table that a refused action must leave alone.
function snapshot(state: State): string {
  return JSON.stringify({
    players: state.players,
    dragons: state.dragons,
    treasures: state.treasures,
    blockades: state.blockades,
    removed: state.removed,
    usedTokens: state.usedTokens,
  });
}

// Hands every standing blockade to the last player, as if taken in earlier turns.
function takeBlockades(state: State): void {
  const last = state.players.length - 1;
  for (const blockade of state.blockades) {
    if (!blockade || blockade.owner !== null) continue;
    blockade.owner = last;
    state.players[last].blockades.push(blockade.number);
  }
}
