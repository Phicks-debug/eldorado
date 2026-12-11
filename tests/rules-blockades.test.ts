// Blockade tests. Source: research/base-rules.md section 7 and 3.3, cited as "R n".
import { describe, expect, test } from "bun:test";
import { applyAction, legalActions } from "../src/engine/game.ts";
import type { Sym } from "../src/engine/cards.ts";
import { actionsInto, crossing, endTurn, expectIllegal, land, open } from "./helpers.ts";

// Landscape blockade number, the symbol that pays for it, a card that pays and a card with enough power but the wrong symbol (R 7.1).
const LANDSCAPE_BLOCKADES: [number, Sym, string, string][] = [
  [1, "machete", "explorer", "sailor"],
  [2, "coin", "traveler", "explorer"],
  [4, "paddle", "sailor", "traveler"],
  [5, "machete", "scout", "captain"],
];

describe("blockades (R 7.3)", () => {
  test("a standing blockade must be removed before a piece can cross it", () => {
    const { state, to } = crossing(open, land("jungle", 1), 4);
    state.players[0].hand = ["explorer", "trailblazer", "native"];

    expect(actionsInto(state, to)).toEqual([]);
    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: to });
    expectIllegal(state, { t: "native", id: "native", piece: 0, to: to });
  });

  test.each(LANDSCAPE_BLOCKADES)(
    "blockade %i is paid like a hex: it takes a %s card with enough power",
    (number, sym, card, wrong) => {
      const { state, spot, from } = crossing(open, open, number);
      const player = state.players[0];
      player.hand = [card, wrong];

      expect(
        legalActions(state).filter((action) => action.t === "blockade" && action.id === wrong),
      ).toEqual([]);

      applyAction(state, { t: "blockade", spot: spot, piece: 0, id: card, sym: sym });

      expect(state.blockades[spot]?.owner).toBe(0);
      expect(player.hand).toEqual([wrong]);
      expect(player.pieces[0].hex).toBe(from);
    },
  );

  test("blockade 5 needs machete 2 on one card: Explorers cannot be combined", () => {
    const { state, spot } = crossing(open, open, 5);
    state.players[0].hand = ["explorer", "explorer", "explorer"];

    expect(legalActions(state).filter((action) => action.t === "blockade")).toEqual([]);
    expectIllegal(state, { t: "blockade", spot: spot, piece: 0, id: "explorer", sym: "machete" });
    expectIllegal(state, { t: "blockade", spot: spot, piece: 0, cards: ["explorer", "explorer"] });
    expect(state.blockades[spot]?.owner).toBeNull();
  });

  test("the player who removes a blockade keeps it", () => {
    const { state, spot } = crossing(open, open, 2);
    state.players[0].hand = ["traveler"];

    applyAction(state, { t: "blockade", spot: spot, piece: 0, id: "traveler", sym: "coin" });

    expect(state.players.map((player) => player.blockades)).toEqual([[2], [], []]);
  });

  test("rulebook example: a Trailblazer (machete 3) pays a machete 1 blockade and moves on with the rest", () => {
    const { state, spot, to } = crossing(open, land("jungle", 2), 1);
    state.players[0].hand = ["trailblazer"];

    applyAction(state, { t: "blockade", spot: spot, piece: 0, id: "trailblazer", sym: "machete" });
    applyAction(state, { t: "step", to: to });

    expect(state.players[0].pieces[0].hex).toBe(to);
    expect(state.players[0].blockades).toEqual([1]);
  });

  test("the power spent on a blockade is gone: a Scout (machete 2) cannot go on to a machete 2 hex", () => {
    const { state, spot, from, to } = crossing(open, land("jungle", 2), 1);
    state.players[0].hand = ["scout"];

    applyAction(state, { t: "blockade", spot: spot, piece: 0, id: "scout", sym: "machete" });

    expectIllegal(state, { t: "step", to: to });
    expect(state.players[0].pieces[0].hex).toBe(from);
  });

  test("leftover power after a blockade only continues on hexes of the card's symbol", () => {
    const { state, spot, to } = crossing(open, land("water", 1), 1);
    state.players[0].hand = ["trailblazer"];

    applyAction(state, { t: "blockade", spot: spot, piece: 0, id: "trailblazer", sym: "machete" });

    expectIllegal(state, { t: "step", to: to });
  });

  test("after a blockade is removed every player crosses freely, paying only for the hex", () => {
    const { state, spot, from, to } = crossing(open, land("jungle", 1), 5);
    state.players[0].hand = ["scout"];
    applyAction(state, { t: "blockade", spot: spot, piece: 0, id: "scout", sym: "machete" });
    if (state.turn.active) applyAction(state, { t: "stop" });
    state.players[0].pieces[0].hex = state.map.starts[0];
    endTurn(state);

    state.players[1].pieces[0].hex = from;
    state.players[1].hand = ["explorer"];
    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: to });

    expect(state.players[1].pieces[0].hex).toBe(to);
    expect(state.players.map((player) => player.blockades)).toEqual([[5], [], []]);
  });

  test.each([
    [3, 1],
    [6, 2],
  ])(
    "rubble blockade %i takes %i cards of any kind, which go to the discard pile",
    (number, count) => {
      const { state, spot } = crossing(open, open, number);
      const player = state.players[0];
      player.hand = ["sailor", "compass", "traveler"];
      player.discard = [];
      const cards = ["sailor", "compass"].slice(0, count);

      if (count > 1)
        expectIllegal(state, { t: "blockade", spot: spot, piece: 0, cards: cards.slice(1) });

      applyAction(state, { t: "blockade", spot: spot, piece: 0, cards: cards });

      expect(state.blockades[spot]?.owner).toBe(0);
      expect(player.blockades).toEqual([number]);
      expect(state.removed).toEqual([]);

      endTurn(state);

      expect(player.discard.sort()).toEqual(cards.slice().sort());
    },
  );

  test("the Native tears down a blockade whatever it costs (R 3.3)", () => {
    const { state, spot } = crossing(open, open, 6);
    const player = state.players[0];
    player.hand = ["native"];

    applyAction(state, { t: "blockade", spot: spot, piece: 0, native: "native" });

    expect(state.blockades[spot]?.owner).toBe(0);
    expect(player.blockades).toEqual([6]);
    expect(player.hand).toEqual([]);
    expect(state.removed).toEqual([]);
  });

  test("a blockade that is not next to the piece cannot be removed", () => {
    const { state, spot } = crossing(open, open, 1);
    state.players[0].hand = ["explorer", "native"];
    state.players[0].pieces[0].hex = state.map.starts[0];

    expectIllegal(state, { t: "blockade", spot: spot, piece: 0, id: "explorer", sym: "machete" });
    expectIllegal(state, { t: "blockade", spot: spot, piece: 0, native: "native" });
    expect(state.blockades[spot]?.owner).toBeNull();
  });
});
