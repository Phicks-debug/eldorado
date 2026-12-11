// Rapids that used to stop the bots for the rest of the game: a piece that stops on them is carried one space on
// (M 4.3). The two maps are generated ones reduced to their rapids piece and written out here, so a change to the
// generator cannot move the spaces the tests name.
import { describe, expect, test } from "bun:test";
import { chooseAction } from "../src/bot/bot.ts";
import { applyAction } from "../src/engine/game.ts";
import type { Action, State } from "../src/engine/game.ts";
import { buildMap, downstream } from "../src/engine/map.ts";
import type { MapDef } from "../src/engine/map.ts";
import { analyzeMap } from "../src/mapgen/analyze.ts";
import { dragonGame, putDragon } from "./dragons-helpers.ts";
import { endTurn } from "./helpers.ts";

// A whirlpool across the whole route: both arms flow towards the start, and a village road of cost 4 leads round.
const FORK: MapDef = {
  id: "fork",
  name: "Fork",
  placements: [
    { tile: "B", q: 0, r: 0, rot: 0 },
    { tile: "G", q: -4, r: -3, rot: 3 },
    { tile: "M", q: -11, r: 0, rot: 3 },
    { tile: "F", q: -15, r: 7, rot: 0 },
    { tile: "J", q: -22, r: 11, rot: 0 },
    { tile: "Q", q: -24, r: 16, rot: 3 },
    { tile: "L", q: -26, r: 21, rot: 0 },
  ],
  end: { side: "water", q: -29, r: 21, rot: 5 },
  overlays: [{ tile: "whirlpool", q: -5, r: -1, rot: 3 }],
};
// The village space in front of the upper arm, where rowing up takes two paddle cards of power 3 in one turn, and
// a space from where a dragon closes the village road.
const BEFORE_ARM = "-3,-2";
const BESIDE_ROAD = "-3,-4";
// A river that flows towards the start, with land on both banks.
const BEND: MapDef = {
  id: "bend",
  name: "Bend",
  placements: [
    { tile: "B", q: 0, r: 0, rot: 0 },
    { tile: "J", q: 7, r: -3, rot: 1 },
    { tile: "E", q: 10, r: 1, rot: 5 },
    { tile: "L", q: 17, r: -3, rot: 3 },
    { tile: "C", q: 20, r: -10, rot: 3 },
    { tile: "H", q: 16, r: -13, rot: 3 },
  ],
  end: { side: "jungle", q: 19, r: -16, rot: 1 },
  overlays: [{ tile: "river_b", q: 15, r: -3, rot: 5 }],
};
// A rapids space of the river, the rapids space upstream of it, and the village space of cost 2 on its bank.
const ON_RIVER = "17,-5";
const UPSTREAM = "18,-6";
const BANK = "18,-5";
const MARKET = ["scout", "trailblazer", "captain", "journalist", "millionaire", "treasure_chest"];

describe("rapids that flow against the route", () => {
  test("the bot leaves a river by its bank instead of rowing on and being carried back", () => {
    const state = river(BEND, ON_RIVER, ["photographer", "sailor", "explorer", "explorer"]);

    const actions = botTurn(state);

    expect(actions.some((action) => "to" in action && action.to === UPSTREAM)).toBe(false);
    expect(state.players[0].pieces[0].hex).toBe(BANK);
  });

  test("before rapids that take two Captains in one turn, the bot buys the second one", () => {
    const state = river(FORK, BEFORE_ARM, ["traveler", "traveler", "explorer", "sailor"]);
    state.players[0].draw = ["captain", "explorer", "explorer", "traveler"];
    stock(state, MARKET);

    const bought = botTurn(state).find((action) => action.t === "buy");

    expect(bought?.target).toBe("captain");
  });

  test("with one Captain and none left to buy, the bot clears the road round the rapids of its dragon", () => {
    const state = river(FORK, BEFORE_ARM, ["sailor", "captain", "explorer", "traveler"], true);
    stock(state, MARKET);
    state.market.piles.captain = 0;
    state.market.piles.prop_plane = 0;
    const dragon = putDragon(state, "blue", BESIDE_ROAD);

    const actions = botTurn(state);

    expect(actions[0]).toMatchObject({ t: "dragon", color: "blue" });
    expect(dragon.hex).not.toBe(BESIDE_ROAD);
  });

  test("the main route of the balance report never steps off rapids a piece cannot rest on", () => {
    for (const def of [FORK, BEND]) {
      const map = buildMap(def);
      const path = analyzeMap(def).routes.strong?.path ?? [];
      // A piece rests on rapids only where a current set it down. From any other rapids space it rows on or is carried.
      const ashore = path.filter((cell, at) => {
        const next = path[at + 1];
        const carried = downstream(map, cell);
        const setDown = at > 0 && downstream(map, path[at - 1]) === cell;

        return (
          carried !== null &&
          !setDown &&
          next !== undefined &&
          next !== carried &&
          map.hexes[next].terrain !== "water"
        );
      });

      expect(path.length).toBeGreaterThan(10);
      expect(ashore).toEqual([]);
    }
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

// A game on `def` with player 0 on `cell` holding this hand. With `dragons` the Dragons rules are on, with no dragon
// on the map.
function river(def: MapDef, cell: string, hand: string[], dragons: boolean = false): State {
  const state = dragonGame(buildMap(def), { dragons: dragons, treasures: false });
  state.dragons = [];
  const player = state.players[0];
  player.pieces[0].hex = cell;
  player.hand = hand;
  player.draw = ["explorer", "explorer", "traveler", "traveler"];
  player.discard = [];

  return state;
}

// Puts these six cards on the market board, three of each.
function stock(state: State, board: string[]): void {
  state.market.board = board.slice();
  for (const id of board) state.market.piles[id] = 3;
}
