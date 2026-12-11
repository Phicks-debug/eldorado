// Heroes & Hexes setup tests: components and the state before the first turn.
// Source: research/heroes-hexes.md sections 1, 2 and 3.1, cited as "H n".
import { describe, expect, test } from "bun:test";
import { BOARD_START, CARDS, CURSES, STARTING_DECK, TOKENS } from "../src/engine/cards.ts";
import type { Sym } from "../src/engine/cards.ts";
import { DEFAULT_RULINGS, createGame } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { PIECES, buildMap } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { newGame } from "./helpers.ts";
import {
  FAMILIARS,
  HEROES,
  HERO_SEEDS,
  NEW_MARKET_CARDS,
  curseTotal,
  demonTotal,
  heroGame,
  heroMap,
  heroesOf,
  tokenTotal,
} from "./heroes-helpers.ts";

const ALL: Sym[] = ["coin", "machete", "paddle"];

// Card id, symbols, power, price, copies (H 2.1 to 2.4). Prices of the market cards are read from card photos.
const CARD_TABLE: [string, Sym[], number, number, number][] = [
  ["cave_explorer", [], 0, 3, 3],
  ["geologist", [], 0, 3, 3],
  ["shaman", [], 0, 4, 3],
  ["canoer", ["machete", "paddle"], 3, 4, 3],
  ["polly", ["coin"], 1, 0, 1],
  ["leeroy", ["machete"], 2, 0, 1],
  ["luna", ["machete", "paddle"], 1, 0, 1],
  ["frank", ALL, 1, 0, 1],
  ["amelia", ALL, 3, 0, 1],
  ["christopher", ["machete", "paddle"], 4, 0, 1],
  ["scrooge", ["coin"], 6, 0, 1],
  ["mary", ["machete"], 6, 0, 1],
  ["magellan", [], 0, 0, 1],
  ["henry", [], 0, 0, 1],
  ["nathan", [], 0, 0, 1],
  ["gertrude", [], 0, 0, 1],
  ["isabella", [], 0, 0, 1],
  ["lara", [], 0, 0, 1],
  ["demon", [], 0, 0, 15],
];

// Familiar id and the power it has when it is removed from the game after use (H 2.2).
const BOOST_TABLE: [string, number][] = [
  ["polly", 3],
  ["leeroy", 4],
  ["luna", 3],
  ["frank", 2],
];

// The purple cards of the expansion (H 2.1, H 2.3). The Misery curse stops them.
const PURPLE = [
  "cave_explorer",
  "geologist",
  "shaman",
  "magellan",
  "henry",
  "nathan",
  "gertrude",
  "isabella",
  "lara",
];

// Curse id, count, red border, Lethargy symbol and amount (H 1, H 2.5).
const CURSE_TABLE: [string, number, boolean, Sym | undefined, number | undefined][] = [
  ["torment", 6, true, undefined, undefined],
  ["paralysis", 3, true, undefined, undefined],
  ["voodoo", 3, true, undefined, undefined],
  ["misfortune", 2, false, undefined, undefined],
  ["cave_fever", 2, false, undefined, undefined],
  ["misery", 1, false, undefined, undefined],
  ["lethargy_machete", 1, false, "machete", 2],
  ["lethargy_paddle", 1, false, "paddle", 1],
  ["lethargy_coin", 1, false, "coin", 2],
];

// New cave token id and count. The split per type is from the Polish rulebook only (H 1, H 2.6).
const TOKEN_TABLE: [string, number][] = [
  ["t_banisher", 4],
  ["t_protection", 6],
  ["t_geologist", 4],
  ["t_market", 4],
];

// Tunnel spaces per tile side (H 3.4).
const TUNNELS: [string, number][] = [
  ["S", 3],
  ["T", 0],
  ["U", 3],
  ["V", 0],
  ["W", 2],
  ["X", 3],
];

describe("components (H 1, H 2)", () => {
  test("the 19 card types have the symbols, power, price and copies of the research file (H 2.1 to 2.4)", () => {
    const got = Object.values(CARDS)
      .filter((card) => card.set === "heroes")
      .map((card) => [card.id, card.symbols.slice().sort(), card.power, card.cost, card.copies]);
    const want = CARD_TABLE.map(([id, symbols, power, cost, copies]) => [
      id,
      symbols.slice().sort(),
      power,
      cost,
      copies,
    ]);

    expect(got.sort()).toEqual(want.sort());
  });

  test("the expansion adds 12 market cards, 4 familiars, 10 heroes and 15 demon cards (H 1)", () => {
    const count = (kind: string): number =>
      Object.values(CARDS)
        .filter((card) => card.set === "heroes" && card.kind === kind)
        .reduce((sum, card) => sum + card.copies, 0);

    expect(count("market")).toBe(12);
    expect(count("familiar")).toBe(4);
    expect(count("hero")).toBe(10);
    expect(count("demon")).toBe(15);
  });

  test.each(BOOST_TABLE)("%s has power %i when it is removed after use (H 2.2)", (id, boost) => {
    expect(CARDS[id].boost).toBe(boost);
  });

  test("only Gertrude Everdeen is removed from the game after use (H 2.3); no new market card is single use (H 2.1)", () => {
    const items = Object.values(CARDS)
      .filter((card) => card.set === "heroes" && card.item)
      .map((card) => card.id);

    expect(items).toEqual(["gertrude"]);
  });

  test("the action cards and the six heroes with a text are purple (H 2.1, H 2.3)", () => {
    const purple = Object.values(CARDS)
      .filter((card) => card.set === "heroes" && card.color === "purple")
      .map((card) => card.id);

    expect(purple.sort()).toEqual(PURPLE.slice().sort());
  });

  test("the 20 curses have the counts, borders and Lethargy amounts of the research file (H 1, H 2.5)", () => {
    const got = Object.values(CURSES).map((curse) => [
      curse.id,
      curse.copies,
      curse.red,
      curse.symbol,
      curse.amount,
    ]);

    expect(got.sort()).toEqual(CURSE_TABLE.slice().sort());
    expect(Object.values(CURSES).reduce((sum, curse) => sum + curse.copies, 0)).toBe(20);
  });

  // The split per type is printed in the Polish rulebook only; for the 2018 edition only the total of 18 is verified.
  test("the 18 new cave tokens are 4 Demon Banisher, 6 Curse Protection, 4 Geologist's Step and 4 Market Access (H 1, H 2.6)", () => {
    const got = Object.values(TOKENS)
      .filter((token) => token.set === "heroes")
      .map((token) => [token.id, token.copies]);

    expect(got.sort()).toEqual(TOKEN_TABLE.slice().sort());
    expect(got.reduce((sum, entry) => sum + (entry[1] as number), 0)).toBe(18);
  });

  test.each(TUNNELS)("tile side %s has %i tunnel spaces (H 3.4)", (id, count) => {
    expect(PIECES[id].hexes.filter((hex) => hex.tunnel).length).toBe(count);
  });

  test("every demon and tunnel space shows 1 or 2 demon symbols (H 3.4)", () => {
    for (const id of ["S", "T", "U", "V", "W", "X"]) {
      for (const hex of PIECES[id].hexes) {
        if (hex.t === "demon") expect([1, 2]).toContain(hex.demons ?? 0);
        if (hex.tunnel) expect(hex.t).toBe("demon");
      }
    }
  });

  test("the tavern has three village spaces of 1 coin on one side and three rubble spaces of 1 card on the other (H 3.3)", () => {
    expect(PIECES.tavern_village.hexes.map((hex) => [hex.t, hex.c])).toEqual([
      ["village", 1],
      ["village", 1],
      ["village", 1],
    ]);
    expect(PIECES.tavern_rubble.hexes.map((hex) => [hex.t, hex.c])).toEqual([
      ["rubble", 1],
      ["rubble", 1],
      ["rubble", 1],
    ]);
  });
});

describe.each([2, 3, 4])("setup for %i players (H 3.1)", (players) => {
  const state = heroGame(heroMap(1), { players: players, keepCaves: true });
  const heroes = heroesOf(state);

  test("each player gets one familiar as the 9th card of the starting deck, and no two players the same one", () => {
    const dealt: string[] = [];
    for (const player of state.players) {
      const deck = [...player.draw, ...player.hand];
      const familiars = deck.filter((id) => FAMILIARS.includes(id));
      const rest = deck.filter((id) => !FAMILIARS.includes(id));

      expect(deck.length).toBe(9);
      expect(familiars.length).toBe(1);
      expect(rest.sort()).toEqual(STARTING_DECK.slice().sort());
      expect(player.hand.length).toBe(4);
      dealt.push(...familiars);
    }

    expect(new Set(dealt).size).toBe(players);
  });

  test("16 piles lie next to the market board, the four new ones among them with 3 cards each", () => {
    const reserve = Object.keys(state.market.piles).filter(
      (id) => !state.market.board.includes(id),
    );

    expect(state.market.board).toEqual(BOARD_START);
    expect(reserve.length).toBe(16);
    for (const id of NEW_MARKET_CARDS) {
      expect(reserve).toContain(id);
      expect(state.market.piles[id]).toBe(3);
    }
  });

  test("the hero pile holds the 10 heroes and nobody has hired one", () => {
    expect(heroes.heroPile.slice().sort()).toEqual(HEROES.slice().sort());
    expect(state.players.every((player) => !player.hired)).toBe(true);
  });

  test("the demon pile holds all 15 demon cards", () => {
    expect(heroes.demons).toBe(15);
    expect(demonTotal(state)).toBe(15);
  });

  test("the curse pile holds the 20 curses and no curse lies in front of a player or in the box", () => {
    const counts: Record<string, number> = {};
    for (const id of heroes.curses) counts[id] = (counts[id] ?? 0) + 1;

    expect(counts).toEqual(Object.fromEntries(CURSE_TABLE.map(([id, count]) => [id, count])));
    expect(heroes.lifted).toEqual([]);
    expect(state.players.every((player) => player.curses.length === 0)).toBe(true);
    expect(curseTotal(state)).toBe(20);
  });

  test("the 54 cave tokens are mixed: 4 on each cave, the surplus in the supply (the caves variant is always used)", () => {
    const caves = state.map.caves;
    const all = [...heroes.supply, ...caves.flatMap((cave) => state.caves[cave])];
    const counts: Record<string, number> = {};
    for (const id of all) counts[id] = (counts[id] ?? 0) + 1;

    expect(state.config.caves).toBe(false);
    expect(caves.length).toBeGreaterThan(0);
    for (const cave of caves) expect(state.caves[cave].length).toBe(4);
    expect(heroes.supply.length).toBe(54 - 4 * caves.length);
    expect(tokenTotal(state)).toBe(54);
    expect(counts).toEqual(
      Object.fromEntries(
        Object.values(TOKENS)
          .filter((token) => token.set === "base" || token.set === "heroes")
          .map((token) => [token.id, token.copies]),
      ),
    );
    expect(state.players.every((player) => player.tokens.length === 0)).toBe(true);
    expect(state.usedTokens).toEqual([]);
  });

  test("every connection between two terrain tiles has one face-up blockade, each number at most once", () => {
    const numbers = state.blockades.map((blockade) => blockade?.number);

    expect(state.blockades.length).toBe(state.map.spots.length);
    expect(state.blockades.every((blockade) => blockade !== null && blockade.owner === null)).toBe(
      true,
    );
    expect(new Set(numbers).size).toBe(numbers.length);
    for (const number of numbers) expect([1, 2, 3, 4, 5, 6, 7, 8]).toContain(number as number);
  });
});

describe("setup details (H 3.1)", () => {
  test("the curses and the heroes are shuffled: two seeds give two different orders", () => {
    const first = heroesOf(heroGame(heroMap(1), { seed: 1 }));
    const second = heroesOf(heroGame(heroMap(1), { seed: 2 }));

    expect(first.curses).not.toEqual(second.curses);
    expect(first.heroPile).not.toEqual(second.heroPile);
  });

  test("the familiars are dealt at random: over 40 seeds the first player gets each of the four", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const player = heroGame(heroMap(1), { seed: seed }).players[0];
      for (const id of [...player.draw, ...player.hand]) if (FAMILIARS.includes(id)) seen.add(id);
    }

    expect([...seen].sort()).toEqual(FAMILIARS.slice().sort());
  });

  // H 3.1 does not say whether blockades 7 and 8 are mixed with the six base blockades (NOT VERIFIED item 11). The
  // engine mixes all eight. This test only checks that the two new blockades can come into play at all.
  test("blockades 7 and 8 come into play, as demon blockades (H 2.7)", () => {
    const seen = new Map<number, string>();
    for (let seed = 1; seed <= 60; seed++) {
      for (const blockade of heroGame(heroMap(1), { seed: seed }).blockades) {
        if (blockade) seen.set(blockade.number, blockade.terrain);
      }
    }

    expect(seen.get(7)).toBe("demon");
    expect(seen.get(8)).toBe("demon");
    for (const number of [1, 2, 3, 4, 5, 6]) expect(seen.has(number)).toBe(true);
  });

  test("blockade 7 shows one demon symbol (H 2.7)", () => {
    for (let seed = 1; seed <= 60; seed++) {
      for (const blockade of heroGame(heroMap(1), { seed: seed }).blockades) {
        if (blockade?.number === 7) expect(blockade.cost).toBe(1);
      }
    }
  });

  test("the expansion can be switched on for an official base game map", () => {
    const state = createGame(buildMap(officialMap("first-game")), {
      players: [
        { name: "Ann", bot: null },
        { name: "Ben", bot: null },
      ],
      caves: false,
      seed: 3,
      rulings: DEFAULT_RULINGS,
      log: false,
      heroes: true,
    });
    const heroes = heroesOf(state);

    expect(heroes.heroPile.length).toBe(10);
    expect(heroes.demons).toBe(15);
    expect(heroes.curses.length).toBe(20);
    expect(tokenTotal(state)).toBe(54);
    expect(Object.keys(state.market.piles).length).toBe(22);
  });

  test("a map with Heroes & Hexes tiles is always played with the expansion", () => {
    const state = createGame(heroMap(2), {
      players: [
        { name: "Ann", bot: null },
        { name: "Ben", bot: null },
      ],
      caves: false,
      seed: 3,
      rulings: DEFAULT_RULINGS,
      log: false,
    });

    expect(state.heroes).not.toBeNull();
  });

  test("without the expansion nothing of it is in the game", () => {
    const state: State = newGame({ caves: true });
    const cards = state.players.flatMap((player) => [...player.draw, ...player.hand]);

    expect(state.heroes).toBeNull();
    expect(Object.keys(state.market.piles).length).toBe(18);
    expect(cards.filter((id) => CARDS[id].set !== "base")).toEqual([]);
    expect(Object.values(state.caves).flat().length).toBe(4 * state.map.caves.length);
    expect(
      Object.values(state.caves)
        .flat()
        .filter((id) => TOKENS[id].set !== "base"),
    ).toEqual([]);
    expect(state.blockades.every((blockade) => blockade === null || blockade.number <= 6)).toBe(
      true,
    );
  });
});

describe("generated Heroes maps (H 3.1 item 7, H 5)", () => {
  // Tip on the setup sheet: "Use all of the 3 new terrain tiles." Which two sides share a tile is not verified
  // (NOT VERIFIED item 4), so this only counts the sides: three tiles can show three sides at most.
  test.each(HERO_SEEDS)("seed %i uses three of the six new tile sides, none twice", (seed) => {
    const tiles = heroMap(seed)
      .def.placements.map((placement) => placement.tile)
      .filter((tile) => ["S", "T", "U", "V", "W", "X"].includes(tile));

    expect(tiles.length).toBe(3);
    expect(new Set(tiles).size).toBe(3);
  });

  test.each(HERO_SEEDS)("seed %i attaches the tavern to the second terrain tile", (seed) => {
    const map = heroMap(seed);
    const cells = Object.keys(map.hexes).filter((cell) => map.hexes[cell].tavern);
    const touched = new Set<number>();
    for (const cell of cells) {
      for (const other of map.adjacent[cell]) {
        if (!map.hexes[other].tavern) touched.add(map.hexes[other].piece);
      }
    }

    expect(cells.length).toBe(3);
    expect([...touched]).toEqual([1]);
    expect(PIECES[map.def.placements[1].tile].kind).toBe("large");
  });

  test.each(HERO_SEEDS)("seed %i has no blockade between the tavern and its tile", (seed) => {
    const map = heroMap(seed);
    for (const cell of Object.keys(map.hexes).filter((at) => map.hexes[at].tavern)) {
      for (const other of map.adjacent[cell])
        expect(map.edgeSpot[`${cell}|${other}`]).toBeUndefined();
    }
  });
});
