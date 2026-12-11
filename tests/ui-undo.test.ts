// Undo on the play screen may only take back actions that showed the player nothing new.
import { expect, test } from "bun:test";
import { DEFAULT_RULINGS, applyAction, createGame, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { hiddenKey } from "../src/ui/undo.ts";

test("a plain move reveals nothing, so it can be undone", () => {
  const state = game();
  const before = hiddenKey(state);
  const move = legalActions(state).find((action) => action.t === "move");

  applyAction(state, move as NonNullable<typeof move>);

  expect(hiddenKey(state)).toBe(before);
});

test("ending the turn draws cards, so the fingerprint changes", () => {
  const state = game();
  const before = hiddenKey(state);
  state.players[0].hand = state.players[0].hand.slice(0, 2);

  applyAction(state, { t: "end", discard: [] });

  expect(hiddenKey(state)).not.toBe(before);
});

test("taking a cave token changes the fingerprint", () => {
  const state = game();
  const before = hiddenKey(state);
  const cave = Object.keys(state.caves)[0];

  state.caves[cave].pop();

  expect(hiddenKey(state)).not.toBe(before);
});

function game(): State {
  return createGame(buildMap(officialMap("first-game")), {
    players: [
      { name: "Ann", bot: null },
      { name: "Ben", bot: null },
    ],
    caves: true,
    seed: 3,
    rulings: DEFAULT_RULINGS,
    log: false,
  });
}
