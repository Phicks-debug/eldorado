// Curse tests: how each of the 20 curses acts and how it is lifted.
// Source: research/heroes-hexes.md section 2.5, cited as "H n".
import { describe, expect, test } from "bun:test";
import type { Sym } from "../src/engine/cards.ts";
import { actor, applyAction, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { cardFor, endTurn, expectIllegal, findChain, land, moveTo, open } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";
import {
  HERO_SEEDS,
  TERRAIN_OF,
  afflict,
  awayFrom,
  cave,
  costing,
  curseTotal,
  demon,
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
  heroScenes,
  heroesOf,
  hire,
  nextTo,
  passTo,
  pendingNow,
  pick,
  picks,
  plain,
  single,
  stackCurses,
  takeToken,
  tavern,
  tunnel,
  tunnelPair,
  walkable,
} from "./heroes-helpers.ts";

const BLACK = [
  "misfortune",
  "cave_fever",
  "misery",
  "lethargy_machete",
  "lethargy_paddle",
  "lethargy_coin",
];
const RED = ["torment", "paralysis", "voodoo"];

// Lethargy curse, its symbol, the starting card with that symbol, a cave token with it, and a starting card of another symbol (H 2.5).
const LETHARGY: [string, Sym, string, string, string][] = [
  ["lethargy_machete", "machete", "explorer", "t_machete1", "sailor"],
  ["lethargy_paddle", "paddle", "sailor", "t_paddle1", "traveler"],
  ["lethargy_coin", "coin", "traveler", "t_coin1", "explorer"],
];

// Lethargy curse, cards and cave tokens given up, and whether they lift it. The machete token shows 2 machetes, the
// paddle token 1 paddle, the coin token 2 coins (H 1, H 2.5).
const LIFTS: [string, string[], boolean][] = [
  ["lethargy_machete", ["explorer", "explorer"], true],
  ["lethargy_machete", ["trailblazer"], true],
  ["lethargy_machete", ["scout"], true],
  ["lethargy_machete", ["explorer", "jack"], true],
  ["lethargy_machete", ["t_machete2"], true],
  ["lethargy_machete", ["explorer", "t_machete1"], true],
  ["lethargy_machete", ["giant_machete"], true],
  ["lethargy_machete", ["explorer"], false],
  ["lethargy_machete", ["t_machete1"], false],
  ["lethargy_machete", ["traveler", "traveler"], false],
  ["lethargy_machete", ["captain"], false],
  ["lethargy_paddle", ["sailor"], true],
  ["lethargy_paddle", ["captain"], true],
  ["lethargy_paddle", ["t_paddle1"], true],
  ["lethargy_paddle", ["jack"], true],
  ["lethargy_paddle", ["explorer"], false],
  ["lethargy_paddle", ["traveler", "traveler"], false],
  ["lethargy_coin", ["traveler", "traveler"], true],
  ["lethargy_coin", ["photographer"], true],
  ["lethargy_coin", ["t_coin2"], true],
  ["lethargy_coin", ["traveler", "t_coin1"], true],
  ["lethargy_coin", ["traveler"], false],
  ["lethargy_coin", ["t_coin1"], false],
  ["lethargy_coin", ["explorer", "explorer", "explorer", "explorer"], false],
];

// Cell test: a demon space with one symbol that has a standing blockade on one of its sides.
const demonAtBlockade: CellTest = (hex, cell, map, chain) =>
  demons(1)(hex, cell, map, chain) &&
  map.adjacent[cell].some((next) => map.edgeSpot[`${cell}|${next}`] !== undefined);

describe("drawing curses (H 2.5)", () => {
  test.each(BLACK)(
    "the black curse %s stays face up in front of the player who drew it",
    (curse) => {
      const { state, cells } = heroScene([plain, demons(1)]);
      stackCurses(state, [curse]);

      enter(state, cells[1]);

      expect(state.players[0].curses).toEqual([curse]);
      expect(heroesOf(state).lifted).toEqual([]);
      expect(curseTotal(state)).toBe(20);
    },
  );

  test.each(RED)("the red curse %s acts at once and goes back to the box", (curse) => {
    const { state, cells } = heroScene([plain, demons(1)]);
    stackCurses(state, [curse]);

    enter(state, cells[1]);
    while (pendingNow(state)) pick(state, picks(state)[0]);

    expect(state.players.flatMap((player) => player.curses)).toEqual([]);
    expect(heroesOf(state).lifted).toEqual([curse]);
    expect(curseTotal(state)).toBe(20);
  });

  test("a black curse stays until it is lifted, also over the following rounds", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    stackCurses(state, ["misery"]);

    enter(state, cells[1]);
    for (let turn = 0; turn < 6; turn++) endTurn(state);

    expect(state.current).toBe(0);
    expect(state.players[0].curses).toEqual(["misery"]);
  });

  test("curses are drawn one by one: the first acts before the second is drawn", () => {
    const { state, cells } = heroScene([plain, demons(2)]);
    const player = state.players[0];
    stackCurses(state, ["voodoo", "misery"]);

    enter(state, cells[1]);

    expect(pendingNow(state)?.kind).toBe("shift");
    expect(heroesOf(state).curses.length).toBe(19);
    expect(player.curses).toEqual([]);

    while (pendingNow(state)) pick(state, picks(state)[0]);

    expect(player.curses).toEqual(["misery"]);
    expect(heroesOf(state).curses.length).toBe(18);
  });

  test("when the curse pile is used up, the lifted curses are shuffled into a new pile", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    const heroes = heroesOf(state);
    heroes.lifted = heroes.curses.splice(0);

    enter(state, cells[1]);

    expect(heroes.curses.length).toBe(19);
    expect(heroes.lifted.length + state.players[0].curses.length).toBe(1);
    expect(curseTotal(state)).toBe(20);
  });

  test("the pile runs out between two draws: the second curse comes from the reshuffled box", () => {
    const { state, cells } = heroScene([plain, demons(2)]);
    const heroes = heroesOf(state);
    stackCurses(state, ["misery"]);
    heroes.lifted = heroes.curses.splice(0, 19);

    enter(state, cells[1]);

    expect(state.players[0].curses[0]).toBe("misery");
    expect(heroes.curses.length).toBe(18);
    expect(curseTotal(state)).toBe(20);
  });
});

describe("Torment (H 2.5)", () => {
  test("the player takes a demon card from the demon pile onto their discard pile", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    const player = state.players[0];
    const hand = player.hand.slice();
    player.discard = [];
    stackCurses(state, ["torment"]);

    enter(state, cells[1]);

    expect(player.discard).toEqual(["demon"]);
    expect(player.hand).toEqual(hand);
    expect(heroesOf(state).demons).toBe(14);
    expect(player.curses).toEqual([]);
    expect(heroesOf(state).lifted).toEqual(["torment"]);
  });

  test("two Torments give two demon cards", () => {
    const { state, cells } = heroScene([plain, demons(2)]);
    const player = state.players[0];
    player.discard = [];
    stackCurses(state, ["torment", "torment"]);

    enter(state, cells[1]);

    expect(player.discard).toEqual(["demon", "demon"]);
    expect(heroesOf(state).demons).toBe(13);
  });
});

describe("Paralysis (H 2.5)", () => {
  test("each other player is asked in turn order, starting to the left of the player who drew it, and may decline", () => {
    const { state, cells } = heroScene([plain, demons(1)], { players: 4 });
    state.players[0].pieces[0].hex = state.map.starts[0];
    state.players[1].pieces[0].hex = cells[0];
    passTo(state, 1);
    const before = JSON.stringify(state.players.map((player) => player.pieces));
    stackCurses(state, ["paralysis"]);

    enter(state, cells[1]);
    const after = JSON.stringify(state.players.map((player) => player.pieces));
    const order: number[] = [];
    while (pendingNow(state)) {
      order.push(actor(state));
      expect(picks(state)).toContain("skip");
      expect(picks(state).length).toBeGreaterThan(1);
      pick(state, "skip");
    }

    expect(order).toEqual([2, 3, 0]);
    expect(actor(state)).toBe(1);
    expect(state.current).toBe(1);
    expect(JSON.stringify(state.players.map((player) => player.pieces))).toBe(after);
    expect(after).not.toBe(before);
  });

  test("a player moves their piece onto an adjacent space and ignores what the space costs", () => {
    const { state, chains } = heroScenes([[plain], [plain, costing(3)]]);
    const other = state.players[1];
    const hand = other.hand.slice();
    draw(state, "paralysis", chains[1]);

    expect(actor(state)).toBe(1);
    pick(state, chains[1][1]);

    expect(other.pieces[0].hex).toBe(chains[1][1]);
    expect(other.hand).toEqual(hand);
    expect(other.played).toEqual([]);
  });

  test("after everyone has answered, the turn of the player who drew the curse goes on", () => {
    const { state, chains } = heroScenes([[plain], [plain, plain]]);
    draw(state, "paralysis", chains[1]);

    while (pendingNow(state)) pick(state, "skip");

    expect(actor(state)).toBe(0);
    expect(legalActions(state).some((action) => action.t === "end")).toBe(true);
  });

  // German and Polish rulebooks say "no mountains"; the English text only points to the Native, who cannot enter a
  // mountain either (H 2.5).
  test("the piece cannot be moved onto a mountain", () => {
    const { state, chains } = heroScenes([[plain], [plain, emptyMountain]]);
    draw(state, "paralysis", chains[1]);

    expect(actor(state)).toBe(1);
    expect(picks(state)).not.toContain(chains[1][1]);
    expectIllegal(state, { t: "pick", option: chains[1][1] });
  });

  test("the piece cannot be moved onto an occupied space", () => {
    const { state, chains } = heroScenes([[plain], [plain, plain]]);
    state.players[2].pieces[0].hex = chains[1][1];
    draw(state, "paralysis", chains[1]);

    expect(actor(state)).toBe(1);
    expect(picks(state)).not.toContain(chains[1][1]);
  });

  test("the piece cannot be moved through a tunnel", () => {
    const { state, from, to } = tunnelGame();
    state.players[1].pieces[0].hex = from;
    draw(state, "paralysis", [from, to]);

    expect(actor(state)).toBe(1);
    expect(picks(state).length).toBeGreaterThan(1);
    expect(picks(state)).not.toContain(to);
    expectIllegal(state, { t: "pick", option: to });
  });

  test("the piece cannot pass a blockade, and the blockade stays", () => {
    const { state, spot, from, to } = heroCrossing(plain, walkable, 1);
    state.players[1].pieces[0].hex = from;
    draw(state, "paralysis", [from, to]);

    expect(actor(state)).toBe(1);
    expect(picks(state)).not.toContain(to);
    expectIllegal(state, { t: "pick", option: to });
    while (pendingNow(state)) pick(state, picks(state)[0]);

    expect(state.blockades[spot]?.owner).toBeNull();
    expect(state.players.flatMap((player) => player.blockades)).toEqual([]);
  });

  test("the piece collects no cave token when it is moved next to a cave", () => {
    const { state, chains } = heroScenes([[plain], [awayFrom(plain, cave), nextTo(plain, cave)]]);
    const caves = state.map.adjacent[chains[1][1]].filter((cell) => state.map.hexes[cell].cave);
    for (const cell of caves) fillCave(state, cell);
    draw(state, "paralysis", chains[1]);

    pick(state, chains[1][1]);

    expect(state.players[1].pieces[0].hex).toBe(chains[1][1]);
    expect(state.players[1].tokens).toEqual([]);
    for (const cell of caves) expect(state.caves[cell].length).toBe(4);
  });

  // R 8.2: only a cave already explored asks the piece to move away first. This cave was not explored.
  test("the piece explores that cave when it then stops beside it in its own turn", () => {
    const beside: CellTest = (hex, cell, map, chain) =>
      single(hex, cell, map, chain) &&
      map.adjacent[cell].some(
        (next) => map.hexes[next].cave === true && map.adjacent[chain[1]].includes(next),
      );
    const { state, chains } = heroScenes([
      [plain],
      [awayFrom(plain, cave), nextTo(plain, cave), beside],
    ]);
    for (const cell of state.map.caves) fillCave(state, cell);
    draw(state, "paralysis", chains[1]);
    pick(state, chains[1][1]);
    while (pendingNow(state)) pick(state, "skip");
    endTurn(state);
    const player = state.players[1];
    player.hand = [cardFor(state.map.hexes[chains[1][2]])];

    moveTo(state, player.hand[0], chains[1][2]);

    expect(player.tokens.length).toBeGreaterThan(0);
  });

  test("a piece moved onto a demon space this way draws no curse", () => {
    const { state, chains } = heroScenes([[plain], [plain, demon]]);
    draw(state, "paralysis", chains[1]);

    pick(state, chains[1][1]);
    while (pendingNow(state)) pick(state, "skip");

    expect(state.players[1].pieces[0].hex).toBe(chains[1][1]);
    expect(state.players[1].curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(19);
    expect(heroesOf(state).lifted).toEqual(["paralysis"]);
  });

  // Polish rulebook (H 2.5): with two players a player may move both of their pieces.
  test("with two players the other player may move both pieces, and the cursed player moves none", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]), { players: 2 });
    const before = state.players[1].pieces.map((piece) => piece.hex);
    draw(state, "paralysis", before as string[]);
    const asked: [number, number][] = [];
    while (pendingNow(state)) {
      const pending = pendingNow(state);
      if (pending?.kind === "shift") asked.push([pending.owner, pending.piece]);
      pick(state, picks(state)[0]);
    }

    expect(asked.sort()).toEqual([
      [1, 0],
      [1, 1],
    ]);
    expect(state.players[1].pieces[0].hex).not.toBe(before[0]);
    expect(state.players[1].pieces[1].hex).not.toBe(before[1]);
  });

  // The tavern rule starts "During your turn" (H 2.3), and a Paralysis move happens in another player's turn.
  test("a piece moved onto a tavern space by Paralysis hires no hero", () => {
    const { state, chains } = heroScenes([[plain], [plain, tavern]]);
    draw(state, "paralysis", chains[1]);

    pick(state, chains[1][1]);
    while (pendingNow(state)?.kind === "shift") pick(state, "skip");

    expect(state.players[1].pieces[0].hex).toBe(chains[1][1]);
    expect(pendingNow(state)).toBeUndefined();
    expect(state.players[1].hired).toBe(false);
    expect(heroesOf(state).heroPile.length).toBe(10);
  });
});

describe("Voodoo (H 2.5)", () => {
  test("the player to the left moves the cursed player's piece two times, then the turn goes on", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    const player = state.players[0];
    stackCurses(state, ["voodoo"]);

    enter(state, cells[1]);

    expect(actor(state)).toBe(1);
    const first = picks(state).filter((option) => option !== "skip")[0];
    pick(state, first);

    expect(player.pieces[0].hex).toBe(first);
    expect(actor(state)).toBe(1);
    const second = picks(state).filter((option) => option !== "skip")[0];
    pick(state, second);

    expect(player.pieces[0].hex).toBe(second);
    expect(state.map.adjacent[cells[1]]).toContain(first);
    expect(state.map.adjacent[first]).toContain(second);
    expect(pendingNow(state)).toBeUndefined();
    expect(actor(state)).toBe(0);
    expect(state.current).toBe(0);
  });

  test("for the last player in turn order the player to the left is the first player", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    state.players[0].pieces[0].hex = state.map.starts[0];
    state.players[2].pieces[0].hex = cells[0];
    passTo(state, 2);
    stackCurses(state, ["voodoo"]);

    enter(state, cells[1]);

    expect(actor(state)).toBe(0);
    pick(state, picks(state)[0]);

    expect(state.players[2].pieces[0].hex).not.toBe(cells[1]);
    expect(state.current).toBe(2);
  });

  // Polish rulebook (H 2.5): with two players the piece moved is the one the cursed player just moved.
  test("with two pieces, the piece that was just moved is the one that gets moved", () => {
    const { state, cells } = heroScene([plain, demons(1)], { players: 2 });
    const player = state.players[0];
    const resting = state.map.starts[0];
    player.pieces[0].hex = resting;
    player.pieces[1].hex = cells[0];
    stackCurses(state, ["voodoo"]);

    enter(state, cells[1], 1);

    expect(actor(state)).toBe(1);
    while (pendingNow(state)) pick(state, picks(state).filter((option) => option !== "skip")[0]);

    expect(player.pieces[0].hex).toBe(resting);
    expect(player.pieces[1].hex).not.toBe(cells[1]);
  });

  test("the piece cannot be moved onto a mountain", () => {
    const { state, cells } = heroScene([plain, nextTo(demons(1), emptyMountain)]);
    const mountains = state.map.adjacent[cells[1]].filter(
      (cell) => state.map.hexes[cell].terrain === "mountain",
    );
    stackCurses(state, ["voodoo"]);

    enter(state, cells[1]);

    expect(mountains.length).toBeGreaterThan(0);
    for (const cell of mountains) {
      expect(picks(state)).not.toContain(cell);
      expectIllegal(state, { t: "pick", option: cell });
    }
  });

  test("the piece cannot be moved onto an occupied space", () => {
    const { state, cells } = heroScene([plain, demons(1), walkable]);
    state.players[2].pieces[0].hex = cells[2];
    stackCurses(state, ["voodoo"]);

    enter(state, cells[1]);

    expect(picks(state)).not.toContain(cells[2]);
    expect(picks(state)).not.toContain(cells[1]);
  });

  test("the piece cannot be moved through a tunnel", () => {
    const { state, cells } = heroScene([plain, nextTo(demons(1, tunnel), walkable)]);
    const far = state.map.tunnels[cells[1]].filter(
      (cell) => !state.map.adjacent[cells[1]].includes(cell),
    );
    stackCurses(state, ["voodoo"]);

    enter(state, cells[1]);

    expect(far.length).toBeGreaterThan(0);
    for (const cell of far) {
      expect(picks(state)).not.toContain(cell);
      expectIllegal(state, { t: "pick", option: cell });
    }
  });

  test("the piece cannot pass a blockade, and the blockade stays", () => {
    const { state, cells } = heroScene([plain, demonAtBlockade]);
    const behind = state.map.adjacent[cells[1]].filter(
      (cell) => state.map.edgeSpot[`${cells[1]}|${cell}`] !== undefined,
    );
    stackCurses(state, ["voodoo"]);

    enter(state, cells[1]);

    expect(behind.length).toBeGreaterThan(0);
    for (const cell of behind) {
      expect(picks(state)).not.toContain(cell);
      expectIllegal(state, { t: "pick", option: cell });
    }
    expect(state.blockades.every((blockade) => blockade?.owner === null)).toBe(true);
  });

  test("the piece collects no cave token when it is moved next to a cave", () => {
    const { state, cells } = heroScene([
      awayFrom(plain, cave),
      awayFrom(demons(1), cave),
      nextTo(walkable, cave),
    ]);
    const player = state.players[0];
    for (const cell of state.map.caves) fillCave(state, cell);
    stackCurses(state, ["voodoo"]);

    enter(state, cells[1]);
    pick(state, cells[2]);

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(player.tokens).toEqual([]);

    const onward = picks(state).filter((option) => option !== "skip" && option !== cells[1]);
    if (onward.length > 0) pick(state, onward[0]);

    expect(player.tokens).toEqual([]);
    for (const cell of state.map.caves) expect(state.caves[cell].length).toBe(4);
  });

  test("a piece moved onto a demon space by Voodoo draws no curse", () => {
    const { state, cells } = heroScene([plain, demons(1), demon]);
    stackCurses(state, ["voodoo"]);

    enter(state, cells[1]);
    pick(state, cells[2]);

    expect(state.players[0].pieces[0].hex).toBe(cells[2]);
    expect(state.players[0].curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(19);
  });
});

describe("Misfortune (H 2.5)", () => {
  test("the player cannot play any card: not to move, not for its text, not in the market", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["explorer", "native", "cartographer", "traveler"];
    afflict(state, 0, "misfortune");
    const used = legalActions(state).filter((action) =>
      ["move", "native", "play", "cards", "buy"].includes(action.t),
    );

    expect(used).toEqual([]);
    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
    expectIllegal(state, { t: "native", id: "native", piece: 0, to: cells[1] });
    expectIllegal(state, { t: "play", id: "cartographer" });
    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] }),
    ).toThrow();
    expect(() =>
      applyAction(state, {
        t: "buy",
        target: "scout",
        pay: [
          { id: "explorer", half: true },
          { id: "native", half: true },
        ],
      }),
    ).toThrow();
    expect(player.hand.length).toBe(4);
  });

  test("the player cannot play cards to enter a rubble space", () => {
    const { state, cells } = heroScene([open, land("rubble", 1)], { base: true });
    state.players[0].hand = ["explorer", "traveler"];
    afflict(state, 0, "misfortune");

    expectIllegal(state, { t: "cards", piece: 0, to: cells[1], cards: ["explorer"] });
  });

  test("discarding 2 cards lifts the curse; the cards go to the discard pile unused", () => {
    const { state } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["cartographer", "compass", "explorer"];
    player.draw = ["pioneer", "pioneer", "pioneer"];
    player.discard = [];
    afflict(state, 0, "misfortune");

    applyAction(state, { t: "lift", curse: "misfortune", cards: ["cartographer", "compass"] });

    expect(player.curses).toEqual([]);
    expect(heroesOf(state).lifted).toEqual(["misfortune"]);
    expect(player.hand).toEqual(["explorer"]);
    expect(player.draw.length).toBe(3);
    expect(state.removed).toEqual([]);

    applyAction(state, { t: "end", discard: [] });

    expect(player.discard.slice().sort()).toEqual(["cartographer", "compass"]);
  });

  test("demon cards count as cards: two of them lift the curse", () => {
    const { state } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["explorer"];
    handDemons(state, 0, 2);
    afflict(state, 0, "misfortune");

    applyAction(state, { t: "lift", curse: "misfortune", cards: ["demon", "demon"] });

    expect(player.curses).toEqual([]);
    expect(player.hand).toEqual(["explorer"]);
    expect(player.played).toEqual(["demon", "demon"]);
    expect(heroesOf(state).demons).toBe(13);
  });

  test("after lifting the curse the remaining cards can be played in the same turn", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["traveler", "sailor", "explorer"];
    afflict(state, 0, "misfortune");

    applyAction(state, { t: "lift", curse: "misfortune", cards: ["sailor", "traveler"] });
    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("the curse is lifted with exactly 2 cards", () => {
    const { state } = heroScene([plain, ground("jungle", 1)]);
    state.players[0].hand = ["traveler", "sailor", "explorer"];
    afflict(state, 0, "misfortune");

    expectIllegal(state, { t: "lift", curse: "misfortune", cards: ["traveler"] });
    expectIllegal(state, {
      t: "lift",
      curse: "misfortune",
      cards: ["traveler", "sailor", "explorer"],
    });
    expect(state.players[0].curses).toEqual(["misfortune"]);
  });

  test("with a single card in hand the curse cannot be lifted and the card cannot be used; it may be kept", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["explorer"];
    afflict(state, 0, "misfortune");

    expect(legalActions(state).filter((action) => action.t === "lift")).toEqual([]);
    expectIllegal(state, { t: "lift", curse: "misfortune", cards: ["explorer"] });
    expectIllegal(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });

    applyAction(state, { t: "end", discard: [] });

    expect(player.hand).toContain("explorer");
    expect(player.curses).toEqual(["misfortune"]);
  });

  test("with a single card in hand the card may also be discarded at the end of the turn", () => {
    const { state } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["explorer"];
    player.draw = ["pioneer", "pioneer", "pioneer", "pioneer"];
    player.discard = [];
    afflict(state, 0, "misfortune");

    applyAction(state, { t: "end", discard: ["explorer"] });

    expect(player.discard).toEqual(["explorer"]);
    expect(player.curses).toEqual(["misfortune"]);
  });

  test("cave tokens can still be played, and demon spaces still entered", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1), demon]);
    const player = state.players[0];
    player.hand = ["explorer"];
    takeToken(state, 0, "t_machete1");
    afflict(state, 0, "misfortune");
    stackCurses(state, ["misery"]);

    applyAction(state, { t: "move", id: "t_machete1", sym: "machete", piece: 0, to: cells[1] });
    if (state.turn.active) applyAction(state, { t: "stop" });
    enter(state, cells[2]);

    expect(player.pieces[0].hex).toBe(cells[2]);
  });
});

describe("Cave fever (H 2.5)", () => {
  test("the player cannot play cave tokens, but cards work as usual", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["explorer"];
    takeToken(state, 0, "t_machete1");
    takeToken(state, 0, "t_draw");
    afflict(state, 0, "cave_fever");

    expectIllegal(state, { t: "move", id: "t_machete1", sym: "machete", piece: 0, to: cells[1] });
    expectIllegal(state, { t: "play", id: "t_draw" });
    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.tokens).toEqual(["t_machete1", "t_draw"]);
  });

  test("putting a cave token back into the box, unused, lifts the curse", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = [];
    player.draw = ["pioneer"];
    takeToken(state, 0, "t_machete1");
    takeToken(state, 0, "t_draw");
    afflict(state, 0, "cave_fever");

    applyAction(state, { t: "lift", curse: "cave_fever", cards: ["t_draw"] });

    expect(player.curses).toEqual([]);
    expect(heroesOf(state).lifted).toEqual(["cave_fever"]);
    expect(player.tokens).toEqual(["t_machete1"]);
    expect(state.usedTokens).toEqual(["t_draw"]);
    expect(player.hand).toEqual([]);

    applyAction(state, { t: "move", id: "t_machete1", sym: "machete", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("without a cave token the curse cannot be lifted, and cards do not lift it", () => {
    const { state } = heroScene([plain, ground("jungle", 1)]);
    state.players[0].hand = ["explorer", "traveler"];
    afflict(state, 0, "cave_fever");

    expect(legalActions(state).filter((action) => action.t === "lift")).toEqual([]);
    expectIllegal(state, { t: "lift", curse: "cave_fever", cards: ["explorer"] });
  });

  test("the player still collects cave tokens while the curse is active", () => {
    const beside = nextTo(ground("jungle", 1), cave);
    const { state, cells } = heroScene([awayFrom(plain, cave), beside]);
    const player = state.players[0];
    for (const cell of state.map.caves) fillCave(state, cell);
    player.hand = ["explorer"];
    afflict(state, 0, "cave_fever");

    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
    if (state.turn.active) applyAction(state, { t: "stop" });

    expect(player.tokens.length).toBeGreaterThan(0);
    expect(player.curses).toEqual(["cave_fever"]);
  });
});

describe("Misery (H 2.5)", () => {
  test("the player cannot play purple cards, other cards work as usual", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["native", "cartographer", "shaman", "explorer"];
    afflict(state, 0, "misery");

    expectIllegal(state, { t: "native", id: "native", piece: 0, to: cells[1] });
    expectIllegal(state, { t: "native", id: "shaman", piece: 0, to: cells[1] });
    expectIllegal(state, { t: "play", id: "cartographer" });
    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("a purple hero cannot be played either", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    state.players[0].hand = [];
    hire(state, 0, "isabella");
    afflict(state, 0, "misery");

    expectIllegal(state, { t: "native", id: "isabella", piece: 0, to: cells[1] });
  });

  test("discarding a purple card without using it lifts the curse", () => {
    const { state } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["cartographer", "explorer"];
    player.draw = ["pioneer", "pioneer", "pioneer"];
    player.discard = [];
    afflict(state, 0, "misery");

    applyAction(state, { t: "lift", curse: "misery", cards: ["cartographer"] });

    expect(player.curses).toEqual([]);
    expect(heroesOf(state).lifted).toEqual(["misery"]);
    expect(player.hand).toEqual(["explorer"]);
    expect(player.draw.length).toBe(3);

    applyAction(state, { t: "end", discard: [] });

    expect(player.discard).toEqual(["cartographer"]);
  });

  test("a purple single-use card given up for the curse is discarded, not removed from the game", () => {
    const { state } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["compass"];
    player.draw = ["pioneer", "pioneer", "pioneer", "pioneer"];
    player.discard = [];
    afflict(state, 0, "misery");

    applyAction(state, { t: "lift", curse: "misery", cards: ["compass"] });
    applyAction(state, { t: "end", discard: [] });

    expect(state.removed).toEqual([]);
    expect(player.discard).toEqual(["compass"]);
  });

  test("a card that is not purple does not lift the curse", () => {
    const { state } = heroScene([plain, ground("jungle", 1)]);
    state.players[0].hand = ["explorer", "prop_plane"];
    afflict(state, 0, "misery");

    expect(legalActions(state).filter((action) => action.t === "lift")).toEqual([]);
    expectIllegal(state, { t: "lift", curse: "misery", cards: ["explorer"] });
    expectIllegal(state, { t: "lift", curse: "misery", cards: ["prop_plane"] });
  });

  test("after lifting the curse another purple card can be played in the same turn", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["cartographer", "native"];
    afflict(state, 0, "misery");

    applyAction(state, { t: "lift", curse: "misery", cards: ["cartographer"] });
    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });
});

describe("Lethargy (H 2.5)", () => {
  test.each(LETHARGY)(
    "%s: the %s symbol cannot be used on a card, a multi-symbol card or a cave token",
    (curse, sym, card, token) => {
      const { state, cells } = heroScene([plain, ground(TERRAIN_OF[sym], 1)]);
      const player = state.players[0];
      player.hand = [card, "jack", "prop_plane"];
      takeToken(state, 0, token);
      afflict(state, 0, curse);

      for (const id of [card, "jack", "prop_plane", token])
        expectIllegal(state, { t: "move", id: id, sym: sym, piece: 0, to: cells[1] });
      expect(
        legalActions(state).filter((action) => "to" in action && action.to === cells[1]),
      ).toEqual([]);
    },
  );

  test.each(LETHARGY)("%s: the other symbols still work", (curse, sym, _card, _token, other) => {
    const otherSym = sym === "machete" ? "paddle" : sym === "paddle" ? "coin" : "machete";
    const { state, cells } = heroScene([plain, ground(TERRAIN_OF[otherSym], 1)]);
    const player = state.players[0];
    player.hand = [other];
    afflict(state, 0, curse);

    applyAction(state, { t: "move", id: other, sym: otherSym, piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });

  test("Lethargy (coin): coin cards and coin tokens buy nothing", () => {
    const state = heroGame(heroMap(HERO_SEEDS[0]));
    state.players[0].hand = ["photographer", "millionaire"];
    takeToken(state, 0, "t_coin2");
    afflict(state, 0, "lethargy_coin");

    for (const id of ["photographer", "millionaire", "t_coin2"]) {
      expect(() =>
        applyAction(state, { t: "buy", target: "scout", pay: [{ id: id, half: false }] }),
      ).toThrow();
    }
    expect(state.players[0].discard).toEqual([]);
  });

  test.each(LIFTS)("%s with %p: lifted %p", (curse, cards, lifted) => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    const tokens = cards.filter((id) => id.startsWith("t_"));
    player.hand = cards.filter((id) => !id.startsWith("t_"));
    player.discard = [];
    for (const token of tokens) takeToken(state, 0, token);
    afflict(state, 0, curse);
    const action = { t: "lift", curse: curse, cards: cards } as const;

    if (!lifted) {
      expectIllegal(state, action);
      expect(player.curses).toEqual([curse]);

      return;
    }
    applyAction(state, action);

    expect(player.curses).toEqual([]);
    expect(heroesOf(state).lifted).toEqual([curse]);
    expect(player.hand).toEqual([]);
    expect(player.tokens).toEqual([]);
    expect(state.usedTokens.slice().sort()).toEqual(tokens.slice().sort());
    expect(state.removed).toEqual([]);
    expect(player.pieces[0].hex).toBe(cells[0]);

    applyAction(state, { t: "end", discard: [] });

    for (const id of cards.filter((card) => !card.startsWith("t_")))
      expect([...player.hand, ...player.discard, ...player.draw]).toContain(id);
  });

  test("if the player overpays, the rest is lost: a Trailblazer lifts the 2-machete curse and its third machete moves nothing", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["trailblazer"];
    afflict(state, 0, "lethargy_machete");

    applyAction(state, { t: "lift", curse: "lethargy_machete", cards: ["trailblazer"] });

    expect(state.turn.active).toBeNull();
    expectIllegal(state, { t: "step", to: cells[1] });
    expect(
      legalActions(state).filter((action) => "to" in action && action.to === cells[1]),
    ).toEqual([]);
    expect(player.pieces[0].hex).toBe(cells[0]);
  });

  test("after lifting the curse the symbol can be used again in the same turn", () => {
    const { state, cells } = heroScene([plain, ground("jungle", 1)]);
    const player = state.players[0];
    player.hand = ["explorer", "explorer", "explorer"];
    afflict(state, 0, "lethargy_machete");

    applyAction(state, { t: "lift", curse: "lethargy_machete", cards: ["explorer", "explorer"] });
    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
  });
});

// Puts player 0's piece next to a demon space, away from the cells in `avoid`, and lets it draw `curse` there.
function draw(state: State, curse: string, avoid: string[]): void {
  const clear: CellTest = (_hex, cell, map) =>
    !avoid.includes(cell) && !map.adjacent[cell].some((next) => avoid.includes(next));
  const cells = findChain(state.map, [
    (hex, cell, map, chain) => plain(hex, cell, map, chain) && clear(hex, cell, map, chain),
    (hex, cell, map, chain) => demons(1)(hex, cell, map, chain) && clear(hex, cell, map, chain),
  ]);
  if (!cells) throw new Error("the map has no free demon space for this test");
  state.players[0].pieces[0].hex = cells[0];
  stackCurses(state, [curse]);
  enter(state, cells[1]);
}

// A game on a Heroes map with two tunnel spaces of one tile that do not touch.
function tunnelGame(): { state: State; from: string; to: string } {
  for (const seed of HERO_SEEDS) {
    const map = heroMap(seed);
    const pair = tunnelPair(map);
    if (pair) return { state: heroGame(map), from: pair[0], to: pair[1] };
  }
  throw new Error("no Heroes map has a tunnel");
}
