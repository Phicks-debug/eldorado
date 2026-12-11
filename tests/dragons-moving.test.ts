// Moving an awake dragon by playing a card. Source: research/dragons.md sections 3.1, 4.1, 4.4 and 4.5, cited as "D n".
import { describe, expect, test } from "bun:test";
import { applyAction } from "../src/engine/game.ts";
import type { Rulings } from "../src/engine/game.ts";
import { endTurn } from "./helpers.ts";
import { demon, heroMaps, pick, picks } from "./heroes-helpers.ts";
import {
  CARD_OF,
  DRAGON_COLORS,
  HOME,
  across,
  dragonMoves,
  expectRefused,
  ground,
  lair,
  notTerrain,
  putDragon,
  putTreasure,
  scene,
  terrain,
  tileOf,
} from "./dragons-helpers.ts";

const POLISH: Partial<Rulings> = { polishDragons: true };

describe("a played card moves the dragon of its colour instead of a piece (D 4.1)", () => {
  test.each(DRAGON_COLORS)(
    "a %s card moves that dragon one space onto an empty adjacent space",
    (color) => {
      const { state, cells } = scene([lair, notTerrain(HOME[color])], { stand: null });
      const dragon = putDragon(state, color, cells[0]);
      const player = state.players[0];
      player.hand = [CARD_OF[color]];

      applyAction(state, { t: "dragon", id: CARD_OF[color], color: color, to: cells[1] });

      expect(dragon.hex).toBe(cells[1]);
      expect(player.hand).toEqual([]);
      expect(player.played).toEqual([CARD_OF[color]]);
      expect(state.removed).toEqual([]);
      expect(state.turn.pending).toEqual([]);
    },
  );

  test.each(DRAGON_COLORS)("a %s card moves no dragon of another colour", (color) => {
    const { state, cells } = scene([lair, lair, lair, lair], { stand: null });
    DRAGON_COLORS.forEach((other, index) => putDragon(state, other, cells[index]));
    state.players[0].hand = [CARD_OF[color]];

    expect([...new Set(dragonMoves(state).map((action) => action.color))]).toEqual([color]);
  });

  test("the card is used up for the dragon: a Cartographer that moves the purple dragon draws no cards", () => {
    const { state, cells } = scene([lair, notTerrain("mountain")], { stand: null });
    putDragon(state, "purple", cells[0]);
    const player = state.players[0];
    const pile = player.draw.length;
    player.hand = ["cartographer"];

    applyAction(state, { t: "dragon", id: "cartographer", color: "purple", to: cells[1] });

    expect(player.hand).toEqual([]);
    expect(player.draw.length).toBe(pile);
  });

  // Open point in the research: D 4.1 names green, yellow, blue and purple cards and is silent on white jokers.
  // The expected result is built from D 3.3 (Polish example: a joker can count as a green, a blue or a yellow card).
  test("a white joker moves the green, the yellow or the blue dragon", () => {
    const { state, cells } = scene([lair, lair, lair, lair], { stand: null });
    DRAGON_COLORS.forEach((color, index) => putDragon(state, color, cells[index]));
    state.players[0].hand = ["jack"];

    expect([...new Set(dragonMoves(state).map((action) => action.color))].sort()).toEqual([
      "blue",
      "green",
      "yellow",
    ]);
  });

  // Same open point: a joker is not a purple action card, so nothing in the research lets it move the purple dragon.
  test("a white joker does not move the purple dragon", () => {
    const { state, cells } = scene([lair, lair], { stand: null });
    putDragon(state, "purple", cells[0]);
    state.players[0].hand = ["jack", "adventurer", "prop_plane"];

    expect(dragonMoves(state)).toEqual([]);
    expectRefused(state, { t: "dragon", id: "jack", color: "purple", to: cells[1] });
  });

  // The research (D 4.4) only says a Muisca card can move a dragon. That a paddle card is a blue card comes from
  // research/muisca.md 3.1, a SECONDARY source there.
  test("a Muisca card can be played to move a dragon (D 4.4)", () => {
    const { state, cells } = scene([lair, notTerrain("water")], { stand: null });
    const dragon = putDragon(state, "blue", cells[0]);
    state.players[0].hand = ["motavita"];

    applyAction(state, { t: "dragon", id: "motavita", color: "blue", to: cells[1] });

    expect(dragon.hex).toBe(cells[1]);
  });
});

describe("where a dragon may move (D 4.1)", () => {
  test("onto an empty mountain", () => {
    const { state, cells } = scene([lair, terrain("mountain")], { stand: null });
    const dragon = putDragon(state, "green", cells[0]);
    state.players[0].hand = ["explorer"];

    applyAction(state, { t: "dragon", id: "explorer", color: "green", to: cells[1] });

    expect(dragon.hex).toBe(cells[1]);
  });

  test("not onto a space with a piece", () => {
    const { state, cells } = scene([ground, lair]);
    putDragon(state, "green", cells[1]);
    state.players[0].hand = ["explorer"];

    expect(dragonMoves(state).map((action) => action.to)).not.toContain(cells[0]);
    expectRefused(state, { t: "dragon", id: "explorer", color: "green", to: cells[0] });
  });

  test.each([true, false])("not onto a space with another dragon (awake: %p)", (awake) => {
    const { state, cells } = scene([lair, lair], { stand: null });
    putDragon(state, "green", cells[0]);
    putDragon(state, "yellow", cells[1], awake);
    state.players[0].hand = ["explorer"];

    expect(dragonMoves(state).map((action) => action.to)).not.toContain(cells[1]);
    expectRefused(state, { t: "dragon", id: "explorer", color: "green", to: cells[1] });
  });

  test("not onto a space with a treasure token (Polish rulebook: dragons never enter treasure spaces)", () => {
    const { state, cells } = scene([lair, ground], { stand: null });
    putDragon(state, "green", cells[0]);
    putTreasure(state, cells[1], "tr1");
    state.players[0].hand = ["explorer"];

    expect(dragonMoves(state).map((action) => action.to)).not.toContain(cells[1]);
    expectRefused(state, { t: "dragon", id: "explorer", color: "green", to: cells[1] });
  });

  test("not over a blockade that still stands", () => {
    const { state, cells } = scene([lair, across(lair, 0)], { stand: null, cross: "blocked" });
    const spot = state.map.edgeSpot[`${cells[0]}|${cells[1]}`];
    putDragon(state, "green", cells[0]);
    state.players[0].hand = ["explorer"];

    expect(state.blockades[spot]?.owner).toBeNull();
    expect(dragonMoves(state).map((action) => action.to)).not.toContain(cells[1]);
    expectRefused(state, { t: "dragon", id: "explorer", color: "green", to: cells[1] });
  });

  test("onto another terrain tile once the blockade between the tiles was gained", () => {
    const { state, cells } = scene([lair, across(notTerrain("jungle"), 0)], {
      stand: null,
      cross: "open",
    });
    const dragon = putDragon(state, "green", cells[0]);
    state.players[0].hand = ["explorer"];

    applyAction(state, { t: "dragon", id: "explorer", color: "green", to: cells[1] });

    expect(dragon.hex).toBe(cells[1]);
    expect(tileOf(state.map, cells[1])).not.toBe(tileOf(state.map, cells[0]));
  });
});

describe("a second step from terrain of the dragon's colour (D 4.1)", () => {
  test.each(DRAGON_COLORS)(
    "the %s dragon that moves onto a space of its colour may move one more space",
    (color) => {
      const { state, cells } = scene([lair, terrain(HOME[color]), lair], { stand: null });
      const dragon = putDragon(state, color, cells[0]);
      state.players[0].hand = [CARD_OF[color]];

      applyAction(state, { t: "dragon", id: CARD_OF[color], color: color, to: cells[1] });

      expect(picks(state)).toContain(cells[2]);

      pick(state, cells[2]);

      expect(dragon.hex).toBe(cells[2]);
    },
  );

  test("the second step is a may: the dragon can stay on the first space", () => {
    const { state, cells } = scene([lair, terrain("jungle"), lair], { stand: null });
    const dragon = putDragon(state, "green", cells[0]);
    state.players[0].hand = ["explorer"];

    applyAction(state, { t: "dragon", id: "explorer", color: "green", to: cells[1] });
    pick(state, "skip");

    expect(dragon.hex).toBe(cells[1]);
    expect(state.turn.pending).toEqual([]);
  });

  test("never beyond the second space, even when that space is its colour again", () => {
    const { state, cells } = scene([lair, terrain("jungle"), terrain("jungle")], { stand: null });
    const dragon = putDragon(state, "green", cells[0]);
    state.players[0].hand = ["explorer"];

    applyAction(state, { t: "dragon", id: "explorer", color: "green", to: cells[1] });
    pick(state, cells[2]);

    expect(dragon.hex).toBe(cells[2]);
    expect(state.turn.pending).toEqual([]);
    expect(picks(state)).toEqual([]);
  });

  test("the second step cannot end on a space with a piece", () => {
    const { state, cells } = scene([ground, terrain("jungle"), lair]);
    putDragon(state, "green", cells[2]);
    state.players[0].hand = ["explorer"];

    applyAction(state, { t: "dragon", id: "explorer", color: "green", to: cells[1] });

    expect(picks(state)).toContain(cells[2]);
    expect(picks(state)).not.toContain(cells[0]);
  });
});

describe("purple dragon on a demon space of Heroes & Hexes (D 4.1, D 4.4, D 4.5)", () => {
  test("English rulebook (default): only black mountains give the purple dragon a second step, a demon space does not", () => {
    const { state, cells } = scene([lair, demon], { maps: heroMaps(), heroes: true, stand: null });
    const dragon = putDragon(state, "purple", cells[0]);
    state.players[0].hand = ["cartographer"];

    applyAction(state, { t: "dragon", id: "cartographer", color: "purple", to: cells[1] });

    expect(dragon.hex).toBe(cells[1]);
    expect(state.turn.pending).toEqual([]);
  });

  test("Polish rulebook (polishDragons): a demon space gives the purple dragon a second step", () => {
    const { state, cells } = scene([lair, demon], {
      maps: heroMaps(),
      heroes: true,
      stand: null,
      rulings: POLISH,
    });
    const dragon = putDragon(state, "purple", cells[0]);
    state.players[0].hand = ["cartographer"];

    applyAction(state, { t: "dragon", id: "cartographer", color: "purple", to: cells[1] });

    expect(picks(state)).toContain(cells[0]);

    pick(state, cells[0]);

    expect(dragon.hex).toBe(cells[0]);
  });
});

// Only the Polish rulebook says this (D 3.1, D 4.5). The English rulebook does not mention it, so there is no test
// for the default.
describe("Flare Gun used another way than for its action, Polish rulebook (polishDragons) (D 3.1)", () => {
  test("played as a purple card to move the purple dragon it goes to the discard pile, not out of the game", () => {
    const { state, cells } = scene([lair, notTerrain("mountain")], {
      stand: null,
      rulings: POLISH,
    });
    putDragon(state, "purple", cells[0]);
    const player = state.players[0];
    player.hand = ["flare_gun"];

    applyAction(state, { t: "dragon", id: "flare_gun", color: "purple", to: cells[1] });
    endTurn(state);

    expect(state.removed).toEqual([]);
    expect(player.discard).toContain("flare_gun");
  });

  test("paid as half a coin when buying it goes to the discard pile, not out of the game", () => {
    const { state } = scene([lair], { stand: null, rulings: POLISH });
    const player = state.players[0];
    player.hand = ["flare_gun", "flare_gun"];

    applyAction(state, {
      t: "buy",
      target: "scout",
      pay: [
        { id: "flare_gun", half: true },
        { id: "flare_gun", half: true },
      ],
    });
    endTurn(state);

    expect(state.removed).toEqual([]);
    expect(player.discard.filter((id) => id === "flare_gun").length).toBe(2);
  });
});
