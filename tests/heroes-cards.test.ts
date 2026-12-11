// The four new expedition cards and the four new cave tokens.
// Source: research/heroes-hexes.md sections 2.1, 2.6 and 3.2, cited as "H n".
import { describe, expect, test } from "bun:test";
import { BOARD_START } from "../src/engine/cards.ts";
import type { Sym } from "../src/engine/cards.ts";
import { actor, applyAction, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { endTurn, expectIllegal, open } from "./helpers.ts";
import {
  HERO_SEEDS,
  TERRAIN_OF,
  cave,
  costing,
  demons,
  emptyMountain,
  enter,
  fillCave,
  ground,
  handDemons,
  heroCrossing,
  heroGame,
  heroMap,
  heroScene,
  heroesOf,
  nextTo,
  pendingNow,
  pick,
  picks,
  plain,
  stackCurses,
  stackSupply,
  takeToken,
  tokenTotal,
  tunnel,
  walkable,
} from "./heroes-helpers.ts";

// New market card and its price, read from card photos (H 2.1).
const PRICES: [string, number][] = [
  ["cave_explorer", 3],
  ["geologist", 3],
  ["shaman", 4],
  ["canoer", 4],
];

// The two ways to make the Geologist's move: the card and the Geologist's Step cave token (H 2.1, H 2.6).
const GEOLOGISTS = ["geologist", "t_geologist"];

describe("buying the new expedition cards (H 2.1, H 3.2)", () => {
  test.each(PRICES)(
    "%s lies next to the board and cannot be bought while the board is full",
    (id) => {
      const state = heroGame(heroMap(HERO_SEEDS[0]));
      state.players[0].hand = ["millionaire", "millionaire"];
      const pay = [
        { id: "millionaire", half: false },
        { id: "millionaire", half: false },
      ];

      expect(state.market.board).not.toContain(id);
      expect(() => applyAction(state, { t: "buy", target: id, pay: pay })).toThrow();
      expect(state.market.piles[id]).toBe(3);
    },
  );

  test.each(PRICES)("%s costs %i coins once a spot on the board is vacant", (id, price) => {
    const state = vacancy();
    const player = state.players[0];
    player.hand = Array.from({ length: price }, () => "traveler");
    const short = player.hand.slice(1).map((card) => ({ id: card, half: false }));
    const exact = player.hand.map((card) => ({ id: card, half: false }));

    expect(() => applyAction(state, { t: "buy", target: id, pay: short })).toThrow();
    applyAction(state, { t: "buy", target: id, pay: exact });

    expect(player.discard).toEqual([id]);
    expect(state.market.piles[id]).toBe(2);
    expect(state.market.board).toContain(id);
  });
});

describe("Cave Explorer (H 2.1)", () => {
  test("the player takes the top cave token of the supply and puts it in front of them", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    player.hand = ["cave_explorer"];
    stackSupply(state, ["t_draw", "t_remove"]);
    const supply = heroesOf(state).supply.length;

    applyAction(state, { t: "play", id: "cave_explorer" });

    expect(player.tokens).toEqual(["t_draw"]);
    expect(heroesOf(state).supply.length).toBe(supply - 1);
    expect(tokenTotal(state)).toBe(54);
  });

  test("the card is not single use: it goes to the discard pile", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    player.hand = ["cave_explorer"];
    player.draw = ["pioneer", "pioneer", "pioneer", "pioneer"];
    player.discard = [];

    applyAction(state, { t: "play", id: "cave_explorer" });
    endTurn(state);

    expect(player.discard).toEqual(["cave_explorer"]);
    expect(state.removed).toEqual([]);
  });

  test("the token can be played in the same turn", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    player.hand = ["cave_explorer"];
    player.draw = ["pioneer"];
    stackSupply(state, ["t_draw"]);

    applyAction(state, { t: "play", id: "cave_explorer" });
    applyAction(state, { t: "play", id: "t_draw" });

    expect(player.hand).toEqual(["pioneer"]);
    expect(state.usedTokens).toEqual(["t_draw"]);
  });

  // H 3.1 item 5: "if you use up the supply, take all used tokens from the box, shuffle them, and use them as new supply".
  test("when the supply is used up, the used tokens from the box become the new supply", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    const heroes = heroesOf(state);
    player.hand = ["cave_explorer"];
    state.usedTokens = heroes.supply.splice(0);
    const used = state.usedTokens.length;

    applyAction(state, { t: "play", id: "cave_explorer" });

    expect(player.tokens.length).toBe(1);
    expect(heroes.supply.length + state.usedTokens.length).toBe(used - 1);
    expect(heroes.supply.length).toBe(used - 1);
    expect(tokenTotal(state)).toBe(54);
  });
});

describe.each(GEOLOGISTS)("Geologist move with %s (H 2.1, H 2.6)", (id) => {
  test("the piece moves onto an adjacent demon space without drawing a curse", () => {
    const { state, cells } = geologistScene(id, [plain, demons(2)]);
    const player = state.players[0];

    applyAction(state, { t: "native", id: id, piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(20);
    expect(state.turn.active).toBeNull();
  });

  // Player consensus (H 6): a tunnel space is also a demon space.
  test("the piece moves onto an adjacent tunnel space without drawing a curse", () => {
    const { state, cells } = geologistScene(id, [plain, tunnel]);

    applyAction(state, { t: "native", id: id, piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
    expect(heroesOf(state).curses.length).toBe(20);
  });

  test("the piece moves onto an adjacent empty mountain", () => {
    const { state, cells } = geologistScene(id, [plain, emptyMountain]);

    applyAction(state, { t: "native", id: id, piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("the piece cannot move onto a mountain that still has cave tokens", () => {
    const { state, cells } = geologistScene(id, [plain, cave]);
    fillCave(state, cells[1]);

    expectIllegal(state, { t: "native", id: id, piece: 0, to: cells[1] });
  });

  test("the piece cannot move onto an occupied demon space", () => {
    const { state, cells } = geologistScene(id, [plain, demons(1)]);
    state.players[1].pieces[0].hex = cells[1];

    expectIllegal(state, { t: "native", id: id, piece: 0, to: cells[1] });
  });

  test.each([1, 3])("the piece cannot move onto a normal space of cost %i", (cost) => {
    const { state, cells } = geologistScene(id, [plain, costing(cost)]);

    expectIllegal(state, { t: "native", id: id, piece: 0, to: cells[1] });
  });

  test("it is one move only", () => {
    const { state, cells } = geologistScene(id, [plain, demons(1), demons(1)]);

    applyAction(state, { t: "native", id: id, piece: 0, to: cells[1] });

    expect(state.turn.active).toBeNull();
    expectIllegal(state, { t: "step", to: cells[2] });
  });

  test("a piece on a mountain can move on with a normal card", () => {
    const jungle = ground("jungle", 1);
    const { state, cells } = geologistScene(id, [plain, nextTo(emptyMountain, jungle)]);
    const player = state.players[0];
    const exit = state.map.adjacent[cells[1]].find(
      (cell) =>
        cell !== cells[0] &&
        jungle(state.map.hexes[cell], cell, state.map, []) &&
        state.map.edgeSpot[`${cells[1]}|${cell}`] === undefined,
    );
    player.hand.push("explorer");

    applyAction(state, { t: "native", id: id, piece: 0, to: cells[1] });
    if (!exit) throw new Error("the mountain has no jungle space next to it");
    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: exit });

    expect(player.pieces[0].hex).toBe(exit);
  });
});

describe("Geologist card and Geologist's Step token after use (H 2.1, H 2.6)", () => {
  test("the Geologist card is not single use: it stays in the deck", () => {
    const { state, cells } = geologistScene("geologist", [plain, demons(1)]);
    const player = state.players[0];

    applyAction(state, { t: "native", id: "geologist", piece: 0, to: cells[1] });

    expect(player.played).toEqual(["geologist"]);
    expect(state.removed).toEqual([]);
  });

  test("the Geologist's Step token goes back into the box", () => {
    const { state, cells } = geologistScene("t_geologist", [plain, demons(1)]);
    const player = state.players[0];

    applyAction(state, { t: "native", id: "t_geologist", piece: 0, to: cells[1] });

    expect(player.tokens).toEqual([]);
    expect(state.usedTokens).toEqual(["t_geologist"]);
  });
});

describe("Shaman (H 2.1)", () => {
  test("the piece moves twice like the Native, then the player draws one curse", () => {
    const { state, cells } = heroScene([plain, costing(2), walkable, walkable]);
    const player = state.players[0];
    player.hand = ["shaman"];
    stackCurses(state, ["misery", "cave_fever"]);

    applyAction(state, { t: "native", id: "shaman", piece: 0, to: cells[1] });

    expect(heroesOf(state).curses.length).toBe(20);
    expect(player.curses).toEqual([]);
    applyAction(state, { t: "step", to: cells[2] });

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(player.curses).toEqual(["misery"]);
    expect(heroesOf(state).curses.length).toBe(19);
    expectIllegal(state, { t: "step", to: cells[3] });
    expect(player.played).toEqual(["shaman"]);
    expect(state.removed).toEqual([]);
  });

  test("the piece may stop after one move; the curse is drawn then", () => {
    const { state, cells } = heroScene([plain, walkable, walkable]);
    const player = state.players[0];
    player.hand = ["shaman"];
    stackCurses(state, ["misery"]);

    applyAction(state, { t: "native", id: "shaman", piece: 0, to: cells[1] });
    applyAction(state, { t: "stop" });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.curses).toEqual(["misery"]);
  });

  test("demon spaces on the way cost no curse: only the Shaman's own curse is drawn", () => {
    const { state, cells } = heroScene([plain, demons(2), demons(1)]);
    const player = state.players[0];
    player.hand = ["shaman"];
    stackCurses(state, ["misery", "cave_fever", "misfortune"]);

    applyAction(state, { t: "native", id: "shaman", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(player.curses).toEqual(["misery"]);
    expect(heroesOf(state).curses.length).toBe(19);
  });

  // Polish rulebook (H 2.1): the spaces cannot be mountains or occupied.
  test("the piece cannot move onto a mountain or an occupied space", () => {
    const { state, cells } = heroScene([nextTo(plain, emptyMountain), plain]);
    const mountains = state.map.adjacent[cells[0]].filter(
      (cell) => state.map.hexes[cell].terrain === "mountain",
    );
    state.players[1].pieces[0].hex = cells[1];
    state.players[0].hand = ["shaman"];

    expectIllegal(state, { t: "native", id: "shaman", piece: 0, to: cells[1] });
    for (const cell of mountains)
      expectIllegal(state, { t: "native", id: "shaman", piece: 0, to: cell });
  });

  // Polish rulebook (H 2.1): "Shaman lets you take blockades (ignoring their power)".
  test("the Shaman takes a blockade, and the player still draws exactly one curse", () => {
    const { state, spot } = heroCrossing(plain, walkable, 6);
    const player = state.players[0];
    player.hand = ["shaman"];
    stackCurses(state, ["misery", "cave_fever"]);

    applyAction(state, { t: "blockade", spot: spot, piece: 0, native: "shaman" });
    if (state.turn.active) applyAction(state, { t: "stop" });

    expect(state.blockades[spot]?.owner).toBe(0);
    expect(player.blockades).toEqual([6]);
    expect(player.curses).toEqual(["misery"]);
  });

  test("a Voodoo drawn with the Shaman moves the piece the Shaman just moved", () => {
    const { state, cells } = heroScene([plain, walkable], { players: 2 });
    const player = state.players[0];
    const resting = player.pieces[1].hex;
    player.hand = ["shaman"];
    stackCurses(state, ["voodoo"]);

    applyAction(state, { t: "native", id: "shaman", piece: 0, to: cells[1] });
    if (state.turn.active) applyAction(state, { t: "stop" });
    const pending = pendingNow(state);

    expect(actor(state)).toBe(1);
    expect(pending?.kind === "shift" && pending.owner).toBe(0);
    expect(pending?.kind === "shift" && pending.piece).toBe(0);
    while (pendingNow(state)) pick(state, picks(state).filter((option) => option !== "skip")[0]);

    expect(player.pieces[0].hex).not.toBe(cells[1]);
    expect(player.pieces[1].hex).toBe(resting);
  });
});

describe("Scout of the expansion, called Canoer in later editions (H 2.1)", () => {
  test.each(["machete", "paddle"] as Sym[])("it has %s power 3", (sym) => {
    const step = ground(TERRAIN_OF[sym], 1);
    const { state, cells } = heroScene([open, step, step, step, step], { base: true });
    const player = state.players[0];
    player.hand = ["canoer"];

    applyAction(state, { t: "move", id: "canoer", sym: sym, piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });
    applyAction(state, { t: "step", to: cells[3] });

    expect(player.pieces[0].hex).toBe(cells[3]);
    expectIllegal(state, { t: "step", to: cells[4] });
    expect(player.played).toEqual(["canoer"]);
    expect(state.removed).toEqual([]);
  });

  test("it has no coins", () => {
    const { state, cells } = heroScene([plain, ground("village", 1)]);
    state.players[0].hand = ["canoer"];

    expectIllegal(state, { t: "move", id: "canoer", sym: "coin", piece: 0, to: cells[1] });
    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "canoer", half: false }] }),
    ).toThrow();
  });
});

describe("Demon Banisher token (H 2.6)", () => {
  test("a demon card from the hand goes onto the discard pile of a player of the owner's choice", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    player.hand = ["explorer"];
    state.players[2].discard = [];
    handDemons(state, 0, 1);
    takeToken(state, 0, "t_banisher");
    const targets = legalActions(state).flatMap((action) =>
      action.t === "play" && action.id === "t_banisher" ? [action.target] : [],
    );

    expect(targets).toContain("1");
    expect(targets).toContain("2");
    applyAction(state, { t: "play", id: "t_banisher", target: "2" });

    expect(player.hand).toEqual(["explorer"]);
    expect(state.players[2].discard).toEqual(["demon"]);
    expect(heroesOf(state).demons).toBe(14);
    expect(player.tokens).toEqual([]);
    expect(state.usedTokens).toEqual(["t_banisher"]);
  });

  test("without a demon card in hand the token cannot be played", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    state.players[0].hand = ["explorer"];
    takeToken(state, 0, "t_banisher");

    expectIllegal(state, { t: "play", id: "t_banisher", target: "1" });
    expect(state.players[0].tokens).toEqual(["t_banisher"]);
  });
});

describe("Curse Protection token (H 2.6)", () => {
  test("the player looks at a drawn curse and may cancel it: token and curse go back into the box", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    const player = state.players[0];
    player.discard = [];
    takeToken(state, 0, "t_protection");
    stackCurses(state, ["torment"]);

    enter(state, cells[1]);
    const pending = pendingNow(state);

    expect(actor(state)).toBe(0);
    expect(pending?.kind === "protect" && pending.curse).toBe("torment");
    expect(picks(state).sort()).toEqual(["accept", "protect"]);
    pick(state, "protect");

    expect(player.discard).toEqual([]);
    expect(heroesOf(state).demons).toBe(15);
    expect(player.curses).toEqual([]);
    expect(heroesOf(state).lifted).toEqual(["torment"]);
    expect(player.tokens).toEqual([]);
    expect(state.usedTokens).toEqual(["t_protection"]);
    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("the player may decide not to use it: the curse acts and the token stays", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    const player = state.players[0];
    player.discard = [];
    takeToken(state, 0, "t_protection");
    stackCurses(state, ["torment"]);

    enter(state, cells[1]);
    pick(state, "accept");

    expect(player.discard).toEqual(["demon"]);
    expect(player.tokens).toEqual(["t_protection"]);
    expect(state.usedTokens).toEqual([]);
  });

  test("it protects from a black curse too", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    const player = state.players[0];
    takeToken(state, 0, "t_protection");
    stackCurses(state, ["misfortune"]);

    enter(state, cells[1]);
    pick(state, "protect");

    expect(player.curses).toEqual([]);
    expect(heroesOf(state).lifted).toEqual(["misfortune"]);
  });

  test("one token cancels one curse: the second curse of a two-symbol space acts", () => {
    const { state, cells } = heroScene([plain, demons(2)]);
    const player = state.players[0];
    takeToken(state, 0, "t_protection");
    stackCurses(state, ["misery", "cave_fever"]);

    enter(state, cells[1]);
    pick(state, "protect");

    expect(pendingNow(state)).toBeUndefined();
    expect(player.curses).toEqual(["cave_fever"]);
    expect(player.tokens).toEqual([]);
  });

  test("the player may keep the token for the second curse", () => {
    const { state, cells } = heroScene([plain, demons(2)]);
    const player = state.players[0];
    takeToken(state, 0, "t_protection");
    stackCurses(state, ["lethargy_paddle", "misfortune"]);

    enter(state, cells[1]);
    pick(state, "accept");
    const pending = pendingNow(state);

    expect(pending?.kind === "protect" && pending.curse).toBe("misfortune");
    pick(state, "protect");

    expect(player.curses).toEqual(["lethargy_paddle"]);
    expect(heroesOf(state).lifted).toEqual(["misfortune"]);
  });

  test("it also works against the curse of the Shaman", () => {
    const { state, cells } = heroScene([plain, walkable]);
    const player = state.players[0];
    player.hand = ["shaman"];
    takeToken(state, 0, "t_protection");
    stackCurses(state, ["misery"]);

    applyAction(state, { t: "native", id: "shaman", piece: 0, to: cells[1] });
    if (state.turn.active) applyAction(state, { t: "stop" });
    pick(state, "protect");

    expect(player.curses).toEqual([]);
    expect(state.usedTokens).toEqual(["t_protection"]);
  });

  test("it is not played on its own", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    takeToken(state, 0, "t_protection");

    expectIllegal(state, { t: "play", id: "t_protection" });
    expect(state.players[0].tokens).toEqual(["t_protection"]);
  });
});

describe("Market Access token (H 2.6, H 3.2)", () => {
  test("the player buys a card that is not on the board; the rest of its pile stays off the board", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    const pay = [
      { id: "millionaire", half: false },
      { id: "traveler", half: false },
    ];
    player.hand = ["millionaire", "traveler"];
    takeToken(state, 0, "t_market");

    expect(() => applyAction(state, { t: "buy", target: "pioneer", pay: pay })).toThrow();
    applyAction(state, { t: "play", id: "t_market" });
    applyAction(state, { t: "buy", target: "pioneer", pay: pay });

    expect(player.discard).toEqual(["pioneer"]);
    expect(state.market.piles.pioneer).toBe(2);
    expect(state.market.board).toEqual(BOARD_START);
    expect(player.tokens).toEqual([]);
    expect(state.usedTokens).toEqual(["t_market"]);
  });

  test("it reaches the new expedition cards as well", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    player.hand = ["millionaire"];
    takeToken(state, 0, "t_market");

    applyAction(state, { t: "play", id: "t_market" });
    applyAction(state, { t: "buy", target: "shaman", pay: [{ id: "millionaire", half: false }] });

    expect(player.discard).toEqual(["shaman"]);
    expect(state.market.board).toEqual(BOARD_START);
  });

  test("afterwards the pile is still off the board for the next player", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const pay = [
      { id: "millionaire", half: false },
      { id: "traveler", half: false },
    ];
    state.players[0].hand = ["millionaire", "traveler"];
    state.players[1].hand = ["millionaire", "traveler"];
    takeToken(state, 0, "t_market");

    applyAction(state, { t: "play", id: "t_market" });
    applyAction(state, { t: "buy", target: "pioneer", pay: pay });
    endTurn(state);

    expect(() => applyAction(state, { t: "buy", target: "pioneer", pay: pay })).toThrow();
    expect(state.market.piles.pioneer).toBe(2);
  });

  test("it still pays the full price", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    state.players[0].hand = ["traveler"];
    takeToken(state, 0, "t_market");

    applyAction(state, { t: "play", id: "t_market" });

    expect(() =>
      applyAction(state, { t: "buy", target: "pioneer", pay: [{ id: "traveler", half: false }] }),
    ).toThrow();
  });
});

// A scene where player 0 holds the Geologist card or the Geologist's Step token and nothing else.
function geologistScene(
  id: string,
  tests: Parameters<typeof heroScene>[0],
): ReturnType<typeof heroScene> {
  const found = heroScene(tests);
  found.state.players[0].hand = id === "geologist" ? ["geologist"] : [];
  if (id === "t_geologist") takeToken(found.state, 0, "t_geologist");

  return found;
}

// A game where the Scout pile is sold out, so one spot of the market board is vacant.
function vacancy(): State {
  const state = heroGame(heroMap(HERO_SEEDS[0]));
  state.market.piles.scout = 0;
  state.market.board[state.market.board.indexOf("scout")] = null;

  return state;
}
