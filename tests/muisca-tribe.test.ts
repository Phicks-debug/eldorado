// The Muisca tribe: market, storing on the expedition board and the Muisca cave tokens.
// Source: research/muisca.md sections 3.2, 4.6 and 7, cited as "M n".
import { describe, expect, test } from "bun:test";
import { BOARD_START, CARDS } from "../src/engine/cards.ts";
import { applyAction, buyable, legalActions } from "../src/engine/game.ts";
import type { Payment, State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { endTurn, expectIllegal, land, open, settle } from "./helpers.ts";
import { hire } from "./heroes-helpers.ts";
import { MUISCA_CARDS, expectNoMove, muiscaGame, tribeScene } from "./muisca-helpers.ts";
import type { MuiscaOptions } from "./muisca-helpers.ts";

// Five coins: enough for the dearest Muisca card (M 3.1).
const FIVE_COINS = ["journalist", "photographer"];

describe("setup (M 4.6)", () => {
  test("the 8 Muisca cards form the tribe stack and the top 2 lie face up", () => {
    const state = tribeGame();
    const faceUp = state.market.muisca;

    expect(faceUp.length).toBe(2);
    expect(faceUp.includes(null)).toBe(false);
    expect(state.market.tribe.length).toBe(6);
    expect([...faceUp, ...state.market.tribe].sort()).toEqual(MUISCA_CARDS.slice().sort());
  });

  test("the market offers 8 cards at the start: the 6 of the board and the 2 Muisca cards", () => {
    const state = tribeGame();

    expect(buyable(state).sort()).toEqual([...BOARD_START, ...faceUp(state)].sort());
    expect(buyable(state).length).toBe(8);
  });

  test("the tribe stack is shuffled: different seeds turn up different cards", () => {
    const pairs = new Set<string>();
    for (let seed = 1; seed <= 12; seed++)
      pairs.add(tribeGame({ seed: seed }).market.muisca.join("+"));

    expect(pairs.size).toBeGreaterThan(1);
  });

  test("without the module no Muisca card is on the market", () => {
    const state = tribeGame({ muisca: false });

    expect(faceUp(state)).toEqual([]);
    expect(state.market.tribe).toEqual([]);
    expect(buyable(state).sort()).toEqual(BOARD_START.slice().sort());
  });
});

describe("buying a Muisca card (M 4.6)", () => {
  test("the bought card goes to the discard pile, not to the hand", () => {
    const state = tribeGame();
    const player = state.players[0];
    const target = state.market.muisca[0] as string;
    player.hand = FIVE_COINS.slice();

    applyAction(state, { t: "buy", target: target, pay: coins(FIVE_COINS) });

    expect(player.discard).toContain(target);
    expect(player.hand).not.toContain(target);
  });

  test("the empty place is filled with the top card of the tribe stack", () => {
    const state = tribeGame();
    const target = state.market.muisca[0] as string;
    const other = state.market.muisca[1];
    const top = state.market.tribe[state.market.tribe.length - 1];
    state.players[0].hand = FIVE_COINS.slice();

    applyAction(state, { t: "buy", target: target, pay: coins(FIVE_COINS) });

    expect(state.market.muisca.slice().sort()).toEqual([other, top].sort());
    expect(state.market.tribe.length).toBe(5);
    expect(state.market.tribe).not.toContain(top);
  });

  test("2 Muisca cards stay on offer until the stack runs out, then the places stay empty", () => {
    const state = tribeGame();
    const onOffer: number[] = [];
    for (let bought = 1; bought <= 8; bought++) {
      const target = faceUp(state)[0];
      state.players[state.current].hand = FIVE_COINS.slice();
      applyAction(state, { t: "buy", target: target, pay: coins(FIVE_COINS) });
      onOffer.push(faceUp(state).length);
      endTurn(state);
    }

    expect(onOffer).toEqual([2, 2, 2, 2, 2, 2, 1, 0]);
    expect(state.market.tribe).toEqual([]);
    expect(buyable(state).filter((id) => MUISCA_CARDS.includes(id))).toEqual([]);
  });

  test("the printed cost must be paid: half a coin short does not buy the card", () => {
    const state = tribeGame();
    const target = state.market.muisca[0] as string;
    const cost = CARDS[target].cost;
    const exact = Array(cost).fill("traveler") as string[];
    state.players[0].hand = [...exact, "explorer"];
    const short: Payment[] = [...coins(exact.slice(1)), { id: "explorer", half: true }];

    expect(() => applyAction(state, { t: "buy", target: target, pay: short })).toThrow();

    applyAction(state, { t: "buy", target: target, pay: coins(exact) });

    expect(state.players[0].discard).toContain(target);
  });

  test("a Muisca card is the one purchase of the turn: no second card may be bought", () => {
    const state = tribeGame();
    const player = state.players[0];
    const target = state.market.muisca[0] as string;
    const second = state.market.muisca[1] as string;
    player.hand = [...FIVE_COINS, ...FIVE_COINS];

    applyAction(state, { t: "buy", target: target, pay: coins(FIVE_COINS) });

    expect(() =>
      applyAction(state, { t: "buy", target: second, pay: coins(FIVE_COINS) }),
    ).toThrow();
    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: coins(["photographer"]) }),
    ).toThrow();
  });

  // SECONDARY source (M 7, forum answer based on the English rulebook quote in M 4.6): the two face-up Muisca cards
  // are part of the market board for Sir Henry Threepwood.
  test("Sir Henry Threepwood may take a face-up Muisca card, and the place is refilled (M 7)", () => {
    const state = tribeGame({ heroes: true });
    const player = state.players[0];
    const target = state.market.muisca[0] as string;
    hire(state, 0, "henry");
    player.hand = ["henry"];

    applyAction(state, { t: "play", id: "henry", target: target });

    expect(player.draw[player.draw.length - 1]).toBe(target);
    expect(state.market.muisca.includes(null)).toBe(false);
    expect(state.market.muisca).not.toContain(target);
    expect(state.market.tribe.length).toBe(5);
  });
});

describe("playing a Muisca card from the hand (M 4.6)", () => {
  test("it moves the piece by its symbol and power and goes to the discard pile at the end of the turn", () => {
    const { state, cells } = tribeScene([open, land("jungle", 1), land("jungle", 2)]);
    const player = state.players[0];
    player.hand = ["nompani"];

    applyAction(state, { t: "move", id: "nompani", sym: "machete", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });
    settle(state);

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(state.removed).toEqual([]);

    endTurn(state);

    expect(player.discard).toContain("nompani");
  });

  test("a Muisca card without a coin symbol is worth half a coin", () => {
    const state = tribeGame();
    const player = state.players[0];
    player.hand = ["motavita", "hanzahu"];

    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "motavita", half: false }] }),
    ).toThrow();
    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "motavita", half: true }] }),
    ).toThrow();

    applyAction(state, {
      t: "buy",
      target: "scout",
      pay: [
        { id: "motavita", half: true },
        { id: "hanzahu", half: true },
      ],
    });

    expect(player.discard).toContain("scout");
  });

  test("a Muisca card with a coin symbol pays its power: Tanduma is 3 coins", () => {
    const state = tribeGame();
    const player = state.players[0];
    player.hand = ["tanduma"];

    applyAction(state, { t: "buy", target: "trailblazer", pay: coins(["tanduma"]) });

    expect(player.discard).toContain("trailblazer");
  });

  test("a Muisca joker has a coin symbol and pays its power: Quesusa is 2 coins, not 3 and not a half", () => {
    const state = tribeGame();
    const player = state.players[0];
    player.hand = ["quesusa"];

    expect(() =>
      applyAction(state, { t: "buy", target: "trailblazer", pay: coins(["quesusa"]) }),
    ).toThrow();

    applyAction(state, { t: "buy", target: "photographer", pay: coins(["quesusa"]) });

    expect(player.discard).toContain("photographer");
  });
});

describe("the expedition board (M 4.6)", () => {
  test("a Muisca card from the hand is put on the expedition board and stays there over the end of the turn", () => {
    const state = tribeGame();
    const player = state.players[0];
    player.hand = ["motavita", "traveler"];

    applyAction(state, { t: "store", id: "motavita" });

    expect(player.stored).toEqual(["motavita"]);
    expect(player.hand).toEqual(["traveler"]);

    endTurn(state);

    expect(player.stored).toEqual(["motavita"]);
    expect([...player.hand, ...player.discard, ...player.draw]).not.toContain("motavita");
    expect(player.hand.length).toBe(4);
  });

  test("at most 2 Muisca cards lie on the board: a third cannot be stored", () => {
    const state = tribeGame();
    const player = state.players[0];
    player.stored = ["motavita", "sugamu"];
    player.hand = ["tanduma"];

    expect(legalActions(state).some((action) => action.t === "store")).toBe(false);
    expect(() => applyAction(state, { t: "store", id: "tanduma" })).toThrow();
    expect(player.stored).toEqual(["motavita", "sugamu"]);
  });

  test("rulebook example: with 2 cards stored, another can be stored once one of them has been used", () => {
    const { state, cells } = tribeScene([open, land("village", 1)]);
    const player = state.players[0];
    player.stored = ["motavita", "sugamu"];
    player.hand = ["tanduma"];

    applyAction(state, { t: "move", id: "sugamu", sym: "coin", piece: 0, to: cells[1] });
    settle(state);
    applyAction(state, { t: "store", id: "tanduma" });

    expect(player.stored).toEqual(["motavita", "tanduma"]);
  });

  test("only Muisca cards can be stored", () => {
    const state = tribeGame();
    state.players[0].hand = ["scout", "jack", "native", "treasure_chest"];

    expect(legalActions(state).some((action) => action.t === "store")).toBe(false);
    for (const card of state.players[0].hand)
      expect(() => applyAction(state, { t: "store", id: card })).toThrow();
  });

  test("a stored card is used in a later turn and goes to the discard pile at the end of that turn", () => {
    const { state, cells } = tribeScene([open, land("water", 1)]);
    const player = state.players[0];
    player.hand = ["motavita"];
    applyAction(state, { t: "store", id: "motavita" });
    while (state.current !== 0 || state.round === 1) endTurn(state);
    player.hand = [];
    player.discard = [];
    player.draw = ["explorer", "explorer", "explorer", "explorer"];

    applyAction(state, { t: "move", id: "motavita", sym: "paddle", piece: 0, to: cells[1] });
    settle(state);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.stored).toEqual([]);
    expect(player.discard).not.toContain("motavita");

    endTurn(state);

    expect(player.discard).toContain("motavita");
    expect(state.removed).toEqual([]);
  });

  test("both stored cards may be used in the same turn, in any order", () => {
    const { state, cells } = tribeScene([open, land("water", 1)]);
    const player = state.players[0];
    player.stored = ["sugamu", "motavita"];
    player.hand = [];

    applyAction(state, { t: "move", id: "motavita", sym: "paddle", piece: 0, to: cells[1] });
    settle(state);
    applyAction(state, { t: "buy", target: "photographer", pay: coins(["sugamu"]) });
    endTurn(state);

    expect(player.stored).toEqual([]);
    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.discard).toContain("motavita");
    expect(player.discard).toContain("sugamu");
    expect(player.discard).toContain("photographer");
  });
});

describe("Muisca cave tokens (M 3.2)", () => {
  test("own-board token: plays a Muisca card from the player's own board, and the card stays on the board", () => {
    const { state, cells } = tribeScene([open, land("water", 1)]);
    const player = state.players[0];
    player.hand = [];
    player.stored = ["tesquesu"];
    player.tokens = ["t_muisca_own"];

    applyAction(state, {
      t: "move",
      id: "t_muisca_own",
      sym: "paddle",
      piece: 0,
      to: cells[1],
      copy: "tesquesu",
    });
    settle(state);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.stored).toEqual(["tesquesu"]);
    expect(player.played).not.toContain("tesquesu");
    expect(player.tokens).toEqual([]);
  });

  test("own-board token: the card is played with its own symbol and power, here Tanduma as 3 coins", () => {
    const state = tribeGame();
    const player = state.players[0];
    player.hand = [];
    player.stored = ["tanduma"];
    player.tokens = ["t_muisca_own"];

    applyAction(state, {
      t: "buy",
      target: "trailblazer",
      pay: [{ id: "t_muisca_own", half: false, copy: "tanduma" }],
    });

    expect(player.discard).toContain("trailblazer");
    expect(player.stored).toEqual(["tanduma"]);
  });

  test("own-board token: cannot play a card on another player's board", () => {
    const { state, cells } = tribeScene([open, land("water", 1)]);
    const player = state.players[0];
    player.hand = [];
    player.tokens = ["t_muisca_own"];
    state.players[1].stored = ["tesquesu"];

    expect(
      legalActions(state).some((action) => "id" in action && action.id === "t_muisca_own"),
    ).toBe(false);
    expectNoMove(state, "t_muisca_own", cells[1], "tesquesu");
  });

  test("any-board token: plays a Muisca card from another player's board, and the card stays there", () => {
    const { state, cells } = tribeScene([open, land("water", 1)]);
    const player = state.players[0];
    player.hand = [];
    player.tokens = ["t_muisca_any"];
    state.players[1].stored = ["tesquesu"];

    applyAction(state, {
      t: "move",
      id: "t_muisca_any",
      sym: "paddle",
      piece: 0,
      to: cells[1],
      copy: "tesquesu",
    });
    settle(state);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(state.players[1].stored).toEqual(["tesquesu"]);
    expect(player.played).not.toContain("tesquesu");
    expect(player.tokens).toEqual([]);
  });

  test("any-board token, Polish wording (default): it may also play a card on the player's own board", () => {
    const { state, cells } = tribeScene([open, land("water", 1)]);
    const player = state.players[0];
    player.hand = [];
    player.stored = ["tesquesu"];
    player.tokens = ["t_muisca_any"];

    applyAction(state, {
      t: "move",
      id: "t_muisca_any",
      sym: "paddle",
      piece: 0,
      to: cells[1],
      copy: "tesquesu",
    });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.stored).toEqual(["tesquesu"]);
  });

  // SECONDARY source (M 3.2, RulesPal from the Russian edition): the first token copies a card on an opponent's board.
  test("any-board token, other wording (muiscaTokenOwnBoard off): only another player's board, not the own one", () => {
    const options = { rulings: { muiscaTokenOwnBoard: false } };
    const { state, cells } = tribeScene([open, land("water", 1)], options);
    const player = state.players[0];
    player.hand = [];
    player.stored = ["tesquesu"];
    player.tokens = ["t_muisca_any"];
    state.players[1].stored = ["motavita"];

    expectNoMove(state, "t_muisca_any", cells[1], "tesquesu");

    applyAction(state, {
      t: "move",
      id: "t_muisca_any",
      sym: "paddle",
      piece: 0,
      to: cells[1],
      copy: "motavita",
    });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("a Muisca token does nothing while no Muisca card lies on a board it may use", () => {
    const { state, cells } = tribeScene([open, land("water", 1)]);
    const player = state.players[0];
    player.hand = ["tesquesu"];
    player.tokens = ["t_muisca_any", "t_muisca_own"];
    state.players[1].hand = ["motavita"];

    expectNoMove(state, "t_muisca_any", cells[1], "tesquesu");
    expectNoMove(state, "t_muisca_own", cells[1], "tesquesu");
    expectNoMove(state, "t_muisca_any", cells[1], "motavita");
    expectIllegal(state, { t: "move", id: "t_muisca_any", sym: "paddle", piece: 0, to: cells[1] });
  });
});

// Full-value coin payments for the listed cards.
function coins(cards: string[]): Payment[] {
  return cards.map((id) => ({ id: id, half: false }));
}

// The Muisca cards lying face up next to the market board.
function faceUp(state: State): string[] {
  return state.market.muisca.filter((id): id is string => id !== null);
}

// A new game on the first official layout with the Muisca module on.
function tribeGame(options: MuiscaOptions = {}): State {
  return muiscaGame(buildMap(officialMap("first-game")), options);
}
