import { expect, test } from "bun:test";
import { applyAction, createGame, DEFAULT_RULINGS, legalActions } from "../src/engine/game";
import { buildMap } from "../src/engine/map";
import type { MapDef } from "../src/engine/map";

// A generated Heroes & Hexes route with Dangers & Muisca pieces, kept as a fixture so the cells below stay put
// when the generator changes. The skull lake at 8,7 lies next to the cave at 7,8.
const DEF: MapDef = {
  id: "skull-cave",
  name: "Skull cave",
  placements: [
    { tile: "B", q: 0, r: 0, rot: 0 },
    { tile: "W", q: 7, r: -3, rot: 0 },
    { tile: "S", q: 4, r: 4, rot: 1 },
    { tile: "U", q: 7, r: 8, rot: 3 },
    { tile: "Q", q: 5, r: 13, rot: 3 },
    { tile: "M", q: 4, r: 18, rot: 3 },
  ],
  end: { side: "water", q: 1, r: 21, rot: 4 },
  tavern: { side: "village", q: 9, r: -7, rot: 0 },
  overlays: [
    { tile: "shrine_yellow", q: 7, r: -3, rot: 0 },
    { tile: "shrine_green", q: 5, r: 1, rot: 1 },
    { tile: "shrine_purple_face_1", q: 8, r: 10, rot: 3 },
    { tile: "shrine_blue", q: 4, r: 13, rot: 3 },
    { tile: "mountain_pass_rubble", q: 6, r: 16, rot: 2 },
    { tile: "mountain_pass_basecamp", q: 9, r: -6, rot: 0 },
    { tile: "lake_a", q: 3, r: 6, rot: 0 },
    { tile: "lake_skulls", q: 9, r: 7, rot: 2 },
  ],
};

// M 4.1 with H 2.1: a Geologist cannot be the way off a skull space when the cave next to it still holds tokens.
test("a cave that still holds tokens is no escape from a skull space", () => {
  const map = buildMap(DEF);
  const state = createGame(map, {
    players: [
      { name: "A", bot: null },
      { name: "B", bot: null },
    ],
    caves: true,
    heroes: true,
    muisca: true,
    rulings: DEFAULT_RULINGS,
    seed: 1,
    log: false,
  });
  expect(map.hexes["8,7"].skull).toBe(true);
  expect(state.caves["7,8"].length).toBe(4);
  const player = state.players[state.current];
  player.pieces[0].hex = "8,8";
  player.hand = ["native", "geologist"];
  player.draw = [];
  player.discard = [];
  player.tokens = [];
  const onto = legalActions(state).filter((action) => "to" in action && action.to === "8,7");

  expect(onto).toEqual([]);
  state.caves["7,8"] = [];
  const open = legalActions(state).filter((action) => "to" in action && action.to === "8,7");
  expect(open.length).toBeGreaterThan(0);
  applyAction(state, open[0]);
});

// M 4.1 with H 3.5: the Shaman's curse comes after the move and nobody knows it yet, so it may close every way off.
test("a Shaman move may pass over a skull space but not stop on it", () => {
  const state = createGame(buildMap(DEF), {
    players: [
      { name: "A", bot: null },
      { name: "B", bot: null },
    ],
    caves: true,
    heroes: true,
    muisca: true,
    rulings: DEFAULT_RULINGS,
    seed: 1,
    log: false,
  });
  const player = state.players[state.current];
  player.pieces[0].hex = "8,8";
  player.hand = ["shaman", "sailor", "explorer"];
  player.draw = [];
  player.discard = [];
  player.tokens = [];

  applyAction(state, { t: "native", id: "shaman", piece: 0, to: "8,7" });

  expect(legalActions(state)).toEqual([
    { t: "step", to: "8,8" },
    { t: "step", to: "7,7" },
    { t: "step", to: "8,6" },
  ]);
});
