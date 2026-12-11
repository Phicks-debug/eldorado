// Components of Dangers & Muisca: cards, cave tokens and terrain pieces.
// Source: research/muisca.md sections 2, 3 and 5, cited as "M n", and data/muisca-tiles.json for the hex data.
import { describe, expect, test } from "bun:test";
import { CARDS, TOKENS } from "../src/engine/cards.ts";
import type { Sym } from "../src/engine/cards.ts";
import { DIRS } from "../src/engine/hex.ts";
import { PIECES, buildMap, placeHexes } from "../src/engine/map.ts";
import type { PieceDef, PieceHex } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import research from "../data/muisca-tiles.json";
import { MUISCA_CARDS, MUISCA_TOKENS, muiscaGame } from "./muisca-helpers.ts";

// Arrow names of the research file in the order of DIRS in src/engine/hex.ts.
const ARROWS = ["E", "SE", "SW", "W", "NW", "NE"];

// The Muisca cards as printed (M 3.1): symbols, power and cost.
const CARD_TABLE: Record<string, { symbols: Sym[]; power: number; cost: number }> = {
  sugamu: { symbols: ["coin"], power: 2, cost: 3 },
  tanduma: { symbols: ["coin"], power: 3, cost: 4 },
  motavita: { symbols: ["paddle"], power: 2, cost: 3 },
  tesquesu: { symbols: ["paddle"], power: 3, cost: 4 },
  nompani: { symbols: ["machete"], power: 3, cost: 4 },
  hanzahu: { symbols: ["machete"], power: 4, cost: 5 },
  quesusa: { symbols: ["coin", "machete", "paddle"], power: 2, cost: 5 },
  nemequene: { symbols: ["coin", "machete", "paddle"], power: 1, cost: 3 },
};

// Number of spaces of each front face (M 2). The two plain lakes share one face, so 17 pieces give 16 faces.
const PIECE_SIZES: Record<string, number> = {
  skull_strip: 13,
  mountain_pass_rubble: 3,
  mountain_pass_basecamp: 3,
  river_a: 4,
  river_b: 4,
  river_c: 4,
  lake_a: 3,
  lake_skulls: 3,
  whirlpool: 7,
  swamp_small_1: 7,
  swamp_small_2: 7,
  swamp_strip: 13,
  shrine_yellow: 3,
  shrine_green: 3,
  shrine_blue: 3,
  shrine_purple_face_1: 3,
};

const RESEARCH = research as unknown as ResearchFile;

interface ResearchFile {
  coordinate_system: { neighbours: Record<string, [number, number]> };
  tiles: ResearchTile[];
}

interface ResearchHex {
  q: number;
  r: number;
  terrain: string;
  cost: number;
  cave: boolean;
  skull: boolean;
  arrow?: string;
  shrine?: string;
}

interface ResearchTile {
  id: string;
  hexes: ResearchHex[];
}

describe("Muisca cards (M 3.1)", () => {
  test("there are exactly 8 Muisca cards, one copy each", () => {
    const ids = Object.values(CARDS)
      .filter((def) => def.set === "muisca")
      .map((def) => def.id);

    expect(ids.sort()).toEqual(MUISCA_CARDS.slice().sort());
    for (const id of MUISCA_CARDS) expect(CARDS[id].copies).toBe(1);
  });

  for (const [id, printed] of Object.entries(CARD_TABLE)) {
    test(`${id}: ${printed.symbols.join(" / ")} ${printed.power}, cost ${printed.cost}`, () => {
      const def = CARDS[id];

      expect(def.symbols.slice().sort()).toEqual(printed.symbols);
      expect(def.power).toBe(printed.power);
      expect(def.cost).toBe(printed.cost);
    });
  }

  test("no Muisca card is single-use", () => {
    for (const id of MUISCA_CARDS) expect(CARDS[id].item).toBe(false);
  });
});

describe("Muisca cave tokens (M 3.2, M 4.6)", () => {
  test("there are 3 tokens for any player's board and 3 for the own board", () => {
    const ids = Object.values(TOKENS)
      .filter((def) => def.set === "muisca")
      .map((def) => def.id);

    expect(ids.sort()).toEqual(MUISCA_TOKENS);
    expect(TOKENS.t_muisca_any.copies).toBe(3);
    expect(TOKENS.t_muisca_own.copies).toBe(3);
  });

  test("the 6 tokens are added to the 36 base tokens: 42 with Muisca on", () => {
    // Heroes & Hexes is switched on only because the engine then keeps every token that is not in a cave in a supply,
    // so all tokens of the game can be counted (M 4: the modules combine freely with expansion I).
    const state = muiscaGame(buildMap(officialMap("first-game")), { heroes: true });
    const all = [...Object.values(state.caves).flat(), ...(state.heroes?.supply ?? [])];
    const counted = all.filter((id) => TOKENS[id].set !== "heroes");

    expect(counted.filter((id) => TOKENS[id].set === "base").length).toBe(36);
    expect(counted.filter((id) => id === "t_muisca_any").length).toBe(3);
    expect(counted.filter((id) => id === "t_muisca_own").length).toBe(3);
    expect(counted.length).toBe(42);
  });

  test("without the Muisca module no Muisca token is in the game", () => {
    const state = muiscaGame(buildMap(officialMap("first-game")), { heroes: true, muisca: false });
    const all = [...Object.values(state.caves).flat(), ...(state.heroes?.supply ?? [])];

    expect(all.filter((id) => MUISCA_TOKENS.includes(id))).toEqual([]);
    expect(all.filter((id) => TOKENS[id].set === "base").length).toBe(36);
  });
});

describe("terrain pieces (M 2, M 5)", () => {
  test("the engine has exactly the 16 front faces of the research file, with the right number of spaces", () => {
    const pieces = Object.values(PIECES).filter((piece) => piece.set === "muisca");

    expect(pieces.map((piece) => piece.id).sort()).toEqual(Object.keys(PIECE_SIZES).sort());
    expect(RESEARCH.tiles.map((tile) => tile.id).sort()).toEqual(Object.keys(PIECE_SIZES).sort());
    for (const piece of pieces) expect(piece.hexes.length).toBe(PIECE_SIZES[piece.id]);
  });

  test("M 2 counts: 1 skull strip, 2 mountain passes, 7 rapids faces less the shared lake, 3 swamps, 4 shrines", () => {
    const ids = Object.values(PIECES)
      .filter((piece) => piece.set === "muisca")
      .map((piece) => piece.id);
    const count = (prefix: string): number => ids.filter((id) => id.startsWith(prefix)).length;

    expect(count("skull_strip")).toBe(1);
    expect(count("mountain_pass")).toBe(2);
    expect(count("river")).toBe(3);
    // Three lakes: two show the plain face lake_a, one shows skulls.
    expect(count("lake")).toBe(2);
    expect(count("whirlpool")).toBe(1);
    expect(count("swamp")).toBe(3);
    expect(count("shrine")).toBe(4);
  });

  test("the arrow numbers of the engine follow the neighbour names of the research file", () => {
    ARROWS.forEach((name, index) => {
      expect([...DIRS[index]]).toEqual(RESEARCH.coordinate_system.neighbours[name]);
    });
  });

  for (const tile of RESEARCH.tiles) {
    test(`${tile.id}: every space matches data/muisca-tiles.json`, () => {
      const expected = tile.hexes.map(researchLabel).sort();

      expect(PIECES[tile.id].hexes.map(engineLabel).sort()).toEqual(expected);
      expect(PIECES[tile.id].hexes.some((hex) => hex.cave)).toBe(false);
    });
  }

  test("skull strip: rows of 4, 5 and 4 spaces, every one with a skull (M 5)", () => {
    expect(rows("skull_strip")).toEqual([
      ["village 1 skull", "jungle 1 skull", "village 1 skull", "water 1 skull"],
      ["water 1 skull", "jungle 2 skull", "village 3 skull", "jungle 2 skull", "water 1 skull"],
      ["jungle 1 skull", "water 1 skull", "village 1 skull", "water 1 skull"],
    ]);
  });

  test("mountain passes: rubble 2 with a skull and base camp 1 with a skull, each between two mountains (M 4.2, M 5)", () => {
    expect(rows("mountain_pass_rubble")).toEqual([["mountain 0", "rubble 2 skull", "mountain 0"]]);
    expect(rows("mountain_pass_basecamp")).toEqual([
      ["mountain 0", "basecamp 1 skull", "mountain 0"],
    ]);
  });

  test("rivers: 4 water spaces of cost 1 in a row, arrows W NW W NW, all W, and all W with skulls (M 5)", () => {
    expect(rows("river_a")).toEqual([["water 1 W", "water 1 NW", "water 1 W", "water 1 NW"]]);
    expect(rows("river_b")).toEqual([["water 1 W", "water 1 W", "water 1 W", "water 1 W"]]);
    expect(rows("river_c")).toEqual([
      ["water 1 skull W", "water 1 skull W", "water 1 skull W", "water 1 skull W"],
    ]);
  });

  test("lakes: 3 water spaces of cost 1 in a triangle without arrows, one face with skulls (M 5)", () => {
    expect(rows("lake_a")).toEqual([["water 1"], ["water 1", "water 1"]]);
    expect(rows("lake_skulls")).toEqual([["water 1 skull"], ["water 1 skull", "water 1 skull"]]);
    expect(isTriangle(PIECES.lake_a)).toBe(true);
    expect(isTriangle(PIECES.lake_skulls)).toBe(true);
  });

  test("whirlpool: a mountain with six water spaces around it, costs 1 and 2 in turn, skulls on the 2s (M 5)", () => {
    const centre = PIECES.whirlpool.hexes.find((hex) => hex.q === 0 && hex.r === 0) as PieceHex;
    const ring = DIRS.map(
      ([dq, dr]) => PIECES.whirlpool.hexes.find((hex) => hex.q === dq && hex.r === dr) as PieceHex,
    );

    expect(centre.t).toBe("mountain");
    expect(ring.map((hex) => hex.t)).toEqual(Array(6).fill("water"));
    expect(ring.map((hex) => hex.c)).toEqual([2, 1, 2, 1, 2, 1]);
    expect(ring.map((hex) => hex.skull === true)).toEqual([true, false, true, false, true, false]);
    expect(ring.every((hex) => hex.arrow !== undefined)).toBe(true);
  });

  test("swamps: crocodile counts and skulls of the two tiles and the strip (M 5)", () => {
    expect(rows("swamp_small_1")).toEqual([
      ["swamp 1", "swamp 1"],
      ["swamp 1", "swamp 1", "swamp 1"],
      ["swamp 1", "swamp 1"],
    ]);
    expect(rows("swamp_small_2")).toEqual([
      ["swamp 1 skull", "swamp 3"],
      ["swamp 3", "swamp 1 skull", "swamp 2"],
      ["swamp 1 skull", "swamp 2"],
    ]);
    expect(rows("swamp_strip")).toEqual([
      ["swamp 3", "swamp 3", "swamp 3", "swamp 1"],
      ["swamp 3", "swamp 1", "swamp 1", "swamp 1", "swamp 2"],
      ["swamp 1", "swamp 2", "swamp 3", "swamp 4"],
    ]);
  });

  test("shrines: 3 spaces in a triangle, yellow village 1, green jungle 1, blue water 1, purple rubble 1 (M 5)", () => {
    const printed: [string, string, string][] = [
      ["shrine_yellow", "village", "yellow"],
      ["shrine_green", "jungle", "green"],
      ["shrine_blue", "water", "blue"],
      ["shrine_purple_face_1", "rubble", "purple"],
    ];
    for (const [id, terrain, color] of printed) {
      const piece = PIECES[id];

      expect(piece.hexes.map((hex) => `${hex.t} ${hex.c} ${hex.shrine}`)).toEqual(
        Array(3).fill(`${terrain} 1 ${color}`),
      );
      expect(piece.hexes.some((hex) => hex.skull || hex.arrow !== undefined)).toBe(false);
      expect(isTriangle(piece)).toBe(true);
    }
  });

  test("an arrow turns with its piece: river B flows towards its first space in every rotation (M 5)", () => {
    for (let rot = 0; rot < 6; rot++) {
      const placed = placeHexes({ tile: "river_b", q: 0, r: 0, rot: rot }, 0);
      for (let at = 1; at < placed.length; at++) {
        const [dq, dr] = DIRS[placed[at].arrow as number];

        expect([placed[at].q + dq, placed[at].r + dr]).toEqual([
          placed[at - 1].q,
          placed[at - 1].r,
        ]);
      }
    }
  });
});

// One space of an engine piece as text, for comparing whole pieces.
function engineLabel(hex: PieceHex): string {
  const arrow = hex.arrow === undefined ? "" : ARROWS[hex.arrow];

  return `${hex.q},${hex.r} ${hex.t} ${hex.c} ${hex.skull ? "skull" : ""} ${arrow} ${hex.shrine ?? ""}`;
}

// True when the three spaces of a piece all touch each other.
function isTriangle(piece: PieceDef): boolean {
  const touching = (a: PieceHex, b: PieceHex): boolean =>
    DIRS.some(([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r);
  const [a, b, c] = piece.hexes;

  return piece.hexes.length === 3 && touching(a, b) && touching(b, c) && touching(a, c);
}

// One space of the research file as text, in the same form as engineLabel.
function researchLabel(hex: ResearchHex): string {
  return `${hex.q},${hex.r} ${hex.terrain} ${hex.cost} ${hex.skull ? "skull" : ""} ${hex.arrow ?? ""} ${hex.shrine ?? ""}`;
}

// The spaces of an engine piece row by row from the top, each row from left to right, as "terrain cost [skull] [arrow]".
function rows(id: string): string[][] {
  const hexes = PIECES[id].hexes;
  const lines = [...new Set(hexes.map((hex) => hex.r))].sort((a, b) => a - b);

  return lines.map((r) =>
    hexes
      .filter((hex) => hex.r === r)
      .sort((a, b) => a.q - b.q)
      .map((hex) =>
        [hex.t, hex.c, hex.skull ? "skull" : "", hex.arrow === undefined ? "" : ARROWS[hex.arrow]]
          .filter((part) => part !== "")
          .join(" "),
      ),
  );
}
