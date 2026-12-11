// Components and setup of the Dragons and Treasures modules.
// Source: research/dragons.md sections 2, 3 and the setup paragraphs of 4.1 and 4.2, cited as "D n".
import { describe, expect, test } from "bun:test";
import { BOARD_START, CARDS, TOKENS, TREASURES } from "../src/engine/cards.ts";
import type { TreasureDef } from "../src/engine/cards.ts";
import { DEFAULT_RULINGS, createGame } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { PIECES, buildMap } from "../src/engine/map.ts";
import type { GameMap } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { endOptions } from "../src/mapgen/generate.ts";
import {
  DRAGON_CARDS,
  DRAGON_COLORS,
  DRAGON_TOKENS,
  PLAIN_MAPS,
  TREASURE_CARDS,
  TREASURE_TOKENS,
  dragonGame,
  startTile,
} from "./dragons-helpers.ts";
import type { DragonOptions } from "./dragons-helpers.ts";

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const MAPS: Record<string, GameMap> = Object.fromEntries(
  PLAIN_MAPS.map((id) => [id, buildMap(officialMap(id))]),
);

// The four new cards as printed (D 3.1): cost, copies and whether the card is single-use.
// NOT VERIFIED in the research: the costs on the English cards were read from blurry photos. The Polish card pictures
// show 2, 3, 5 and 4 clearly.
const CARD_TABLE: [string, string, number, number, boolean][] = [
  ["flare_gun", "dragons", 2, 3, true],
  ["guide", "dragons", 3, 3, false],
  ["dragon_whisperer", "dragons", 5, 3, false],
  ["metal_detector", "treasures", 4, 3, true],
];

// The twelve treasure costs (D 3.3), each written as costLabel writes them.
// NOT VERIFIED in the research: eight of the twelve token faces were not seen as pictures. Their costs come from the
// Polish rule text.
const TREASURE_COSTS = [
  "cards blue+blue",
  "cards purple+purple",
  "cards green+green+green",
  "cards yellow+yellow+yellow",
  "cards blue+green+yellow",
  "any 4 cards",
  "coin 4",
  "coin 5",
  "machete 4",
  "machete 5",
  "paddle 3",
  "paddle 4",
];

// Treasure tokens per terrain tile, listed from the tile nearest El Dorado back to the first tile after the start,
// for 3 tokens per player dealt one per tile and then round again (D 4.2).
const DEAL: [string, number, number[]][] = [
  ["first-game", 2, [2, 2, 1, 1]],
  ["first-game", 3, [3, 2, 2, 2]],
  ["first-game", 4, [3, 3, 3, 3]],
  ["hills-of-gold", 2, [2, 1, 1, 1, 1]],
  ["hills-of-gold", 3, [2, 2, 2, 2, 1]],
  ["hills-of-gold", 4, [3, 3, 2, 2, 2]],
];

describe("new cards (D 2, D 3.1)", () => {
  test.each(CARD_TABLE)(
    "%s (%s module): cost %i, %i copies, single-use %p",
    (id, module, cost, copies, single) => {
      const def = CARDS[id];

      expect(def.set).toBe(module as typeof def.set);
      expect(def.cost).toBe(cost);
      expect(def.copies).toBe(copies);
      expect(def.item).toBe(single);
    },
  );

  test("all four are purple action cards without a power value", () => {
    for (const id of [...DRAGON_CARDS, ...TREASURE_CARDS]) {
      expect(CARDS[id].color).toBe("purple");
      expect(CARDS[id].power).toBe(0);
      expect(CARDS[id].symbols).toEqual([]);
    }
  });

  test("the Dragons module has exactly 3 kinds of card and the Treasures module 1", () => {
    const ids = (module: string): string[] =>
      Object.values(CARDS)
        .filter((def) => def.set === module)
        .map((def) => def.id)
        .sort();

    expect(ids("dragons")).toEqual(DRAGON_CARDS.slice().sort());
    expect(ids("treasures")).toEqual(TREASURE_CARDS);
  });
});

describe("treasure tokens (D 2, D 3.3)", () => {
  test("the 12 tokens are all different and carry the 12 printed costs", () => {
    expect(Object.values(TREASURES).map(costLabel).sort()).toEqual(TREASURE_COSTS.slice().sort());
  });
});

describe("new cave tokens (D 2, D 3.4)", () => {
  test("Dragons: 3 tokens that move a piece around a dragon and 3 that move a dragon", () => {
    expect(tokensOf("dragons")).toEqual(DRAGON_TOKENS);
    expect(TOKENS.t_vicinity.copies).toBe(3);
    expect(TOKENS.t_dragon.copies).toBe(3);
  });

  test("Treasures: 3 tokens that swap two treasures and 3 that count as a card of power 2", () => {
    expect(tokensOf("treasures")).toEqual(TREASURE_TOKENS);
    expect(TOKENS.t_swap.copies).toBe(3);
    expect(TOKENS.t_treasure2.copies).toBe(3);
  });

  test("both modules add their 6 tokens to the 36 base tokens: 48", () => {
    const all = everyToken({ heroes: true });

    expect(all.filter((id) => TOKENS[id].set === "base").length).toBe(36);
    for (const id of [...DRAGON_TOKENS, ...TREASURE_TOKENS])
      expect(all.filter((token) => token === id).length).toBe(3);
    expect(all.length).toBe(48);
  });

  test("the Dragons module alone adds only its own 6 tokens: 42", () => {
    const all = everyToken({ heroes: true, treasures: false });

    expect(all.filter((id) => TREASURE_TOKENS.includes(id))).toEqual([]);
    expect(all.filter((id) => DRAGON_TOKENS.includes(id)).length).toBe(6);
    expect(all.length).toBe(42);
  });

  test("the Treasures module alone adds only its own 6 tokens: 42", () => {
    const all = everyToken({ heroes: true, dragons: false });

    expect(all.filter((id) => DRAGON_TOKENS.includes(id))).toEqual([]);
    expect(all.filter((id) => TREASURE_TOKENS.includes(id)).length).toBe(6);
    expect(all.length).toBe(42);
  });

  test("without the modules none of the new tokens is in the game", () => {
    const all = everyToken({ heroes: true, dragons: false, treasures: false });

    expect(all.length).toBe(36);
    expect(all.every((id) => TOKENS[id].set === "base")).toBe(true);
  });
});

describe("dragon setup (D 4.1)", () => {
  test("the 4 dragons are on the route: one purple, one green, one yellow, one blue", () => {
    for (const state of setups()) {
      expect(state.dragons.map((dragon) => dragon.color).sort()).toEqual(
        DRAGON_COLORS.slice().sort(),
      );
    }
  });

  test("every dragon starts dormant", () => {
    for (const state of setups()) {
      expect(state.dragons.map((dragon) => dragon.awake)).toEqual([false, false, false, false]);
    }
  });

  test("each dragon is on a different terrain tile, never on the starting tile and never on El Dorado", () => {
    for (const state of setups()) {
      const tiles = state.dragons.map((dragon) => state.map.hexes[dragon.hex].piece);

      expect(new Set(tiles).size).toBe(4);
      expect(tiles.every((tile) => tile >= 0 && tile !== startTile(state.map))).toBe(true);
      expect(state.dragons.some((dragon) => state.map.hexes[dragon.hex].finish)).toBe(false);
    }
  });

  test("a map with fewer than four terrain tiles besides the starting tile cannot hold the module", () => {
    const def = officialMap("first-game");
    const placements = def.placements.slice(0, 4);
    const short = buildMap({ ...def, placements: placements, end: endOptions(placements)[0] });
    const players = ["Ann", "Ben"].map((name) => ({ name: name, bot: null }));
    const config = {
      players: players,
      caves: false,
      seed: 1,
      rulings: DEFAULT_RULINGS,
      log: false,
    };

    expect(() => createGame(short, { ...config, dragons: true })).toThrow("needs 4 terrain tiles");
    expect(createGame(short, { ...config, treasures: true }).dragons).toEqual([]);
  });

  test("a map of the starting tile alone has no tile for a treasure token, so Treasures cannot be played (D 4.2)", () => {
    const def = officialMap("first-game");
    const placements = def.placements.slice(0, 1);
    const alone = buildMap({ ...def, placements: placements, end: endOptions(placements)[0] });
    const players = ["Ann", "Ben"].map((name) => ({ name: name, bot: null }));
    const config = {
      players: players,
      caves: false,
      seed: 1,
      rulings: DEFAULT_RULINGS,
      log: false,
    };

    expect(() => createGame(alone, { ...config, treasures: true })).toThrow("needs a terrain tile");
  });

  test("any space is allowed, even mountains: some setups put a dragon on a mountain", () => {
    const spaces = setups().flatMap((state) =>
      state.dragons.map((dragon) => state.map.hexes[dragon.hex].terrain),
    );

    expect(spaces).toContain("mountain");
  });

  test("with the Treasures module no dragon is placed on a treasure token (Polish rulebook)", () => {
    for (const state of setups()) {
      expect(state.dragons.filter((dragon) => state.treasures[dragon.hex] !== undefined)).toEqual(
        [],
      );
    }
  });

  // The rules name terrain tiles for both setups and name strips apart from them (D 4.1 on moving a dragon).
  test("no dragon and no treasure is set up on a terrain strip (D 4.1, D 4.2)", () => {
    const def = officialMap("home-stretch");
    const map = buildMap(def);
    const kindOf = (cell: string): string =>
      PIECES[def.placements[map.hexes[cell].piece].tile].kind;

    expect(def.placements.some((placement) => PIECES[placement.tile].kind === "strip")).toBe(true);
    for (const seed of SEEDS) {
      const state = dragonGame(map, { seed: seed });
      const cells = [...state.dragons.map((dragon) => dragon.hex), ...Object.keys(state.treasures)];

      expect(cells.filter((cell) => kindOf(cell) !== "large")).toEqual([]);
    }
  });

  test("Guide, Dragon Whisperer and Flare Gun are three more piles of 3, and the market board keeps its six cards", () => {
    const state = dragonGame(MAPS["first-game"], { treasures: false });

    for (const id of DRAGON_CARDS) expect(state.market.piles[id]).toBe(3);
    expect(state.market.board).toEqual(BOARD_START);
  });

  test("without the module there are no dragons and no dragon cards", () => {
    const state = dragonGame(MAPS["first-game"], { dragons: false });

    expect(state.dragons).toEqual([]);
    for (const id of DRAGON_CARDS) expect(state.market.piles[id]).toBeUndefined();
  });
});

describe("treasure setup (D 4.2)", () => {
  test.each([2, 3, 4])("%i players: 3 treasure tokens per player lie on the route", (players) => {
    for (const state of setups({ players: players })) {
      expect(Object.keys(state.treasures).length).toBe(3 * players);
    }
  });

  test("the tokens on the route are face up, all different, and come from the 12", () => {
    for (const state of setups({ players: 4 })) {
      const ids = Object.values(state.treasures);

      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every((id) => TREASURES[id] !== undefined)).toBe(true);
    }
  });

  test("no token lies on a mountain, on the starting tile or on El Dorado", () => {
    for (const state of setups({ players: 4 })) {
      for (const cell of Object.keys(state.treasures)) {
        const hex = state.map.hexes[cell];

        expect(hex.terrain).not.toBe("mountain");
        expect(hex.piece).toBeGreaterThanOrEqual(0);
        expect(hex.piece).not.toBe(startTile(state.map));
        expect(hex.finish).toBeUndefined();
      }
    }
  });

  test.each(DEAL)(
    "%s, %i players: one token per tile from the tile nearest El Dorado back to the start, then round again",
    (id, players, counts) => {
      const map = MAPS[id];
      const last = map.def.placements.length - 1;

      expect(map.hexes[`${map.def.end.q},${map.def.end.r}`].piece).toBe(last);
      for (const seed of SEEDS) {
        const state = dragonGame(map, { players: players, seed: seed });
        const perTile = counts.map(
          (_, back) =>
            Object.keys(state.treasures).filter((cell) => map.hexes[cell].piece === last - back)
              .length,
        );

        expect(perTile).toEqual(counts);
      }
    },
  );

  test("the Metal Detector is one more pile of 3 next to the market board", () => {
    const state = dragonGame(MAPS["first-game"], { dragons: false });

    expect(state.market.piles.metal_detector).toBe(3);
    expect(state.market.board).toEqual(BOARD_START);
  });

  test("without the module there are no treasure tokens and no Metal Detector", () => {
    const state = dragonGame(MAPS["first-game"], { treasures: false });

    expect(state.treasures).toEqual({});
    expect(state.market.piles.metal_detector).toBeUndefined();
  });
});

// One treasure cost as text: the colours asked for, a number of cards of any kind, or a symbol with its total.
function costLabel(def: TreasureDef): string {
  if (def.colors) return `cards ${def.colors.slice().sort().join("+")}`;
  if (def.any !== undefined) return `any ${def.any} cards`;

  return `${def.sym} ${def.power}`;
}

// Every cave token of a new game that is not a Heroes & Hexes token. Heroes & Hexes is switched on only because the
// engine then keeps the tokens that are in no cave in a supply, so all of them can be counted.
function everyToken(options: DragonOptions): string[] {
  const state = dragonGame(MAPS["first-game"], options);
  const all = [...Object.values(state.caves).flat(), ...(state.heroes?.supply ?? [])];

  return all.filter((id) => TOKENS[id].set !== "heroes");
}

// New games on every layout without a terrain strip, one per seed.
function setups(options: DragonOptions = {}): State[] {
  return PLAIN_MAPS.flatMap((id) =>
    SEEDS.map((seed) => dragonGame(MAPS[id], { ...options, seed: seed })),
  );
}

// The cave tokens of one module by engine id.
function tokensOf(module: string): string[] {
  return Object.values(TOKENS)
    .filter((def) => def.set === module)
    .map((def) => def.id)
    .sort();
}
