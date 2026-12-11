// Shared setup for the rule tests. Expected results in the tests come from research/base-rules.md, cited as "R n".
import { expect } from "bun:test";
import type { Sym } from "../src/engine/cards.ts";
import { DEFAULT_RULINGS, applyAction, createGame, legalActions } from "../src/engine/game.ts";
import type { Action, State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import type { GameMap, Hex, Terrain } from "../src/engine/map.ts";
import { OFFICIAL_MAPS, officialMap } from "../src/engine/maps.ts";
import fixtures from "./layout-fixtures.json";

const NAMES = ["Ann", "Ben", "Cas", "Dee"];
const STANDABLE = ["jungle", "village", "water", "rubble", "basecamp"];

// The weakest card that pays for a landscape hex of each terrain and cost (R 2, R 3.1).
const PAYING_CARDS: Record<string, string[]> = {
  jungle: ["", "explorer", "scout", "trailblazer"],
  village: ["", "traveler", "photographer", "journalist", "millionaire"],
  water: ["", "sailor", "captain", "captain"],
};

// The symbol that pays for each landscape terrain (R 5.1).
const SYMBOLS: Record<string, Sym> = { jungle: "machete", village: "coin", water: "paddle" };

// The six blockades by printed number (R 7.1).
export const BLOCKADE_TABLE: Record<number, { terrain: Terrain; cost: number }> = {
  1: { terrain: "jungle", cost: 1 },
  2: { terrain: "village", cost: 1 },
  3: { terrain: "rubble", cost: 1 },
  4: { terrain: "water", cost: 1 },
  5: { terrain: "jungle", cost: 2 },
  6: { terrain: "rubble", cost: 2 },
};

export const LAYOUTS = fixtures as unknown as LayoutFixture[];

// Decides whether a cell fits a place in a chain. `chain` holds the cells already chosen before it.
export type CellTest = (hex: Hex, cell: string, map: GameMap, chain: string[]) => boolean;

// One layout hex in the fixture: global q, global r, tile letter, local q, local r, terrain, cost, cave.
export type FixtureHex = [number, number, string, number, number, string, number | null, boolean];

export interface Crossing {
  state: State;
  spot: number;
  from: string;
  to: string;
}

export interface GameOptions {
  map?: string;
  players?: number;
  caves?: boolean;
  seed?: number;
}

export interface LayoutFixture {
  id: string;
  hexes: FixtureHex[];
  finish: [number, number, string, number][];
  seams: SeamFixture[];
}

export interface Scene {
  state: State;
  cells: string[];
}

export interface SeamFixture {
  from: string;
  to: string;
  blockade: boolean;
  pairs: [[number, number], [number, number]][];
}

// Cell test: any cell a piece can stand on that is not a start or finish space.
export const open: CellTest = (hex) => !hex.finish && STANDABLE.includes(hex.terrain);

// Cell test: a jungle, village or water cell of cost 1.
export const landscape: CellTest = (hex) => hex.terrain in SYMBOLS && hex.cost === 1 && !hex.finish;

// Cell test: a mountain without a cave.
export const mountain: CellTest = (hex) => hex.terrain === "mountain" && !hex.cave;

// Every action that would put a piece on `cell` right now.
export function actionsInto(state: State, cell: string): Action[] {
  return legalActions(state).filter((action) => "to" in action && action.to === cell);
}

// Number of cards in the whole game: every pile and hand, the market and the cards removed from the game.
export function cardTotal(state: State): number {
  let total = state.removed.length;
  for (const count of Object.values(state.market.piles)) total += count;
  for (const player of state.players) {
    total += player.draw.length + player.hand.length + player.discard.length + player.played.length;
  }

  return total;
}

// The weakest card that can enter a landscape hex.
export function cardFor(hex: Hex): string {
  const card = PAYING_CARDS[hex.terrain]?.[hex.cost];
  if (!card) throw new Error(`no single card pays for ${hex.terrain} ${hex.cost}`);

  return card;
}

// Caves next to a cell.
export function cavesNear(map: GameMap, cell: string): string[] {
  return map.adjacent[cell].filter((other) => map.hexes[other].cave === true);
}

// Finds a blockade spot with a cell on each side that pass the tests, puts player 0's piece on the `from` cell and
// places the numbered blockade there. Tries every official layout.
export function crossing(
  fromTest: CellTest,
  toTest: CellTest,
  blockade: number,
  options: GameOptions = {},
): Crossing {
  for (const id of mapIds(options)) {
    const state = newGame({ ...options, map: id });
    for (let spot = 0; spot < state.map.spots.length; spot++) {
      for (const [a, b] of state.map.spots[spot].edges) {
        for (const [from, to] of [
          [a, b],
          [b, a],
        ]) {
          if (!fromTest(state.map.hexes[from], from, state.map, [])) continue;
          if (!toTest(state.map.hexes[to], to, state.map, [from])) continue;
          state.players[0].pieces[0].hex = from;
          setBlockade(state, spot, blockade);

          return { state: state, spot: spot, from: from, to: to };
        }
      }
    }
  }
  throw new Error("no official layout has the blockade crossing this test needs");
}

// Ends the turn of the player to move, keeping every hand card.
export function endTurn(state: State): void {
  applyAction(state, { t: "end", discard: [] });
}

// Asserts that the action is refused and that the refusal leaves the pieces where they were.
export function expectIllegal(state: State, action: Action): void {
  const before = JSON.stringify(state.players.map((player) => player.pieces));
  expect(() => applyAction(state, action)).toThrow();
  expect(JSON.stringify(state.players.map((player) => player.pieces))).toBe(before);
}

// Finds adjacent cells that pass the tests in order. No cell repeats and no step crosses a blockade spot.
export function findChain(map: GameMap, tests: CellTest[]): string[] | null {
  const extend = (chain: string[]): string[] | null => {
    if (chain.length === tests.length) return chain;
    const last = chain[chain.length - 1];
    const options = last === undefined ? Object.keys(map.hexes) : map.adjacent[last];
    for (const cell of options) {
      if (chain.includes(cell)) continue;
      if (last !== undefined && map.edgeSpot[`${last}|${cell}`] !== undefined) continue;
      if (!tests[chain.length](map.hexes[cell], cell, map, chain)) continue;
      const found = extend([...chain, cell]);
      if (found) return found;
    }

    return null;
  };

  return extend([]);
}

// Cell test: a landscape, rubble or base camp cell of one terrain, with the given cost when one is named.
export function land(terrain: Terrain, cost?: number): CellTest {
  return (hex) =>
    hex.terrain === terrain && !hex.finish && (cost === undefined || hex.cost === cost);
}

// Plays a card or cave token as the symbol of the landscape hex `to` and moves the piece of the player to move there.
export function moveTo(state: State, id: string, to: string, piece: number = 0): void {
  applyAction(state, {
    t: "move",
    id: id,
    sym: SYMBOLS[state.map.hexes[to].terrain],
    piece: piece,
    to: to,
  });
}

// A new game on an official layout. Defaults: first game, 3 players, no caves, seed 1.
export function newGame(options: GameOptions = {}): State {
  return createGame(buildMap(officialMap(options.map ?? "first-game")), {
    players: NAMES.slice(0, options.players ?? 3).map((name) => ({ name: name, bot: null })),
    caves: options.caves ?? false,
    seed: options.seed ?? 1,
    rulings: DEFAULT_RULINGS,
    log: false,
  });
}

// A game on the first official layout that has a chain of cells passing the tests. Player 0's piece stands on the first cell.
export function scene(tests: CellTest[], options: GameOptions = {}): Scene {
  for (const id of mapIds(options)) {
    const state = newGame({ ...options, map: id });
    const cells = findChain(state.map, tests);
    if (!cells) continue;
    state.players[0].pieces[0].hex = cells[0];

    return { state: state, cells: cells };
  }
  throw new Error("no official layout has the terrain this test needs");
}

// Puts a face-up blockade with the given printed number on a spot.
export function setBlockade(state: State, spot: number, blockade: number): void {
  state.blockades[spot] = {
    number: blockade,
    terrain: BLOCKADE_TABLE[blockade].terrain,
    cost: BLOCKADE_TABLE[blockade].cost,
    owner: null,
  };
}

// Stops the movement of the current card when the engine is still waiting for more steps.
export function settle(state: State): void {
  if (state.turn.active) applyAction(state, { t: "stop" });
}

function mapIds(options: GameOptions): string[] {
  return options.map ? [options.map] : OFFICIAL_MAPS.map((def) => def.id);
}
