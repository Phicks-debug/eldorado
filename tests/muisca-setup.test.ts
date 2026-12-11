// Laying out the Dangers & Muisca pieces on a generated route.
// Source: research/muisca.md setup paragraphs of sections 4.2 to 4.5, cited as "M n".
import { describe, expect, test } from "bun:test";
import { buildMap, checkMap, placeHexes } from "../src/engine/map.ts";
import type { GameMap, MapDef, Placement } from "../src/engine/map.ts";
import { generateMap, overlayOptions } from "../src/mapgen/generate.ts";
import { flow } from "./muisca-helpers.ts";

const SEEDS = [1, 2, 3];
const ATTEMPTS = 24;

const generated = new Map<number, MapDef>();

describe("generated routes with Dangers & Muisca (M 4.2 to M 4.5 setup)", () => {
  test("every piece laid on the route lies fully on one terrain tile, so it sticks out nowhere and covers no blockade", () => {
    for (const seed of SEEDS) {
      const { map, overlays } = route(seed);
      for (const overlay of overlays) {
        const tiles = placeHexes(overlay, -3).map((hex) => map.hexes[`${hex.q},${hex.r}`].piece);

        expect(tiles.every((tile) => tile >= 0 && tile === tiles[0])).toBe(true);
      }
    }
  });

  test("both mountain passes are on the route (M 4.2)", () => {
    for (const seed of SEEDS) {
      const tiles = route(seed).overlays.map((overlay) => overlay.tile);

      expect(tiles).toContain("mountain_pass_rubble");
      expect(tiles).toContain("mountain_pass_basecamp");
    }
  });

  test("all four shrines are on the route, one of each colour (M 4.5)", () => {
    for (const seed of SEEDS) {
      const { map, overlays } = route(seed);

      expect(map.shrines).toEqual(["blue", "green", "purple", "yellow"]);
      expect(overlays.filter((overlay) => overlay.tile.startsWith("shrine_")).length).toBe(4);
    }
  });

  test("no rapids piece carries a piece across a blockade (M 4.3)", () => {
    for (const seed of SEEDS) {
      const { map } = route(seed);
      for (const cell of Object.keys(map.hexes)) {
        if (map.hexes[cell].arrow === undefined) continue;

        expect(map.edgeSpot[`${cell}|${flow(map, cell)}`]).toBeUndefined();
      }
    }
  });

  test("El Dorado can still be reached", () => {
    for (const seed of SEEDS) expect(checkMap(route(seed).def)).toEqual([]);
  });
});

describe("what the box holds (M 2, M 4.5)", () => {
  test("a piece laid on the map twice is reported", () => {
    const { def, overlays } = route(SEEDS[0]);
    const tile = "mountain_pass_rubble";
    const spot = def.placements.flatMap((_, index) =>
      index > 0 ? overlayOptions(def, tile, index) : [],
    )[0];

    expect(checkMap({ ...def, overlays: [...overlays, spot] })).toEqual([
      `piece ${tile} is on the map twice, the box holds one`,
    ]);
  });

  test("a map with some of the shrines but not all four is reported", () => {
    const { def, overlays } = route(SEEDS[0]);
    const three = overlays.filter((overlay) => overlay.tile !== "shrine_green");

    expect(checkMap({ ...def, overlays: three })).toEqual([
      "a map with shrines needs all four, this one has 3",
    ]);
  });
});

// The generated route for a seed with its Dangers & Muisca pieces.
function route(seed: number): { def: MapDef; map: GameMap; overlays: Placement[] } {
  let def = generated.get(seed);
  if (!def) {
    def = generateMap({ tiles: 4, strips: 1, seed: seed, attempts: ATTEMPTS, muisca: true }).def;
    generated.set(seed, def);
  }

  return { def: def, map: buildMap(def), overlays: def.overlays ?? [] };
}
