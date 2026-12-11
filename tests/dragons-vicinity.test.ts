// The spaces around an awake dragon, the dragon's own space, and rapids next to them.
// Source: research/dragons.md sections 3.1, 3.4, 4.1 and 4.4, cited as "D n".
import { describe, expect, test } from "bun:test";
import { TERRAIN_SYMBOL } from "../src/engine/cards.ts";
import { applyAction } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { cardFor, endTurn, moveTo } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";
import { flow } from "./muisca-helpers.ts";
import {
  CARD_OF,
  apart,
  at,
  expectRefused,
  field,
  ground,
  lair,
  lifts,
  movesOnto,
  pieceMoves,
  plainColor,
  putDragon,
  putTreasure,
  riverMaps,
  scene,
} from "./dragons-helpers.ts";
import type { DragonScene } from "./dragons-helpers.ts";

// Cell test: a rapids space of cost 1 whose current leads onto place 1 and that does not touch place 0.
const upstream: CellTest = (hex, cell, map, chain) =>
  hex.arrow !== undefined &&
  hex.cost === 1 &&
  !hex.skull &&
  flow(map, cell) === chain[1] &&
  !map.adjacent[cell].includes(chain[0]);

// Cell test: a rapids space of cost 1 whose current leads onto place 0.
const intoFirst: CellTest = (hex, cell, map, chain) =>
  hex.arrow !== undefined && hex.cost === 1 && !hex.skull && flow(map, cell) === chain[0];

describe("the vicinity of an awake dragon is closed (D 4.1)", () => {
  test("a card cannot move a piece onto a space next to the dragon", () => {
    const { state, cells } = scene([ground, field(), at(1, apart(lair, 0))]);
    const card = cardFor(state.map.hexes[cells[1]]);
    putDragon(state, "purple", cells[2]);
    state.players[0].hand = [card];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, {
      t: "move",
      id: card,
      sym: TERRAIN_SYMBOL[state.map.hexes[cells[1]].terrain],
      piece: 0,
      to: cells[1],
    });
  });

  test("the Native cannot move a piece onto a space next to the dragon", () => {
    const { state, cells } = scene([ground, field(), at(1, apart(lair, 0))]);
    putDragon(state, "purple", cells[2]);
    state.players[0].hand = ["native"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "native", piece: 0, to: cells[1] });
  });

  test("hiding: a piece cannot move once a dragon was moved next to it", () => {
    const { state, cells } = hiding();
    state.players[1].hand = [cardFor(state.map.hexes[cells[0]]), "native"];

    expect(state.current).toBe(1);
    expect(pieceMoves(state)).toEqual([]);
    expectRefused(state, { t: "native", id: "native", piece: 0, to: cells[0] });
  });

  test("hiding ends when the dragon moves on: the piece may move again", () => {
    const { state, cells, color } = hiding();
    const other = state.players[1];
    const card = cardFor(state.map.hexes[cells[0]]);
    other.hand = [CARD_OF[color], card];

    applyAction(state, { t: "dragon", id: CARD_OF[color], color: color, to: cells[3] });
    moveTo(state, card, cells[0]);

    expect(other.pieces[0].hex).toBe(cells[0]);
  });
});

describe("a dragon's own space (D 3.1, D 3.4, D 4.1)", () => {
  test("the Guide may move around a dragon but not onto the space the dragon stands on", () => {
    const { state, cells } = scene([ground, field()]);
    putDragon(state, "purple", cells[1]);
    state.players[0].hand = ["guide"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "guide", piece: 0, to: cells[1] });
  });

  test("the cave token for moving around a dragon cannot enter the dragon's space", () => {
    const { state, cells } = scene([ground, ground]);
    putDragon(state, "purple", cells[1]);
    state.players[0].hand = [];
    state.players[0].tokens = ["t_vicinity"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "t_vicinity", piece: 0, to: cells[1] });
  });
});

// Open point: the research gives both rules and no exception for either. D 4.1: a piece cannot move onto a space in a
// dragon's vicinity, and a piece in a vicinity "can no longer move until the dragon moves on". D 4.2: lifting moves the
// piece onto the space of the token. These tests hold the engine to the dragon rule: whether or not the lift is
// offered, the piece is not moved.
describe("lifting a treasure next to an awake dragon (D 4.1 with D 4.2)", () => {
  test("a hiding piece is not moved out of the vicinity by lifting a treasure", () => {
    const { state, cells } = scene([ground, ground, at(0, apart(lair, 1))]);
    putTreasure(state, cells[1], "tr1");
    putDragon(state, "green", cells[2]);
    state.players[0].hand = ["sailor", "captain"];

    for (const action of lifts(state).slice(0, 1)) applyAction(state, action);

    expect(state.players[0].pieces[0].hex).toBe(cells[0]);
  });

  test("a piece is not moved into the vicinity by lifting a treasure that lies in it", () => {
    const { state, cells } = scene([ground, ground, at(1, apart(lair, 0))]);
    putTreasure(state, cells[1], "tr1");
    putDragon(state, "green", cells[2]);
    state.players[0].hand = ["sailor", "captain"];

    for (const action of lifts(state).slice(0, 1)) applyAction(state, action);

    expect(state.players[0].pieces[0].hex).toBe(cells[0]);
  });
});

describe("rapids of Dangers & Muisca (D 4.4)", () => {
  test("the current does not carry a piece into a dragon's vicinity", () => {
    const free = ride(false);
    const guarded = ride(true);

    expect(free.state.players[0].pieces[0].hex).toBe(free.cells[1]);
    expect(guarded.state.players[0].pieces[0].hex).toBe(guarded.cells[2]);
  });

  test("the current does not carry a piece onto a space with a treasure token", () => {
    const free = raft(false);
    const guarded = raft(true);

    expect(free.state.players[0].pieces[0].hex).toBe(free.cells[0]);
    expect(guarded.state.players[0].pieces[0].hex).toBe(guarded.cells[1]);
    expect(guarded.state.treasures[guarded.cells[0]]).toBe("tr1");
  });
});

// Player 0 has moved a dragon next to player 1's piece and ended the turn. Places: 0 a space of cost 1 next to that
// piece, 1 the piece, 2 the dragon, 3 the space the dragon came from, which touches neither place 0 nor place 1.
function hiding(): { state: State; cells: string[]; color: string } {
  const { state, cells } = scene([field(), ground, at(1, lair), at(2, apart(lair, 0, 1))], {
    stand: null,
  });
  const color = plainColor(state.map, [cells[2], cells[3]]);
  state.players[1].pieces[0].hex = cells[1];
  putDragon(state, color, cells[3]);
  state.players[0].hand = [CARD_OF[color]];
  applyAction(state, { t: "dragon", id: CARD_OF[color], color: color, to: cells[2] });
  endTurn(state);

  return { state: state, cells: cells, color: color };
}

// Player 0 has played a Sailor onto a rapids space (place 1) whose current leads onto place 0. With `treasure` a
// treasure token lies on place 0.
function raft(treasure: boolean): DragonScene {
  const found = scene([ground, intoFirst, ground], { maps: riverMaps(), stand: 2 });
  if (treasure) putTreasure(found.state, found.cells[0], "tr1");
  found.state.players[0].hand = ["sailor"];
  moveTo(found.state, "sailor", found.cells[1]);

  return found;
}

// Player 0 has played a Sailor onto a rapids space (place 2) whose current leads onto place 1. With `dragon` an awake
// dragon stands on place 0, which touches place 1 but neither the rapids space nor the space the piece came from.
function ride(dragon: boolean): DragonScene {
  const found = scene([lair, ground, upstream, apart(ground, 0)], { maps: riverMaps(), stand: 3 });
  if (dragon) putDragon(found.state, "purple", found.cells[0]);
  found.state.players[0].hand = ["sailor"];
  moveTo(found.state, "sailor", found.cells[2]);

  return found;
}
