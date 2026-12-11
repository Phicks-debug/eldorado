// Movement and Native tests. Source: research/base-rules.md sections 3.3, 5 and 9.3, cited as "R n".
import { describe, expect, test } from "bun:test";
import { applyAction } from "../src/engine/game.ts";
import type { Sym } from "../src/engine/cards.ts";
import type { Terrain } from "../src/engine/map.ts";
import {
  actionsInto,
  endTurn,
  expectIllegal,
  findChain,
  land,
  mountain,
  open,
  scene,
  settle,
} from "./helpers.ts";
import type { CellTest } from "./helpers.ts";

// Landscape terrain and the symbol that pays for it (R 5.1).
const LANDSCAPES: [Terrain, Sym][] = [
  ["jungle", "machete"],
  ["water", "paddle"],
  ["village", "coin"],
];

// Cell test: a landscape cell of cost 1 that is not jungle.
const otherLandscape: CellTest = (hex) =>
  (hex.terrain === "water" || hex.terrain === "village") && hex.cost === 1 && !hex.finish;

describe("landscape spaces (R 5.2)", () => {
  test("the card symbol must match the hex: a machete or coin card cannot enter water, a paddle card can", () => {
    const { state, cells } = scene([open, land("water", 1)]);
    state.players[0].hand = ["explorer", "traveler", "sailor"];

    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
    expectIllegal(state, { t: "move", id: "explorer", sym: "paddle", piece: 0, to: cells[1] });
    expectIllegal(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: cells[1] });
    expect(actionsInto(state, cells[1]).map((action) => "id" in action && action.id)).toEqual([
      "sailor",
    ]);

    applyAction(state, { t: "move", id: "sailor", sym: "paddle", piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
    expect(state.players[0].hand.sort()).toEqual(["explorer", "traveler"]);
  });

  test("the card power must be at least the number of symbols on the hex", () => {
    const { state, cells } = scene([open, land("jungle", 2)]);
    state.players[0].hand = ["explorer", "scout"];

    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });

    applyAction(state, { t: "move", id: "scout", sym: "machete", piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("leftover power moves on to the next hex of the same type after the spent power is subtracted", () => {
    const { state, cells } = scene([open, land("jungle", 1), land("jungle", 2)]);
    state.players[0].hand = ["trailblazer"];

    applyAction(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });

    expect(state.players[0].pieces[0].hex).toBe(cells[2]);
  });

  test("power 3 that spent 2 cannot enter a second hex that needs 2", () => {
    const { state, cells } = scene([open, land("jungle", 2), land("jungle", 2)]);
    state.players[0].hand = ["trailblazer"];

    applyAction(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });

    expectIllegal(state, { t: "step", to: cells[2] });
  });

  test("rulebook example: a Pioneer (machete 5) moves machete 1 + 2 + 2 and then has nothing left", () => {
    const { state, cells } = scene([
      open,
      land("jungle", 1),
      land("jungle", 2),
      land("jungle", 2),
      land("jungle", 1),
    ]);
    state.players[0].hand = ["pioneer"];

    applyAction(state, { t: "move", id: "pioneer", sym: "machete", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });
    applyAction(state, { t: "step", to: cells[3] });

    expect(state.players[0].pieces[0].hex).toBe(cells[3]);
    expectIllegal(state, { t: "step", to: cells[4] });
  });

  test("leftover power does not carry onto a hex of another type", () => {
    const { state, cells } = scene([open, land("jungle", 1), otherLandscape]);
    state.players[0].hand = ["trailblazer"];

    applyAction(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });

    expectIllegal(state, { t: "step", to: cells[2] });
  });

  test("several cards cannot be combined for one landscape hex", () => {
    const { state, cells } = scene([open, land("jungle", 2)]);
    state.players[0].hand = ["explorer", "explorer", "explorer"];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
    expectIllegal(state, { t: "cards", piece: 0, to: cells[1], cards: ["explorer", "explorer"] });
  });

  test("stopping loses the unspent power: it is not added to the next card", () => {
    const { state, cells } = scene([open, land("jungle", 1), land("jungle", 2)]);
    state.players[0].hand = ["trailblazer", "explorer"];

    applyAction(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });
    applyAction(state, { t: "stop" });

    expectIllegal(state, { t: "step", to: cells[2] });
    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[2] });
    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("a card can be used only once per turn (R 4)", () => {
    const { state, cells } = scene([open, land("jungle", 1), land("jungle", 1)]);
    state.players[0].hand = ["explorer"];

    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
    settle(state);

    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[2] });
  });

  test.each(LANDSCAPES)("a joker can be played as the symbol for %s (%s)", (terrain, sym) => {
    const { state, cells } = scene([open, land(terrain, 1)]);
    state.players[0].hand = ["jack"];

    applyAction(state, { t: "move", id: "jack", sym: sym, piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("a joker is one symbol per play: played as a machete it cannot go on to water or a village", () => {
    const { state, cells } = scene([open, land("jungle", 1), otherLandscape]);
    state.players[0].hand = ["adventurer"];

    applyAction(state, { t: "move", id: "adventurer", sym: "machete", piece: 0, to: cells[1] });

    expectIllegal(state, { t: "step", to: cells[2] });
    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("rulebook example: a Prop Plane played as a paddle moves paddle 2 + paddle 1 and, as an item, leaves the game (R 3.3)", () => {
    const { state, cells } = scene([open, land("water", 2), land("water", 1)]);
    const player = state.players[0];
    player.hand = ["prop_plane"];

    applyAction(state, { t: "move", id: "prop_plane", sym: "paddle", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });
    settle(state);
    endTurn(state);

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(state.removed).toEqual(["prop_plane"]);
    expect([...player.hand, ...player.draw, ...player.discard]).not.toContain("prop_plane");
  });
});

describe("rubble and base camp (R 5.3)", () => {
  test("a rubble hex takes as many cards as it shows symbols, of any kind, and they go to the discard pile", () => {
    const { state, cells } = scene([open, land("rubble", 2)]);
    const player = state.players[0];
    player.hand = ["sailor", "traveler", "explorer"];
    player.discard = [];

    expectIllegal(state, { t: "cards", piece: 0, to: cells[1], cards: ["sailor"] });

    applyAction(state, { t: "cards", piece: 0, to: cells[1], cards: ["sailor", "traveler"] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.hand).toEqual(["explorer"]);
    expect(state.removed).toEqual([]);

    endTurn(state);

    expect(player.discard.sort()).toEqual(["sailor", "traveler"]);
  });

  test("a single high card does not pay for a rubble hex that shows 2 cards", () => {
    const { state, cells } = scene([open, land("rubble", 2)]);
    state.players[0].hand = ["pioneer"];

    expect(actionsInto(state, cells[1])).toEqual([]);
  });

  test("an item or action card paid for rubble has no effect and is not removed from the game", () => {
    const { state, cells } = scene([open, land("rubble", 2)]);
    const player = state.players[0];
    player.hand = ["compass", "cartographer"];
    player.discard = [];
    const drawPile = player.draw.length;

    applyAction(state, { t: "cards", piece: 0, to: cells[1], cards: ["compass", "cartographer"] });

    expect(player.hand).toEqual([]);
    expect(player.draw.length).toBe(drawPile);
    expect(state.removed).toEqual([]);

    endTurn(state);

    expect(player.discard.sort()).toEqual(["cartographer", "compass"]);
  });

  test("a base camp takes as many cards as it shows symbols and they are removed from the game", () => {
    const { state, cells } = scene([open, land("basecamp", 3)]);
    const player = state.players[0];
    player.hand = ["sailor", "traveler", "explorer", "explorer"];
    player.discard = [];

    expectIllegal(state, { t: "cards", piece: 0, to: cells[1], cards: ["sailor", "traveler"] });

    applyAction(state, {
      t: "cards",
      piece: 0,
      to: cells[1],
      cards: ["sailor", "traveler", "explorer"],
    });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.hand).toEqual(["explorer"]);
    expect(state.removed.sort()).toEqual(["explorer", "sailor", "traveler"]);

    endTurn(state);

    expect(player.discard).toEqual([]);
  });
});

describe("mountains and occupied hexes (R 5.4)", () => {
  test("no card moves a piece onto a mountain", () => {
    const { state, cells } = scene([open, mountain]);
    state.players[0].hand = [
      "pioneer",
      "millionaire",
      "captain",
      "prop_plane",
      "native",
      "explorer",
      "traveler",
      "sailor",
    ];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, { t: "move", id: "pioneer", sym: "machete", piece: 0, to: cells[1] });
    expectIllegal(state, { t: "cards", piece: 0, to: cells[1], cards: ["explorer"] });
  });

  test("a piece cannot move onto a hex occupied by another player's piece", () => {
    const { state, cells } = scene([open, land("jungle", 1)]);
    state.players[0].hand = ["explorer", "trailblazer"];
    state.players[1].pieces[0].hex = cells[1];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
  });

  test("with 2 players your own second piece blocks too (R 9.3)", () => {
    const { state, cells } = scene([open, land("jungle", 1)], { players: 2 });
    state.players[0].hand = ["explorer", "native"];
    state.players[0].pieces[1].hex = cells[1];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
  });
});

describe("Native (R 3.3, R 5.5)", () => {
  test.each([
    ["rubble", 3],
    ["village", 4],
    ["jungle", 3],
  ] as [Terrain, number][])(
    "moves one space onto a %s %i hex without paying its requirement",
    (terrain, cost) => {
      const { state, cells } = scene([open, land(terrain, cost)]);
      const player = state.players[0];
      player.hand = ["native"];
      player.discard = [];

      applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });

      expect(player.pieces[0].hex).toBe(cells[1]);
      expect(player.hand).toEqual([]);
      expect(state.removed).toEqual([]);

      endTurn(state);

      expect(player.discard).toEqual(["native"]);
    },
  );

  test("moves exactly one space", () => {
    const { state, cells } = scene([open, land("jungle", 1), land("jungle", 1)]);
    state.players[0].hand = ["native"];

    expectIllegal(state, { t: "native", id: "native", piece: 0, to: cells[2] });

    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });

    expectIllegal(state, { t: "step", to: cells[2] });
    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("cannot move onto a mountain", () => {
    const { state, cells } = scene([open, mountain]);
    state.players[0].hand = ["native"];

    expectIllegal(state, { t: "native", id: "native", piece: 0, to: cells[1] });
  });

  test("cannot move onto an occupied space", () => {
    const { state, cells } = scene([open, land("jungle", 1)]);
    state.players[0].hand = ["native"];
    state.players[1].pieces[0].hex = cells[1];

    expectIllegal(state, { t: "native", id: "native", piece: 0, to: cells[1] });
  });
});

describe("two pieces per player (R 9.3)", () => {
  test("a card applies to one piece: its leftover power cannot move the other piece", () => {
    const { state, cells } = scene([open, land("jungle", 1), land("jungle", 1)], { players: 2 });
    const far: CellTest = (hex, cell, map) =>
      open(hex, cell, map, []) &&
      !cells.some((used) => used === cell || map.adjacent[used].includes(cell));
    const other = findChain(state.map, [
      far,
      (hex, cell, map) => land("jungle", 1)(hex, cell, map, []) && far(hex, cell, map, []),
    ]);
    if (!other) throw new Error("no second chain on this layout");
    const player = state.players[0];
    player.pieces[1].hex = other[0];
    player.hand = ["trailblazer"];

    applyAction(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });

    expectIllegal(state, { t: "step", to: other[1] });

    applyAction(state, { t: "step", to: cells[2] });

    expect(player.pieces.map((piece) => piece.hex)).toEqual([cells[2], other[0]]);
  });

  test("each card may go to either piece", () => {
    const { state, cells } = scene([open, land("jungle", 1)], { players: 2 });
    const far: CellTest = (hex, cell, map) =>
      open(hex, cell, map, []) &&
      !cells.some((used) => used === cell || map.adjacent[used].includes(cell));
    const other = findChain(state.map, [
      far,
      (hex, cell, map) => land("jungle", 1)(hex, cell, map, []) && far(hex, cell, map, []),
    ]);
    if (!other) throw new Error("no second chain on this layout");
    const player = state.players[0];
    player.pieces[1].hex = other[0];
    player.hand = ["explorer", "explorer"];

    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
    settle(state);
    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 1, to: other[1] });

    expect(player.pieces.map((piece) => piece.hex)).toEqual([cells[1], other[1]]);
  });
});
