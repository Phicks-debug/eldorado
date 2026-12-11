// The Dragons module cards and cave tokens: Dragon Whisperer, Flare Gun, Guide and the two dragon cave tokens.
// Source: research/dragons.md sections 3.1, 3.4 and 4.5, cited as "D n".
import { describe, expect, test } from "bun:test";
import { applyAction } from "../src/engine/game.ts";
import type { Rulings } from "../src/engine/game.ts";
import type { Terrain } from "../src/engine/map.ts";
import { setBlockade } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";
import { demons, heroMaps, pick, picks } from "./heroes-helpers.ts";
import {
  DRAGON_COLORS,
  HOME,
  across,
  apart,
  at,
  costly,
  dragonPlay,
  dragonPlays,
  expectRefused,
  farCell,
  field,
  ground,
  lair,
  movesOnto,
  notTerrain,
  onTileOf,
  putDragon,
  putTreasure,
  scene,
  terrain,
  tileOf,
  touching,
} from "./dragons-helpers.ts";

const POLISH: Partial<Rulings> = { polishDragons: true };

describe("Dragon Whisperer (D 3.1)", () => {
  test.each(DRAGON_COLORS)(
    "moves the %s dragon one space, then the player draws 1 card",
    (color) => {
      const { state, cells } = scene([lair, notTerrain(HOME[color])], { stand: null });
      const dragon = putDragon(state, color, cells[0]);
      const player = state.players[0];
      const pile = player.draw.length;
      player.hand = ["dragon_whisperer"];

      applyAction(state, dragonPlay(state, "dragon_whisperer", color, cells[1]));

      expect(dragon.hex).toBe(cells[1]);
      expect(player.hand.length).toBe(1);
      expect(player.draw.length).toBe(pile - 1);
    },
  );

  test("it follows the dragon rules: a first space of the dragon's colour gives a second step", () => {
    const { state, cells } = scene([lair, terrain("village"), lair], { stand: null });
    const dragon = putDragon(state, "yellow", cells[0]);
    state.players[0].hand = ["dragon_whisperer"];

    applyAction(state, dragonPlay(state, "dragon_whisperer", "yellow", cells[1]));
    pick(state, cells[2]);

    expect(dragon.hex).toBe(cells[2]);
    expect(picks(state)).toEqual([]);
  });

  test("the card is drawn after the whole move: not while the second step is still open", () => {
    const { state, cells } = scene([lair, terrain("village"), lair], { stand: null });
    putDragon(state, "yellow", cells[0]);
    const player = state.players[0];
    const pile = player.draw.length;
    player.hand = ["dragon_whisperer"];

    applyAction(state, dragonPlay(state, "dragon_whisperer", "yellow", cells[1]));
    expect(player.hand).toEqual([]);
    expect(player.draw.length).toBe(pile);
    pick(state, "skip");

    expect(player.hand.length).toBe(1);
    expect(player.draw.length).toBe(pile - 1);
  });

  test("it is not single-use: after play it stays in the player's deck", () => {
    const { state, cells } = scene([lair, notTerrain("jungle")], { stand: null });
    putDragon(state, "green", cells[0]);
    const player = state.players[0];
    player.hand = ["dragon_whisperer"];

    applyAction(state, dragonPlay(state, "dragon_whisperer", "green", cells[1]));

    expect(player.played).toEqual(["dragon_whisperer"]);
    expect(state.removed).toEqual([]);
  });
});

describe("dragon cave token: move a dragon (D 3.4)", () => {
  test.each(DRAGON_COLORS)("moves the %s dragon one space and is used up", (color) => {
    const { state, cells } = scene([lair, notTerrain(HOME[color])], { stand: null });
    const dragon = putDragon(state, color, cells[0]);
    const player = state.players[0];
    player.hand = [];
    player.tokens = ["t_dragon"];

    applyAction(state, dragonPlay(state, "t_dragon", color, cells[1]));

    expect(dragon.hex).toBe(cells[1]);
    expect(player.tokens).toEqual([]);
  });

  test("a first space of the dragon's colour gives a second step", () => {
    const { state, cells } = scene([lair, terrain("water"), lair], { stand: null });
    const dragon = putDragon(state, "blue", cells[0]);
    state.players[0].hand = [];
    state.players[0].tokens = ["t_dragon"];

    applyAction(state, dragonPlay(state, "t_dragon", "blue", cells[1]));
    pick(state, cells[2]);

    expect(dragon.hex).toBe(cells[2]);
  });
});

describe("Flare Gun (D 3.1)", () => {
  test("places a dragon on a space of its terrain tile that it does not touch, then leaves the game", () => {
    const { state, cells } = scene([lair], { stand: null });
    const far = farCell(state.map, cells, tileOf(state.map, cells[0]));
    const dragon = putDragon(state, "green", cells[0]);
    const player = state.players[0];
    player.hand = ["flare_gun"];

    applyAction(state, dragonPlay(state, "flare_gun", "green", far));

    expect(dragon.hex).toBe(far);
    expect(state.removed).toEqual(["flare_gun"]);
    expect([...player.hand, ...player.played, ...player.discard]).not.toContain("flare_gun");
  });

  test("any empty space of the dragon's tile and no other: not one with a piece, a dragon or a treasure token, none on another tile", () => {
    const { state, cells } = scene(
      [lair, onTileOf(ground, 0), onTileOf(lair, 0), onTileOf(ground, 0)],
      { stand: null },
    );
    const tile = tileOf(state.map, cells[0]);
    putDragon(state, "green", cells[0]);
    state.players[1].pieces[0].hex = cells[1];
    putDragon(state, "yellow", cells[2], false);
    putTreasure(state, cells[3], "tr1");
    state.players[0].hand = ["flare_gun"];
    const empty = Object.keys(state.map.hexes).filter(
      (cell) => tileOf(state.map, cell) === tile && !cells.includes(cell),
    );

    expect(dragonPlays(state, "flare_gun", "green").sort()).toEqual(empty.sort());
  });
});

describe("Guide (D 3.1)", () => {
  test("moves the piece onto an adjacent space with a single symbol, whatever the symbol", () => {
    const { state, cells } = scene([ground, field(1)]);
    const player = state.players[0];
    player.hand = ["guide"];

    applyAction(state, { t: "native", id: "guide", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("it is not single-use: after play it stays in the player's deck", () => {
    const { state, cells } = scene([ground, field(1)]);
    const player = state.players[0];
    player.hand = ["guide"];

    applyAction(state, { t: "native", id: "guide", piece: 0, to: cells[1] });

    expect(player.played).toEqual(["guide"]);
    expect(state.removed).toEqual([]);
  });

  test.each([2, 3])("not onto a space with %i symbols", (cost) => {
    const { state, cells } = scene([ground, field(cost)]);
    state.players[0].hand = ["guide"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "guide", piece: 0, to: cells[1] });
  });

  test.each(["rubble", "basecamp"])(
    "onto a %s space that asks for 1 card (Polish rulebook)",
    (name) => {
      const { state, cells } = scene([ground, single(name as Terrain)]);
      const player = state.players[0];
      player.hand = ["guide"];

      applyAction(state, { t: "native", id: "guide", piece: 0, to: cells[1] });

      expect(player.pieces[0].hex).toBe(cells[1]);
    },
  );

  // NOT VERIFIED in the research (D 3.1, D 8): whether the Guide still pays the 1 card on rubble and base camp.
  // The research says the Native comparison suggests no cost. This test holds the engine to that reading.
  test("NOT VERIFIED: the Guide pays no card on a rubble space", () => {
    const { state, cells } = scene([ground, single("rubble")]);
    const player = state.players[0];
    player.hand = ["guide", "explorer"];

    applyAction(state, { t: "native", id: "guide", piece: 0, to: cells[1] });

    expect(player.hand).toEqual(["explorer"]);
    expect(state.removed).toEqual([]);
  });

  test("not onto a mountain", () => {
    const { state, cells } = scene([ground, terrain("mountain")]);
    state.players[0].hand = ["guide"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "guide", piece: 0, to: cells[1] });
  });

  test("not onto a space occupied by another piece", () => {
    const { state, cells } = scene([ground, field(1)]);
    state.players[1].pieces[0].hex = cells[1];
    state.players[0].hand = ["guide"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "guide", piece: 0, to: cells[1] });
  });

  test("into a dragon's vicinity", () => {
    const { state, cells } = scene([field(1), field(1), at(1, apart(lair, 0))]);
    putDragon(state, "green", cells[2]);
    const player = state.players[0];
    player.hand = ["guide"];

    applyAction(state, { t: "native", id: "guide", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("out of a dragon's vicinity", () => {
    const { state, cells } = scene([field(1), field(1), at(1, apart(lair, 0))], { stand: 1 });
    putDragon(state, "green", cells[2]);
    const player = state.players[0];
    player.hand = ["guide"];

    applyAction(state, { t: "native", id: "guide", piece: 0, to: cells[0] });

    expect(player.pieces[0].hex).toBe(cells[0]);
  });

  test("from one space of a dragon's vicinity to another", () => {
    const { state, cells } = scene([field(1), field(1), at(0, touching(lair, 1))]);
    putDragon(state, "green", cells[2]);
    const player = state.players[0];
    player.hand = ["guide"];

    applyAction(state, { t: "native", id: "guide", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });
});

// Only the Polish rulebook says this (D 3.1, D 4.5). The English rulebook does not mention blockades for the Guide,
// so there is no test for the default.
describe("Guide and blockades, Polish rulebook (polishDragons) (D 3.1)", () => {
  test.each([1, 2, 3, 4])("takes blockade %i, which shows a single symbol", (number) => {
    const { state, cells } = scene([ground, across(ground, 0)], {
      cross: "blocked",
      rulings: POLISH,
    });
    const spot = state.map.edgeSpot[`${cells[0]}|${cells[1]}`];
    setBlockade(state, spot, number);
    state.players[0].hand = ["guide"];

    applyAction(state, { t: "blockade", spot: spot, piece: 0, native: "guide" });

    expect(state.blockades[spot]?.owner).toBe(0);
    expect(state.players[0].blockades).toEqual([number]);
  });

  test.each([5, 6])("does not take blockade %i, which shows two symbols", (number) => {
    const { state, cells } = scene([ground, across(ground, 0)], {
      cross: "blocked",
      rulings: POLISH,
    });
    const spot = state.map.edgeSpot[`${cells[0]}|${cells[1]}`];
    setBlockade(state, spot, number);
    state.players[0].hand = ["guide"];

    expectRefused(state, { t: "blockade", spot: spot, piece: 0, native: "guide" });
    expect(state.blockades[spot]?.owner).toBeNull();
  });
});

// Only the Polish rulebook names demon spaces for the Guide (D 3.1, D 4.4).
describe("Guide and demon spaces of Heroes & Hexes, Polish rulebook (polishDragons) (D 3.1, D 4.4)", () => {
  test("onto a space with 1 demon", () => {
    const { state, cells } = scene([ground, demons(1)], {
      maps: heroMaps(),
      heroes: true,
      rulings: POLISH,
    });
    const player = state.players[0];
    player.hand = ["guide"];

    applyAction(state, { t: "native", id: "guide", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("not onto a space with 2 demons", () => {
    const { state, cells } = scene([ground, demons(2)], {
      maps: heroMaps(),
      heroes: true,
      rulings: POLISH,
    });
    state.players[0].hand = ["guide"];

    expectRefused(state, { t: "native", id: "guide", piece: 0, to: cells[1] });
  });
});

describe("dragon cave token: move around a dragon (D 3.4)", () => {
  test("into a dragon's vicinity, ignoring what the space asks for, and the token is used up", () => {
    const { state, cells } = scene([ground, costly(), at(1, apart(lair, 0))]);
    putDragon(state, "green", cells[2]);
    const player = state.players[0];
    player.hand = [];
    player.tokens = ["t_vicinity"];

    applyAction(state, { t: "native", id: "t_vicinity", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.tokens).toEqual([]);
  });

  test("out of a dragon's vicinity", () => {
    const { state, cells } = scene([ground, ground, at(1, apart(lair, 0))], { stand: 1 });
    putDragon(state, "green", cells[2]);
    const player = state.players[0];
    player.hand = [];
    player.tokens = ["t_vicinity"];

    applyAction(state, { t: "native", id: "t_vicinity", piece: 0, to: cells[0] });

    expect(player.pieces[0].hex).toBe(cells[0]);
  });

  test("from one space of a dragon's vicinity to another", () => {
    const { state, cells } = scene([ground, ground, at(0, touching(lair, 1))]);
    putDragon(state, "green", cells[2]);
    const player = state.players[0];
    player.hand = [];
    player.tokens = ["t_vicinity"];

    applyAction(state, { t: "native", id: "t_vicinity", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("not for a move that neither starts nor ends in a dragon's vicinity", () => {
    const { state, cells } = scene([ground, ground]);
    putDragon(state, "green", farCell(state.map, cells));
    state.players[0].hand = [];
    state.players[0].tokens = ["t_vicinity"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "t_vicinity", piece: 0, to: cells[1] });
  });

  test("a dormant dragon is ignored, so the spaces around it are no vicinity for the token", () => {
    const { state, cells } = scene([ground, ground, at(1, apart(lair, 0))]);
    putDragon(state, "green", cells[2], false);
    state.players[0].hand = [];
    state.players[0].tokens = ["t_vicinity"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "t_vicinity", piece: 0, to: cells[1] });
  });

  test("not onto a mountain", () => {
    const { state, cells } = scene([ground, terrain("mountain"), at(1, apart(lair, 0))]);
    putDragon(state, "green", cells[2]);
    state.players[0].hand = [];
    state.players[0].tokens = ["t_vicinity"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "t_vicinity", piece: 0, to: cells[1] });
  });

  test("not onto a space occupied by another piece", () => {
    const { state, cells } = scene([ground, ground, at(1, apart(lair, 0))]);
    putDragon(state, "green", cells[2]);
    state.players[1].pieces[0].hex = cells[1];
    state.players[0].hand = [];
    state.players[0].tokens = ["t_vicinity"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "t_vicinity", piece: 0, to: cells[1] });
  });
});

// Cell test: a space of the given terrain that asks for exactly 1 card.
function single(name: Terrain): CellTest {
  return (hex, cell, map, chain) =>
    ground(hex, cell, map, chain) && hex.terrain === name && hex.cost === 1;
}
