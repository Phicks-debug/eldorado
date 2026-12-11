// Buying and market tests. Source: research/base-rules.md sections 3.5, 6 and 10, cited as "R n".
import { describe, expect, test } from "bun:test";
import { CARDS } from "../src/engine/cards.ts";
import { applyAction, cheapestPayment, legalActions } from "../src/engine/game.ts";
import type { Action, Payment, State } from "../src/engine/game.ts";
import { endTurn, land, newGame, open, scene, settle } from "./helpers.ts";

// The single-use coin cards (R 10 items 1 and 3).
const ITEMS = ["treasure_chest", "prop_plane"];

describe("paying (R 6)", () => {
  test("rulebook example: Traveler 1 + Photographer 2 + Explorer ½ + Sailor ½ buys the Transmitter for 4", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["traveler", "photographer", "explorer", "sailor"];
    player.discard = [];

    applyAction(state, {
      t: "buy",
      target: "transmitter",
      pay: [
        { id: "traveler", half: false },
        { id: "photographer", half: false },
        { id: "explorer", half: true },
        { id: "sailor", half: true },
      ],
    });

    expect(player.discard).toEqual(["transmitter"]);
    expect(player.hand).toEqual([]);
    expect(state.market.piles.transmitter).toBe(2);
  });

  test("3½ coins do not buy a card that costs 4", () => {
    const state = newGame();
    state.players[0].hand = ["traveler", "photographer", "explorer", "sailor"];

    expect(() =>
      applyAction(state, {
        t: "buy",
        target: "transmitter",
        pay: [
          { id: "traveler", half: false },
          { id: "photographer", half: false },
          { id: "explorer", half: true },
        ],
      }),
    ).toThrow();
    expect(state.market.piles.transmitter).toBe(3);
  });

  test("a green, blue or purple card is worth ½ a coin, never its power", () => {
    for (const card of ["trailblazer", "captain", "native"]) {
      const state = newGame();
      state.players[0].hand = [card, card];

      expect(() =>
        applyAction(state, { t: "buy", target: "scout", pay: [{ id: card, half: false }] }),
      ).toThrow();

      applyAction(state, {
        t: "buy",
        target: "scout",
        pay: [
          { id: card, half: true },
          { id: card, half: true },
        ],
      });

      expect(state.players[0].discard).toContain("scout");
    }
  });

  test("a joker is worth its power in coins (R 6, R 10 item 2)", () => {
    const state = newGame();
    state.players[0].hand = ["adventurer"];
    applyAction(state, {
      t: "buy",
      target: "photographer",
      pay: [{ id: "adventurer", half: false }],
    });

    expect(state.players[0].discard).toContain("photographer");

    const poor = newGame();
    poor.players[0].hand = ["jack"];

    expect(() =>
      applyAction(poor, { t: "buy", target: "photographer", pay: [{ id: "jack", half: false }] }),
    ).toThrow();
  });

  test("the bought card goes to the discard pile, not to the hand", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["traveler"];
    player.discard = [];

    applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] });

    expect(player.discard).toEqual(["scout"]);
    expect(player.hand).not.toContain("scout");
    expect(player.played).toEqual(["traveler"]);
  });

  test("only one card may be bought per turn, and no change is given", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["millionaire", "traveler"];
    player.discard = [];

    applyAction(state, { t: "buy", target: "scout", pay: [{ id: "millionaire", half: false }] });

    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] }),
    ).toThrow();
    expect(() => applyAction(state, { t: "buy", target: "scout", pay: [] })).toThrow();
    expect(buys(state)).toEqual([]);
    expect(player.discard).toEqual(["scout"]);
    expect(player.hand).toEqual(["traveler"]);
  });

  test("a card may be bought after moving, but a card used for moving cannot also pay", () => {
    const { state, cells } = scene([open, land("village", 1)]);
    const player = state.players[0];
    player.hand = ["traveler", "traveler"];

    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: cells[1] });
    settle(state);

    expect(() =>
      applyAction(state, {
        t: "buy",
        target: "photographer",
        pay: [
          { id: "traveler", half: false },
          { id: "traveler", half: false },
        ],
      }),
    ).toThrow();

    applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] });

    expect(player.discard).toContain("scout");
    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("you cannot pay with a card you do not hold", () => {
    const state = newGame();
    state.players[0].hand = ["explorer"];

    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] }),
    ).toThrow();
  });
});

describe("items used for buying (R 6, R 10 items 1 and 3)", () => {
  test.each([
    ["treasure_chest", "trailblazer"],
    ["prop_plane", "transmitter"],
  ])("a %s used at its coin power is removed from the game", (item, target) => {
    const state = newGame();
    const player = state.players[0];
    player.hand = [item];
    player.discard = [];

    applyAction(state, { t: "buy", target: target, pay: [{ id: item, half: false }] });
    endTurn(state);

    expect(state.removed).toEqual([item]);
    expect([...player.hand, ...player.draw, ...player.discard]).not.toContain(item);
    expect([...player.hand, ...player.draw, ...player.discard]).toContain(target);
  });

  test("items used as ½ a coin each are not removed and go to the discard pile", () => {
    const state = newGame();
    const player = state.players[0];
    player.hand = ["treasure_chest", "prop_plane", "compass", "transmitter"];
    player.discard = [];

    applyAction(state, {
      t: "buy",
      target: "photographer",
      pay: [
        { id: "treasure_chest", half: true },
        { id: "prop_plane", half: true },
        { id: "compass", half: true },
        { id: "transmitter", half: true },
      ],
    });
    endTurn(state);

    expect(state.removed).toEqual([]);
    expect(player.discard.sort()).toEqual([
      "compass",
      "photographer",
      "prop_plane",
      "transmitter",
      "treasure_chest",
    ]);
  });

  test.each([
    [["treasure_chest", "traveler", "explorer"], 2, false],
    [["treasure_chest", "prop_plane"], 1, false],
    [["treasure_chest", "prop_plane", "traveler"], 2, false],
    [["treasure_chest", "scout", "explorer"], 3, true],
  ])(
    "the payment found for %p at price %p keeps every item as ½ a coin when that gives up less (Change Symbol: %p)",
    (hand, price, anySymbol) => {
      const state = newGame();
      state.players[0].hand = hand;
      state.turn.anySymbol = anySymbol;
      const pay = cheapestPayment(state, 0, price) ?? [];

      expect(pay.filter((entry) => !entry.half && ITEMS.includes(entry.id))).toEqual([]);
      expect(paidValue(pay, anySymbol)).toBeGreaterThanOrEqual(price);
    },
  );

  test("Change Symbol lets a Giant Machete pay its full 6 as coins (R 8.4)", () => {
    const state = newGame();
    state.players[0].hand = ["giant_machete"];
    state.turn.anySymbol = true;

    expect(cheapestPayment(state, 0, 6)).toEqual([{ id: "giant_machete", half: false }]);
  });
});

describe("market (R 3.5)", () => {
  test("at the start only the 6 piles on the market board can be bought", () => {
    const state = newGame();
    state.players[0].hand = ["millionaire", "millionaire"];
    const pay = [
      { id: "millionaire", half: false },
      { id: "millionaire", half: false },
    ];

    for (const target of ["pioneer", "captain", "compass", "native"]) {
      expect(() => applyAction(state, { t: "buy", target: target, pay: pay })).toThrow();
    }
    expect(buys(state).sort()).toEqual([
      "jack",
      "photographer",
      "scout",
      "trailblazer",
      "transmitter",
      "treasure_chest",
    ]);
  });

  test("a sold-out pile leaves a vacant spot, which opens every pile; a pile bought from next to the board moves onto the spot", () => {
    const state = newGame();
    const spot = state.market.board.indexOf("scout");
    state.market.piles.scout = 1;

    state.players[0].hand = ["traveler"];
    applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] });

    expect(state.market.piles.scout).toBe(0);
    expect(
      state.market.board.filter((pile) => pile !== null && state.market.piles[pile] > 0).length,
    ).toBe(5);
    expect(state.market.board).not.toContain("scout");

    endTurn(state);
    state.players[1].hand = ["millionaire", "traveler"];

    expect(buys(state)).toContain("pioneer");
    expect(buys(state)).toContain("trailblazer");

    applyAction(state, { t: "buy", target: "captain", pay: [{ id: "millionaire", half: false }] });

    expect(state.market.board[spot]).toBe("captain");
    expect(state.market.piles.captain).toBe(2);
    expect(state.market.board.filter((pile) => pile !== null).length).toBe(6);

    endTurn(state);
    state.players[2].hand = ["millionaire", "traveler"];
    const pay = [
      { id: "millionaire", half: false },
      { id: "traveler", half: false },
    ];

    expect(() => applyAction(state, { t: "buy", target: "pioneer", pay: pay })).toThrow();
    expect(buys(state)).not.toContain("pioneer");

    applyAction(state, { t: "buy", target: "captain", pay: pay });

    expect(state.market.piles.captain).toBe(1);
  });

  test("buying from a board pile while a spot is vacant leaves the spot vacant", () => {
    const state = newGame();
    state.market.piles.scout = 1;
    state.players[0].hand = ["traveler"];
    applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] });
    endTurn(state);
    state.players[1].hand = ["photographer"];

    applyAction(state, {
      t: "buy",
      target: "photographer",
      pay: [{ id: "photographer", half: false }],
    });
    endTurn(state);
    state.players[2].hand = ["millionaire", "traveler"];

    expect(
      state.market.board.filter((pile) => pile !== null && state.market.piles[pile] > 0).length,
    ).toBe(5);
    expect(buys(state)).toContain("pioneer");
  });
});

// The cards the player to move is offered to buy.
function buys(state: State): string[] {
  return legalActions(state)
    .filter((action): action is Extract<Action, { t: "buy" }> => action.t === "buy")
    .map((action) => action.target);
}

// The coins a payment makes: ½ for a half entry, the power of a coin card, and the power of one other card when
// Change Symbol is in play.
function paidValue(pay: Payment[], anySymbol: boolean): number {
  let wild = anySymbol;
  let total = 0;
  for (const entry of pay) {
    const def = CARDS[entry.id];
    if (entry.half) total += 0.5;
    else if (def.symbols.includes("coin")) total += def.power;
    else if (wild) {
      total += def.power;
      wild = false;
    }
  }

  return total;
}
