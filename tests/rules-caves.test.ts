// Caves variant tests. Source: research/base-rules.md section 8 and section 10 item 5, cited as "R n".
import { describe, expect, test } from "bun:test";
import { applyAction } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import type { Sym } from "../src/engine/cards.ts";
import type { GameMap, Terrain } from "../src/engine/map.ts";
import {
  actionsInto,
  cardFor,
  cavesNear,
  crossing,
  endTurn,
  expectIllegal,
  land,
  landscape,
  mountain,
  moveTo,
  newGame,
  open,
  scene,
  settle,
} from "./helpers.ts";
import type { CellTest } from "./helpers.ts";

// A card of power 3 for each landscape terrain (R 3.1).
const STRONG: Record<string, string> = {
  jungle: "trailblazer",
  village: "journalist",
  water: "captain",
};

// Landscape token, its terrain, symbol and power, and another terrain it must not enter (R 8.4).
const LANDSCAPE_TOKENS: [string, Terrain, Sym, number, Terrain][] = [
  ["t_machete1", "jungle", "machete", 1, "water"],
  ["t_machete2", "jungle", "machete", 2, "village"],
  ["t_machete3", "jungle", "machete", 3, "water"],
  ["t_coin1", "village", "coin", 1, "jungle"],
  ["t_coin2", "village", "coin", 2, "water"],
  ["t_paddle1", "water", "paddle", 1, "village"],
  ["t_paddle2", "water", "paddle", 2, "jungle"],
];

// Cell test: a cell a piece can stand on with no cave next to it.
const away: CellTest = (hex, cell, map) =>
  open(hex, cell, map, []) && cavesNear(map, cell).length === 0;

// Cell test: a landscape cell of cost 1 with no cave next to it.
const awayLandscape: CellTest = (hex, cell, map) =>
  landscape(hex, cell, map, []) && cavesNear(map, cell).length === 0;

// Cell test: a landscape cell of cost 1 next to exactly one cave.
const beside: CellTest = (hex, cell, map) =>
  landscape(hex, cell, map, []) && cavesNear(map, cell).length === 1;

// Cell test: a landscape cell of cost 1 next to the same single cave as the cell before it.
const besideSameCave: CellTest = (hex, cell, map, chain) =>
  beside(hex, cell, map, chain) &&
  cavesNear(map, cell)[0] === cavesNear(map, chain[chain.length - 1])[0];

// Cell test: like the cell before it in terrain, cost 1, with no cave next to it.
const sameTerrainAway: CellTest = (hex, cell, map, chain) =>
  awayLandscape(hex, cell, map, chain) &&
  hex.terrain === map.hexes[chain[chain.length - 1]].terrain;

describe("exploring a cave (R 8.2)", () => {
  test("a piece whose card movement ends next to a cave takes the top token", () => {
    const { state, cells } = scene([away, beside], { caves: true });
    const cave = fillCave(state, cells[1]);
    state.players[0].hand = [cardFor(state.map.hexes[cells[1]])];

    moveTo(state, state.players[0].hand[0], cells[1]);
    settle(state);

    expect(state.players[0].tokens).toEqual(["t_draw"]);
    expect(state.caves[cave].length).toBe(3);
  });

  test("a piece that passes a cave without stopping takes nothing", () => {
    const { state, cells } = scene([away, beside, sameTerrainAway], { caves: true });
    const cave = fillCave(state, cells[1]);
    const card = STRONG[state.map.hexes[cells[1]].terrain];
    state.players[0].hand = [card];

    moveTo(state, card, cells[1]);
    applyAction(state, { t: "step", to: cells[2] });
    settle(state);

    expect(state.players[0].pieces[0].hex).toBe(cells[2]);
    expect(state.players[0].tokens).toEqual([]);
    expect(state.caves[cave].length).toBe(4);
  });

  test("moving alongside the same cave gives no second token", () => {
    const { state, cells } = scene([away, beside, besideSameCave], { caves: true });
    const cave = fillCave(state, cells[1]);
    const cards = [cardFor(state.map.hexes[cells[1]]), cardFor(state.map.hexes[cells[2]])];
    state.players[0].hand = cards.slice();

    moveTo(state, cards[0], cells[1]);
    settle(state);
    moveTo(state, cards[1], cells[2]);
    settle(state);

    expect(state.players[0].pieces[0].hex).toBe(cells[2]);
    expect(state.players[0].tokens).toEqual(["t_draw"]);
    expect(state.caves[cave].length).toBe(3);
  });

  test("stopping on a space away from the cave and coming back with another card gives a second token, even in one turn", () => {
    const { state, cells } = scene([away, beside, awayLandscape], { caves: true });
    const cave = fillCave(state, cells[1]);
    const near = cardFor(state.map.hexes[cells[1]]);
    const far = cardFor(state.map.hexes[cells[2]]);
    state.players[0].hand = [near, far, near];

    moveTo(state, near, cells[1]);
    settle(state);
    moveTo(state, far, cells[2]);
    settle(state);
    moveTo(state, near, cells[1]);
    settle(state);

    expect(state.players[0].tokens).toEqual(["t_draw", "t_draw"]);
    expect(state.caves[cave].length).toBe(2);
  });

  test("one card that leaves the cave and returns without stopping gives no second token (R 10 item 5)", () => {
    const { state, cells } = scene([away, beside, sameTerrainAway], { caves: true });
    const cave = fillCave(state, cells[1]);
    const weak = cardFor(state.map.hexes[cells[1]]);
    const strong = STRONG[state.map.hexes[cells[1]].terrain];
    state.players[0].hand = [weak, strong];

    moveTo(state, weak, cells[1]);
    settle(state);
    moveTo(state, strong, cells[2]);
    applyAction(state, { t: "step", to: cells[1] });
    settle(state);

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
    expect(state.players[0].tokens).toEqual(["t_draw"]);
    expect(state.caves[cave].length).toBe(3);
  });

  test("a piece that stands next to a cave and does not move takes nothing", () => {
    const { state, cells } = scene([beside], { caves: true });
    const cave = fillCave(state, cells[0]);
    state.players[0].hand = ["traveler", "cartographer"];

    applyAction(state, { t: "play", id: "cartographer" });
    applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] });
    endTurn(state);

    expect(state.players[0].tokens).toEqual([]);
    expect(state.caves[cave].length).toBe(4);
  });

  test("a Native move that ends next to a cave explores it", () => {
    const { state, cells } = scene([away, beside], { caves: true });
    const cave = fillCave(state, cells[1]);
    state.players[0].hand = ["native"];

    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });

    expect(state.players[0].tokens).toEqual(["t_draw"]);
    expect(state.caves[cave].length).toBe(3);
  });

  test("an empty cave gives nothing", () => {
    const { state, cells } = scene([away, beside], { caves: true });
    state.caves[cavesNear(state.map, cells[1])[0]] = [];
    state.players[0].hand = [cardFor(state.map.hexes[cells[1]])];

    moveTo(state, state.players[0].hand[0], cells[1]);
    settle(state);

    expect(state.players[0].tokens).toEqual([]);
  });

  test("a token can be played in the turn it was taken, and is then out of the game (R 8.3)", () => {
    const { state, cells } = scene([away, beside], { caves: true });
    fillCave(state, cells[1]);
    const player = state.players[0];
    player.hand = [cardFor(state.map.hexes[cells[1]])];
    player.draw = ["pioneer"];
    const before = tokensInGame(state);

    moveTo(state, player.hand[0], cells[1]);
    settle(state);
    applyAction(state, { t: "play", id: "t_draw" });

    expect(player.hand).toEqual(["pioneer"]);
    expect(player.tokens).toEqual([]);
    expect(tokensInGame(state)).toBe(before - 1);
  });

  // No hex of the official layouts touches two caves, so this test marks two plain mountains next to one hex as caves.
  test("a piece that stops next to two caves explores each of them", () => {
    const twoMountains: CellTest = (hex, cell, map, chain) =>
      awayLandscape(hex, cell, map, chain) && plainMountains(map, cell, chain[0]).length >= 2;
    const { state, cells } = scene([away, twoMountains], { caves: true });
    const [first, second] = plainMountains(state.map, cells[1], cells[0]);
    state.map.hexes[first].cave = true;
    state.map.hexes[second].cave = true;
    state.caves[first] = ["t_draw", "t_draw"];
    state.caves[second] = ["t_remove", "t_remove"];
    state.players[0].hand = [cardFor(state.map.hexes[cells[1]])];

    moveTo(state, state.players[0].hand[0], cells[1]);
    settle(state);

    expect(state.players[0].tokens.sort()).toEqual(["t_draw", "t_remove"]);
    expect([state.caves[first].length, state.caves[second].length]).toEqual([1, 1]);
  });

  // No cave of the official layouts lies across a blockade, so these tests mark a plain mountain behind a blockade as a cave.
  test("a cave behind a blockade cannot be explored until the same player removes the blockade", () => {
    const { state, spot, from, to } = caveBehindBlockade();
    const player = state.players[0];
    player.hand = [cardFor(state.map.hexes[from]), "explorer"];

    moveTo(state, player.hand[0], from);
    settle(state);

    expect(player.tokens).toEqual([]);

    applyAction(state, { t: "blockade", spot: spot, piece: 0, id: "explorer", sym: "machete" });
    settle(state);

    expect(player.tokens).toEqual(["t_draw"]);
    expect(state.caves[to].length).toBe(1);
  });

  test("when another player removes the blockade, the waiting piece takes no token", () => {
    const { state, spot, from, to } = caveBehindBlockade();
    state.players[0].hand = [cardFor(state.map.hexes[from])];
    moveTo(state, state.players[0].hand[0], from);
    settle(state);
    endTurn(state);

    const other = state.map.spots[spot].edges
      .flat()
      .find(
        (cell) =>
          cell !== from &&
          !state.map.adjacent[cell].includes(to) &&
          open(state.map.hexes[cell], cell, state.map, []),
      );
    if (!other) throw new Error("no second cell at this blockade");
    state.players[1].pieces[0].hex = other;
    state.players[1].hand = ["explorer"];
    applyAction(state, { t: "blockade", spot: spot, piece: 0, id: "explorer", sym: "machete" });
    settle(state);

    expect(state.blockades[spot]?.owner).toBe(1);
    expect(state.players[0].tokens).toEqual([]);
    expect(state.caves[to].length).toBe(2);
  });
});

describe("landscape tokens (R 8.4)", () => {
  test.each(LANDSCAPE_TOKENS)(
    "%s moves a piece onto a %s hex (%s) of cost %i and is then out of the game",
    (token, terrain, sym, power) => {
      const { state, cells } = scene([open, land(terrain, power)]);
      const player = state.players[0];
      player.hand = [];
      player.tokens = [token];

      applyAction(state, { t: "move", id: token, sym: sym, piece: 0, to: cells[1] });
      settle(state);

      expect(player.pieces[0].hex).toBe(cells[1]);
      expect(player.tokens).toEqual([]);
      expect(tokensInGame(state)).toBe(0);
    },
  );

  test.each(LANDSCAPE_TOKENS)(
    "%s cannot enter a hex of another colour",
    (token, _terrain, sym, _power, other) => {
      const { state, cells } = scene([open, land(other, 1)]);
      state.players[0].hand = [];
      state.players[0].tokens = [token];

      expect(actionsInto(state, cells[1])).toEqual([]);
      expectIllegal(state, { t: "move", id: token, sym: sym, piece: 0, to: cells[1] });
      expect(state.players[0].tokens).toEqual([token]);
    },
  );

  test.each([
    ["t_machete1", "jungle", "machete"],
    ["t_coin1", "village", "coin"],
    ["t_paddle1", "water", "paddle"],
  ] as [string, Terrain, Sym][])(
    "%s has power 1: it cannot enter a %s hex of cost 2",
    (token, terrain, sym) => {
      const { state, cells } = scene([open, land(terrain, 2)]);
      state.players[0].hand = [];
      state.players[0].tokens = [token];

      expectIllegal(state, { t: "move", id: token, sym: sym, piece: 0, to: cells[1] });
    },
  );

  test("coin tokens can buy a card, alone or together with cards", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["traveler"];
    player.tokens = ["t_coin2", "t_coin1"];
    player.discard = [];

    expect(() =>
      applyAction(state, {
        t: "buy",
        target: "trailblazer",
        pay: [{ id: "t_coin2", half: false }],
      }),
    ).toThrow();

    applyAction(state, {
      t: "buy",
      target: "trailblazer",
      pay: [
        { id: "t_coin2", half: false },
        { id: "traveler", half: false },
      ],
    });

    expect(player.discard).toEqual(["trailblazer"]);
    expect(player.tokens).toEqual(["t_coin1"]);
  });
});

describe("special tokens (R 8.4)", () => {
  test("Draw: draws 1 card that can be played in the same turn", () => {
    const { state, cells } = scene([open, land("jungle", 1)]);
    const player = state.players[0];
    player.hand = [];
    player.draw = ["explorer", "explorer"];
    player.tokens = ["t_draw"];

    applyAction(state, { t: "play", id: "t_draw" });

    expect(player.hand).toEqual(["explorer"]);
    expect(player.draw).toEqual(["explorer"]);
    expect(player.tokens).toEqual([]);

    moveTo(state, "explorer", cells[1]);

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("Remove: removes one hand card of the player's choice from the game", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["traveler", "explorer"];
    player.tokens = ["t_remove"];

    applyAction(state, { t: "play", id: "t_remove", cards: ["traveler"] });

    expect(player.hand).toEqual(["explorer"]);
    expect(state.removed).toEqual(["traveler"]);
    expect(player.tokens).toEqual([]);
  });

  test("Replace hand: the placed cards have no effect, go to the discard pile, and as many cards are drawn", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["traveler", "traveler", "compass", "sailor"];
    player.draw = ["pioneer", "pioneer", "pioneer", "pioneer"];
    player.discard = [];
    player.tokens = ["t_replace"];

    applyAction(state, { t: "play", id: "t_replace", cards: ["traveler", "traveler", "compass"] });

    expect(player.hand.sort()).toEqual(["pioneer", "pioneer", "pioneer", "sailor"]);
    expect(player.draw).toEqual(["pioneer"]);
    expect(state.removed).toEqual([]);
    expect(player.tokens).toEqual([]);

    applyAction(state, { t: "end", discard: [] });

    expect(player.discard.sort()).toEqual(["compass", "traveler", "traveler"]);
  });

  test("Replace hand: at most 4 cards", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["traveler", "traveler", "traveler", "traveler", "traveler"];
    player.draw = ["pioneer", "pioneer", "pioneer", "pioneer", "pioneer"];
    player.tokens = ["t_replace"];

    expect(() =>
      applyAction(state, { t: "play", id: "t_replace", cards: player.hand.slice() }),
    ).toThrow();

    applyAction(state, {
      t: "play",
      id: "t_replace",
      cards: ["traveler", "traveler", "traveler", "traveler"],
    });

    expect(player.hand.sort()).toEqual(["pioneer", "pioneer", "pioneer", "pioneer", "traveler"]);
  });

  test("Replace hand: with an empty draw pile the discard pile is shuffled first, without the cards just placed", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["traveler", "traveler"];
    player.draw = [];
    player.discard = ["pioneer", "pioneer"];
    player.tokens = ["t_replace"];

    applyAction(state, { t: "play", id: "t_replace", cards: ["traveler", "traveler"] });

    expect(player.hand).toEqual(["pioneer", "pioneer"]);
    expect(player.discard).toEqual([]);
  });

  test("Keep item: an action item goes to the discard pile instead of out of the game", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["compass"];
    player.draw = [
      "explorer",
      "explorer",
      "explorer",
      "explorer",
      "explorer",
      "explorer",
      "explorer",
    ];
    player.discard = [];
    player.tokens = ["t_keep"];

    applyAction(state, { t: "play", id: "compass" });
    applyAction(state, { t: "play", id: "t_keep" });
    applyAction(state, { t: "end", discard: [] });

    expect(state.removed).toEqual([]);
    expect(player.discard).toEqual(["compass"]);
    expect(player.tokens).toEqual([]);
  });

  test("Keep item: works for an item used to move", () => {
    const { state, cells } = scene([open, land("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["giant_machete"];
    player.discard = [];
    player.tokens = ["t_keep"];

    moveTo(state, "giant_machete", cells[1]);
    settle(state);
    applyAction(state, { t: "play", id: "t_keep" });
    applyAction(state, { t: "end", discard: [] });

    expect(state.removed).toEqual([]);
    expect(player.discard).toEqual(["giant_machete"]);
  });

  test("Keep item: works for an item used at its coin power to buy", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["treasure_chest"];
    player.discard = [];
    player.tokens = ["t_keep"];

    applyAction(state, {
      t: "buy",
      target: "trailblazer",
      pay: [{ id: "treasure_chest", half: false }],
    });
    applyAction(state, { t: "play", id: "t_keep" });
    applyAction(state, { t: "end", discard: [] });

    expect(state.removed).toEqual([]);
    expect(player.discard.sort()).toEqual(["trailblazer", "treasure_chest"]);
  });

  // The cards of one purchase are played together (R 6), so the order they are listed in must not matter.
  test.each([
    ["treasure_chest", "traveler"],
    ["traveler", "treasure_chest"],
  ])("Keep item: works after a purchase paid with %s and %s, in that order", (first, second) => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["treasure_chest", "traveler"];
    player.discard = [];
    player.tokens = ["t_keep"];

    applyAction(state, {
      t: "buy",
      target: "transmitter",
      pay: [
        { id: first, half: false },
        { id: second, half: false },
      ],
    });
    applyAction(state, { t: "play", id: "t_keep" });
    applyAction(state, { t: "end", discard: [] });

    expect(state.removed).toEqual([]);
    expect(player.discard.sort()).toEqual(["transmitter", "traveler", "treasure_chest"]);
  });

  test("Keep item: only immediately after an item card", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["compass", "cartographer"];
    player.draw = [
      "explorer",
      "explorer",
      "explorer",
      "explorer",
      "explorer",
      "explorer",
      "explorer",
    ];
    player.tokens = ["t_keep"];

    expect(() => applyAction(state, { t: "play", id: "t_keep" })).toThrow();

    applyAction(state, { t: "play", id: "compass" });
    applyAction(state, { t: "play", id: "cartographer" });

    expect(() => applyAction(state, { t: "play", id: "t_keep" })).toThrow();
    expect(state.removed).toEqual(["compass"]);
    expect(player.tokens).toEqual(["t_keep"]);
  });

  test("Pass occupied: for the rest of the turn the piece may move past an occupied space, but never onto a mountain", () => {
    const nextToMountain: CellTest = (hex, cell, map) =>
      open(hex, cell, map, []) &&
      map.adjacent[cell].some((other) => mountain(map.hexes[other], other, map, []));
    const { state, cells } = scene([nextToMountain, land("jungle", 1), land("jungle", 1)]);
    const rock = state.map.adjacent[cells[0]].find(
      (other) => state.map.hexes[other].terrain === "mountain",
    ) as string;
    const player = state.players[0];
    player.hand = ["trailblazer", "native"];
    player.tokens = ["t_pass"];
    state.players[1].pieces[0].hex = cells[1];

    expectIllegal(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });

    applyAction(state, { t: "play", id: "t_pass" });

    expect(player.tokens).toEqual([]);
    expect(actionsInto(state, rock)).toEqual([]);
    expectIllegal(state, { t: "native", id: "native", piece: 0, to: rock });

    moveTo(state, "trailblazer", cells[1]);
    applyAction(state, { t: "step", to: cells[2] });

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(state.players[1].pieces[0].hex).toBe(cells[1]);
  });

  test("Pass occupied: the effect ends with the turn", () => {
    const { state, cells } = scene([open, land("jungle", 1)]);
    state.players[0].tokens = ["t_pass"];
    state.players[2].pieces[0].hex = cells[1];
    applyAction(state, { t: "play", id: "t_pass" });
    endTurn(state);

    state.players[1].pieces[0].hex = cells[0];
    state.players[0].pieces[0].hex = state.map.starts[0];
    state.players[1].hand = ["explorer"];

    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
  });

  test.each([
    ["rubble", 3],
    ["village", 4],
  ] as [Terrain, number][])(
    "Native token: moves one space onto a %s %i hex without paying",
    (terrain, cost) => {
      const { state, cells } = scene([open, land(terrain, cost)]);
      const player = state.players[0];
      player.hand = [];
      player.tokens = ["t_native"];

      applyAction(state, { t: "native", id: "t_native", piece: 0, to: cells[1] });

      expect(player.pieces[0].hex).toBe(cells[1]);
      expect(player.tokens).toEqual([]);
      expect(state.removed).toEqual([]);
    },
  );

  test("Native token: not onto a mountain or an occupied space", () => {
    const rocky = scene([open, mountain]);
    rocky.state.players[0].tokens = ["t_native"];

    expectIllegal(rocky.state, { t: "native", id: "t_native", piece: 0, to: rocky.cells[1] });

    const busy = scene([open, land("jungle", 1)]);
    busy.state.players[0].tokens = ["t_native"];
    busy.state.players[1].pieces[0].hex = busy.cells[1];

    expectIllegal(busy.state, { t: "native", id: "t_native", piece: 0, to: busy.cells[1] });
  });

  test("Change symbol: rulebook example, a Trailblazer (machete 3) moves as paddle 3", () => {
    const { state, cells } = scene([open, land("water", 3)]);
    const player = state.players[0];
    player.hand = ["trailblazer"];
    player.tokens = ["t_symbol"];

    expectIllegal(state, { t: "move", id: "trailblazer", sym: "paddle", piece: 0, to: cells[1] });

    applyAction(state, { t: "play", id: "t_symbol" });
    applyAction(state, { t: "move", id: "trailblazer", sym: "paddle", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.tokens).toEqual([]);
  });

  test("Change symbol: rulebook example, a Trailblazer (machete 3) pays as coin 3", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["trailblazer"];
    player.discard = [];
    player.tokens = ["t_symbol"];

    expect(() =>
      applyAction(state, {
        t: "buy",
        target: "treasure_chest",
        pay: [{ id: "trailblazer", half: false }],
      }),
    ).toThrow();

    applyAction(state, { t: "play", id: "t_symbol" });
    applyAction(state, {
      t: "buy",
      target: "treasure_chest",
      pay: [{ id: "trailblazer", half: false }],
    });

    expect(player.discard).toEqual(["treasure_chest"]);
  });

  test("Change symbol: only the next card played is changed", () => {
    const { state, cells } = scene([open, land("water", 1), land("water", 1)]);
    const player = state.players[0];
    player.hand = ["explorer", "explorer"];
    player.tokens = ["t_symbol"];

    applyAction(state, { t: "play", id: "t_symbol" });
    applyAction(state, { t: "move", id: "explorer", sym: "paddle", piece: 0, to: cells[1] });
    settle(state);

    expectIllegal(state, { t: "move", id: "explorer", sym: "paddle", piece: 0, to: cells[2] });
    expect(player.pieces[0].hex).toBe(cells[1]);
  });
});

// A game where player 0 stands one step from a cost 1 landscape cell that has a blockade 1 between it and a mountain,
// which this helper marks as a cave holding two tokens.
function caveBehindBlockade(): { state: State; spot: number; from: string; to: string } {
  const withStart: CellTest = (hex, cell, map, chain) =>
    mountain(hex, cell, map, chain) && startCell(map, chain[0], cell) !== undefined;
  const found = crossing(awayLandscape, withStart, 1, { caves: true });
  found.state.players[0].pieces[0].hex = startCell(found.state.map, found.from, found.to) as string;
  found.state.map.hexes[found.to].cave = true;
  found.state.caves[found.to] = ["t_draw", "t_draw"];

  return found;
}

// Fills the one cave next to `cell` with four Draw tokens and returns the cave cell.
function fillCave(state: State, cell: string): string {
  const cave = cavesNear(state.map, cell)[0];
  state.caves[cave] = ["t_draw", "t_draw", "t_draw", "t_draw"];

  return cave;
}

// Mountains without a cave next to `cell` that do not touch `apart`.
function plainMountains(map: GameMap, cell: string, apart: string): string[] {
  return map.adjacent[cell].filter(
    (other) => mountain(map.hexes[other], other, map, []) && !map.adjacent[apart].includes(other),
  );
}

// A cell next to `from` on the same side of the blockade, away from every cave and from the mountain `rock`.
function startCell(map: GameMap, from: string, rock: string): string | undefined {
  return map.adjacent[from].find(
    (cell) =>
      away(map.hexes[cell], cell, map, []) &&
      map.edgeSpot[`${cell}|${from}`] === undefined &&
      !map.adjacent[cell].includes(rock),
  );
}

// Cave tokens still in the game: in the caves or in front of a player.
function tokensInGame(state: State): number {
  let total = 0;
  for (const pile of Object.values(state.caves)) total += pile.length;
  for (const player of state.players) total += player.tokens.length;

  return total;
}
