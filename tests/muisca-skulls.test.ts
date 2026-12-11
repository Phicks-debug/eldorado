// Skull spaces and mountain passes. Source: research/muisca.md sections 4.1, 4.2 and 7, cited as "M n".
import { describe, expect, test } from "bun:test";
import { applyAction, legalActions } from "../src/engine/game.ts";
import {
  actionsInto,
  cardFor,
  cavesNear,
  endTurn,
  expectIllegal,
  land,
  moveTo,
  settle,
} from "./helpers.ts";
import type { CellTest } from "./helpers.ts";
import {
  calm,
  calmLand,
  expectNoEnd,
  overlayScene,
  skull,
  skullStripScene,
} from "./muisca-helpers.ts";

// Cell test: a jungle, village or water space of cost 1 with a skull.
const skullLand: CellTest = (hex) =>
  hex.skull === true && ["jungle", "village", "water"].includes(hex.terrain) && hex.cost === 1;

// Cell test: a village space of cost 1 with a skull from which a Sailor reaches a skull water space but no space
// without a skull: no water, rubble or base camp space of cost 1 without a skull lies next to it.
const sailorDeadEnd: CellTest = (hex, cell, map) => {
  const near = map.adjacent[cell].map((next) => map.hexes[next]);
  const sailorPays = ["water", "rubble", "basecamp"];

  return (
    hex.skull === true &&
    hex.terrain === "village" &&
    hex.cost === 1 &&
    near.some((next) => next.skull && next.terrain === "water" && next.cost === 1) &&
    !near.some((next) => !next.skull && sailorPays.includes(next.terrain) && next.cost === 1)
  );
};

// Cell test: a calm landscape space of cost 1 with no cave next to it, so a piece standing there has explored none.
const awayFromCaves: CellTest = (hex, cell, map, chain) =>
  calmLand()(hex, cell, map, chain) && cavesNear(map, cell).length === 0;

// Cell test: a water space of cost 1 with a skull and a cave next to it.
const skullByCave: CellTest = (hex, cell, map) =>
  hex.skull === true &&
  hex.terrain === "water" &&
  hex.cost === 1 &&
  hex.arrow === undefined &&
  cavesNear(map, cell).length > 0;

describe("skull spaces (M 4.1)", () => {
  test("a turn cannot end while the piece stands on a skull space", () => {
    const { state, cells } = skullStripScene([calmLand(), skullLand]);
    const player = state.players[0];
    player.hand = [cardFor(state.map.hexes[cells[1]]), cardFor(state.map.hexes[cells[0]])];

    moveTo(state, player.hand[0], cells[1]);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expectNoEnd(state);
    expect(legalActions(state).some((action) => action.t === "end")).toBe(false);
    expect(state.current).toBe(0);
  });

  test("a piece may stop on a skull space during the turn and leave it with a second card", () => {
    const { state, cells } = skullStripScene([calmLand(), skullLand]);
    const player = state.players[0];
    const back = cardFor(state.map.hexes[cells[0]]);
    player.hand = [cardFor(state.map.hexes[cells[1]]), back];

    moveTo(state, player.hand[0], cells[1]);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(state.turn.active).toBeNull();

    moveTo(state, back, cells[0]);
    endTurn(state);

    expect(player.pieces[0].hex).toBe(cells[0]);
    expect(state.current).toBe(1);
  });

  test("a piece may pass through a skull space in the middle of one card's move", () => {
    const { state, cells } = skullStripScene([
      calm,
      (hex) => hex.skull === true && hex.terrain === "jungle" && hex.cost === 1,
      (hex, cell, map, chain) =>
        calm(hex, cell, map, chain) && land("jungle", 1)(hex, cell, map, chain),
    ]);
    const player = state.players[0];
    player.hand = ["trailblazer"];

    applyAction(state, { t: "move", id: "trailblazer", sym: "machete", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });
    settle(state);
    endTurn(state);

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(state.current).toBe(1);
  });

  test("a piece may not enter a skull space when the player holds nothing to leave it with", () => {
    const { state, cells } = skullStripScene([calmLand(), skullLand]);
    const enter = cardFor(state.map.hexes[cells[1]]);
    state.players[0].hand = [enter];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, {
      t: "move",
      id: enter,
      sym: enter === "explorer" ? "machete" : enter === "sailor" ? "paddle" : "coin",
      piece: 0,
      to: cells[1],
    });
  });

  test("the same piece may enter once the player also holds a card that takes it off again", () => {
    const { state, cells } = skullStripScene([calmLand(), skullLand]);
    const enter = cardFor(state.map.hexes[cells[1]]);
    state.players[0].hand = [enter, cardFor(state.map.hexes[cells[0]])];

    expect(actionsInto(state, cells[1]).length).toBeGreaterThan(0);
  });

  test("reaching only another skull space does not count as a way off", () => {
    const { state, cells } = skullStripScene([calmLand(), sailorDeadEnd]);
    const player = state.players[0];
    player.hand = ["traveler", "sailor"];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: cells[1] });

    player.hand = ["traveler", cardFor(state.map.hexes[cells[0]])];

    expect(actionsInto(state, cells[1]).length).toBeGreaterThan(0);
  });

  test("a cave token the player already holds counts as a way off", () => {
    const { state, cells } = skullStripScene([calmLand(), skullLand]);
    const player = state.players[0];
    player.hand = [cardFor(state.map.hexes[cells[1]])];
    player.tokens = ["t_native"];

    moveTo(state, player.hand[0], cells[1]);
    applyAction(state, { t: "native", id: "t_native", piece: 0, to: cells[0] });
    endTurn(state);

    expect(player.pieces[0].hex).toBe(cells[0]);
  });

  // SECONDARY source (M 7, forum answer, users disagree): a cave token the piece would only find by entering does not count.
  test("a cave token still lying in a cave next to the skull space does not count as a way off (M 7)", () => {
    const { state, cells } = overlayScene("lake_skulls", [awayFromCaves, skullByCave], {
      caves: true,
    });
    for (const cave of cavesNear(state.map, cells[1])) state.caves[cave] = ["t_native"];
    state.players[0].hand = ["sailor"];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, { t: "move", id: "sailor", sym: "paddle", piece: 0, to: cells[1] });
  });

  test("on a skull space the player may not spend the only card that takes the piece off on a purchase", () => {
    const { state, cells } = skullStripScene([
      (hex, cell, map, chain) => calmLand()(hex, cell, map, chain) && hex.terrain === "village",
      skullLand,
    ]);
    const player = state.players[0];
    player.hand = [cardFor(state.map.hexes[cells[1]]), "traveler"];
    moveTo(state, player.hand[0], cells[1]);

    expect(legalActions(state).some((action) => action.t === "buy")).toBe(false);
    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] }),
    ).toThrow();
    expect(player.discard).not.toContain("scout");
  });
});

describe("mountain passes (M 4.2)", () => {
  test("the rubble pass is entered by discarding 2 cards, and its skull then forbids ending the turn", () => {
    const { state, cells } = overlayScene("mountain_pass_rubble", [
      calmLand(),
      (hex) => hex.terrain === "rubble" && hex.cost === 2 && hex.skull === true,
      calmLand(),
    ]);
    const player = state.players[0];
    const onward = cardFor(state.map.hexes[cells[2]]);
    player.hand = ["cartographer", "scientist", onward];

    applyAction(state, {
      t: "cards",
      piece: 0,
      to: cells[1],
      cards: ["cartographer", "scientist"],
    });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.played.slice().sort()).toEqual(["cartographer", "scientist"]);
    expect(state.removed).toEqual([]);
    expectNoEnd(state);

    moveTo(state, onward, cells[2]);
    endTurn(state);

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(player.discard).toContain("cartographer");
    expect(player.discard).toContain("scientist");
  });

  test("the rubble pass may not be entered with exactly the 2 cards it costs: nothing is left to leave the skull", () => {
    const { state, cells } = overlayScene("mountain_pass_rubble", [calmLand(), skull]);
    state.players[0].hand = ["cartographer", "scientist"];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, {
      t: "cards",
      piece: 0,
      to: cells[1],
      cards: ["cartographer", "scientist"],
    });
  });

  test("the base camp pass is entered by removing 1 card from the game, and its skull then forbids ending the turn", () => {
    const { state, cells } = overlayScene("mountain_pass_basecamp", [
      calmLand(),
      (hex) => hex.terrain === "basecamp" && hex.cost === 1 && hex.skull === true,
      calmLand(),
    ]);
    const player = state.players[0];
    const onward = cardFor(state.map.hexes[cells[2]]);
    player.hand = ["cartographer", onward];

    applyAction(state, { t: "cards", piece: 0, to: cells[1], cards: ["cartographer"] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(state.removed).toEqual(["cartographer"]);
    expect(player.played).toEqual([]);
    expectNoEnd(state);

    moveTo(state, onward, cells[2]);
    endTurn(state);

    expect(player.pieces[0].hex).toBe(cells[2]);
  });

  test("the base camp pass may not be entered with the last card in hand", () => {
    const { state, cells } = overlayScene("mountain_pass_basecamp", [calmLand(), skull]);
    state.players[0].hand = ["cartographer"];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, { t: "cards", piece: 0, to: cells[1], cards: ["cartographer"] });
  });
});
