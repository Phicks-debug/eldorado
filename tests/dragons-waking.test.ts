// Dormant dragons and what wakes them. Source: research/dragons.md sections 4.1 and 4.5, cited as "D n".
// The English rulebook is the default. The Polish readings are behind the ruling switch `polishDragons`.
import { describe, expect, test } from "bun:test";
import { applyAction } from "../src/engine/game.ts";
import type { Rulings } from "../src/engine/game.ts";
import { moveTo, setBlockade, settle } from "./helpers.ts";
import {
  TWO_STEPS,
  across,
  apart,
  at,
  dragonMoves,
  dragonPlays,
  expectRefused,
  farCell,
  field,
  ground,
  lair,
  offTileOf,
  onTileOf,
  pieceMoves,
  putDragon,
  sameTerrain,
  scene,
  tileOf,
} from "./dragons-helpers.ts";
import type { DragonScene } from "./dragons-helpers.ts";

const POLISH: Partial<Rulings> = { polishDragons: true };

describe("a dormant dragon cannot move (D 4.1)", () => {
  test("a card of its colour does not move it", () => {
    const { state, cells } = scene([lair], { stand: null });
    putDragon(state, "green", cells[0], false);
    state.players[0].hand = ["explorer"];

    expect(dragonMoves(state)).toEqual([]);
    expectRefused(state, {
      t: "dragon",
      id: "explorer",
      color: "green",
      to: state.map.adjacent[cells[0]][0],
    });
  });

  test("the Dragon Whisperer, the Flare Gun and the dragon cave token do not move it", () => {
    const { state, cells } = scene([lair], { stand: null });
    putDragon(state, "green", cells[0], false);
    state.players[0].hand = ["dragon_whisperer", "flare_gun"];
    state.players[0].tokens = ["t_dragon"];

    expect(dragonPlays(state, "dragon_whisperer", "green")).toEqual([]);
    expect(dragonPlays(state, "flare_gun", "green")).toEqual([]);
    expect(dragonPlays(state, "t_dragon", "green")).toEqual([]);
  });
});

describe("waking a dragon, English rulebook (default) (D 4.1)", () => {
  test("a piece that comes to a stop on the dragon's terrain tile wakes it", () => {
    const { state, cells } = scene([ground, onTileOf(field(), 0)]);
    const far = farCell(state.map, cells, tileOf(state.map, cells[1]));
    const dragon = putDragon(state, "purple", far, false);
    const card = TWO_STEPS[state.map.hexes[cells[1]].terrain];
    state.players[0].hand = [card];

    moveTo(state, card, cells[1]);
    settle(state);

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
    expect(dragon.awake).toBe(true);
  });

  test("a piece that only passes through the dragon's tile with one card does not wake it", () => {
    const { state, cells } = passingThrough();
    const dragon = state.dragons[0];
    const card = TWO_STEPS[state.map.hexes[cells[1]].terrain];
    state.players[0].hand = [card];

    moveTo(state, card, cells[1]);

    expect(dragon.awake).toBe(false);

    applyAction(state, { t: "step", to: cells[2] });
    settle(state);

    expect(state.players[0].pieces[0].hex).toBe(cells[2]);
    expect(dragon.awake).toBe(false);
  });

  test("special case: moving onto a space next to a dormant dragon ends the movement there and wakes it", () => {
    const { state, cells } = scene([
      ground,
      field(),
      at(1, sameTerrain(field(), 1)),
      at(1, apart(lair, 0)),
    ]);
    const dragon = putDragon(state, "purple", cells[3], false);
    const card = TWO_STEPS[state.map.hexes[cells[1]].terrain];
    state.players[0].hand = [card];

    moveTo(state, card, cells[1]);

    expect(dragon.awake).toBe(true);
    expect(state.turn.active).toBeNull();
    expectRefused(state, { t: "step", to: cells[2] });
    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("the special case holds across two terrain tiles: the dragon next door wakes although no piece is on its tile", () => {
    const { state, cells } = nextDoor();
    const dragon = state.dragons[0];
    const card = TWO_STEPS[state.map.hexes[cells[1]].terrain];
    state.players[0].hand = [card];

    moveTo(state, card, cells[1]);

    expect(tileOf(state.map, cells[1])).not.toBe(tileOf(state.map, dragon.hex));
    expect(dragon.awake).toBe(true);
    expect(state.turn.active).toBeNull();
  });
});

// Open point: the research does not say whether a standing blockade keeps a piece and a dormant dragon apart under the
// English rulebook. Whichever way that goes, the special case names one event: the movement stops and the dragon
// wakes. This test asks only that the two go together.
describe("the special case with a standing blockade in between, English rulebook (default) (D 4.1)", () => {
  test("the dragon wakes exactly when the movement of the piece comes to a stop", () => {
    const { state, cells } = scene(
      [
        ground,
        onTileOf(field(), 0),
        at(1, onTileOf(sameTerrain(field(), 1), 1)),
        at(1, across(apart(lair, 0), 1)),
      ],
      { cross: "blocked" },
    );
    const spot = state.map.edgeSpot[`${cells[1]}|${cells[3]}`];
    const dragon = putDragon(state, "purple", cells[3], false);
    const card = TWO_STEPS[state.map.hexes[cells[1]].terrain];
    state.players[0].hand = [card];

    moveTo(state, card, cells[1]);
    const stopped = state.turn.active === null;

    expect(state.blockades[spot]?.owner).toBeNull();
    expect(dragon.awake).toBe(stopped);
  });
});

describe("waking a dragon, Polish rulebook (polishDragons) (D 4.1, D 4.5)", () => {
  test("a piece moved onto the dragon's tile wakes it at once, before the movement of the card ends", () => {
    const { state, cells } = passingThrough(POLISH);
    const dragon = state.dragons[0];
    const card = TWO_STEPS[state.map.hexes[cells[1]].terrain];
    state.players[0].hand = [card];

    moveTo(state, card, cells[1]);

    expect(state.turn.active).not.toBeNull();
    expect(dragon.awake).toBe(true);
  });

  test("moving next to a dormant dragon on another tile neither wakes it nor ends the movement", () => {
    const { state, cells } = nextDoor(POLISH);
    const dragon = state.dragons[0];
    const card = TWO_STEPS[state.map.hexes[cells[1]].terrain];
    state.players[0].hand = [card];

    moveTo(state, card, cells[1]);

    expect(dragon.awake).toBe(false);

    applyAction(state, { t: "step", to: cells[2] });

    expect(state.players[0].pieces[0].hex).toBe(cells[2]);
    expect(dragon.awake).toBe(false);
  });

  test("exceptional case: gaining a blockade that leaves the piece next to the dragon wakes it", () => {
    const { state, cells } = scene([ground, across(lair, 0)], {
      cross: "blocked",
      rulings: POLISH,
    });
    const spot = state.map.edgeSpot[`${cells[0]}|${cells[1]}`];
    const dragon = putDragon(state, "purple", cells[1], false);
    setBlockade(state, spot, 1);
    state.players[0].hand = ["explorer"];

    applyAction(state, { t: "blockade", spot: spot, piece: 0, id: "explorer", sym: "machete" });

    expect(state.blockades[spot]?.owner).toBe(0);
    expect(dragon.awake).toBe(true);
  });

  test("after that blockade the piece is in the dragon's range and cannot be moved", () => {
    const { state, cells } = scene([ground, across(lair, 0)], {
      cross: "blocked",
      rulings: POLISH,
    });
    const spot = state.map.edgeSpot[`${cells[0]}|${cells[1]}`];
    putDragon(state, "purple", cells[1], false);
    setBlockade(state, spot, 1);
    state.players[0].hand = ["explorer", "native", "scout", "photographer", "captain"];

    applyAction(state, { t: "blockade", spot: spot, piece: 0, id: "explorer", sym: "machete" });

    expect(pieceMoves(state)).toEqual([]);
  });
});

// A piece next to a seam with no blockade left: place 1 lies on the next terrain tile and place 2 is a space of the
// same terrain off that tile, so one card of power 2 moves in and out again. A dormant purple dragon sleeps on the
// tile of place 1, away from all three places.
function passingThrough(rulings: Partial<Rulings> = {}): DragonScene {
  const found = scene([ground, offTileOf(field(), 0), offTileOf(sameTerrain(field(), 1), 1)], {
    cross: "open",
    rulings: rulings,
  });
  const far = farCell(found.state.map, found.cells, tileOf(found.state.map, found.cells[1]));
  putDragon(found.state, "purple", far, false);

  return found;
}

// A piece that can move onto place 1 and on to place 2 with one card of power 2, all on one terrain tile. A dormant
// purple dragon sleeps on the next tile, touching place 1 across a seam with no blockade left.
function nextDoor(rulings: Partial<Rulings> = {}): DragonScene {
  const found = scene(
    [
      ground,
      onTileOf(field(), 0),
      at(1, onTileOf(sameTerrain(field(), 1), 1)),
      at(1, offTileOf(apart(lair, 0), 1)),
    ],
    { cross: "open", rulings: rulings },
  );
  putDragon(found.state, "purple", found.cells[3], false);

  return found;
}
