// Lifted treasures: the two free steps, the swap cave token, and winning with four treasures.
// Source: research/dragons.md sections 3.4, 4.2 and 4.5, cited as "D n".
import { describe, expect, test } from "bun:test";
import { applyAction } from "../src/engine/game.ts";
import type { Rulings, State } from "../src/engine/game.ts";
import { cardFor, endTurn, moveTo, settle } from "./helpers.ts";
import {
  apart,
  at,
  costly,
  expectRefused,
  field,
  gate,
  give,
  ground,
  movesOnto,
  playsOf,
  putTreasure,
  scene,
  terrain,
} from "./dragons-helpers.ts";


describe("using a lifted treasure (D 4.2)", () => {
  test("it moves the piece two spaces and ignores what the spaces ask for", () => {
    const { state, cells } = scene([ground, costly(), ground]);
    const player = state.players[0];
    give(state, 0, ["tr1"]);
    player.hand = [];

    applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });

    expect(player.pieces[0].hex).toBe(cells[2]);
  });

  test("up to two: the piece may stop after one space", () => {
    const { state, cells } = scene([ground, ground, ground]);
    const player = state.players[0];
    give(state, 0, ["tr1"]);
    player.hand = [];

    applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
    applyAction(state, { t: "stop" });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(state.turn.active).toBeNull();
  });

  test("never a third space with one token", () => {
    const { state, cells } = scene([ground, ground, ground, ground]);
    give(state, 0, ["tr1"]);
    state.players[0].hand = [];

    applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });

    expect(state.turn.active).toBeNull();
    expectRefused(state, { t: "step", to: cells[3] });
    expect(movesOnto(state, cells[3])).toEqual([]);
  });

  test("a used token leaves the game", () => {
    const { state, cells } = scene([ground, ground]);
    const player = state.players[0];
    give(state, 0, ["tr1"]);
    player.hand = [];

    applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
    settle(state);

    expect(player.treasures).toEqual([]);
    expect(Object.values(state.treasures)).toEqual([]);
  });

  test("not onto a mountain", () => {
    const { state, cells } = scene([ground, terrain("mountain")]);
    give(state, 0, ["tr1"]);
    state.players[0].hand = [];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
  });

  test("not onto a space occupied by another piece", () => {
    const { state, cells } = scene([ground, ground]);
    give(state, 0, ["tr1"]);
    state.players[0].hand = [];
    state.players[1].pieces[0].hex = cells[1];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
  });

  test("not onto a space with a treasure token (Polish rulebook)", () => {
    const { state, cells } = scene([ground, ground]);
    give(state, 0, ["tr1"]);
    state.players[0].hand = [];
    putTreasure(state, cells[1], "tr2");

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
  });

  test("any number of tokens in one turn (Polish rulebook): two tokens give four spaces", () => {
    const { state, cells } = scene([ground, ground, ground, ground, ground]);
    const player = state.players[0];
    give(state, 0, ["tr1", "tr2"]);
    player.hand = [];

    applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });
    applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[3] });
    applyAction(state, { t: "step", to: cells[4] });

    expect(player.pieces[0].hex).toBe(cells[4]);
    expect(player.treasures).toEqual([]);
  });

  test("a token can be used in the turn it was lifted", () => {
    const { state, cells } = scene([ground, ground, at(1, apart(ground, 0))]);
    const player = state.players[0];
    putTreasure(state, cells[1], "tr1");
    player.hand = ["sailor", "captain"];

    applyAction(state, { t: "treasure", piece: 0, cell: cells[1], cards: ["sailor", "captain"] });
    applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[2] });

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(state.current).toBe(0);
  });

  test("at any time of the turn: also after buying a card", () => {
    const { state, cells } = scene([ground, ground]);
    const player = state.players[0];
    give(state, 0, ["tr1"]);
    player.hand = ["traveler"];

    applyAction(state, {
      t: "buy",
      target: "scout",
      pay: [{ id: "traveler", half: false }],
    });
    applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });
});

describe("treasure swap cave token (D 3.4)", () => {
  test("two treasure tokens on the route change places and the cave token is used up", () => {
    const { state, cells } = scene([ground, ground, apart(ground, 0)], { stand: null });
    const player = state.players[0];
    putTreasure(state, cells[0], "tr1");
    putTreasure(state, cells[2], "tr9");
    player.hand = [];
    player.tokens = ["t_swap"];

    applyAction(state, { t: "play", id: "t_swap", target: playsOf(state, "t_swap")[0] });

    expect(state.treasures).toEqual({ [cells[0]]: "tr9", [cells[2]]: "tr1" });
    expect(player.tokens).toEqual([]);
  });

  test("any two: with three tokens on the route there are three pairs to choose from", () => {
    const { state, cells } = scene([ground, ground, ground], { stand: null });
    putTreasure(state, cells[0], "tr1");
    putTreasure(state, cells[1], "tr9");
    putTreasure(state, cells[2], "tr12");
    state.players[0].tokens = ["t_swap"];

    expect(playsOf(state, "t_swap").length).toBe(3);
  });

  test("only tokens on the route: a token a player has lifted cannot be swapped", () => {
    const { state, cells } = scene([ground], { stand: null });
    putTreasure(state, cells[0], "tr1");
    give(state, 1, ["tr9"]);
    state.players[0].tokens = ["t_swap"];

    expect(playsOf(state, "t_swap")).toEqual([]);
  });
});

describe("four treasures (D 4.2)", () => {
  test("the fourth token starts the final round like reaching El Dorado, and the round is played to its end", () => {
    const { state } = fourth();

    expect(state.finalRound).toBe(true);
    expect(state.over).toBe(false);

    endTurn(state);

    expect([state.over, state.current]).toEqual([false, 1]);

    endTurn(state);

    expect([state.over, state.current]).toEqual([false, 2]);

    endTurn(state);

    expect(state.over).toBe(true);
  });

  test("the only player with four treasures wins without a piece in El Dorado", () => {
    const { state } = fourth();
    for (let turn = 0; turn < 3; turn++) endTurn(state);

    expect(state.winner).toBe(0);
    expect(state.players[0].pieces[0].finished).toBe(false);
  });

  test("three treasures start nothing", () => {
    const { state } = fourth({}, ["tr2", "tr3"]);

    expect(state.players[0].treasures.length).toBe(3);
    expect(state.finalRound).toBe(false);
  });

  test("rulebook example: one player lifts the fourth token with 1 blockade, another reaches El Dorado in the same round with 2 blockades and wins", () => {
    const state = bothQualify([6], [1, 2]);

    expect(state.over).toBe(true);
    expect(state.finished).toEqual([0, 1]);
    expect(state.winner).toBe(1);
  });

  test("same number of blockades: the higher blockade number wins", () => {
    const state = bothQualify([3], [5]);

    expect(state.winner).toBe(1);
  });

  // A shared victory leaves `winner` empty and lists the players who share it in `finished` (owner's choice, R 9.2).
  test("with no blockades the tied players share the victory", () => {
    const state = bothQualify([], []);

    expect(state.over).toBe(true);
    expect(state.winner).toBeNull();
    expect(state.finished.length).toBe(2);
  });
});

// NOT VERIFIED in the research (D 4.2, D 8): whether a used token still counts towards the four. The English text
// says "collecting 4 tokens in front of you". The ruling switch `spentTreasuresCount` picks the reading.
describe("used treasures and the four needed to win (D 4.2, NOT VERIFIED)", () => {
  test("default: a player who used one of three tokens and lifts another holds three, so no final round", () => {
    const state = spendThenLift();

    expect(state.players[0].treasures.length).toBe(3);
    expect(state.finalRound).toBe(false);
    expect(state.finished).toEqual([]);
  });

  // D 4.2: "When the round is complete, all players with 4 tokens and all who reached El Dorado qualify." Under the
  // default reading a used token no longer counts, so this player has three when the round is complete.
  test("default: a player who lifts the fourth token and uses one in the same turn has three when the round is complete and does not qualify", () => {
    const state = bothQualify([], [], {}, true);

    expect(state.players[0].treasures.length).toBe(3);
    expect(state.over).toBe(true);
    expect(state.winner).toBe(1);
  });

  test("spentTreasuresCount: that player has lifted four in all and still qualifies, so both share the win", () => {
    const state = bothQualify([], [], { spentTreasuresCount: true }, true);

    expect(state.finished).toEqual([0, 1]);
    expect(state.winner).toBeNull();
  });

  test("spentTreasuresCount: the same player has lifted four in all, so the final round starts", () => {
    const state = spendThenLift({ spentTreasuresCount: true });

    expect(state.players[0].treasures.length).toBe(3);
    expect(state.finalRound).toBe(true);
    expect(state.finished).toEqual([0]);
  });
});

// Player 0 lifts the fourth treasure, then player 1 reaches El Dorado in the same round and player 2 passes. Each of
// the two holds the blockades given. With `spend` player 0 uses one treasure for a step right after lifting the
// fourth. Returns the game after the round.
function bothQualify(
  first: number[],
  second: number[],
  rulings: Partial<Rulings> = {},
  spend: boolean = false,
): State {
  const { state, cells } = fourth(rulings);
  if (spend) {
    applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
    settle(state);
  }
  const [from, goal] = gate(state.map, cells);
  const card = cardFor(state.map.hexes[goal]);
  state.players[0].blockades = first.slice();
  state.players[1].blockades = second.slice();
  state.players[1].pieces[0].hex = from;
  state.players[1].hand = [card];
  endTurn(state);
  moveTo(state, card, goal);
  endTurn(state);
  endTurn(state);

  return state;
}

// Player 0 holds the treasures in `held`, has moved next to one more with a card and has just lifted it. Lifting
// after a stop is allowed by both rulebooks.
function fourth(
  rulings: Partial<Rulings> = {},
  held: string[] = ["tr2", "tr3", "tr4"],
): { state: State; cells: string[] } {
  const { state, cells } = scene([ground, field(), at(1, apart(ground, 0))], { rulings: rulings });
  const card = cardFor(state.map.hexes[cells[1]]);
  putTreasure(state, cells[2], "tr1");
  give(state, 0, held);
  state.players[0].hand = [card, "sailor", "captain"];
  moveTo(state, card, cells[1]);
  applyAction(state, { t: "treasure", piece: 0, cell: cells[2], cards: ["sailor", "captain"] });

  return { state: state, cells: cells };
}

// Player 0 holds three treasures, uses one to move one space, then lifts a treasure next to the new space with a
// Metal Detector.
function spendThenLift(rulings: Partial<Rulings> = {}): State {
  const { state, cells } = scene([ground, ground, at(1, apart(ground, 0))], { rulings: rulings });
  putTreasure(state, cells[2], "tr1");
  give(state, 0, ["tr2", "tr3", "tr4"]);
  state.players[0].hand = ["metal_detector"];
  applyAction(state, { t: "native", id: "treasure", piece: 0, to: cells[1] });
  settle(state);
  applyAction(state, { t: "play", id: "metal_detector", target: cells[2] });

  return state;
}
