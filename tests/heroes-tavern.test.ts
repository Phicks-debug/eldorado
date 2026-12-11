// Hero tavern and hero card tests. Source: research/heroes-hexes.md sections 2.3 and 3.3, cited as "H n".
import { describe, expect, test } from "bun:test";
import type { Sym } from "../src/engine/cards.ts";
import { actor, applyAction, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { PIECES } from "../src/engine/map.ts";
import type { GameMap } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { gameMap } from "../src/mapgen/generate.ts";
import { endTurn, expectIllegal, open } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";
import {
  HEROES,
  HERO_SEEDS,
  TERRAIN_OF,
  awayFrom,
  cave,
  costing,
  demon,
  demons,
  emptyMountain,
  fillCave,
  ground,
  handDemons,
  heroCrossing,
  heroGame,
  heroMap,
  heroScene,
  heroScenes,
  heroTotal,
  heroesOf,
  hire,
  kinds,
  nextTo,
  pendingNow,
  pick,
  picks,
  plain,
  single,
  stackHeroes,
  stackSupply,
  takeToken,
  tavern,
  tunnelPair,
  walkable,
} from "./heroes-helpers.ts";

// Hero, symbol and power of the four heroes that are played like expedition cards (H 2.3).
const POWERS: [string, Sym, number][] = [
  ["amelia", "machete", 3],
  ["amelia", "paddle", 3],
  ["amelia", "coin", 3],
  ["christopher", "machete", 4],
  ["christopher", "paddle", 4],
  ["scrooge", "coin", 6],
  ["mary", "machete", 6],
];

// Hero and a symbol the card does not show (H 2.3).
const MISSING: [string, Sym][] = [
  ["christopher", "coin"],
  ["scrooge", "machete"],
  ["scrooge", "paddle"],
  ["mary", "paddle"],
  ["mary", "coin"],
];

// Cell test: a village space of 1 coin that is not a tavern space.
const village: CellTest = ground("village", 1);

describe("hero tavern (H 2.3, H 3.3)", () => {
  test("a movement that ends on a tavern space pauses the turn and offers the top 3 heroes", () => {
    const { state, cells } = heroScene([plain, tavern], { side: "village" });
    const player = state.players[0];
    player.hand = ["traveler"];
    stackHeroes(state, ["gertrude", "isabella", "lara"]);

    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: cells[1] });

    expect(pendingNow(state)?.kind).toBe("hero");
    expect(actor(state)).toBe(0);
    expect(picks(state).sort()).toEqual(["gertrude", "isabella", "lara"]);
    expect(kinds(state)).toEqual(["pick"]);
    expectIllegal(state, { t: "end", discard: [] });
    expect(heroesOf(state).heroPile.length).toBe(7);
    expect(heroTotal(state)).toBe(10);
  });

  test("the chosen hero goes straight into the hand, the other two go back into the hero pile, and the turn goes on", () => {
    const { state, cells } = heroScene([plain, tavern], { side: "village" });
    const player = state.players[0];
    player.hand = ["traveler"];
    stackHeroes(state, ["gertrude", "isabella", "lara"]);

    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: cells[1] });
    pick(state, "isabella");

    expect(player.hand).toEqual(["isabella"]);
    expect(player.hired).toBe(true);
    expect(heroesOf(state).heroPile.slice().sort()).toEqual(
      HEROES.filter((id) => id !== "isabella").sort(),
    );
    expect(pendingNow(state)).toBeUndefined();
    expect(actor(state)).toBe(0);
    expect(state.current).toBe(0);
  });

  test("the hired hero can be played in the same turn", () => {
    const { state, cells } = heroScene([plain, tavern], { side: "village" });
    const player = state.players[0];
    player.hand = ["traveler"];
    stackHeroes(state, ["isabella"]);

    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: cells[1] });
    pick(state, "isabella");
    applyAction(state, { t: "native", id: "isabella", piece: 0, to: cells[0] });

    expect(player.pieces[0].hex).toBe(cells[0]);
  });

  // German rulebook: "also nicht im Vorbeilaufen" (H 2.3).
  test("passing over a tavern space onto a normal space hires nobody", () => {
    const { state, cells } = heroScene([plain, tavern, village], { side: "village" });
    const player = state.players[0];
    player.hand = ["photographer"];

    applyAction(state, { t: "move", id: "photographer", sym: "coin", piece: 0, to: cells[1] });

    expect(pendingNow(state)).toBeUndefined();
    applyAction(state, { t: "step", to: cells[2] });

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(pendingNow(state)).toBeUndefined();
    expect(player.hired).toBe(false);
    expect(heroesOf(state).heroPile.length).toBe(10);
  });

  test("passing over one tavern space and stopping on the next: the heroes are offered only at the stop", () => {
    const { state, cells } = heroScene([plain, tavern, tavern], { side: "village" });
    state.players[0].hand = ["photographer"];

    applyAction(state, { t: "move", id: "photographer", sym: "coin", piece: 0, to: cells[1] });

    expect(pendingNow(state)).toBeUndefined();
    applyAction(state, { t: "step", to: cells[2] });

    expect(pendingNow(state)?.kind).toBe("hero");
  });

  // Reiner Knizia's office, relayed in a forum post (H 3.3): the trigger is the end of a card's movement.
  test("stopping on a tavern space with power left over ends the movement there and offers the heroes", () => {
    const { state, cells } = heroScene([plain, tavern, tavern], { side: "village" });
    state.players[0].hand = ["journalist"];

    applyAction(state, { t: "move", id: "journalist", sym: "coin", piece: 0, to: cells[1] });

    expect(pendingNow(state)).toBeUndefined();
    applyAction(state, { t: "stop" });

    expect(pendingNow(state)?.kind).toBe("hero");
    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("the rubble side works the same: discarding a card to enter a tavern space offers the heroes", () => {
    const { state, cells } = heroScene([plain, tavern], { side: "rubble" });
    state.players[0].hand = ["explorer"];

    applyAction(state, { t: "cards", piece: 0, to: cells[1], cards: ["explorer"] });

    expect(pendingNow(state)?.kind).toBe("hero");
    expect(picks(state).length).toBe(3);
  });

  test("a Native move that ends on a tavern space offers the heroes", () => {
    const { state, cells } = heroScene([plain, tavern], { side: "rubble" });
    state.players[0].hand = ["native"];

    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });

    expect(pendingNow(state)?.kind).toBe("hero");
  });

  test("a player hires only one hero per game: a second stop on the tavern offers nothing", () => {
    const { state, cells } = heroScene([plain, tavern, tavern], { side: "village" });
    const player = state.players[0];
    player.hand = ["traveler", "traveler", "native", "native"];

    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: cells[1] });
    const hero = picks(state)[0];
    pick(state, hero);
    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: cells[2] });

    expect(pendingNow(state)).toBeUndefined();
    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });
    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[0] });
    endTurn(state);
    endTurn(state);
    endTurn(state);
    player.hand.push("native");
    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(pendingNow(state)).toBeUndefined();
    expect(heroesOf(state).heroPile.length).toBe(9);
    expect(heroTotal(state)).toBe(10);
  });

  test("each player may hire a hero: the next player is offered 3 of the 9 heroes left", () => {
    const { state, chains } = heroScenes(
      [
        [plain, tavern],
        [plain, tavern],
      ],
      { side: "village" },
    );
    state.players[0].hand = ["traveler"];
    state.players[1].hand = ["traveler"];

    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: chains[0][1] });
    const first = picks(state)[0];
    pick(state, first);
    endTurn(state);
    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: chains[1][1] });

    expect(actor(state)).toBe(1);
    expect(picks(state).length).toBe(3);
    expect(picks(state)).not.toContain(first);
    pick(state, picks(state)[0]);

    expect(heroesOf(state).heroPile.length).toBe(8);
    expect(state.players[1].hired).toBe(true);
  });

  test("with two players, the second piece of a player who has hired a hero hires no second one", () => {
    const { state, chains } = heroScenes([[plain, tavern], [plain], [plain, tavern]], {
      side: "village",
      players: 2,
    });
    const player = state.players[0];
    state.players[1].pieces[0].hex = state.map.starts[1];
    player.pieces[1].hex = chains[2][0];
    player.hand = ["traveler", "traveler"];

    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 0, to: chains[0][1] });
    pick(state, picks(state)[0]);
    applyAction(state, { t: "move", id: "traveler", sym: "coin", piece: 1, to: chains[2][1] });

    expect(player.pieces[1].hex).toBe(chains[2][1]);
    expect(pendingNow(state)).toBeUndefined();
    expect(heroesOf(state).heroPile.length).toBe(9);
  });
});

describe("Amelia Lockheart, Christopher Dundee, Scrooge Bly, Mary Ripley: power (H 2.3)", () => {
  test.each(POWERS)("%s has %s power %i", (hero, sym, power) => {
    const step = ground(TERRAIN_OF[sym], 1);
    const tests = [open];
    for (let i = 0; i <= power; i++) tests.push(step);
    const { state, cells } = heroScene(tests, { base: true });
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, hero);

    applyAction(state, { t: "move", id: hero, sym: sym, piece: 0, to: cells[1] });
    for (let i = 2; i <= power; i++) applyAction(state, { t: "step", to: cells[i] });

    expect(player.pieces[0].hex).toBe(cells[power]);
    expectIllegal(state, { t: "step", to: cells[power + 1] });
    expect(player.played).toEqual([hero]);
    expect(state.removed).toEqual([]);
  });

  test.each(MISSING)("%s cannot be played as %s", (hero, sym) => {
    const { state, cells } = heroScene([plain, ground(TERRAIN_OF[sym], 1)]);
    state.players[0].hand = [];
    hire(state, 0, hero);

    expectIllegal(state, { t: "move", id: hero, sym: sym, piece: 0, to: cells[1] });
  });

  test("Amelia Lockheart is worth 3 coins in the market", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    state.players[0].hand = [];
    hire(state, 0, "amelia");
    const pay = [{ id: "amelia", half: false }];

    expect(() => applyAction(state, { t: "buy", target: "transmitter", pay: pay })).toThrow();
    applyAction(state, { t: "buy", target: "trailblazer", pay: pay });

    expect(state.players[0].discard).toEqual(["trailblazer"]);
  });

  test("Scrooge Bly pays for the most expensive cards of the market", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    state.players[0].hand = [];
    hire(state, 0, "scrooge");
    state.market.piles.scout = 0;
    state.market.board[state.market.board.indexOf("scout")] = null;

    applyAction(state, { t: "buy", target: "native", pay: [{ id: "scrooge", half: false }] });

    expect(state.players[0].discard).toEqual(["native"]);
  });

  test("Christopher Dundee has no coins: he is worth half a coin in the market, like any card", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    state.players[0].hand = ["explorer"];
    hire(state, 0, "christopher");

    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "christopher", half: false }] }),
    ).toThrow();
    applyAction(state, {
      t: "buy",
      target: "scout",
      pay: [
        { id: "christopher", half: true },
        { id: "explorer", half: true },
      ],
    });

    expect(state.players[0].discard).toEqual(["scout"]);
  });
});

describe("a Heroes & Hexes game on a map that has no tavern (H 3.1)", () => {
  const def = officialMap("first-game");
  const taverns = (map: GameMap): string[] =>
    Object.keys(map.hexes).filter((cell) => map.hexes[cell].tavern);

  test("the tavern is attached to the second terrain tile, so heroes can be hired", () => {
    const map = gameMap(def, true);
    const joined = taverns(map).some((cell) =>
      map.adjacent[cell].some((next) => map.hexes[next].piece === 1),
    );

    expect(def.tavern).toBeUndefined();
    expect(taverns(map).length).toBe(3);
    expect(joined).toBe(true);
  });

  test("without the expansion the map stays as printed", () => {
    expect(taverns(gameMap(def, false))).toEqual([]);
  });

  test("a strip is no terrain tile: on Swamplands the tavern goes against the tile after the strip", () => {
    const swamplands = officialMap("swamplands");
    const map = gameMap(swamplands, true);
    const second = swamplands.placements.findIndex(
      (placement, at) => at > 0 && PIECES[placement.tile].kind === "large",
    );
    const joined = taverns(map).some((cell) =>
      map.adjacent[cell].some((next) => map.hexes[next].piece === second),
    );

    expect(PIECES[swamplands.placements[1].tile].kind).not.toBe("large");
    expect(taverns(map).length).toBe(3);
    expect(joined).toBe(true);
  });
});

describe("Mary Ripley (H 2.3)", () => {
  const jungle = ground("jungle", 1);

  test("when moving with her, the player may put any number of demon cards from the hand back on the demon pile", () => {
    const { state, cells } = heroScene([plain, jungle, jungle]);
    const player = state.players[0];
    player.hand = ["explorer"];
    hire(state, 0, "mary");
    handDemons(state, 0, 2);

    applyAction(state, { t: "move", id: "mary", sym: "machete", piece: 0, to: cells[1] });
    const offers = legalActions(state).map((action) =>
      action.t === "choose" ? action.cards.join("+") : action.t,
    );

    expect(actor(state)).toBe(0);
    expect(offers.sort()).toEqual(["", "demon", "demon+demon"]);
    expectIllegal(state, { t: "choose", cards: ["explorer"] });
    applyAction(state, { t: "choose", cards: ["demon", "demon"] });

    expect(player.hand).toEqual(["explorer"]);
    expect(heroesOf(state).demons).toBe(15);
    expect(state.removed).toEqual([]);

    applyAction(state, { t: "step", to: cells[2] });

    expect(player.pieces[0].hex).toBe(cells[2]);
  });

  test("the demon cards go before the move: her piece stays until the choice is made", () => {
    const { state, cells } = heroScene([plain, jungle, jungle]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "mary");
    handDemons(state, 0, 1);

    applyAction(state, { t: "move", id: "mary", sym: "machete", piece: 0, to: cells[1] });
    const during = player.pieces[0].hex;
    applyAction(state, { t: "choose", cards: ["demon"] });

    expect(during).toBe(cells[0]);
    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("she does not have to remove them", () => {
    const { state, cells } = heroScene([plain, jungle, jungle]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "mary");
    handDemons(state, 0, 2);

    applyAction(state, { t: "move", id: "mary", sym: "machete", piece: 0, to: cells[1] });
    if (pendingNow(state)) applyAction(state, { t: "choose", cards: [] });

    expect(player.hand).toEqual(["demon", "demon"]);
    expect(heroesOf(state).demons).toBe(13);
    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("without demon cards in hand she is a plain 6-machete card", () => {
    const { state, cells } = heroScene([plain, jungle, jungle]);
    state.players[0].hand = ["explorer", "traveler"];
    hire(state, 0, "mary");

    applyAction(state, { t: "move", id: "mary", sym: "machete", piece: 0, to: cells[1] });

    expect(pendingNow(state)).toBeUndefined();
    expect(state.players[0].hand).toEqual(["explorer", "traveler"]);
  });
});

describe("Dr. Ian Magellan (H 2.3)", () => {
  test("the player takes a cave token from the supply and may use one of their tokens without removing it", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    player.hand = [];
    player.draw = ["pioneer", "captain"];
    hire(state, 0, "magellan");
    stackSupply(state, ["t_draw"]);
    const supply = heroesOf(state).supply.length;

    applyAction(state, { t: "play", id: "magellan" });

    expect(player.tokens).toEqual(["t_draw"]);
    expect(heroesOf(state).supply.length).toBe(supply - 1);
    expect(player.played).toEqual(["magellan"]);
    expect(state.removed).toEqual([]);

    applyAction(state, { t: "play", id: "t_draw" });

    expect(player.hand).toEqual(["captain"]);
    expect(player.tokens).toEqual(["t_draw"]);
    expect(state.usedTokens).toEqual([]);
  });

  test("only one use is free: the next use of a token removes it as usual", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    player.hand = [];
    player.draw = ["pioneer", "captain"];
    hire(state, 0, "magellan");
    stackSupply(state, ["t_draw"]);

    applyAction(state, { t: "play", id: "magellan" });
    applyAction(state, { t: "play", id: "t_draw" });
    applyAction(state, { t: "play", id: "t_draw" });

    expect(player.hand).toEqual(["captain", "pioneer"]);
    expect(player.tokens).toEqual([]);
    expect(state.usedTokens).toEqual(["t_draw"]);
  });

  test("the token used without removing it can be any of the player's tokens, not only the new one", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "magellan");
    takeToken(state, 0, "t_machete1");
    stackSupply(state, ["t_draw"]);

    applyAction(state, { t: "play", id: "magellan" });
    applyAction(state, { t: "move", id: "t_machete1", sym: "machete", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.tokens.slice().sort()).toEqual(["t_draw", "t_machete1"]);
    expect(state.usedTokens).toEqual([]);
  });
});

describe("Sir Henry Threepwood (H 2.3, H 3.2)", () => {
  test("he can take each card that lies on the market board, and no other", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    state.players[0].hand = [];
    hire(state, 0, "henry");
    const targets = legalActions(state).flatMap((action) =>
      action.t === "play" && action.id === "henry" && action.target ? [action.target] : [],
    );
    const board = state.market.board.filter((id) => id !== null);

    expect(board.length).toBe(6);
    expect(targets.sort()).toEqual(board.sort());
  });

  test("the card is taken without paying and lies on top of the draw pile", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    player.hand = ["cartographer"];
    player.draw = ["explorer", "explorer", "explorer"];
    player.discard = [];
    hire(state, 0, "henry");

    applyAction(state, { t: "play", id: "henry", target: "trailblazer" });

    expect(state.market.piles.trailblazer).toBe(2);
    expect(player.draw.length).toBe(4);
    expect(player.discard).toEqual([]);
    expect(player.hand).toEqual(["cartographer"]);
    expect(player.played).toEqual(["henry"]);
    expect(state.removed).toEqual([]);

    applyAction(state, { t: "play", id: "cartographer" });

    expect(player.hand).toContain("trailblazer");
  });

  test("taking a card this way is not buying: the player can still buy a card in the same turn", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    const player = state.players[0];
    player.hand = ["traveler"];
    hire(state, 0, "henry");

    applyAction(state, { t: "play", id: "henry", target: "trailblazer" });
    applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] });

    expect(player.discard).toEqual(["scout"]);
  });

  test("even with a vacant spot on the market board he cannot take a card from next to the board", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    state.players[0].hand = [];
    hire(state, 0, "henry");
    state.market.piles.scout = 0;
    state.market.board[state.market.board.indexOf("scout")] = null;
    const targets = legalActions(state).flatMap((action) =>
      action.t === "play" && action.id === "henry" ? [action.target] : [],
    );

    expect(targets).not.toContain("pioneer");
    expect(targets).not.toContain("shaman");
    expectIllegal(state, { t: "play", id: "henry", target: "pioneer" });
    expectIllegal(state, { t: "play", id: "henry", target: "shaman" });
  });

  // Polish rulebook (H 2.3): his action does not have to be at the end of the turn.
  test("after his action the player can still move", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["explorer"];
    hire(state, 0, "henry");

    applyAction(state, { t: "play", id: "henry", target: "jack" });
    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });
});

describe("Nathan Cook (H 2.3)", () => {
  test("he moves the piece up to 3 times onto spaces with a single symbol, without playing other cards", () => {
    const { state, cells } = heroScene([plain, single, single, single, single]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "nathan");

    applyAction(state, { t: "native", id: "nathan", piece: 0, to: cells[1] });
    applyAction(state, { t: "step", to: cells[2] });
    applyAction(state, { t: "step", to: cells[3] });

    expect(player.pieces[0].hex).toBe(cells[3]);
    expectIllegal(state, { t: "step", to: cells[4] });
    expect(player.played).toEqual(["nathan"]);
    expect(state.removed).toEqual([]);
  });

  test("he may stop after one move", () => {
    const { state, cells } = heroScene([plain, single, single]);
    state.players[0].hand = [];
    hire(state, 0, "nathan");

    applyAction(state, { t: "native", id: "nathan", piece: 0, to: cells[1] });
    applyAction(state, { t: "stop" });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
    expect(state.turn.active).toBeNull();
  });

  test.each([2, 3])("he cannot move onto a space with %i symbols", (cost) => {
    const { state, cells } = heroScene([plain, costing(cost)]);
    state.players[0].hand = [];
    hire(state, 0, "nathan");

    expectIllegal(state, { t: "native", id: "nathan", piece: 0, to: cells[1] });
  });

  test("he cannot move onto a demon space with two symbols", () => {
    const { state, cells } = heroScene([plain, demons(2)]);
    state.players[0].hand = [];
    hire(state, 0, "nathan");

    expectIllegal(state, { t: "native", id: "nathan", piece: 0, to: cells[1] });
  });

  // Polish rulebook (H 2.3): he draws no curse on a demon space.
  test("he moves onto a demon space with one symbol and draws no curse", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "nathan");

    applyAction(state, { t: "native", id: "nathan", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(20);
  });

  test("he cannot move onto an occupied space or a mountain", () => {
    const { state, chains } = heroScenes([[plain, single], [nextTo(plain, emptyMountain)]]);
    state.players[1].pieces[0].hex = chains[0][1];
    state.players[0].hand = [];
    hire(state, 0, "nathan");

    expectIllegal(state, { t: "native", id: "nathan", piece: 0, to: chains[0][1] });

    const place = chains[1][0];
    state.players[0].pieces[0].hex = place;
    const mountains = state.map.adjacent[place].filter(
      (cell) => state.map.hexes[cell].terrain === "mountain",
    );
    for (const cell of mountains)
      expectIllegal(state, { t: "native", id: "nathan", piece: 0, to: cell });
  });

  test("he passes a blockade with a single symbol", () => {
    const { state, spot } = heroCrossing(plain, walkable, 1);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "nathan");

    applyAction(state, { t: "blockade", spot: spot, piece: 0, native: "nathan" });

    expect(state.blockades[spot]?.owner).toBe(0);
    expect(player.blockades).toEqual([1]);
  });

  test.each([5, 6])("he cannot pass blockade %i, which has two symbols", (blockade) => {
    const { state, spot } = heroCrossing(plain, walkable, blockade);
    state.players[0].hand = [];
    hire(state, 0, "nathan");

    expectIllegal(state, { t: "blockade", spot: spot, piece: 0, native: "nathan" });
    expect(state.blockades[spot]?.owner).toBeNull();
  });
});

describe("Gertrude Everdeen (H 2.3)", () => {
  test("she moves the piece up to 6 times, ignoring what the spaces cost, and draws no curse on demon spaces", () => {
    const { state, cells } = heroScene([
      plain,
      walkable,
      walkable,
      walkable,
      walkable,
      walkable,
      walkable,
      walkable,
    ]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "gertrude");

    applyAction(state, { t: "native", id: "gertrude", piece: 0, to: cells[1] });
    for (let i = 2; i <= 6; i++) applyAction(state, { t: "step", to: cells[i] });

    expect(player.pieces[0].hex).toBe(cells[6]);
    expectIllegal(state, { t: "step", to: cells[7] });
    expect(player.curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(20);
  });

  test("after use she is removed from the game", () => {
    const { state, cells } = heroScene([plain, walkable]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "gertrude");

    applyAction(state, { t: "native", id: "gertrude", piece: 0, to: cells[1] });
    applyAction(state, { t: "stop" });
    endTurn(state);

    expect(state.removed).toEqual(["gertrude"]);
    expect([...player.hand, ...player.discard, ...player.draw, ...player.played]).not.toContain(
      "gertrude",
    );
    expect(heroTotal(state)).toBe(10);
  });

  // Polish rulebook (H 3.6): the "keep the card instead of removing it" cave token also works with hero cards.
  test("the keep-the-card cave token saves her from leaving the game", () => {
    const { state, cells } = heroScene([plain, walkable]);
    const player = state.players[0];
    player.hand = [];
    player.draw = [];
    player.discard = [];
    hire(state, 0, "gertrude");
    takeToken(state, 0, "t_keep");

    applyAction(state, { t: "native", id: "gertrude", piece: 0, to: cells[1] });
    applyAction(state, { t: "stop" });
    applyAction(state, { t: "play", id: "t_keep" });
    endTurn(state);

    expect(state.removed).toEqual([]);
    expect([...player.hand, ...player.discard, ...player.draw]).toEqual(["gertrude"]);
  });

  test("she may move onto an occupied space", () => {
    const { state, cells } = heroScene([plain, plain]);
    state.players[1].pieces[0].hex = cells[1];
    state.players[0].hand = [];
    hire(state, 0, "gertrude");

    applyAction(state, { t: "native", id: "gertrude", piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
    expect(state.players[1].pieces[0].hex).toBe(cells[1]);
  });

  test("she may move onto an empty mountain and on from there", () => {
    const { state, cells } = heroScene([plain, emptyMountain, walkable]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "gertrude");

    applyAction(state, { t: "native", id: "gertrude", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    applyAction(state, { t: "step", to: cells[2] });

    expect(player.pieces[0].hex).toBe(cells[2]);
  });

  test("she cannot move onto a mountain that still has cave tokens", () => {
    const { state, cells } = heroScene([plain, cave]);
    fillCave(state, cells[1]);
    state.players[0].hand = [];
    hire(state, 0, "gertrude");

    expectIllegal(state, { t: "native", id: "gertrude", piece: 0, to: cells[1] });
  });

  // Player consensus (H 6): a cave whose tokens are all taken counts as an empty mountain.
  test("she may move onto a cave mountain whose tokens are all taken", () => {
    const { state, cells } = heroScene([plain, cave]);
    state.players[0].hand = [];
    hire(state, 0, "gertrude");

    expect(state.caves[cells[1]]).toEqual([]);
    applyAction(state, { t: "native", id: "gertrude", piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("she passes a blockade, whatever it costs", () => {
    const { state, spot } = heroCrossing(plain, walkable, 6);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "gertrude");

    applyAction(state, { t: "blockade", spot: spot, piece: 0, native: "gertrude" });

    expect(state.blockades[spot]?.owner).toBe(0);
    expect(player.blockades).toEqual([6]);
  });
});

describe("Isabella Jones (H 2.3)", () => {
  test("she moves the piece once, ignoring what the space costs, and is not removed from the game", () => {
    const { state, cells } = heroScene([plain, costing(3), walkable]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "isabella");

    applyAction(state, { t: "native", id: "isabella", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(state.turn.active).toBeNull();
    expectIllegal(state, { t: "step", to: cells[2] });
    expect(player.played).toEqual(["isabella"]);
    expect(state.removed).toEqual([]);
  });

  test("she may move onto an occupied space", () => {
    const { state, cells } = heroScene([plain, plain]);
    state.players[1].pieces[0].hex = cells[1];
    state.players[0].hand = [];
    hire(state, 0, "isabella");

    applyAction(state, { t: "native", id: "isabella", piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("she may move onto an empty mountain", () => {
    const { state, cells } = heroScene([plain, emptyMountain]);
    state.players[0].hand = [];
    hire(state, 0, "isabella");

    applyAction(state, { t: "native", id: "isabella", piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
  });

  test("she cannot move onto a mountain that still has cave tokens", () => {
    const { state, cells } = heroScene([plain, cave]);
    fillCave(state, cells[1]);
    state.players[0].hand = [];
    hire(state, 0, "isabella");

    expectIllegal(state, { t: "native", id: "isabella", piece: 0, to: cells[1] });
  });

  test("she moves onto a demon space without drawing a curse", () => {
    const { state, cells } = heroScene([plain, demons(2)]);
    state.players[0].hand = [];
    hire(state, 0, "isabella");

    applyAction(state, { t: "native", id: "isabella", piece: 0, to: cells[1] });

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
    expect(heroesOf(state).curses.length).toBe(20);
  });

  test("she passes a blockade", () => {
    const { state, spot } = heroCrossing(plain, walkable, 5);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "isabella");

    applyAction(state, { t: "blockade", spot: spot, piece: 0, native: "isabella" });

    expect(state.blockades[spot]?.owner).toBe(0);
    expect(player.blockades).toEqual([5]);
  });
});

describe("Lara O'Malley (H 2.3)", () => {
  test("her player moves each opposing piece onto an adjacent space, then the turn goes on", () => {
    const { state, chains } = heroScenes([[plain], [plain, costing(2)], [plain, plain]]);
    const player = state.players[0];
    player.hand = [];
    hire(state, 0, "lara");

    applyAction(state, { t: "play", id: "lara" });
    const moved: number[] = [];
    while (pendingNow(state)) {
      const pending = pendingNow(state);
      if (pending?.kind !== "shift") throw new Error("Lara O'Malley asks for something else");

      expect(actor(state)).toBe(0);
      expect(picks(state)).not.toContain("skip");
      moved.push(pending.owner);
      pick(state, chains[pending.owner][1]);
    }

    expect(moved.sort()).toEqual([1, 2]);
    expect(state.players[1].pieces[0].hex).toBe(chains[1][1]);
    expect(state.players[2].pieces[0].hex).toBe(chains[2][1]);
    expect(player.pieces[0].hex).toBe(chains[0][0]);
    expect(player.played).toEqual(["lara"]);
    expect(state.removed).toEqual([]);
    expect(actor(state)).toBe(0);
    expect(legalActions(state).some((action) => action.t === "end")).toBe(true);
  });

  test("with two players both opposing pieces are moved", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]), { players: 2 });
    const before = state.players[1].pieces.map((piece) => piece.hex);
    state.players[0].hand = [];
    hire(state, 0, "lara");

    applyAction(state, { t: "play", id: "lara" });
    let asked = 0;
    while (pendingNow(state)) {
      asked += 1;
      pick(state, picks(state)[0]);
    }

    expect(asked).toBe(2);
    expect(state.players[1].pieces[0].hex).not.toBe(before[0]);
    expect(state.players[1].pieces[1].hex).not.toBe(before[1]);
  });

  test("a piece cannot be moved onto an occupied space or a mountain", () => {
    const { state, chains } = heroScenes([[plain], [nextTo(plain, emptyMountain), plain]]);
    const place = chains[1][0];
    const mountains = state.map.adjacent[place].filter(
      (cell) => state.map.hexes[cell].terrain === "mountain",
    );
    state.players[2].pieces[0].hex = chains[1][1];
    state.players[0].hand = [];
    hire(state, 0, "lara");

    applyAction(state, { t: "play", id: "lara" });
    const pending = pendingNow(state);

    expect(pending?.kind === "shift" && pending.owner).toBe(1);
    expect(picks(state)).not.toContain(chains[1][1]);
    for (const cell of mountains) expect(picks(state)).not.toContain(cell);
  });

  test("a piece cannot be moved through a tunnel", () => {
    const { state, from, to } = tunnelGame();
    state.players[1].pieces[0].hex = from;
    state.players[0].hand = [];
    hire(state, 0, "lara");

    applyAction(state, { t: "play", id: "lara" });

    expect(picks(state).length).toBeGreaterThan(0);
    expect(picks(state)).not.toContain(to);
    expectIllegal(state, { t: "pick", option: to });
  });

  test("a piece cannot be used to pass a blockade", () => {
    const { state, spot, from, to } = heroCrossing(plain, walkable, 1);
    state.players[1].pieces[0].hex = from;
    state.players[0].pieces[0].hex = state.map.starts[0];
    state.players[0].hand = [];
    hire(state, 0, "lara");

    applyAction(state, { t: "play", id: "lara" });

    expect(picks(state)).not.toContain(to);
    expectIllegal(state, { t: "pick", option: to });
    while (pendingNow(state)) pick(state, picks(state)[0]);

    expect(state.blockades[spot]?.owner).toBeNull();
  });

  test("a moved piece collects no cave token and draws no curse on a demon space", () => {
    const { state, chains } = heroScenes([
      [plain],
      [awayFrom(plain, cave), nextTo(plain, cave)],
      [plain, demon],
    ]);
    for (const cell of state.map.caves) fillCave(state, cell);
    state.players[0].hand = [];
    hire(state, 0, "lara");

    applyAction(state, { t: "play", id: "lara" });
    while (pendingNow(state)) {
      const pending = pendingNow(state);
      if (pending?.kind !== "shift") throw new Error("Lara O'Malley asks for something else");
      pick(state, chains[pending.owner][1]);
    }

    expect(state.players[1].pieces[0].hex).toBe(chains[1][1]);
    expect(state.players[1].tokens).toEqual([]);
    expect(state.players[2].pieces[0].hex).toBe(chains[2][1]);
    expect(state.players[2].curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(20);
    for (const cell of state.map.caves) expect(state.caves[cell].length).toBe(4);
  });

  // Ravensburger email relayed in a forum post (H 6): a piece that reached El Dorado cannot be affected.
  test("a piece that has reached El Dorado is not moved", () => {
    const { state } = heroScenes([[plain], [plain, plain], [plain, plain]]);
    state.players[1].pieces[0] = { hex: null, finished: true, caveLock: [] };
    state.players[0].hand = [];
    hire(state, 0, "lara");

    applyAction(state, { t: "play", id: "lara" });
    const owners: number[] = [];
    while (pendingNow(state)) {
      const pending = pendingNow(state);
      if (pending?.kind === "shift") owners.push(pending.owner);
      pick(state, picks(state)[0]);
    }

    expect(owners).toEqual([2]);
    expect(state.players[1].pieces[0].hex).toBeNull();
  });

  // Whether a forced move may put a piece on a finishing space has no official answer (H 6). The engine has the
  // switch Rulings.forcedMovesReachElDorado for it.
  test.each([true, false])(
    "engine switch for an open question: forced moves reach El Dorado = %p",
    (allowed) => {
      const state = heroGame(heroMap(HERO_SEEDS[0]), {
        rulings: { forcedMovesReachElDorado: allowed },
      });
      const finish = state.map.finish[0];
      const beside = state.map.adjacent[finish].find((cell) =>
        plain(state.map.hexes[cell], cell, state.map, []),
      );
      if (!beside) throw new Error("no space next to the finishing space");
      state.players[1].pieces[0].hex = beside;
      state.players[0].hand = [];
      hire(state, 0, "lara");

      applyAction(state, { t: "play", id: "lara" });
      const pending = pendingNow(state);

      expect(pending?.kind === "shift" && pending.owner).toBe(1);
      expect(picks(state).includes(finish)).toBe(allowed);
    },
  );
});

// A game on a Heroes map with two tunnel spaces of one tile that do not touch.
function tunnelGame(): { state: State; from: string; to: string } {
  for (const seed of HERO_SEEDS) {
    const map = heroMap(seed);
    const pair = tunnelPair(map);
    if (pair) return { state: heroGame(map), from: pair[0], to: pair[1] };
  }
  throw new Error("no Heroes map has a tunnel");
}
