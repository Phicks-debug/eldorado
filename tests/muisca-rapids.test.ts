// Rapids: rivers and the whirlpool. Source: research/muisca.md sections 4.3 and 7, cited as "M n".
import { describe, expect, test } from "bun:test";
import { actor, applyAction, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { actionsInto, endTurn, expectIllegal, moveTo, open } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";
import { pick, picks, setHeroBlockade, stackCurses } from "./heroes-helpers.ts";
import { calm, expectNoEnd, flow, flowsOnto, overlayScene } from "./muisca-helpers.ts";

// Cell test: a rapids space of cost 1 without a skull whose current leads onto a calm space.
const outflow: CellTest = (hex, cell, map, chain) =>
  hex.cost === 1 && !hex.skull && flowsOnto(calm)(hex, cell, map, chain);

// Cell test: a rapids space of cost 1 whose current leads onto another rapids space that itself flows onto a calm space.
const upstream: CellTest = (hex, cell, map, chain) =>
  hex.cost === 1 && !hex.skull && flowsOnto(outflow)(hex, cell, map, chain);

// Cell test: a whirlpool space of cost 1 without a skull whose current leads onto a rapids space with a skull.
const ontoSkullRapids: CellTest = (hex, cell, map, chain) =>
  hex.cost === 1 &&
  !hex.skull &&
  flowsOnto((next) => next.skull === true && next.arrow !== undefined)(hex, cell, map, chain);

// Cell test: a rapids space of cost 1 next to the route whose arrow points off the map.
const offRoute: CellTest = (hex, cell, map) =>
  hex.arrow !== undefined && hex.cost === 1 && map.hexes[flow(map, cell)] === undefined;

// Cell test: a rapids space of cost 1 whose current leads onto a calm space that is not water.
const ontoLand: CellTest = (hex, cell, map, chain) =>
  hex.cost === 1 &&
  flowsOnto((next, to, at, path) => calm(next, to, at, path) && next.terrain !== "water")(
    hex,
    cell,
    map,
    chain,
  );

// Cell test: a rapids space of cost 1 whose arrow points at a mountain.
const ontoMountain: CellTest = (hex, cell, map, chain) =>
  hex.cost === 1 && flowsOnto((next) => next.terrain === "mountain")(hex, cell, map, chain);

// Cell test: a rapids space of cost 1 with a skull whose current leads onto a calm space.
const skullOutflow: CellTest = (hex, cell, map, chain) =>
  hex.cost === 1 && hex.skull === true && flowsOnto(calm)(hex, cell, map, chain);

// Cell test: a calm water space of cost 1 or 2 that is not where the current of the rapids space before it leads.
const sideWater: CellTest = (hex, cell, map, chain) =>
  calm(hex, cell, map, chain) &&
  hex.terrain === "water" &&
  hex.cost <= 2 &&
  cell !== flow(map, chain[chain.length - 1]);

describe("rapids (M 4.3)", () => {
  test("a piece that stops on a rapids space after a card's movement is carried exactly one space along the arrow", () => {
    const { state, cells } = overlayScene("river_b", [calm, outflow]);
    const player = state.players[0];
    const target = flow(state.map, cells[1]);
    player.hand = ["sailor"];

    moveTo(state, "sailor", cells[1]);

    expect(player.pieces[0].hex).toBe(target);
    expect(player.played).toEqual(["sailor"]);
  });

  test("the current costs nothing: the piece is carried onto a space its cards could not pay for", () => {
    const { state, cells } = overlayScene("river_b", [calm, ontoLand]);
    const player = state.players[0];
    player.hand = ["sailor"];

    moveTo(state, "sailor", cells[1]);

    expect(player.pieces[0].hex).toBe(flow(state.map, cells[1]));
    expect(player.hand).toEqual([]);
  });

  test("no push in the middle of a move: a piece that enters a rapids space and moves on with the same card is not carried", () => {
    const { state, cells } = overlayScene("river_b", [calm, outflow, sideWater]);
    const player = state.players[0];
    player.hand = ["captain"];

    moveTo(state, "captain", cells[1]);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(state.turn.active).not.toBeNull();

    applyAction(state, { t: "step", to: cells[2] });
    if (state.turn.active) applyAction(state, { t: "stop" });

    expect(player.pieces[0].hex).toBe(cells[2]);
  });

  test("a piece that stops on a rapids space with power left over is carried too", () => {
    const { state, cells } = overlayScene("river_b", [calm, outflow, sideWater]);
    const player = state.players[0];
    player.hand = ["captain"];

    moveTo(state, "captain", cells[1]);
    applyAction(state, { t: "stop" });

    expect(player.pieces[0].hex).toBe(flow(state.map, cells[1]));
  });

  test("no second push: a piece carried onto another rapids space stays there", () => {
    const { state, cells } = overlayScene("river_b", [calm, upstream]);
    const player = state.players[0];
    const first = flow(state.map, cells[1]);
    player.hand = ["sailor"];

    moveTo(state, "sailor", cells[1]);

    expect(state.map.hexes[first].arrow).toBeDefined();
    expect(player.pieces[0].hex).toBe(first);
  });

  test("no push onto a mountain: the piece stays on the rapids space", () => {
    const { state, cells } = overlayScene("river_b", [calm, ontoMountain]);
    const player = state.players[0];
    player.hand = ["sailor"];

    moveTo(state, "sailor", cells[1]);

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("no push onto a space occupied by another piece: the piece stays on the rapids space", () => {
    const { state, cells } = overlayScene("river_b", [calm, outflow]);
    const player = state.players[0];
    state.players[1].pieces[0].hex = flow(state.map, cells[1]);
    player.hand = ["sailor"];

    moveTo(state, "sailor", cells[1]);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(state.players[1].pieces[0].hex).toBe(flow(state.map, cells[1]));
  });

  test("no push off the route: a river laid next to the route does not carry a piece off the map", () => {
    const { state, cells } = overlayScene("river_b", [calm, offRoute], { beside: true });
    const player = state.players[0];
    player.hand = ["sailor"];

    moveTo(state, "sailor", cells[1]);

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("a rapids space with a skull may be entered with a single card when the current carries the piece on to a space without a skull", () => {
    const { state, cells } = overlayScene("river_c", [calm, skullOutflow]);
    const player = state.players[0];
    player.hand = ["sailor"];

    moveTo(state, "sailor", cells[1]);
    endTurn(state);

    expect(player.pieces[0].hex).toBe(flow(state.map, cells[1]));
    expect(state.current).toBe(1);
  });

  test("the Native is a played card: a piece it moves onto a rapids space is carried", () => {
    const { state, cells } = overlayScene("river_b", [calm, outflow]);
    const player = state.players[0];
    player.hand = ["native"];

    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(flow(state.map, cells[1]));
  });

  test("no push when another effect moves the piece there: a Paralysis curse puts a piece on a rapids space and it stays", () => {
    const { state, cells } = overlayScene("river_b", [calm, outflow], { heroes: true });
    const other = state.players[1];
    other.pieces[0].hex = cells[0];
    const spot = demonBlockadeFor(state, [...cells, flow(state.map, cells[1])]);
    stackCurses(state, ["paralysis"]);

    applyAction(state, { t: "blockade", spot: spot, piece: 0 });

    expect(actor(state)).toBe(1);
    expect(picks(state)).toContain(cells[1]);

    pick(state, cells[1]);
    while (state.turn.pending.length > 0) pick(state, "skip");

    expect(other.pieces[0].hex).toBe(cells[1]);
  });

  test("rulebook example: the Sailor enters a rapids space, the current carries the piece onto a rapids space with a skull, no second push, and the turn cannot end there", () => {
    // The example in the rulebook is drawn on a river face that is NOT VERIFIED (M 5). The whirlpool is the verified
    // front face where a plain rapids space flows onto a rapids space with a skull.
    const { state, cells } = overlayScene("whirlpool", [calm, ontoSkullRapids]);
    const player = state.players[0];
    const second = flow(state.map, cells[1]);
    player.hand = ["sailor", "sailor"];

    moveTo(state, "sailor", cells[1]);

    expect(player.pieces[0].hex).toBe(second);
    expect(state.map.hexes[second].skull).toBe(true);
    expectNoEnd(state);

    const onward = legalActions(state).filter((action) => action.t === "move");
    expect(onward.length).toBeGreaterThan(0);
    applyAction(state, onward[0]);
    if (state.turn.active) applyAction(state, { t: "stop" });
    endTurn(state);

    expect(state.map.hexes[player.pieces[0].hex as string].skull).toBeUndefined();
    expect(state.current).toBe(1);
  });

  test("rulebook example, last sentence: without a card to leave the skull space, the Sailor may not enter the first rapids space", () => {
    const { state, cells } = overlayScene("whirlpool", [calm, ontoSkullRapids]);
    state.players[0].hand = ["sailor"];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, { t: "move", id: "sailor", sym: "paddle", piece: 0, to: cells[1] });
  });

  test("a card with power left may not stop on a rapids space when the current would strand the piece on a skull space", () => {
    const { state, cells } = overlayScene("whirlpool", [calm, ontoSkullRapids]);
    const player = state.players[0];
    player.hand = ["captain"];

    // Entering may be legal when the Captain can move on to calm water. Stopping there may not: the current would
    // carry the piece onto the skull space with nothing left to leave it (M 4.1, M 4.3 example).
    const turn = (): void => {
      moveTo(state, "captain", cells[1]);
      if (state.turn.active) applyAction(state, { t: "stop" });
      endTurn(state);
    };

    expect(turn).toThrow();
    expect(state.current).toBe(0);
    expect(player.pieces[0].hex === null || !state.map.hexes[player.pieces[0].hex].skull).toBe(
      true,
    );
  });
});

// Puts player 0's piece next to a blockade spot away from the given cells, lays demon blockade 7 there and returns the spot.
function demonBlockadeFor(state: State, avoid: string[]): number {
  for (let spot = 0; spot < state.map.spots.length; spot++) {
    for (const [a, b] of state.map.spots[spot].edges) {
      for (const cell of [a, b]) {
        if (avoid.includes(cell) || !open(state.map.hexes[cell], cell, state.map, [])) continue;
        if (state.map.adjacent[cell].some((next) => avoid.includes(next))) continue;
        state.players[0].pieces[0].hex = cell;
        setHeroBlockade(state, spot, 7);

        return spot;
      }
    }
  }
  throw new Error("the map has no blockade spot away from the river");
}
