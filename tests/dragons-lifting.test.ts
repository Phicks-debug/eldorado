// Treasure spaces and lifting a treasure: timing, the twelve costs, Metal Detector and the treasure "2" cave token.
// Source: research/dragons.md sections 3.1, 3.3, 3.4, 4.2 and 4.5, cited as "D n".
import { describe, expect, test } from "bun:test";
import { applyAction, legalActions } from "../src/engine/game.ts";
import type { Rulings, State } from "../src/engine/game.ts";
import { cardFor, moveTo } from "./helpers.ts";
import {
  TWO_STEPS,
  apart,
  at,
  costly,
  expectRefused,
  field,
  ground,
  lifts,
  movesOnto,
  playsOf,
  putTreasure,
  sameTerrain,
  scene,
} from "./dragons-helpers.ts";
import type { DragonScene } from "./dragons-helpers.ts";

const POLISH: Partial<Rulings> = { polishDragons: true };

// The twelve treasure tokens (D 3.3): engine id, printed cost, a hand that pays it exactly, and a hand that falls
// one card or one point short.
// NOT VERIFIED in the research: eight of the twelve faces were not seen as pictures, their costs come from the Polish
// rule text.
const COSTS: [string, string, string[], string[]][] = [
  ["tr1", "2 blue cards", ["sailor", "captain"], ["sailor", "explorer", "traveler", "native"]],
  [
    "tr2",
    "2 purple cards",
    ["cartographer", "compass"],
    ["cartographer", "explorer", "traveler", "sailor"],
  ],
  [
    "tr3",
    "3 green cards",
    ["explorer", "scout", "trailblazer"],
    ["explorer", "scout", "sailor", "traveler"],
  ],
  [
    "tr4",
    "3 yellow cards",
    ["traveler", "photographer", "journalist"],
    ["traveler", "photographer", "explorer", "sailor"],
  ],
  [
    "tr5",
    "1 green, 1 yellow and 1 blue card",
    ["explorer", "traveler", "sailor"],
    ["explorer", "scout", "traveler", "native"],
  ],
  [
    "tr6",
    "4 cards of any kind",
    ["explorer", "traveler", "sailor", "native"],
    ["explorer", "traveler", "sailor"],
  ],
  [
    "tr7",
    "at least 4 coins",
    ["photographer", "photographer"],
    ["journalist", "explorer", "sailor"],
  ],
  ["tr8", "at least 5 coins", ["millionaire", "traveler"], ["millionaire", "explorer", "sailor"]],
  [
    "tr9",
    "at least 4 machetes",
    ["trailblazer", "explorer"],
    ["trailblazer", "traveler", "sailor"],
  ],
  ["tr10", "at least 5 machetes", ["pioneer"], ["trailblazer", "explorer", "traveler", "sailor"]],
  ["tr11", "at least 3 paddles", ["captain"], ["sailor", "sailor", "explorer", "traveler"]],
  ["tr12", "at least 4 paddles", ["captain", "sailor"], ["captain", "explorer", "traveler"]],
];

// Payments that use the treasure "2" cave token (D 3.4): treasure, the cards played with the token.
const KEY_PAYS: [string, string, string[]][] = [
  ["tr1", "2 blue cards", ["sailor"]],
  ["tr2", "2 purple cards", ["cartographer"]],
  ["tr5", "1 green, 1 yellow and 1 blue card", ["explorer", "traveler"]],
  ["tr6", "4 cards of any kind", ["explorer", "traveler", "sailor"]],
  ["tr7", "at least 4 coins", ["photographer"]],
  ["tr9", "at least 4 machetes", ["scout"]],
  ["tr11", "at least 3 paddles", ["sailor"]],
];

describe("a space with a treasure token is closed to pieces (D 4.2)", () => {
  test("a card cannot move a piece onto it", () => {
    const { state, cells } = scene([ground, field()]);
    putTreasure(state, cells[1], "tr10");
    state.players[0].hand = [cardFor(state.map.hexes[cells[1]])];

    expect(movesOnto(state, cells[1])).toEqual([]);
  });

  test("the Native cannot move a piece onto it", () => {
    const { state, cells } = scene([ground, field()]);
    putTreasure(state, cells[1], "tr10");
    state.players[0].hand = ["native"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "native", piece: 0, to: cells[1] });
  });

  test("the Guide cannot move a piece onto it (Polish rulebook)", () => {
    const { state, cells } = scene([ground, field()]);
    putTreasure(state, cells[1], "tr10");
    state.players[0].hand = ["guide"];

    expect(movesOnto(state, cells[1])).toEqual([]);
    expectRefused(state, { t: "native", id: "guide", piece: 0, to: cells[1] });
  });
});

describe("when a treasure may be lifted (D 4.2, D 4.5)", () => {
  test("English rulebook (default): at the start of the turn by a piece that stands next to it", () => {
    const { state, cells } = beside("tr1");
    state.players[0].hand = ["sailor", "captain"];

    applyAction(state, { t: "treasure", piece: 0, cell: cells[1], cards: ["sailor", "captain"] });

    expect(state.players[0].treasures).toEqual(["tr1"]);
  });

  test("English rulebook (default): the start of the turn is over once another card was played", () => {
    const { state, cells } = beside("tr1");
    state.players[0].hand = ["cartographer", "sailor", "captain"];

    applyAction(state, { t: "play", id: "cartographer" });

    expect(lifts(state)).toEqual([]);
    expectRefused(state, {
      t: "treasure",
      piece: 0,
      cell: cells[1],
      cards: ["sailor", "captain"],
    });
  });

  test("Polish rulebook (polishDragons): not at the start of the turn, the piece must first stop next to it", () => {
    const { state, cells } = beside("tr1", POLISH);
    state.players[0].hand = ["sailor", "captain"];

    expect(lifts(state)).toEqual([]);
    expectRefused(state, {
      t: "treasure",
      piece: 0,
      cell: cells[1],
      cards: ["sailor", "captain"],
    });
  });

  test.each([
    ["English rulebook (default)", {}],
    ["Polish rulebook (polishDragons)", POLISH],
  ])("%s: after the movement of a card stops next to it", (_name, rulings) => {
    const { state, cells } = scene([ground, field(), at(1, apart(ground, 0))], {
      rulings: rulings,
    });
    const card = cardFor(state.map.hexes[cells[1]]);
    putTreasure(state, cells[2], "tr2");
    state.players[0].hand = [card, "cartographer", "compass"];

    moveTo(state, card, cells[1]);
    applyAction(state, {
      t: "treasure",
      piece: 0,
      cell: cells[2],
      cards: ["cartographer", "compass"],
    });

    expect(state.players[0].treasures).toEqual(["tr2"]);
  });

  test("not while the movement of the card is still going on", () => {
    const { state, cells } = scene([
      ground,
      field(),
      at(1, sameTerrain(field(), 1)),
      at(1, apart(ground, 0)),
    ]);
    const card = TWO_STEPS[state.map.hexes[cells[1]].terrain];
    putTreasure(state, cells[3], "tr2");
    state.players[0].hand = [card, "cartographer", "compass"];

    moveTo(state, card, cells[1]);

    expect(state.turn.active).not.toBeNull();
    expect(lifts(state)).toEqual([]);

    applyAction(state, { t: "stop" });

    expect(lifts(state).map((action) => action.cell)).toEqual([cells[3]]);
  });

  test("not by a piece that does not stand next to it", () => {
    const { state, cells } = scene([ground, ground, apart(ground, 0)]);
    putTreasure(state, cells[2], "tr1");
    state.players[0].hand = ["sailor", "captain"];

    expect(lifts(state)).toEqual([]);
    expectRefused(state, {
      t: "treasure",
      piece: 0,
      cell: cells[2],
      cards: ["sailor", "captain"],
    });
  });
});

describe("lifting a treasure (D 4.2)", () => {
  test("the cards played leave the game instead of going to the discard pile", () => {
    const { state, cells } = beside("tr1");
    const player = state.players[0];
    player.hand = ["sailor", "captain", "explorer"];

    applyAction(state, { t: "treasure", piece: 0, cell: cells[1], cards: ["sailor", "captain"] });

    expect(state.removed.slice().sort()).toEqual(["captain", "sailor"]);
    expect(player.hand).toEqual(["explorer"]);
    expect([...player.played, ...player.discard]).toEqual([]);
  });

  test("the player takes the token and it is gone from the route", () => {
    const { state, cells } = beside("tr1");
    state.players[0].hand = ["sailor", "captain"];

    applyAction(state, { t: "treasure", piece: 0, cell: cells[1], cards: ["sailor", "captain"] });

    expect(state.players[0].treasures).toEqual(["tr1"]);
    expect(state.treasures).toEqual({});
  });

  test("the piece moves onto the space of the token, whatever that space asks for", () => {
    const { state, cells } = scene([ground, costly()]);
    putTreasure(state, cells[1], "tr1");
    state.players[0].hand = ["sailor", "captain"];

    applyAction(state, { t: "treasure", piece: 0, cell: cells[1], cards: ["sailor", "captain"] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("the turn goes on: the piece moves away from the treasure space with another card", () => {
    const { state, cells } = scene([ground, ground, at(1, field())]);
    const card = cardFor(state.map.hexes[cells[2]]);
    putTreasure(state, cells[1], "tr2");
    state.players[0].hand = ["cartographer", "compass", card];

    applyAction(state, {
      t: "treasure",
      piece: 0,
      cell: cells[1],
      cards: ["cartographer", "compass"],
    });
    moveTo(state, card, cells[2]);

    expect(state.current).toBe(0);
    expect(state.players[0].pieces[0].hex).toBe(cells[2]);
  });
});

describe("the twelve treasure costs (D 3.3)", () => {
  test.each(COSTS)("%s, %s: paid in full, the treasure is lifted", (id, _text, good) => {
    const { state, cells } = beside(id);
    state.players[0].hand = good.slice();

    applyAction(state, { t: "treasure", piece: 0, cell: cells[1], cards: good });

    expect(state.players[0].treasures).toEqual([id]);
    expect(state.removed.slice().sort()).toEqual(good.slice().sort());
  });

  test.each(COSTS)("%s, %s: a hand that falls short lifts nothing", (id, _text, _good, bad) => {
    const { state, cells } = beside(id);
    state.players[0].hand = bad.slice();

    expect(lifts(state)).toEqual([]);
    expectRefused(state, { t: "treasure", piece: 0, cell: cells[1], cards: bad });
    expect(state.treasures[cells[1]]).toBe(id);
  });

  // H 2.5: "You cannot use the shown symbol until you have lifted the curse."
  test("a Lethargy curse closes a cost in its symbol and leaves the other costs open", () => {
    const { state, cells } = beside("tr9");
    const player = state.players[0];
    player.hand = ["pioneer", "cartographer", "cartographer"];
    expect(lifts(state).length).toBe(1);

    player.curses = ["lethargy_machete"];
    expect(lifts(state)).toEqual([]);
    expectRefused(state, { t: "treasure", piece: 0, cell: cells[1], cards: ["pioneer"] });
    state.treasures[cells[1]] = "tr2";

    expect(lifts(state).length).toBe(1);
  });

  test("at least: 3 coins and 2 coins pay the token that asks for 4 coins", () => {
    const { state, cells } = beside("tr7");
    state.players[0].hand = ["journalist", "photographer"];

    applyAction(state, {
      t: "treasure",
      piece: 0,
      cell: cells[1],
      cards: ["journalist", "photographer"],
    });

    expect(state.players[0].treasures).toEqual(["tr7"]);
  });

  test.each([
    ["tr5", "1 green, 1 yellow and 1 blue card", ["jack", "adventurer", "prop_plane"]],
    ["tr1", "2 blue cards", ["sailor", "jack"]],
    ["tr3", "3 green cards", ["explorer", "scout", "adventurer"]],
    ["tr4", "3 yellow cards", ["traveler", "jack", "jack"]],
  ])(
    "Polish example: a joker counts as a green, a blue or a yellow card (%s, %s)",
    (id, _text, cards) => {
      const { state, cells } = beside(id);
      state.players[0].hand = cards.slice();

      applyAction(state, { t: "treasure", piece: 0, cell: cells[1], cards: cards });

      expect(state.players[0].treasures).toEqual([id]);
    },
  );

  test("a joker does not count as a purple card", () => {
    const { state, cells } = beside("tr2");
    state.players[0].hand = ["cartographer", "jack", "adventurer"];

    expect(lifts(state)).toEqual([]);
    expectRefused(state, {
      t: "treasure",
      piece: 0,
      cell: cells[1],
      cards: ["cartographer", "jack"],
    });
  });

  test.each([
    ["tr9", "machetes", ["t_machete3", "t_machete1"]],
    ["tr7", "coins", ["t_coin2", "t_coin2"]],
    ["tr11", "paddles", ["t_paddle2", "t_paddle1"]],
  ])(
    "English rulebook: cave tokens showing %s (%s) cannot be played to lift a treasure",
    (id, _name, tokens) => {
      const { state, cells } = beside(id);
      state.players[0].hand = [];
      state.players[0].tokens = tokens.slice();

      expect(lifts(state)).toEqual([]);
      expectRefused(state, { t: "treasure", piece: 0, cell: cells[1], cards: tokens });
    },
  );
});

describe("Metal Detector (D 3.1)", () => {
  test("lifts a treasure next to the piece without the cards the token asks for", () => {
    const { state, cells } = beside("tr10");
    const player = state.players[0];
    player.hand = ["metal_detector", "explorer"];

    applyAction(state, { t: "play", id: "metal_detector", target: cells[1] });

    expect(player.treasures).toEqual(["tr10"]);
    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.hand).toEqual(["explorer"]);
  });

  test("with two pieces next to the treasure the player picks which one lifts it", () => {
    const { state, cells } = scene([ground, ground, at(1, ground)], { players: 2 });
    const player = state.players[0];
    putTreasure(state, cells[1], "tr10");
    player.pieces[1].hex = cells[2];
    player.hand = ["metal_detector"];

    const pieces = legalActions(state).flatMap((action) =>
      action.t === "play" && action.id === "metal_detector" ? [action.piece] : [],
    );
    expect(pieces).toEqual([0, 1]);
    applyAction(state, { t: "play", id: "metal_detector", target: cells[1], piece: 1 });

    expect(player.pieces[1].hex).toBe(cells[1]);
    expect(player.pieces[0].hex).toBe(cells[0]);
  });

  test("it leaves the game after use", () => {
    const { state, cells } = beside("tr10");
    const player = state.players[0];
    player.hand = ["metal_detector"];

    applyAction(state, { t: "play", id: "metal_detector", target: cells[1] });

    expect(state.removed).toEqual(["metal_detector"]);
    expect([...player.hand, ...player.played, ...player.discard]).toEqual([]);
  });

  test("it cannot be played when no piece stands next to a treasure", () => {
    const { state, cells } = scene([ground, ground, apart(ground, 0)]);
    putTreasure(state, cells[2], "tr10");
    state.players[0].hand = ["metal_detector"];

    expect(playsOf(state, "metal_detector")).toEqual([]);
    expectRefused(state, { t: "play", id: "metal_detector", target: cells[2] });
  });
});

// The Polish card text only waives the cost ("the player, gaining a treasure, does not bear its cost"), and the Polish
// rulebook lets a treasure be gained only by a piece that stopped next to it (D 3.1, D 4.2). The research does not
// spell out the two together.
describe("Metal Detector, Polish rulebook (polishDragons) (D 3.1, D 4.2)", () => {
  test("it waives the cost, not the stop: at the start of the turn it lifts nothing", () => {
    const { state, cells } = beside("tr10", POLISH);
    state.players[0].hand = ["metal_detector"];

    expect(playsOf(state, "metal_detector")).toEqual([]);
    expectRefused(state, { t: "play", id: "metal_detector", target: cells[1] });
  });

  test("after the piece stopped next to the treasure it lifts it", () => {
    const { state, cells } = scene([ground, field(), at(1, apart(ground, 0))], {
      rulings: POLISH,
    });
    const card = cardFor(state.map.hexes[cells[1]]);
    putTreasure(state, cells[2], "tr10");
    state.players[0].hand = [card, "metal_detector"];

    moveTo(state, card, cells[1]);
    applyAction(state, { t: "play", id: "metal_detector", target: cells[2] });

    expect(state.players[0].treasures).toEqual(["tr10"]);
  });
});

// English: "a card of strength 2 in the respective colour/symbol". Polish: "a card of any colour with power 2".
// The two wordings give the same payments (D 3.4, D 4.5).
describe('treasure "2" cave token (D 3.4)', () => {
  test.each(KEY_PAYS)("%s, %s: the token stands in for one card of power 2", (id, _text, cards) => {
    const { state, cells } = beside(id);
    const player = state.players[0];
    player.hand = cards.slice();
    player.tokens = ["t_treasure2"];

    applyAction(state, {
      t: "treasure",
      piece: 0,
      cell: cells[1],
      cards: [...cards, "t_treasure2"],
    });

    expect(player.treasures).toEqual([id]);
    expect(player.tokens).toEqual([]);
  });

  test("it is one card, not two: alone it does not pay for 2 blue cards", () => {
    const { state, cells } = beside("tr1");
    state.players[0].hand = ["explorer"];
    state.players[0].tokens = ["t_treasure2"];

    expect(lifts(state)).toEqual([]);
    expectRefused(state, { t: "treasure", piece: 0, cell: cells[1], cards: ["t_treasure2"] });
  });

  test("its power is 2: with a Sailor it reaches 3 paddles, not the 4 the token asks for", () => {
    const { state, cells } = beside("tr12");
    state.players[0].hand = ["sailor"];
    state.players[0].tokens = ["t_treasure2"];

    expect(lifts(state)).toEqual([]);
    expectRefused(state, {
      t: "treasure",
      piece: 0,
      cell: cells[1],
      cards: ["sailor", "t_treasure2"],
    });
  });

  test("only for lifting treasures: it neither moves a piece nor pays for a card", () => {
    const { state } = scene([ground, field()]);
    state.players[0].hand = [];
    state.players[0].tokens = ["t_treasure2"];

    expect(usesOf(state, "t_treasure2")).toEqual([]);
    expectRefused(state, {
      t: "buy",
      target: "scout",
      pay: [{ id: "t_treasure2", half: false }],
    });
  });
});

// A game with one treasure token on the route and player 0's piece on a space next to it (place 0), at the start of
// player 0's turn. The token lies on place 1.
function beside(id: string, rulings: Partial<Rulings> = {}): DragonScene {
  const found = scene([ground, ground], { rulings: rulings });
  putTreasure(found.state, found.cells[1], id);

  return found;
}

// The kinds of legal action that use the card or cave token `id` in any way.
function usesOf(state: State, id: string): string[] {
  return legalActions(state)
    .filter((action) => JSON.stringify(action).includes(`"${id}"`))
    .map((action) => action.t);
}
