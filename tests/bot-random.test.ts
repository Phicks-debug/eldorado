// The bots' random numbers: thinking never changes the game, and one seed always gives the same game.
import { describe, expect, test } from "bun:test";
import { chooseAction } from "../src/bot/bot.ts";
import type { State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { playGame } from "../src/sim/run.ts";
import { dragonGame } from "./dragons-helpers.ts";

const KINDS = ["random", "balanced"];
const MODULES = { caves: true, dragons: true, treasures: true };
const SEATS = ["balanced", "rush", "random"];

describe("the bots' own random stream", () => {
  test.each(KINDS)(
    "choosing an action as the %s bot leaves the game and its seed untouched",
    (kind) => {
      const state = dragonGame(buildMap(officialMap("first-game")), { caves: true });
      const before = table(state);

      chooseAction(state, kind);

      expect(table(state)).toBe(before);
    },
  );

  test.each(KINDS)("the %s bot picks the same action for the same state", (kind) => {
    const state = dragonGame(buildMap(officialMap("first-game")), { caves: true });

    expect(chooseAction(state, kind)).toEqual(chooseAction(state, kind));
  });

  test("one seed gives the same game twice, another seed another game", () => {
    const map = buildMap(officialMap("first-game"));

    const first = playGame(map, SEATS, 7, MODULES);
    const again = playGame(map, SEATS, 7, MODULES);
    const other = playGame(map, SEATS, 8, MODULES);

    expect(first.finished).toBe(true);
    expect(again).toEqual(first);
    expect(other.bought).not.toEqual(first.bought);
  });
});

// Everything in the game but the map, which never changes.
function table(state: State): string {
  return JSON.stringify({ ...state, map: null });
}
