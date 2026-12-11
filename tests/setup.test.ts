// Setup tests: components and the state before the first turn. Sources: research/base-rules.md sections 2, 3, 5.6, 7.2, 8.1, 8.4, 9.3.
import { describe, expect, test } from "bun:test";
import { CARDS, TOKENS } from "../src/engine/cards.ts";
import type { Sym } from "../src/engine/cards.ts";
import { BLOCKADE_TABLE, LAYOUTS, newGame } from "./helpers.ts";

// Card id, symbols, power, price, copies in the market, single-use item (R 2, R 3.1).
const CARD_TABLE: [string, Sym[], number, number, number, boolean][] = [
  ["explorer", ["machete"], 1, 0, 0, false],
  ["traveler", ["coin"], 1, 0, 0, false],
  ["sailor", ["paddle"], 1, 0, 0, false],
  ["scout", ["machete"], 2, 1, 3, false],
  ["trailblazer", ["machete"], 3, 3, 3, false],
  ["pioneer", ["machete"], 5, 5, 3, false],
  ["giant_machete", ["machete"], 6, 3, 3, true],
  ["captain", ["paddle"], 3, 2, 3, false],
  ["photographer", ["coin"], 2, 2, 3, false],
  ["journalist", ["coin"], 3, 3, 3, false],
  ["treasure_chest", ["coin"], 4, 3, 3, true],
  ["millionaire", ["coin"], 4, 5, 3, false],
  ["jack", ["coin", "machete", "paddle"], 1, 2, 3, false],
  ["adventurer", ["coin", "machete", "paddle"], 2, 4, 3, false],
  ["prop_plane", ["coin", "machete", "paddle"], 4, 4, 3, true],
  ["transmitter", [], 0, 4, 3, true],
  ["cartographer", [], 0, 4, 3, false],
  ["compass", [], 0, 2, 3, true],
  ["scientist", [], 0, 4, 3, false],
  ["travel_log", [], 0, 3, 3, true],
  ["native", [], 0, 5, 3, false],
];

// The six piles that start on the market board, left to right (R 3.4).
const BOARD = ["scout", "trailblazer", "jack", "photographer", "treasure_chest", "transmitter"];

// The twelve piles that start next to the board (R 3.4).
const RESERVE = [
  "cartographer",
  "compass",
  "travel_log",
  "scientist",
  "native",
  "captain",
  "prop_plane",
  "adventurer",
  "pioneer",
  "giant_machete",
  "journalist",
  "millionaire",
];

// Cave token id, symbols, power, count (R 8.4).
const TOKEN_TABLE: [string, Sym[], number, number][] = [
  ["t_machete1", ["machete"], 1, 2],
  ["t_machete2", ["machete"], 2, 3],
  ["t_machete3", ["machete"], 3, 2],
  ["t_coin1", ["coin"], 1, 2],
  ["t_coin2", ["coin"], 2, 3],
  ["t_paddle1", ["paddle"], 1, 2],
  ["t_paddle2", ["paddle"], 2, 3],
  ["t_draw", [], 0, 4],
  ["t_remove", [], 0, 4],
  ["t_replace", [], 0, 3],
  ["t_keep", [], 0, 2],
  ["t_pass", [], 0, 2],
  ["t_native", [], 0, 2],
  ["t_symbol", [], 0, 2],
];

describe("components", () => {
  test("the 21 card types have the symbol, power, price, copies and item mark of the rulebook (R 2, R 3.1)", () => {
    const got = Object.values(CARDS)
      .filter((card) => card.set === "base")
      .map((card) => [
        card.id,
        card.symbols.slice().sort(),
        card.power,
        card.cost,
        card.copies,
        card.item,
      ]);

    expect(got.sort()).toEqual(CARD_TABLE.slice().sort());
  });

  test("the 14 cave token types have the symbol, power and count of the rulebook, 36 tokens in all (R 8.4)", () => {
    const got = Object.values(TOKENS)
      .filter((token) => token.set === "base")
      .map((token) => [token.id, token.symbols, token.power, token.copies]);

    expect(got.sort()).toEqual(TOKEN_TABLE.slice().sort());
    expect(TOKEN_TABLE.reduce((sum, row) => sum + row[3], 0)).toBe(36);
  });
});

describe("setup", () => {
  test.each([2, 3, 4])(
    "each of %i players has 1 Sailor, 3 Explorers and 4 Travelers and draws a hand of 4 (R 2)",
    (count) => {
      const state = newGame({ players: count, seed: 7 });

      expect(state.players.length).toBe(count);
      for (const player of state.players) {
        expect([...player.hand, ...player.draw].sort()).toEqual(
          [
            "explorer",
            "explorer",
            "explorer",
            "sailor",
            "traveler",
            "traveler",
            "traveler",
            "traveler",
          ].sort(),
        );
        expect(player.hand.length).toBe(4);
        expect(player.discard).toEqual([]);
        expect(player.played).toEqual([]);
        expect(player.blockades).toEqual([]);
        expect(player.tokens).toEqual([]);
      }
    },
  );

  test("the draw piles are shuffled: different seeds deal different hands (R 2)", () => {
    const hands = new Set<string>();
    for (let seed = 1; seed <= 20; seed++)
      hands.add(newGame({ seed: seed }).players[0].hand.join(","));

    expect(hands.size).toBeGreaterThan(1);
  });

  test("the player with the starting player hat goes first", () => {
    expect(newGame().current).toBe(0);
  });

  test.each(LAYOUTS.map((layout) => layout.id))(
    "3 and 4 players take start spaces 1, 2, 3, 4 in turn order on %s (R 5.6)",
    (id) => {
      for (const count of [3, 4]) {
        const state = newGame({ map: id, players: count });
        const spaces = state.players.map((player) =>
          player.pieces.map((piece) => state.map.hexes[piece.hex as string].start),
        );

        expect(spaces).toEqual([[1], [2], [3], [4]].slice(0, count));
      }
    },
  );

  test.each(LAYOUTS.map((layout) => layout.id))(
    "with 2 players the first has spaces 1 and 3, the other 2 and 4 on %s (R 9.3)",
    (id) => {
      const state = newGame({ map: id, players: 2 });
      const spaces = state.players.map((player) =>
        player.pieces.map((piece) => state.map.hexes[piece.hex as string].start),
      );

      expect(spaces).toEqual([
        [1, 3],
        [2, 4],
      ]);
    },
  );

  test.each([2, 3, 4])(
    "the market has all 54 cards for %i players: 6 piles on the board, 12 next to it, 3 cards each (R 3.4)",
    (count) => {
      const state = newGame({ players: count });
      const reserve = Object.keys(state.market.piles).filter(
        (id) => !state.market.board.includes(id),
      );

      expect(state.market.board).toEqual(BOARD);
      expect(reserve.sort()).toEqual(RESERVE.slice().sort());
      for (const id of [...BOARD, ...RESERVE]) expect(state.market.piles[id]).toBe(3);
      expect(Object.values(state.market.piles).reduce((sum, pile) => sum + pile, 0)).toBe(54);
    },
  );

  test.each(LAYOUTS.map((layout) => layout.id))(
    "each blockade spot of %s gets a different one of the 6 blockades, unowned (R 7.2)",
    (id) => {
      const state = newGame({ map: id, seed: 3 });
      const blockades = state.blockades.map((blockade) => {
        if (!blockade) throw new Error("a blockade spot is empty");

        return blockade;
      });

      expect(blockades.length).toBe(state.map.spots.length);
      expect(new Set(blockades.map((blockade) => blockade.number)).size).toBe(blockades.length);
      for (const blockade of blockades) {
        expect(blockade.owner).toBeNull();
        expect({ terrain: blockade.terrain, cost: blockade.cost }).toEqual(
          BLOCKADE_TABLE[blockade.number],
        );
      }
    },
  );

  test("the blockades are shuffled: over many seeds every blockade number turns up on the first spot (R 7.2)", () => {
    const seen = new Set<number>();
    for (let seed = 1; seed <= 200; seed++)
      seen.add(newGame({ seed: seed }).blockades[0]?.number ?? 0);

    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test.each(LAYOUTS.map((layout) => layout.id))(
    "with the caves variant every cave of %s holds 4 of the 36 tokens (R 8.1)",
    (id) => {
      const state = newGame({ map: id, caves: true, seed: 5 });
      const left: Record<string, number> = Object.fromEntries(
        TOKEN_TABLE.map((row) => [row[0], row[3]]),
      );
      const caves = Object.keys(state.map.hexes).filter((cell) => state.map.hexes[cell].cave);

      expect(Object.keys(state.caves).sort()).toEqual(caves.sort());
      for (const cave of caves) {
        expect(state.caves[cave].length).toBe(4);
        for (const token of state.caves[cave]) left[token] -= 1;
      }
      for (const count of Object.values(left)) expect(count).toBeGreaterThanOrEqual(0);
    },
  );

  test("the cave tokens are shuffled: different seeds fill the first cave differently (R 8.1)", () => {
    const piles = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const state = newGame({ caves: true, seed: seed });
      piles.add(state.caves[state.map.caves[0]].join(","));
    }

    expect(piles.size).toBeGreaterThan(1);
  });

  test("without the caves variant no cave holds a token (R 8)", () => {
    const state = newGame({ caves: false });

    expect(Object.values(state.caves).flat()).toEqual([]);
  });
});
