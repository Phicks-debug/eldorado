// Tests of the map editor's changes to a map: free placement, moving, turning, flipping and removing.
import { describe, expect, test } from "bun:test";
import { DIRS, key } from "../src/engine/hex.ts";
import { buildMap, checkMap, placeHexes } from "../src/engine/map.ts";
import type { MapDef } from "../src/engine/map.ts";
import {
  END,
  TAVERN,
  flip,
  putPiece,
  putSpot,
  remove,
  spotsFor,
  thingHexes,
  turn,
} from "../src/ui/edit.ts";
import type { Turned } from "../src/ui/edit.ts";

// How far around the start tile `spotAgainst` looks for a place.
const REACH = 16;
const START: MapDef = {
  id: "test",
  name: "Test",
  placements: [{ tile: "B", q: 0, r: 0, rot: 0 }],
  end: { side: "jungle", q: 0, r: 0, rot: 0 },
};

describe("putting a terrain piece on the map", () => {
  test("a piece goes against any piece, not only the last one", () => {
    const map = add(add(start(), "C", "B"), "G", "C");
    const edit = putPiece(map, "K", spotAgainst(map, "K", "B"), true);

    expect(edit.map?.placements.map((placement) => placement.tile).sort()).toEqual([
      "B",
      "C",
      "G",
      "K",
    ]);
    expect(checkMap(edit.map as MapDef)).toEqual([]);
  });

  test("a piece on top of another one is refused", () => {
    const edit = putPiece(start(), "C", { q: 0, r: 0, rot: 0 }, true);

    expect(edit).toEqual({ map: null, note: "It covers another piece there." });
  });

  test("a piece goes anywhere free, also away from the others", () => {
    const edit = putPiece(start(), "C", { q: 40, r: 0, rot: 0 }, true);

    expect(edit.map?.placements.map((placement) => placement.tile)).toEqual(["B", "C"]);
    expect(checkMap(edit.map as MapDef)).toEqual([
      "no path leads from the start tile to El Dorado",
    ]);
  });

  test("the pieces are kept in route order, whatever the order of adding", () => {
    const far = add(add(start(), "C", "B"), "G", "C");
    const map = add(far, "K", "B");
    const tiles = map.placements.map((placement) => placement.tile);

    expect(tiles[0]).toBe("B");
    expect(touches(far, "G", "B")).toBe(false);
    expect(tiles.indexOf("K")).toBeLessThan(tiles.indexOf("G"));
  });
});

describe("El Dorado", () => {
  test("it goes onto a newly added piece", () => {
    const map = start();
    const edit = putPiece(map, "C", spotAgainst(map, "C", "B"), true);

    expect(edit.note).toBe("El Dorado moved onto it.");
    expect(onPiece(edit.map as MapDef, "C")).toBe(true);
  });

  test("it has corners on every terrain piece, and moves with the piece it is on", () => {
    const map = add(add(start(), "C", "B"), "G", "C");
    const hosts = new Set(
      spotsFor(map, END).map(
        (spot) =>
          map.placements.find((placement) =>
            thingHexes(map, placement.tile).some(
              (hex) => hex.q === spot.at.q && hex.r === spot.at.r,
            ),
          )?.tile,
      ),
    );
    const host = map.placements.find((placement) => onPiece(map, placement.tile))?.tile as string;
    const moved = putPiece(
      map,
      host,
      spotAgainst(remove(map, host).map as MapDef, host, "B"),
      false,
    );

    expect([...hosts].sort()).toEqual(["C", "G"]);
    expect(onPiece(moved.map as MapDef, host)).toBe(true);
  });

  test("it keeps its entry side when it is put on another corner", () => {
    const map = flip(add(start(), "C", "B"), END).map as MapDef;
    const next = turn(map, END).map as MapDef;

    expect(map.end.side).toBe("water");
    expect([next.end.q, next.end.r, next.end.rot]).not.toEqual([map.end.q, map.end.r, map.end.rot]);
    expect(next.end.side).toBe("water");
  });
});

describe("turning, flipping and removing", () => {
  test("a turn keeps the piece on the map, one or more steps further", () => {
    const map = add(start(), "C", "B");
    const before = map.placements[1];
    const after = (turn(map, "C").map as MapDef).placements[1];

    expect(after.tile).toBe("C");
    expect(after.rot).not.toBe(before.rot);
  });

  test("a flip shows the other side of the piece in the same place", () => {
    const map = add(start(), "C", "B");
    const flipped = flip(map, "C").map as MapDef;
    const cells = (id: string, from: MapDef): string[] =>
      thingHexes(from, id)
        .map((hex) => key(hex.q, hex.r))
        .sort();

    expect(flipped.placements[1].tile).toBe("D");
    expect(cells("D", flipped)).toEqual(cells("C", map));
    expect(flip(flipped, "D").map?.placements[1].tile).toBe("C");
  });

  test("any piece but the start tile can be taken off, and El Dorado finds another corner", () => {
    const map = add(add(start(), "C", "B"), "G", "C");
    const host = map.placements.find((placement) => onPiece(map, placement.tile))?.tile as string;
    const edit = remove(map, host);

    expect(remove(map, "B")).toEqual({ map: null, note: "The start tile stays on the map." });
    expect(edit.map?.placements.map((placement) => placement.tile)).not.toContain(host);
    expect(edit.note).toBe("El Dorado moved to a free corner.");
    expect(() => buildMap(edit.map as MapDef)).not.toThrow();
  });
});

describe("the hero tavern", () => {
  test("it goes to the first large tile after the start when a move changes which one that is", () => {
    const both = add(add(start(), "C", "B"), "G", "B");
    const map = putSpot(both, TAVERN, spotsFor(both, TAVERN)[0]).map as MapDef;
    const host = ["C", "G"].find((tile) => touches(map, TAVERN, tile)) as string;
    const edit = putPiece(map, host, { q: 40, r: 0, rot: 0 }, false);

    expect(edit.note).toBe("The hero tavern moved to a free spot.");
    expect(touches(edit.map as MapDef, TAVERN, host)).toBe(false);
  });
});

// Adds `tile` against the piece `host` and returns the new map.
function add(map: MapDef, tile: string, host: string): MapDef {
  const edit = putPiece(map, tile, spotAgainst(map, tile, host), true);
  if (!edit.map) throw new Error(edit.note);

  return edit.map;
}

// The cells of every terrain piece on the map but `skip`.
function cellsOf(map: MapDef, skip: string): Set<string> {
  return new Set(
    map.placements
      .filter((placement) => placement.tile !== skip)
      .flatMap((placement) => thingHexes(map, placement.tile).map((hex) => key(hex.q, hex.r))),
  );
}

// Whether El Dorado sits on a corner of the piece `tile`.
function onPiece(map: MapDef, tile: string): boolean {
  return thingHexes(map, tile).some((hex) => hex.q === map.end.q && hex.r === map.end.r);
}

// A place where `tile` covers nothing and touches the piece `host` and no other piece.
function spotAgainst(map: MapDef, tile: string, host: string): Turned {
  const taken = cellsOf(map, tile);
  const wanted = new Set(thingHexes(map, host).map((hex) => key(hex.q, hex.r)));
  for (let q = -REACH; q <= REACH; q++) {
    for (let r = -REACH; r <= REACH; r++) {
      for (let rot = 0; rot < DIRS.length; rot++) {
        const cells = placeHexes({ tile: tile, q: q, r: r, rot: rot }, -1);
        if (cells.some((hex) => taken.has(key(hex.q, hex.r)))) continue;
        const next = cells.flatMap((hex) => DIRS.map(([dq, dr]) => key(hex.q + dq, hex.r + dr)));
        const others = next.filter((cell) => taken.has(cell) && !wanted.has(cell));
        if (others.length === 0 && next.some((cell) => wanted.has(cell)))
          return { q: q, r: r, rot: rot };
      }
    }
  }
  throw new Error(`no place for ${tile} against ${host}`);
}

// A map with the start tile only, as the editor's "New empty map" makes it.
function start(): MapDef {
  const edit = putPiece(START, "B", START.placements[0], false);
  if (!edit.map) throw new Error(edit.note);

  return edit.map;
}

// Whether the pieces `a` and `b` lie against each other.
function touches(map: MapDef, a: string, b: string): boolean {
  const cells = new Set(thingHexes(map, b).map((hex) => key(hex.q, hex.r)));

  return thingHexes(map, a).some((hex) =>
    DIRS.some(([dq, dr]) => cells.has(key(hex.q + dq, hex.r + dr))),
  );
}
