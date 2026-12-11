// Swamp spaces. Source: research/muisca.md sections 4.4 and 7, cited as "M n".
import { describe, expect, test } from "bun:test";
import { applyAction } from "../src/engine/game.ts";
import { actionsInto, cardFor, endTurn, expectIllegal, land } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";
import {
  calm,
  calmLand,
  expectNoEnd,
  expectNoMove,
  moveInto,
  movesInto,
  overlayScene,
} from "./muisca-helpers.ts";
import type { MuiscaOptions, MuiscaScene } from "./muisca-helpers.ts";

// Cell test: a calm jungle space of cost 1.
const jungleOne: CellTest = (hex, cell, map, chain) =>
  calm(hex, cell, map, chain) && land("jungle", 1)(hex, cell, map, chain);

describe("swamp spaces (M 4.4)", () => {
  test("rulebook example: a space with 2 crocodiles is entered with a power 2 card such as the Scout", () => {
    const { state, cells } = swampScene(2);
    const player = state.players[0];
    player.hand = ["scout"];

    moveInto(state, cells[1], "scout");

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.played).toEqual(["scout"]);
  });

  test("rulebook example: a space with 4 crocodiles is entered with a power 4 card such as the Prop Plane (Hydroplan)", () => {
    const { state, cells } = swampScene(4);
    const player = state.players[0];
    player.hand = ["prop_plane"];

    moveInto(state, cells[1], "prop_plane");

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("the symbol does not matter: a machete 3, a coin 3 and a paddle 3 card each enter a space with 3 crocodiles", () => {
    for (const card of ["trailblazer", "journalist", "captain"]) {
      const { state, cells } = swampScene(3);
      state.players[0].hand = [card];

      moveInto(state, cells[1], card);

      expect(state.players[0].pieces[0].hex).toBe(cells[1]);
    }
  });

  test("a card of higher power is refused: power 2, 3 and 5 cards cannot enter a space with 1 crocodile", () => {
    const { state, cells } = swampScene(1);
    state.players[0].hand = ["scout", "photographer", "captain", "pioneer", "adventurer"];

    expect(actionsInto(state, cells[1])).toEqual([]);
    for (const card of state.players[0].hand) expectNoMove(state, card, cells[1]);
  });

  test("a card of lower power is refused: power 1 and 2 cards cannot enter a space with 3 crocodiles", () => {
    const { state, cells } = swampScene(3);
    state.players[0].hand = ["explorer", "sailor", "traveler", "scout"];

    expect(actionsInto(state, cells[1])).toEqual([]);
    for (const card of state.players[0].hand) expectNoMove(state, card, cells[1]);
  });

  test("no power is left over after moving onto a swamp space: the card's movement is over", () => {
    const { state, cells } = swampScene(2);
    state.players[0].hand = ["scout"];

    moveInto(state, cells[1], "scout");

    expect(state.turn.active).toBeNull();
    expectIllegal(state, { t: "step", to: cells[0] });
  });

  test("default reading: leftover power of a card that already moved cannot enter a swamp space, even when it matches", () => {
    const { state, cells } = overlayScene("swamp_strip", [calm, jungleOne, swamp(2)]);
    state.players[0].hand = ["trailblazer"];

    applyAction(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });

    expectIllegal(state, { t: "step", to: cells[2] });
  });

  test("other reading (swampLeftover): leftover power that equals the crocodile count enters the swamp space", () => {
    const options = { rulings: { swampLeftover: true } };
    const { state, cells } = overlayScene("swamp_strip", [calm, jungleOne, swamp(2)], options);
    const player = state.players[0];
    player.hand = ["trailblazer"];

    applyAction(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(state.turn.active).toBeNull();
  });

  test("other reading (swampLeftover): leftover power higher than the crocodile count is still refused", () => {
    const options = { rulings: { swampLeftover: true } };
    const { state, cells } = overlayScene("swamp_strip", [calm, jungleOne, swamp(1)], options);
    state.players[0].hand = ["trailblazer"];

    applyAction(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });

    expectIllegal(state, { t: "step", to: cells[2] });
  });

  test("a swamp space with a skull follows the skull rule: no entry without a card to leave, no end of turn on it (M 4.1)", () => {
    const { state, cells } = overlayScene("swamp_small_2", [
      calmLand(),
      (hex) => hex.terrain === "swamp" && hex.cost === 1 && hex.skull === true,
    ]);
    const player = state.players[0];
    player.hand = ["explorer"];

    expect(actionsInto(state, cells[1])).toEqual([]);

    player.hand = ["explorer", cardFor(state.map.hexes[cells[0]])];
    moveInto(state, cells[1], "explorer");

    expect(player.pieces[0].hex).toBe(cells[1]);
    expectNoEnd(state);
  });

  // SECONDARY source (M 7, forum answer): a movement cave token of the right value enters a swamp space.
  test("a movement cave token of exactly the crocodile count enters a swamp space, a higher one does not (M 7)", () => {
    const { state, cells } = swampScene(2);
    const player = state.players[0];
    player.hand = [];
    player.tokens = ["t_machete3", "t_paddle1", "t_coin2"];

    expect(movesInto(state, cells[1], "t_machete3")).toEqual([]);
    expect(movesInto(state, cells[1], "t_paddle1")).toEqual([]);
    expectNoMove(state, "t_machete3", cells[1]);

    moveInto(state, cells[1], "t_coin2");

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.tokens.slice().sort()).toEqual(["t_machete3", "t_paddle1"]);
  });

  // SECONDARY source (M 7, forum answer): the Native can enter any swamp space.
  test("the Native enters a swamp space whatever its crocodile count (M 7)", () => {
    for (const crocodiles of [1, 4]) {
      const { state, cells } = swampScene(crocodiles);
      const player = state.players[0];
      player.hand = ["native"];

      applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });
      endTurn(state);

      expect(player.pieces[0].hex).toBe(cells[1]);
    }
  });
});

// Cell test: a swamp space without a skull and with the given number of crocodiles.
function swamp(crocodiles: number): CellTest {
  return (hex) => hex.terrain === "swamp" && hex.cost === crocodiles && !hex.skull;
}

// A game with the swamp strip on the route and player 0's piece on a calm space next to a swamp space with the given
// number of crocodiles. The swamp space is the second cell.
function swampScene(crocodiles: number, options: MuiscaOptions = {}): MuiscaScene {
  return overlayScene("swamp_strip", [calm, swamp(crocodiles)], options);
}
