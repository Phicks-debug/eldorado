// Mysteries module of Dragons, Treasures & Mysteries. Expected results come from research/dragons.md 3.4 and 4.3,
// cited as "D n", and the tile data from data/dragons-tiles.json.
import { describe, expect, test } from "bun:test";
import { STRATEGIES, chooseAction } from "../src/bot/bot.ts";
import {
  DEFAULT_RULINGS,
  actor,
  applyAction,
  createGame,
  legalActions,
  terrainTiles,
} from "../src/engine/game.ts";
import type { Action, State } from "../src/engine/game.ts";
import { key, neighbours, rotate } from "../src/engine/hex.ts";
import { buildMap } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { loadState, saveState } from "../src/engine/serialize.ts";
import { VALLEYS, owlTurns, valleyCells } from "../src/engine/valleys.ts";
import type { Valley } from "../src/engine/valleys.ts";

const SYMBOL: Record<string, "machete" | "coin" | "paddle"> = {
  jungle: "machete",
  village: "coin",
  water: "paddle",
};
const PLAIN_CARD: Record<string, string> = {
  jungle: "explorer",
  village: "traveler",
  water: "sailor",
};

describe("setup (D 4.3)", () => {
  test("one face-down valley tile covers 7 spaces of each terrain tile besides the start", () => {
    const state = game("hills-of-gold", 1);
    const homes = terrainTiles(state.map);

    expect(state.valleys.length).toBe(Math.min(homes.length, 9));
    expect(new Set(state.valleys.map((valley) => valley.tile)).size).toBe(state.valleys.length);
    const tiles = state.valleys.map((valley) => state.map.hexes[valley.center].piece);
    expect(new Set(tiles).size).toBe(tiles.length);
    for (const valley of state.valleys) {
      expect(valley.rot).toBeNull();
      const cells = valleyCells(valley);
      expect(cells.every((cell) => state.map.hexes[cell]?.mist === true)).toBe(true);
      expect(new Set(cells.map((cell) => state.map.hexes[cell].piece)).size).toBe(1);
      expect(homes).toContain(state.map.hexes[valley.center].piece);
    }
  });

  test("the variant lays every valley tile face up from the start", () => {
    const state = game("hills-of-gold", 1, { valleysUp: true });

    expect(state.valleys.length).toBeGreaterThan(0);
    expect(Object.values(state.map.hexes).some((hex) => hex.mist)).toBe(false);
    for (const valley of state.valleys) {
      expect(valley.rot).not.toBeNull();
      expect(valleyCells(valley).every((cell) => state.map.hexes[cell].valley)).toBe(true);
    }
  });

  test("dragons and treasures only go on uncovered spaces", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const state = game("hills-of-gold", seed, { dragons: true, treasures: true });
      for (const dragon of state.dragons) expect(state.map.hexes[dragon.hex].mist).toBeUndefined();
      for (const cell of Object.keys(state.treasures))
        expect(state.map.hexes[cell].mist).toBeUndefined();
    }
  });
});

describe("a face-down valley tile (D 4.3)", () => {
  test("no piece may move onto it", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const state = game("hills-of-gold", seed);
      for (const player of state.players) player.hand = ["native", "scout", "photographer"];
      for (const action of legalActions(state))
        if ("to" in action) expect(state.map.hexes[action.to].mist).toBeUndefined();
    }
  });

  test("a piece that stops next to it turns it face up with the owl next to the piece", () => {
    const { state, valley, from, to } = approach();
    const terrain = state.map.hexes[to].terrain;
    state.players[0].pieces[0].hex = from;
    state.players[0].hand = [PLAIN_CARD[terrain]];
    applyAction(state, {
      t: "move",
      id: PLAIN_CARD[terrain],
      sym: SYMBOL[terrain],
      piece: 0,
      to: to,
    });
    if (state.turn.pending[0]?.kind === "valley") applyAction(state, legalActions(state)[0]);

    expect(valley(state).rot).not.toBeNull();
    expect(valleyCells(valley(state)).every((cell) => state.map.hexes[cell].valley)).toBe(true);
    expect(neighbours(to)).toContain(owlCell(valley(state)));
  });
});

describe("turning the tile (D 4.3)", () => {
  // valley_1 has its owl on (-1, 1) when not turned. A piece on (-1, 2) touches (-1, 1) and (0, 1); five turns
  // clockwise bring the owl from (-1, 1) to (0, 1).
  test("a piece that touches two spaces of the tile has two turns to choose from", () => {
    const valley: Valley = { tile: "valley_1", center: key(0, 0), rot: null };

    expect(owlTurns(valley, key(-1, 2))).toEqual([0, 5]);
    expect(owlTurns(valley, key(-2, 2))).toEqual([0]);
  });
});

describe("Valley Path cave token (D 3.4)", () => {
  test("moves up to two spaces, only onto spaces of a valley tile", () => {
    const { state, to, cells } = faceUpApproach();
    state.players[0].pieces[0].hex = to;
    state.players[0].hand = [];
    state.players[0].tokens = ["t_valley"];
    const first = legalActions(state).filter(
      (action): action is Extract<Action, { t: "native" }> =>
        action.t === "native" && action.id === "t_valley",
    );

    expect(first.length).toBeGreaterThan(0);
    for (const action of first) expect(cells).toContain(action.to);
    applyAction(state, first[0]);
    const second = legalActions(state).flatMap((action) =>
      action.t === "step" ? [action.to] : [],
    );
    for (const cell of second) expect(cells).toContain(cell);
    for (const cell of [...first.map((action) => action.to), ...second])
      expect(state.map.hexes[cell].terrain).not.toBe("mountain");
  });
});

test("a saved game keeps its valley tiles face down and face up", () => {
  const { state, valley, from, to } = approach();
  const terrain = state.map.hexes[to].terrain;
  state.players[0].pieces[0].hex = from;
  state.players[0].hand = [PLAIN_CARD[terrain]];
  applyAction(state, {
    t: "move",
    id: PLAIN_CARD[terrain],
    sym: SYMBOL[terrain],
    piece: 0,
    to: to,
  });
  if (state.turn.pending[0]?.kind === "valley") applyAction(state, legalActions(state)[0]);
  const loaded = loadState(saveState(state));

  expect(loaded.valleys).toEqual(state.valleys);
  expect(loaded.map.hexes).toEqual(state.map.hexes);
  expect(valley(loaded).rot).not.toBeNull();
});

test("bot games with face-down valley tiles finish and turn tiles face up", () => {
  const map = buildMap(officialMap("hills-of-gold"));
  let revealed = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const state = createGame(map, {
      players: ["balanced", "builder", "rush"].map((bot) => ({ name: bot, bot: bot })),
      caves: true,
      seed: seed,
      rulings: DEFAULT_RULINGS,
      log: false,
      mysteries: true,
    });
    for (let step = 0; !state.over && step < 20000; step++) {
      const seat = actor(state);
      const hidden = state.valleys.map((valley) => valley.rot === null);
      const bot = state.players[seat].bot as string;
      applyAction(state, chooseAction(state, bot, STRATEGIES[bot]), true);
      for (const piece of state.players.flatMap((player) => player.pieces))
        if (piece.hex !== null) expect(state.map.hexes[piece.hex].mist).toBeUndefined();
      state.valleys.forEach((valley, at) => {
        if (!hidden[at] || valley.rot === null) return;
        revealed++;
        const pieces = state.players[seat].pieces.flatMap((piece) =>
          piece.hex === null ? [] : [piece.hex],
        );
        expect(pieces.some((cell) => neighbours(cell).includes(owlCell(valley)))).toBe(true);
      });
    }

    expect(state.over).toBe(true);
  }
  expect(revealed).toBeGreaterThan(0);
}, 60000);

// A game with face-down valley tiles, the cell next to one where a piece can stop, and a cell one step before it.
function approach(): { state: State; valley: (state: State) => Valley; from: string; to: string } {
  for (let seed = 1; seed <= 20; seed++) {
    const state = game("hills-of-gold", seed);
    for (const [at, valley] of state.valleys.entries()) {
      const cells = valleyCells(valley);
      for (const to of plainNeighbours(state, cells)) {
        const from = neighbours(to).find(
          (cell) =>
            !cells.some((covered) => neighbours(cell).includes(covered)) &&
            plain(state, cell) &&
            state.map.edgeSpot[`${cell}|${to}`] === undefined,
        );
        if (from)
          return { state: state, valley: (current) => current.valleys[at], from: from, to: to };
      }
    }
  }
  throw new Error("no valley tile with a free approach");
}

// A game with face-up valley tiles, a cell next to one, and the plain spaces of that tile.
function faceUpApproach(): { state: State; to: string; cells: string[] } {
  const state = game("hills-of-gold", 1, { valleysUp: true });
  for (const valley of state.valleys) {
    const cells = valleyCells(valley).filter(
      (cell) => state.map.hexes[cell].terrain !== "mountain",
    );
    const to = plainNeighbours(state, valleyCells(valley))[0];
    if (to && cells.some((cell) => neighbours(to).includes(cell)))
      return { state: state, to: to, cells: cells };
  }
  throw new Error("no face-up valley tile with a free approach");
}

function game(
  id: string,
  seed: number,
  extra: Partial<Parameters<typeof createGame>[1]> = {},
): State {
  return createGame(buildMap(officialMap(id)), {
    players: ["Ann", "Ben", "Cas"].map((name) => ({ name: name, bot: null })),
    caves: false,
    seed: seed,
    rulings: DEFAULT_RULINGS,
    log: true,
    mysteries: true,
    ...extra,
  });
}

function owlCell(valley: Valley): string {
  const owl = VALLEYS[valley.tile].hexes.find((hex) => hex.owl) as { q: number; r: number };
  const turned = rotate(owl.q, owl.r, valley.rot ?? 0);
  const [q, r] = valley.center.split(",").map(Number);

  return key(q + turned.q, r + turned.r);
}

// A cell of cost 1 in jungle, village or water with no feature and no piece on it.
function plain(state: State, cell: string): boolean {
  const hex = state.map.hexes[cell];
  if (!hex || hex.cost !== 1 || !SYMBOL[hex.terrain] || hex.finish || hex.mist) return false;
  if (hex.cave || hex.skull || hex.arrow !== undefined || hex.shrine) return false;

  return !state.players.some((player) => player.pieces.some((piece) => piece.hex === cell));
}

// Plain cells outside `cells` that touch one of them.
function plainNeighbours(state: State, cells: string[]): string[] {
  return [...new Set(cells.flatMap((cell) => neighbours(cell)))].filter(
    (cell) => !cells.includes(cell) && plain(state, cell),
  );
}
