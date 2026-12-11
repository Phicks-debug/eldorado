// Shrines and artifacts. Source: research/muisca.md sections 3.1, 4.5 and 7, cited as "M n".
import { describe, expect, test } from "bun:test";
import { applyAction, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { actionsInto, cardFor, endTurn, expectIllegal, findChain, moveTo } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";
import {
  SHRINE_TILES,
  calm,
  calmLand,
  muiscaGame,
  overlayScene,
  shrineMap,
} from "./muisca-helpers.ts";
import type { MuiscaOptions } from "./muisca-helpers.ts";

const COLORS = ["green", "blue", "yellow", "purple"];

// A plain card of each of the four basic card colours (M 4.5): machete, paddle, coin and action card.
const CARD_OF: Record<string, string> = {
  green: "scout",
  blue: "captain",
  yellow: "photographer",
  purple: "cartographer",
};

// The starting card that enters each shrine on its front face (M 5). The purple shrine is rubble 1: any 1 card.
const ENTRY: Record<string, string> = { green: "explorer", blue: "sailor", yellow: "traveler" };

describe("making a sacrifice (M 4.5)", () => {
  for (const color of COLORS) {
    test(`${color} shrine: a ${color} card from hand is removed from the game and the ${color} artifact is taken`, () => {
      const state = visit(color, [CARD_OF[color]]);
      const player = state.players[0];

      applyAction(state, { t: "sacrifice", piece: 0, id: CARD_OF[color] });

      expect(player.artifacts).toEqual([color]);
      expect(state.removed).toContain(CARD_OF[color]);
      expect([...player.hand, ...player.played, ...player.discard, ...player.draw]).not.toContain(
        CARD_OF[color],
      );
    });

    test(`${color} shrine: cards of the other three colours are refused`, () => {
      const others = COLORS.filter((other) => other !== color).map((other) => CARD_OF[other]);
      const state = visit(color, others);

      expect(sacrifices(state)).toEqual([]);
      for (const card of others) expectIllegal(state, { t: "sacrifice", piece: 0, id: card });
      expect(state.players[0].artifacts).toEqual([]);
    });
  }

  for (const color of ["green", "blue", "yellow"]) {
    test(`a white joker card counts as ${color} at the ${color} shrine`, () => {
      const state = visit(color, ["jack"]);

      applyAction(state, { t: "sacrifice", piece: 0, id: "jack" });

      expect(state.players[0].artifacts).toEqual([color]);
      expect(state.removed).toContain("jack");
    });
  }

  test("a white joker card does not count as purple: the purple shrine refuses it", () => {
    const state = visit("purple", ["jack", "adventurer", "prop_plane"]);

    expect(sacrifices(state)).toEqual([]);
    expectIllegal(state, { t: "sacrifice", piece: 0, id: "jack" });
  });

  test("only one artifact of each colour: a second green card is refused after the sacrifice", () => {
    const state = visit("green", ["scout", "trailblazer"]);

    applyAction(state, { t: "sacrifice", piece: 0, id: "scout" });

    expect(sacrifices(state)).toEqual([]);
    expectIllegal(state, { t: "sacrifice", piece: 0, id: "trailblazer" });
    expect(state.players[0].artifacts).toEqual(["green"]);
  });

  test("only one artifact of each colour: a player who has the green artifact gets no sacrifice on a later visit", () => {
    const state = visit("green", ["scout"], {}, ["green"]);

    expect(sacrifices(state)).toEqual([]);
    expectIllegal(state, { t: "sacrifice", piece: 0, id: "scout" });
  });

  test("the sacrifice is a may: the turn can end on the shrine without one", () => {
    const state = visit("green", ["scout"]);

    endTurn(state);

    expect(state.players[0].artifacts).toEqual([]);
    expect(state.current).toBe(1);
  });

  test("after the sacrifice the turn continues: the piece moves on with another card", () => {
    const scene = overlayScene("shrine_green", [calmLand(), onShrine("green")]);
    const { state, cells } = scene;
    const player = state.players[0];
    const back = cardFor(state.map.hexes[cells[0]]);
    player.hand = ["explorer", "scout", back];
    moveTo(state, "explorer", cells[1]);

    applyAction(state, { t: "sacrifice", piece: 0, id: "scout" });
    moveTo(state, back, cells[0]);

    expect(player.pieces[0].hex).toBe(cells[0]);
    expect(player.artifacts).toEqual(["green"]);
    expect(state.current).toBe(0);
  });

  test("the card must come from the hand: a Muisca card stored on the expedition board cannot be sacrificed", () => {
    const state = visit("blue", []);
    state.players[0].stored = ["motavita"];

    expect(sacrifices(state)).toEqual([]);
    expectIllegal(state, { t: "sacrifice", piece: 0, id: "motavita" });
  });

  test("Polish rulebook example on the front face: discard a card to enter the purple shrine, then give the Native for the purple artifact", () => {
    // The printed example enters a space that costs 3 cards. That face is NOT VERIFIED (M 5), the front face costs 1.
    const scene = overlayScene("shrine_purple_face_1", [calm, onShrine("purple")]);
    const { state, cells } = scene;
    const player = state.players[0];
    player.hand = ["traveler", "native"];

    applyAction(state, { t: "cards", piece: 0, to: cells[1], cards: ["traveler"] });
    applyAction(state, { t: "sacrifice", piece: 0, id: "native" });

    expect(player.artifacts).toEqual(["purple"]);
    expect(state.removed).toEqual(["native"]);
    expect(player.played).toEqual(["traveler"]);
  });

  // SECONDARY source (M 3.1, forum answer): the symbol decides the colour of a Muisca card.
  test("a Muisca paddle card can be sacrificed at the blue shrine (M 3.1)", () => {
    const state = visit("blue", ["motavita"]);

    applyAction(state, { t: "sacrifice", piece: 0, id: "motavita" });

    expect(state.players[0].artifacts).toEqual(["blue"]);
    expect(state.removed).toContain("motavita");
  });

  // SECONDARY source (M 7, forum answer): only cards can be sacrificed, not cave tokens.
  test("a cave token cannot be sacrificed (M 7)", () => {
    const state = visit("green", []);
    state.players[0].tokens = ["t_machete1", "t_machete2"];

    expect(sacrifices(state)).toEqual([]);
    expectIllegal(state, { t: "sacrifice", piece: 0, id: "t_machete1" });
  });

  // SECONDARY source (M 7, user review): the Native can enter shrine spaces.
  test("the Native enters a shrine space and the piece may then sacrifice (M 7)", () => {
    const scene = overlayScene("shrine_purple_face_1", [calm, onShrine("purple")]);
    const { state, cells } = scene;
    const player = state.players[0];
    player.hand = ["native", "cartographer"];

    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });
    applyAction(state, { t: "sacrifice", piece: 0, id: "cartographer" });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.artifacts).toEqual(["purple"]);
  });
});

describe("when a sacrifice may be made (M 4.5, difference between the rulebooks)", () => {
  test("English reading (default): a piece that starts the turn on a shrine without moving gets no sacrifice", () => {
    const { state, cells } = overlayScene("shrine_green", [calm, onShrine("green")]);
    state.players[0].pieces[0].hex = cells[1];
    state.players[0].hand = ["scout"];

    expect(sacrifices(state)).toEqual([]);
    expectIllegal(state, { t: "sacrifice", piece: 0, id: "scout" });
  });

  test("Polish reading (sacrificeAnyTime): a piece standing on a shrine may sacrifice without moving first", () => {
    const options = { rulings: { sacrificeAnyTime: true } };
    const { state, cells } = overlayScene("shrine_green", [calm, onShrine("green")], options);
    state.players[0].pieces[0].hex = cells[1];
    state.players[0].hand = ["scout"];

    applyAction(state, { t: "sacrifice", piece: 0, id: "scout" });

    expect(state.players[0].artifacts).toEqual(["green"]);
  });
});

describe("El Dorado needs every artifact (M 4.5)", () => {
  test("with all four shrines on the map, a player holding three artifacts cannot enter El Dorado", () => {
    const { state, gate } = atTheGate(["green", "blue", "yellow"]);
    state.players[0].hand = [cardFor(state.map.hexes[gate]), "native"];

    expect(state.map.shrines).toEqual(["blue", "green", "purple", "yellow"]);
    expect(actionsInto(state, gate)).toEqual([]);
    expectIllegal(state, { t: "native", id: "native", piece: 0, to: gate });
    expect(state.players[0].pieces[0].finished).toBe(false);
  });

  test("a player holding all four artifacts enters El Dorado", () => {
    const { state, gate } = atTheGate(["green", "blue", "yellow", "purple"]);
    const player = state.players[0];
    player.hand = [cardFor(state.map.hexes[gate])];

    moveTo(state, player.hand[0], gate);

    expect(player.pieces[0].finished).toBe(true);
    expect(state.finished).toEqual([0]);
  });

  test("a player without any artifact cannot enter El Dorado", () => {
    const { state, gate } = atTheGate([]);
    state.players[0].hand = [cardFor(state.map.hexes[gate])];

    expect(actionsInto(state, gate)).toEqual([]);
  });
});

// A game on the layout with all four shrines. Player 0 holds the given artifacts and stands next to the El Dorado
// space `gate`.
function atTheGate(artifacts: string[]): { state: State; gate: string } {
  const map = shrineMap();
  const cells = findChain(map, [calm, (hex) => hex.finish === true]);
  if (!cells) throw new Error("no calm space lies next to El Dorado");
  const state = muiscaGame(map);
  state.players[0].pieces[0].hex = cells[0];
  state.players[0].artifacts = artifacts;

  return { state: state, gate: cells[1] };
}

// Cell test: a space of the shrine of the given colour.
function onShrine(color: string): CellTest {
  return (hex) => hex.shrine === color;
}

// The cards the acting player may sacrifice right now.
function sacrifices(state: State): string[] {
  const out: string[] = [];
  for (const action of legalActions(state)) if (action.t === "sacrifice") out.push(action.id);

  return out;
}

// Moves player 0's piece onto a shrine of the given colour by playing a card, and leaves `hand` in the player's hand.
// The player already holds the artifacts listed in `artifacts`.
function visit(
  color: string,
  hand: string[],
  options: MuiscaOptions = {},
  artifacts: string[] = [],
): State {
  const { state, cells } = overlayScene(SHRINE_TILES[color], [calm, onShrine(color)], options);
  const player = state.players[0];
  player.artifacts = artifacts;
  if (color === "purple") {
    player.hand = ["traveler", ...hand];
    applyAction(state, { t: "cards", piece: 0, to: cells[1], cards: ["traveler"] });
  } else {
    player.hand = [ENTRY[color], ...hand];
    moveTo(state, ENTRY[color], cells[1]);
  }
  if (player.pieces[0].hex !== cells[1]) throw new Error("the piece did not reach the shrine");

  return state;
}
