// Positions where the bots used to stop for the rest of the game. Most are built by hand on Hills of Gold, around
// a one-space corridor that lies between two treasure spaces and ends at a standing blockade. The last two stand
// on a long generated map, written out here so a change to the generator cannot move the spaces the tests name.
import { describe, expect, test } from "bun:test";
import { chooseAction } from "../src/bot/bot.ts";
import { applyAction } from "../src/engine/game.ts";
import type { Action, State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import type { MapDef } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import {
  dragonGame,
  dragonMoves,
  lifts,
  pieceMoves,
  putDragon,
  putTreasure,
} from "./dragons-helpers.ts";
import { endTurn, setBlockade } from "./helpers.ts";

const LONG: MapDef = {
  id: "long",
  name: "Long",
  placements: [
    { tile: "A", q: 0, r: 0, rot: 0 },
    { tile: "G", q: 3, r: -7, rot: 1 },
    { tile: "F", q: 6, r: -14, rot: 5 },
    { tile: "P", q: 8, r: -19, rot: 0 },
    { tile: "M", q: 11, r: -24, rot: 0 },
    { tile: "J", q: 18, r: -28, rot: 0 },
    { tile: "C", q: 25, r: -31, rot: 1 },
  ],
  end: { side: "water", q: 25, r: -34, rot: 0 },
  overlays: [
    { tile: "shrine_yellow", q: 2, r: -7, rot: 1 },
    { tile: "shrine_green", q: 7, r: -17, rot: 5 },
    { tile: "shrine_blue", q: 7, r: -20, rot: 0 },
    { tile: "shrine_purple_face_1", q: 12, r: -25, rot: 0 },
    { tile: "mountain_pass_rubble", q: 16, r: -25, rot: 0 },
    { tile: "mountain_pass_basecamp", q: 26, r: -33, rot: 2 },
    { tile: "river_b", q: 5, r: -7, rot: 4 },
    { tile: "lake_a", q: 4, r: -14, rot: 5 },
  ],
};
const ARTIFACTS = ["yellow", "green", "blue", "purple"];
// A mountain next to jungle spaces of the start tile.
const MOUNTAIN = "0,-2";
// A water space, the water space behind it that asks for four paddles, and on the only way around those two: a
// village space for a dragon and a jungle space for a treasure.
const BEFORE_FOUR = "13,-25";
const FOUR_PADDLES = "14,-26";
const AROUND = ["11,-25", "13,-27"];
// The corridor, the space in front of it, a space next to that one that also touches a treasure space, the two
// treasure spaces beside the corridor and the blockade spot behind it.
const CORRIDOR = "-4,-9";
const FRONT = "-5,-9";
const SIDE = "-5,-10";
const BESIDE = ["-4,-8", "-4,-10"];
const SPOT = 2;
// Turns the bot gets to find its way past the corridor.
const PATIENCE = 12;

describe("a dragon that closes a one-space corridor", () => {
  test("with cards of the dragon's colour in hand the bot moves it away and walks in", () => {
    const state = pocket(FRONT, ["sailor", "sailor", "explorer", "traveler"]);
    putTreasures(state);
    const dragon = putDragon(state, "blue", CORRIDOR);
    expect(pieceMoves(state)).toEqual([]);
    expect(dragonMoves(state).length).toBeGreaterThan(0);

    const actions = botTurn(state);

    expect(actions[0]).toMatchObject({ t: "dragon", color: "blue" });
    expect(dragon.hex).not.toBe(CORRIDOR);
    expect(state.players[0].pieces[0].hex).toBe(CORRIDOR);
  });

  test("without such a card the bot buys its way past instead of waiting for ever", () => {
    const state = pocket(SIDE, ["pioneer", "trailblazer", "scout", "native"]);
    putTreasures(state);
    putDragon(state, "blue", CORRIDOR);
    expect(dragonMoves(state)).toEqual([]);

    for (let turn = 0; turn < PATIENCE && state.blockades[SPOT]?.owner !== 0; turn++)
      botTurn(state);

    expect(state.blockades[SPOT]?.owner).toBe(0);
  });

  test("a full hand the bot cannot use is discarded to draw other cards", () => {
    const state = pocket(FRONT, ["native", "native", "native", "native"]);
    putTreasures(state);
    putDragon(state, "blue", CORRIDOR);
    for (const id of Object.keys(state.market.piles)) state.market.piles[id] = 0;

    const actions = botTurn(state);

    expect(actions).toEqual([{ t: "end", discard: ["native", "native", "native", "native"] }]);
  });
});

describe("a treasure paid with cards that leave the game", () => {
  test("a small deck keeps the cards it needs to buy and move", () => {
    const state = pocket(SIDE, ["explorer", "explorer", "explorer", "traveler"], ["sailor"]);
    putTreasure(state, BESIDE[1], "tr3");
    expect(lifts(state).length).toBeGreaterThan(0);

    botTurn(state);

    expect(state.removed).toEqual([]);
  });

  test("a deck with cards to spare pays and takes the treasure", () => {
    const rest = ["sailor", "traveler", "traveler", "traveler", "explorer"];
    const state = pocket(SIDE, ["explorer", "explorer", "explorer", "traveler"], rest);
    putTreasure(state, BESIDE[1], "tr3");

    const actions = botTurn(state);

    expect(actions[0]).toMatchObject({ t: "treasure", cell: BESIDE[1] });
    expect(state.removed).toContain("tr3");
  });
});

describe("a piece on a mountain after the Geologist's Step (H 2.6)", () => {
  test("walks off it, though the way to El Dorado is long", () => {
    const state = long(MOUNTAIN, [], ["explorer", "explorer", "sailor", "traveler"]);

    botTurn(state);

    expect(state.players[0].pieces[0].hex).not.toBe(MOUNTAIN);
  });
});

describe("a space no card of the deck pays, with the market sold out", () => {
  test("the bot moves the dragon off the way around it and takes that way", () => {
    const hand = ["guide", "millionaire", "jack", "journalist"];
    const state = long(BEFORE_FOUR, ARTIFACTS, hand);
    const piece = state.players[0].pieces[0];
    state.players[0].draw = ["cartographer", "trailblazer", "captain", "scientist", "scout"];
    putDragon(state, "yellow", AROUND[0]);
    putTreasure(state, AROUND[1], "tr2");
    for (const id of Object.keys(state.market.piles)) state.market.piles[id] = 0;
    state.market.board = state.market.board.map(() => null);
    expect(state.map.hexes[FOUR_PADDLES]).toMatchObject({ terrain: "water", cost: 4 });

    for (let turn = 0; turn < PATIENCE && !piece.finished; turn++) botTurn(state);

    expect(piece.finished).toBe(true);
  });
});

// Plays the turn of player 0 with the balanced bot, then ends the turns of the other players. Returns the bot's actions.
function botTurn(state: State): Action[] {
  const actions: Action[] = [];
  while (state.current === 0 && !state.over) {
    const action = chooseAction(state, "balanced");
    actions.push(action);
    applyAction(state, action, true);
  }
  while (state.current !== 0 && !state.over) endTurn(state);

  return actions;
}

// A game on the long map with no dragon and no treasure, and player 0 on `cell` with these artifacts and this hand.
function long(cell: string, artifacts: string[], hand: string[]): State {
  const state = dragonGame(buildMap(LONG));
  state.dragons = [];
  state.treasures = {};
  const player = state.players[0];
  player.pieces[0].hex = cell;
  player.artifacts = artifacts;
  player.hand = hand;

  return state;
}

// A game on Hills of Gold with no dragon and no treasure, one free spot on the market board, the blockade behind the
// corridor standing, and player 0 on `cell` with the given hand and draw pile.
function pocket(cell: string, hand: string[], draw?: string[]): State {
  const state = dragonGame(buildMap(officialMap("hills-of-gold")));
  state.dragons = [];
  state.treasures = {};
  setBlockade(state, SPOT, 1);
  const sold = state.market.board[0] as string;
  state.market.piles[sold] = 0;
  state.market.board[0] = null;
  const player = state.players[0];
  player.pieces[0].hex = cell;
  player.hand = hand;
  player.draw = draw ?? ["explorer", "explorer", "traveler", "traveler", "traveler", "journalist"];
  player.discard = [];

  return state;
}

// Puts a treasure on both spaces beside the corridor, so the corridor is the only way through.
function putTreasures(state: State): void {
  putTreasure(state, BESIDE[0], "tr11");
  putTreasure(state, BESIDE[1], "tr5");
}
