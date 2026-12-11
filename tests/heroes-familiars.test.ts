// Familiar tests. Source: research/heroes-hexes.md section 2.2, cited as "H n". The boosted values of Polly, Leeroy
// and Luna are read from a card photo; only Frank's are confirmed by rulebook text (NOT VERIFIED item 9).
import { describe, expect, test } from "bun:test";
import type { Sym } from "../src/engine/cards.ts";
import { applyAction } from "../src/engine/game.ts";
import { endTurn, expectIllegal } from "./helpers.ts";
import {
  TERRAIN_OF,
  ground,
  heroGame,
  heroMap,
  heroScene,
  plain,
  takeToken,
} from "./heroes-helpers.ts";

const SYMBOLS: Sym[] = ["machete", "coin", "paddle"];

// Familiar id, symbols, normal power, power when removed from the game after use (H 2.2).
const FAMILIARS: [string, Sym[], number, number][] = [
  ["polly", ["coin"], 1, 3],
  ["leeroy", ["machete"], 2, 4],
  ["luna", ["machete", "paddle"], 1, 3],
  ["frank", ["machete", "paddle", "coin"], 1, 2],
];

// Every familiar with every symbol.
const CASES = FAMILIARS.flatMap(([id, symbols, power, boost]) =>
  SYMBOLS.map((sym) => [id, sym, symbols.includes(sym), power, boost] as const),
);

// Familiar, symbol and a space cost one above its boosted power, where the Heroes maps have such a space.
const TOO_FAR: [string, Sym, number][] = [
  ["polly", "coin", 4],
  ["luna", "machete", 4],
  ["frank", "machete", 3],
  ["frank", "coin", 3],
  ["frank", "paddle", 3],
];

describe("normal power (H 2.2)", () => {
  test.each(CASES)("%s played as %s: allowed %p, power %i", (id, sym, allowed, power) => {
    const { state, cells } = heroScene([plain, ground(TERRAIN_OF[sym], allowed ? power : 1)]);
    const player = state.players[0];
    player.hand = [id];
    const action = { t: "move", id: id, sym: sym, piece: 0, to: cells[1] } as const;

    if (!allowed) {
      expectIllegal(state, action);

      return;
    }
    applyAction(state, action);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.played).toEqual([id]);
    expect(state.removed).toEqual([]);
  });

  test.each(FAMILIARS)(
    "%s played normally cannot enter a space one above its power",
    (id, symbols, power) => {
      const { state, cells } = heroScene([plain, ground(TERRAIN_OF[symbols[0]], power + 1)]);
      state.players[0].hand = [id];

      expectIllegal(state, { t: "move", id: id, sym: symbols[0], piece: 0, to: cells[1] });
    },
  );

  test("a familiar played normally goes to the discard pile like any other card", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["leeroy"];
    player.draw = [];
    player.discard = [];

    applyAction(state, { t: "move", id: "leeroy", sym: "machete", piece: 0, to: cells[1] });
    if (state.turn.active) applyAction(state, { t: "stop" });
    endTurn(state);

    expect([...player.hand, ...player.discard, ...player.draw]).toEqual(["leeroy"]);
    expect(state.removed).toEqual([]);
  });

  test("Polly is worth 1 coin in the market", () => {
    const state = heroGame(heroMap(1));
    state.players[0].hand = ["polly"];

    expect(() =>
      applyAction(state, {
        t: "buy",
        target: "photographer",
        pay: [{ id: "polly", half: false }],
      }),
    ).toThrow();
    applyAction(state, { t: "buy", target: "scout", pay: [{ id: "polly", half: false }] });

    expect(state.players[0].discard).toEqual(["scout"]);
  });

  test("a familiar without a coin symbol is worth half a coin in the market, like any card", () => {
    const state = heroGame(heroMap(1));
    state.players[0].hand = ["leeroy", "explorer"];

    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "leeroy", half: false }] }),
    ).toThrow();
    applyAction(state, {
      t: "buy",
      target: "scout",
      pay: [
        { id: "leeroy", half: true },
        { id: "explorer", half: true },
      ],
    });

    expect(state.players[0].discard).toEqual(["scout"]);
    expect(state.removed).toEqual([]);
  });
});

describe("special ability: higher power, then out of the game (H 2.2)", () => {
  test.each(CASES)("%s boosted as %s: allowed %p", (id, sym, allowed, _power, boost) => {
    const { state, cells } = heroScene([plain, ground(TERRAIN_OF[sym], allowed ? boost : 1)]);
    const player = state.players[0];
    player.hand = [id];
    const action = { t: "move", id: id, sym: sym, piece: 0, to: cells[1], boost: true } as const;

    if (!allowed) {
      expectIllegal(state, action);

      return;
    }
    expectIllegal(state, { t: "move", id: id, sym: sym, piece: 0, to: cells[1] });
    applyAction(state, action);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(state.removed).toEqual([id]);
    expect([...player.hand, ...player.played, ...player.discard, ...player.draw]).not.toContain(id);
  });

  test.each(TOO_FAR)("%s boosted as %s cannot enter a space of cost %i", (id, sym, cost) => {
    const { state, cells } = heroScene([plain, ground(TERRAIN_OF[sym], cost)]);
    state.players[0].hand = [id];

    expectIllegal(state, { t: "move", id: id, sym: sym, piece: 0, to: cells[1], boost: true });
  });

  test("a boosted familiar does not come back: it is not in the deck after the turn", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["leeroy"];
    player.draw = [];
    player.discard = [];

    applyAction(state, {
      t: "move",
      id: "leeroy",
      sym: "machete",
      piece: 0,
      to: cells[1],
      boost: true,
    });
    if (state.turn.active) applyAction(state, { t: "stop" });
    endTurn(state);

    expect([...player.hand, ...player.discard, ...player.draw]).toEqual([]);
    expect(state.removed).toEqual(["leeroy"]);
  });

  test("boosted Luna has 3 paddles to spend along a river: three spaces of 1, not a fourth", () => {
    const water = ground("water", 1);
    const { state, cells } = heroScene([plain, water, water, water, water]);
    state.players[0].hand = ["luna"];

    applyAction(state, {
      t: "move",
      id: "luna",
      sym: "paddle",
      piece: 0,
      to: cells[1],
      boost: true,
    });
    applyAction(state, { t: "step", to: cells[2] });
    applyAction(state, { t: "step", to: cells[3] });

    expect(state.players[0].pieces[0].hex).toBe(cells[3]);
    expectIllegal(state, { t: "step", to: cells[4] });
  });

  test("boosted Polly is worth 3 coins in the market and is then out of the game", () => {
    const state = heroGame(heroMap(1));
    const player = state.players[0];
    player.hand = ["polly"];

    expect(() =>
      applyAction(state, {
        t: "buy",
        target: "transmitter",
        pay: [{ id: "polly", half: false, boost: true }],
      }),
    ).toThrow();
    applyAction(state, {
      t: "buy",
      target: "trailblazer",
      pay: [{ id: "polly", half: false, boost: true }],
    });

    expect(player.discard).toEqual(["trailblazer"]);
    expect(state.removed).toEqual(["polly"]);
    expect(player.played).toEqual([]);
  });

  test("boosted Frank is worth 2 coins in the market (H 2.2, rulebook text)", () => {
    const state = heroGame(heroMap(1));
    state.players[0].hand = ["frank"];

    expect(() =>
      applyAction(state, {
        t: "buy",
        target: "trailblazer",
        pay: [{ id: "frank", half: false, boost: true }],
      }),
    ).toThrow();
    applyAction(state, {
      t: "buy",
      target: "photographer",
      pay: [{ id: "frank", half: false, boost: true }],
    });

    expect(state.players[0].discard).toEqual(["photographer"]);
    expect(state.removed).toEqual(["frank"]);
  });

  // Polish rulebook: the "keep the card instead of removing it" cave token also works with familiar cards (H 3.6).
  test("the keep-the-card cave token saves a boosted familiar from leaving the game (H 3.6)", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["leeroy"];
    player.draw = [];
    player.discard = [];
    takeToken(state, 0, "t_keep");

    applyAction(state, {
      t: "move",
      id: "leeroy",
      sym: "machete",
      piece: 0,
      to: cells[1],
      boost: true,
    });
    if (state.turn.active) applyAction(state, { t: "stop" });
    applyAction(state, { t: "play", id: "t_keep" });
    endTurn(state);

    expect(state.removed).toEqual([]);
    expect([...player.hand, ...player.discard, ...player.draw]).toEqual(["leeroy"]);
  });
});
