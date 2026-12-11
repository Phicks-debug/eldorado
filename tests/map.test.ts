// Map tests. Expected values come from tests/layout-fixtures.json (generated from the research data) and from
// research/base-tiles.md, cited as "T n".
import { describe, expect, test } from "bun:test";
import { DIRS, key, neighbours, rotate } from "../src/engine/hex.ts";
import { BLOCKADES, buildMap } from "../src/engine/map.ts";
import type { GameMap } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { BLOCKADE_TABLE, LAYOUTS } from "./helpers.ts";
import type { LayoutFixture } from "./helpers.ts";

// Start spaces on the bottom row of the start tiles, as local cell to printed number (T 2).
const START_NUMBERS: Record<string, Record<string, number>> = {
  A: { "-3,3": 1, "-2,3": 2, "-1,3": 3, "0,3": 4 },
  B: { "-3,3": 4, "-2,3": 3, "-1,3": 2, "0,3": 1 },
};

describe("hex math (T 2)", () => {
  test("the six neighbours are E, SE, SW, W, NW, NE", () => {
    expect(neighbours("2,-5")).toEqual(["3,-5", "2,-4", "1,-4", "1,-5", "2,-6", "3,-6"]);
  });

  test("one clockwise step maps (q, r) to (-r, q + r)", () => {
    expect(rotate(2, -5, 1)).toEqual({ q: 5, r: -3 });
    expect(rotate(-1, 4, 2)).toEqual({ q: -3, r: -1 });
  });

  test("a clockwise step turns each direction into the next one, and six steps are a full turn", () => {
    DIRS.forEach(([q, r], index) => {
      const [nextQ, nextR] = DIRS[(index + 1) % 6];
      expect(key(rotate(q, r, 1).q, rotate(q, r, 1).r)).toBe(key(nextQ, nextR));
      expect(key(rotate(q, r, 6).q, rotate(q, r, 6).r)).toBe(key(q, r));
      expect(key(rotate(q, r, -1).q, rotate(q, r, -1).r)).toBe(
        key(rotate(q, r, 5).q, rotate(q, r, 5).r),
      );
    });
  });
});

test("the six blockades have the printed number, terrain and cost (T 10, R 7.1)", () => {
  const got = BLOCKADES.map((blockade) => [
    blockade.number,
    blockade.terrain,
    blockade.cost,
  ]).sort();
  const want = Object.entries(BLOCKADE_TABLE).map(([number, def]) => [
    Number(number),
    def.terrain,
    def.cost,
  ]);

  expect(got).toEqual(want);
});

describe.each(LAYOUTS.map((layout) => [layout.id, layout] as const))(
  "official layout %s (T 8)",
  (id, layout) => {
    const map = buildMap(officialMap(id));

    test("global cell = origin + rotate(local cell, rotation) for every hex of the layout (T 2)", () => {
      const origins = new Map(map.def.placements.map((placement) => [placement.tile, placement]));
      const got: string[] = [];
      const want: string[] = [];
      for (const [q, r, tile, localQ, localR] of layout.hexes) {
        const placement = origins.get(tile);
        if (!placement) throw new Error(`layout ${id} has no tile ${tile}`);
        const turned = rotate(localQ, localR, placement.rot);
        got.push(key(placement.q + turned.q, placement.r + turned.r));
        want.push(key(q, r));
      }

      expect(got).toEqual(want);
    });

    test("every hex has the terrain, cost, cave flag and tile of the fixture", () => {
      const got: unknown[] = [];
      const want: unknown[] = [];
      for (const [q, r, tile, , , terrain, cost, cave] of layout.hexes) {
        const hex = map.hexes[key(q, r)];
        want.push([q, r, tile, terrain, cost ?? "none", cave]);
        got.push(
          hex
            ? [
                q,
                r,
                map.def.placements[hex.piece]?.tile,
                hex.terrain,
                cost === null ? "none" : hex.cost,
                hex.cave === true,
              ]
            : [q, r, "missing"],
        );
      }

      expect(got).toEqual(want);
      expect(Object.keys(map.hexes).length).toBe(layout.hexes.length + 3);
    });

    test("the finish cells are the three fixture cells with their terrain and a cost of 1 (T 9)", () => {
      const want = layout.finish.map(([q, r, terrain, cost]) => [key(q, r), terrain, cost]).sort();
      const got = map.finish
        .map((cell) => [cell, map.hexes[cell].terrain, map.hexes[cell].cost])
        .sort();
      const flagged = Object.keys(map.hexes).filter((cell) => map.hexes[cell].finish);

      expect(got).toEqual(want);
      expect(flagged.sort()).toEqual(map.finish.slice().sort());
    });

    test("the caves are the fixture's cave cells", () => {
      const want = layout.hexes.filter((hex) => hex[7]).map(([q, r]) => key(q, r));

      expect(map.caves.slice().sort()).toEqual(want.sort());
      for (const cave of map.caves) expect(map.hexes[cave].terrain).toBe("mountain");
    });

    test("blockade spots are the seams marked blockade:true, edge for edge (T 11, R 7.2)", () => {
      const want = seamEdges(layout, true);
      const got = map.spots.map((spot) => spot.edges.map(([from, to]) => edgeKey(from, to)).sort());

      expect(got.sort()).toEqual(want.sort());
    });

    test("every blockade edge is known in both directions and joins two neighbours", () => {
      const edges = seamEdges(layout, true);
      for (const seam of edges) {
        const spots = new Set<number | undefined>();
        for (const edge of seam) {
          const [from, to] = edge.split("|");
          expect(map.adjacent[from]).toContain(to);
          spots.add(map.edgeSpot[`${from}|${to}`]);
          spots.add(map.edgeSpot[`${to}|${from}`]);
        }
        expect(spots.size).toBe(1);
        expect(spots.has(undefined)).toBe(false);
      }

      expect(Object.keys(map.edgeSpot).length).toBe(2 * edges.flat().length);
    });

    test("seams marked blockade:false, and the joint to the end tile, carry no blockade", () => {
      for (const edge of seamEdges(layout, false).flat()) {
        const [from, to] = edge.split("|");
        expect(map.adjacent[from]).toContain(to);
        expect(map.edgeSpot[`${from}|${to}`]).toBeUndefined();
        expect(map.edgeSpot[`${to}|${from}`]).toBeUndefined();
      }
      for (const cell of map.finish) {
        for (const other of map.adjacent[cell])
          expect(map.edgeSpot[`${cell}|${other}`]).toBeUndefined();
      }
    });

    test("start spaces 1 to 4 sit on the bottom row of the start tile in printed order (T 2)", () => {
      expect(startNumbers(map)).toEqual(START_NUMBERS[map.def.placements[0].tile]);
      expect(map.starts.map((cell) => map.hexes[cell].start)).toEqual([1, 2, 3, 4]);
    });
  },
);

function edgeKey(a: string, b: string): string {
  return [a, b].sort().join("|");
}

// The edges of each seam with the given blockade flag, one sorted list per seam.
function seamEdges(layout: LayoutFixture, blockade: boolean): string[][] {
  return layout.seams
    .filter((seam) => seam.blockade === blockade)
    .map((seam) =>
      seam.pairs.map(([from, to]) => edgeKey(key(from[0], from[1]), key(to[0], to[1]))).sort(),
    );
}

// Local cell to start number, for the start tile at the origin with rotation 0.
function startNumbers(map: GameMap): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [cell, hex] of Object.entries(map.hexes)) {
    if (hex.start !== undefined) out[cell] = hex.start;
  }

  return out;
}
