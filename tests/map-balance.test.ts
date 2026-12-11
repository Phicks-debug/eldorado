// Balance report tests. The method and the numbers are described in research/map-balance.md.
import { afterAll, describe, expect, test } from "bun:test";
import { PIECES, buildMap } from "../src/engine/map.ts";
import type { MapDef, PieceHex } from "../src/engine/map.ts";
import { OFFICIAL_MAPS, officialMap } from "../src/engine/maps.ts";
import { analyzeMap, printedValues } from "../src/mapgen/analyze.ts";
import { endOptions, generateMap, joinOptions } from "../src/mapgen/generate.ts";

// Average rounds of 60 simulated three player games per printed map, measured 2026-12-09 (research/map-balance.md,
// validation).
const SIMULATED_ROUNDS: Record<string, number> = {
  "first-game": 16.0,
  "hills-of-gold": 16.8,
  "home-stretch": 14.9,
  "winding-paths": 19.3,
  serpentine: 19.1,
  swamplands: 18.6,
  "witch-s-cauldron": 18.8,
};
// Two large tiles that touch at one corner only: the corner 3,-3 of tile A meets the corner 4,-4 of tile C.
const CORNER: MapDef = {
  id: "corner",
  name: "Corner",
  placements: [
    { tile: "A", q: 0, r: 0, rot: 0 },
    { tile: "C", q: 7, r: -7, rot: 0 },
  ],
  end: { side: "jungle", q: 7, r: -10, rot: 0 },
};
// A generated map with four shrines where visiting the nearest shrine first costs the jungle deck 34.1 turns.
const SHRINES: MapDef = {
  id: "shrines",
  name: "Shrines",
  placements: [
    { tile: "B", q: 0, r: 0, rot: 0 },
    { tile: "C", q: -3, r: -4, rot: 4 },
    { tile: "L", q: 4, r: -8, rot: 1 },
    { tile: "E", q: 11, r: -12, rot: 5 },
    { tile: "M", q: 14, r: -19, rot: 1 },
    { tile: "G", q: 10, r: -22, rot: 4 },
  ],
  end: { side: "jungle", q: 10, r: -25, rot: 0 },
  overlays: [
    { tile: "shrine_blue", q: -5, r: -4, rot: 3 },
    { tile: "shrine_yellow", q: 2, r: -8, rot: 0 },
    { tile: "shrine_purple_face_1", q: 11, r: -10, rot: 5 },
    { tile: "shrine_green", q: 14, r: -18, rot: 1 },
    { tile: "mountain_pass_rubble", q: 10, r: -23, rot: 2 },
    { tile: "mountain_pass_basecamp", q: -1, r: -6, rot: 1 },
    { tile: "lake_a", q: 5, r: -10, rot: 0 },
    { tile: "whirlpool", q: 12, r: -13, rot: 3 },
    { tile: "swamp_small_2", q: 15, r: -21, rot: 2 },
  ],
};
// Test pieces of 37 spaces: a start tile that is all jungle, a tile that is all jungle, and a tile in rows of
// jungle, village and water.
const TEST_PIECES = ["test_start", "test_jungle", "test_mixed"];
const ROW_TERRAIN = ["jungle", "village", "water"];

afterAll(() => {
  for (const id of TEST_PIECES) delete PIECES[id];
});

test("every printed map has a main route and a score from 0 to 100 that its parts add up to", () => {
  for (const def of OFFICIAL_MAPS) {
    const analysis = analyzeMap(def);

    expect(analysis.routes.strong?.path.length).toBeGreaterThan(10);
    expect(analysis.parts.reduce((sum, part) => sum + part.score, 0)).toBe(analysis.score);
    expect(analysis.parts.reduce((sum, part) => sum + part.max, 0)).toBe(100);
    for (const part of analysis.parts) {
      expect(part.score).toBeGreaterThanOrEqual(0);
      expect(part.score).toBeLessThanOrEqual(part.max);
    }
  }
});

test("the predicted length misses the simulated length by under 3.5 rounds per map and 1.5 on average", () => {
  const errors = OFFICIAL_MAPS.map((def) =>
    Math.abs(analyzeMap(def).predictedRounds - SIMULATED_ROUNDS[def.id]),
  );

  expect(Math.max(...errors)).toBeLessThan(3.5);
  expect(errors.reduce((sum, error) => sum + error, 0) / errors.length).toBeLessThan(1.5);
});

describe("narrow passages", () => {
  test("two tiles that touch at one corner make a passage one space wide", () => {
    const analysis = analyzeMap(CORNER);

    expect(analysis.narrowest).toBe(1);
    expect(analysis.chokepoints).toBe(1);
    expect(analysis.passages).toEqual([{ width: 1, length: 2, cells: ["3,-3", "4,-4"] }]);
  });

  test("Home Stretch has one passage, two spaces wide and three long", () => {
    const analysis = analyzeMap(officialMap("home-stretch"));

    expect(analysis.narrowest).toBe(2);
    expect(analysis.passages.map((passage) => [passage.width, passage.length])).toEqual([[2, 3]]);
  });
});

test("the layers put zero extra turns on the main route and zero turns to go on El Dorado", () => {
  const analysis = analyzeMap(OFFICIAL_MAPS[1]);
  const path = analysis.routes.strong?.path ?? [];
  const last = path[path.length - 1];

  expect(path.length).toBeGreaterThan(10);
  expect(Math.max(...path.map((cell) => analysis.layers.detour[cell]))).toBeLessThan(1e-6);
  expect(analysis.layers.toEnd[last]).toBe(0);
  expect(analysis.layers.toEnd[path[0]]).toBeCloseTo(analysis.routes.strong?.effort ?? 0, 6);
  expect(Math.max(...Object.values(analysis.layers.detour))).toBeGreaterThan(1);
});

test("on a map with shrines the layers follow the main route through every shrine", () => {
  const made = generateMap({ tiles: 3, strips: 0, seed: 1, attempts: 10, muisca: true });
  const analysis = analyzeMap(made.def);
  const strong = analysis.routes.strong;
  const path = strong?.path ?? [];

  // The route model carries a piece over rapids, so only the spaces the piece stops on are checked. A rapids space
  // the route crosses can still have a layer value when another run comes to rest there.
  const hexes = buildMap(made.def).hexes;
  const stops = path.filter((cell) => hexes[cell].arrow === undefined);

  expect(made.def.overlays?.length).toBeGreaterThan(0);
  expect(stops.filter((cell) => !(cell in analysis.layers.detour))).toEqual([]);
  expect(Math.max(...stops.map((cell) => analysis.layers.detour[cell]))).toBeLessThan(1e-6);
  expect(analysis.layers.toEnd[path[0]]).toBeCloseTo(strong?.effort ?? 0, 6);
});

test("the route takes the cheapest order of the shrines and space on each, not the nearest shrine first", () => {
  const jungle = analyzeMap(SHRINES).routes.jungle;

  // Nearest shrine first costs 34.1 turns here, the best order 24.4.
  expect(jungle?.effort).toBeLessThan(29);
});

test("a map of one terrain colour scores lower on terrain mix than a mixed one", () => {
  PIECES.test_start = piece("test_start", (q, r) =>
    r === 3 && q <= 0 ? { q: q, r: r, t: "start", c: 0, start: q + 4 } : land(q, r, "jungle"),
  );
  PIECES.test_jungle = piece("test_jungle", (q, r) => land(q, r, "jungle"));
  PIECES.test_mixed = piece("test_mixed", (q, r) => land(q, r, ROW_TERRAIN[(r + 3) % 3]));
  const single = analyzeMap(twoTiles("test_jungle"));
  const mixed = analyzeMap(twoTiles("test_mixed"));

  expect(single.mix).toEqual({ machete: 1, coin: 0, paddle: 0 });
  expect(Math.min(mixed.mix.machete, mixed.mix.coin, mixed.mix.paddle)).toBeGreaterThan(0);
  expect(colour(single)).toBeLessThan(colour(mixed));
});

describe("forks", () => {
  test("every printed map has at least one, and both ways of each share only their ends and cost within 15%", () => {
    for (const def of OFFICIAL_MAPS) {
      const analysis = analyzeMap(def);
      const map = buildMap(def);

      expect(analysis.forks.length).toBeGreaterThanOrEqual(1);
      for (const fork of analysis.forks) {
        const [way, branch] = [fork.main, fork.branch];

        expect(branch[0]).toBe(way[0]);
        expect(branch.at(-1)).toBe(way.at(-1));
        expect(branch.slice(1, -1).filter((cell) => way.includes(cell))).toEqual([]);
        for (const cells of [way, branch])
          cells.slice(1).forEach((cell, at) => expect(map.adjacent[cells[at]]).toContain(cell));
        expect(Math.abs(fork.turns[0] - fork.turns[1])).toBeLessThanOrEqual(
          0.15 * Math.min(...fork.turns) + 1e-9,
        );
        expect(fork.prices.length).toBeGreaterThan(0);
      }
    }
  });

  test("a branch that skips a shrine the main route needs is no fork", () => {
    const made = generateMap({ seed: 3, attempts: 12, muisca: true, style: "balanced" });
    const map = buildMap(made.def);
    const shrines = (cells: string[]): string[] =>
      cells.slice(1, -1).flatMap((cell) => map.hexes[cell].shrine ?? []);

    for (const fork of made.analysis.forks)
      expect(shrines(fork.main).filter((color) => !shrines(fork.branch).includes(color))).toEqual([]);
  });

  test("open ground of one terrain without blockades has no fork: no way round has a price", () => {
    PIECES.test_start = piece("test_start", (q, r) =>
      r === 3 && q <= 0 ? { q: q, r: r, t: "start", c: 0, start: q + 4 } : land(q, r, "jungle"),
    );
    PIECES.test_jungle = piece("test_jungle", (q, r) => land(q, r, "jungle"));

    expect(analyzeMap({ ...twoTiles("test_jungle"), blockadeSpots: [] }).forks).toEqual([]);
  });
});

describe("generated maps", () => {
  test("every piece joins the piece before it by the joinOptions rule, also after the search improved the map", () => {
    const { def, tried } = generateMap({ tiles: 4, strips: 1, seed: 7, attempts: 30 });

    expect(tried).toBeGreaterThan(10);
    def.placements.forEach((placement, at) => {
      if (at === 0) return;
      const options = joinOptions(def.placements.slice(0, at), placement.tile, placement.rot);

      expect(options).toContainEqual(placement);
    });
  });

  test("a wanted length pulls the predicted length towards it", () => {
    const short = generateMap({ tiles: 5, strips: 1, seed: 7, attempts: 30, targetRounds: 13 });
    const long = generateMap({ tiles: 5, strips: 1, seed: 7, attempts: 30, targetRounds: 20 });

    expect(short.analysis.predictedRounds).toBeLessThan(long.analysis.predictedRounds);
  });

  test("each style moves its measure past the printed maps and keeps the start and end angles printed", () => {
    const seen = printedValues();
    const value = (made: ReturnType<typeof generateMap>, name: string): number =>
      made.analysis.measures.find((measure) => measure.name === name)?.value ?? NaN;
    const short = generateMap({ seed: 1, attempts: 150, style: "short" });
    const long = generateMap({ seed: 1, attempts: 150, style: "long" });
    const big = generateMap({ seed: 1, attempts: 150, style: "big" });

    expect(short.analysis.predictedRounds).toBeLessThan(seen.rounds[0]);
    expect(long.analysis.predictedRounds).toBeGreaterThan(seen.rounds.at(-1) as number);
    expect(big.def.placements.length).toBe(9);
    for (const made of [short, long, big]) {
      for (const name of ["start turn", "end turn"]) {
        expect(value(made, name)).toBeGreaterThanOrEqual(seen[name][0] - 0.5);
        expect(value(made, name)).toBeLessThanOrEqual((seen[name].at(-1) as number) + 0.5);
      }
    }
  });

  test("a balanced map meets every printed range and has two forks", () => {
    const made = generateMap({ seed: 2, attempts: 200 });

    expect(made.good).toBe(true);
    expect(made.analysis.forks.length).toBeGreaterThanOrEqual(2);
    for (const measure of made.analysis.measures)
      if (measure.part !== null) expect(measure.share).toBe(1);
  });

  test("the seat check plays bot games on the best maps and reports the win rate of every seat", () => {
    const made = generateMap({ seed: 3, attempts: 40, seatGames: 6 });

    expect(made.seats?.games).toBe(6);
    expect(made.seats?.winRates.length).toBe(3);
    expect(made.seats?.passed).toBe(
      (made.seats?.spread ?? 1) <= (made.seats?.limit ?? 0) && made.seats?.unfinished === 0,
    );
  });

  test("the search skips a map with a passage one space wide, which no printed map has", () => {
    const made = generateMap({ tiles: 3, strips: 1, seed: 37, attempts: 12 });

    expect(made.analysis.narrowest).toBeGreaterThanOrEqual(2);
    expect(made.valid).toBeLessThan(made.tried);
  });
});

function colour(analysis: ReturnType<typeof analyzeMap>): number {
  return analysis.parts.find((part) => part.name === "Terrain mix")?.score ?? -1;
}

function land(q: number, r: number, terrain: string): PieceHex {
  return { q: q, r: r, t: terrain, c: 1 };
}

// A large tile of 37 spaces whose spaces come from `make`.
function piece(id: string, make: (q: number, r: number) => PieceHex): (typeof PIECES)[string] {
  const hexes: PieceHex[] = [];
  for (let q = -3; q <= 3; q++) {
    for (let r = -3; r <= 3; r++) {
      if (Math.abs(q + r) <= 3) hexes.push(make(q, r));
    }
  }

  return { id: id, set: "base", kind: "large", confidence: "test", hexes: hexes };
}

// The all-jungle start tile with `tile` joined on straight ahead and the end tile at the far side of it, so a
// route has to cross every row of `tile`.
function twoTiles(tile: string): MapDef {
  const start = { tile: "test_start", q: 0, r: 0, rot: 0 };
  const far = <T extends { r: number }>(options: T[]): T =>
    options.reduce((best, option) => (option.r < best.r ? option : best));
  const placements = [start, far(joinOptions([start], tile, 0))];

  return { id: tile, name: tile, placements: placements, end: far(endOptions(placements)) };
}
