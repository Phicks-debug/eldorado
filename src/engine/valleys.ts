// Mysteries module of Dragons, Treasures & Mysteries (research/dragons.md 4.3, cited as D n). Nine valley tiles of
// 7 spaces lie face down on the terrain tiles and turn face up when a piece stops next to one. A face-down space is
// a mountain marked `mist`: nothing may enter it, the same as a mountain without a cave.
// Use: `valleySpots` at setup, `layValleys` to put them on the map, `owlTurns` when a piece stops next to one.
import valleyData from "../data/valleys.json";
import { key, neighbours, parse, rotate } from "./hex.ts";
import type { GameMap, Hex, Terrain } from "./map.ts";

export interface ValleyDef {
  id: string;
  hexes: ValleyHex[];
}

export interface ValleyHex {
  q: number;
  r: number;
  t: string;
  c: number;
  owl?: boolean;
}

// A valley tile on the map. `rot` is null while the tile lies face down; face up it turns the tile clockwise in
// steps of 60 degrees. `tile` is "" in a copy made for a player who cannot know a face-down tile.
export interface Valley {
  tile: string;
  center: string;
  rot: number | null;
}

export const VALLEYS: Record<string, ValleyDef> = Object.fromEntries(
  (valleyData as ValleyDef[]).map((def) => [def.id, def]),
);

// Puts each valley on the map: mist spaces while face down, the tile's own spaces once face up. Returns a new map
// and leaves the given one as it was, so copies of a game state can share a map.
export function layValleys(map: GameMap, valleys: Valley[]): GameMap {
  const hexes = { ...map.hexes };
  for (const valley of valleys) {
    const { q, r } = parse(valley.center);
    const piece = map.hexes[valley.center].piece;
    if (valley.rot === null || valley.tile === "") {
      for (const cell of valleyCells(valley))
        hexes[cell] = { ...parse(cell), terrain: "mountain", cost: 0, piece: piece, mist: true };
      continue;
    }
    for (const source of VALLEYS[valley.tile].hexes) {
      const turned = rotate(source.q, source.r, valley.rot);
      const hex: Hex = {
        q: q + turned.q,
        r: r + turned.r,
        terrain: source.t as Terrain,
        cost: source.c,
        piece: piece,
        valley: true,
      };
      hexes[key(hex.q, hex.r)] = hex;
    }
  }

  return { ...map, hexes: hexes };
}

// The turns of a face-down valley that put its owl next to `cell` (D 4.3). Two turns fit when the piece touches two
// spaces of the tile; the player who reveals it chooses.
export function owlTurns(valley: Valley, cell: string): number[] {
  const owl = VALLEYS[valley.tile].hexes.find((hex) => hex.owl) as ValleyHex;
  const { q, r } = parse(valley.center);
  const near = neighbours(cell);
  const out: number[] = [];
  for (let rot = 0; rot < 6; rot++) {
    const turned = rotate(owl.q, owl.r, rot);
    if (near.includes(key(q + turned.q, r + turned.r))) out.push(rot);
  }

  return out;
}

// The 7 spaces a valley covers: its centre and the six around it.
export function valleyCells(valley: Valley): string[] {
  return [valley.center, ...neighbours(valley.center)];
}

// One centre per terrain tile in `tiles`, in that order, or none when the tile has no fitting place. The rules let
// the players choose the 7 spaces (D 4.3); this picks at random among places that lie fully on the tile, touch no
// blockade (Polish rules), cover no space of another expansion, and would not cut El Dorado off even if every
// covered space turned out to be a mountain. `pick` chooses one of the fitting centres.
export function valleySpots(
  map: GameMap,
  tiles: number[],
  pick: (cells: string[]) => string,
): (string | null)[] {
  const seams = new Set(map.spots.flatMap((spot) => spot.edges.flat()));
  const closed = new Set<string>();

  return tiles.map((tile) => {
    const fitting = Object.keys(map.hexes)
      .filter((center) => {
        const cells = [center, ...neighbours(center)];
        if (!cells.every((cell) => fits(map, cell, tile) && !seams.has(cell))) return false;

        return reachable(map, new Set([...closed, ...cells]));
      })
      .sort();
    if (fitting.length === 0) return null;
    const center = pick(fitting);
    for (const cell of [center, ...neighbours(center)]) closed.add(cell);

    return center;
  });
}

// --- private helpers ---

// True when a valley tile may cover `cell` on terrain tile `tile`: no cave, shrine, skull, current, tunnel, demon,
// swamp, tavern, start or finish space, since no rule says what becomes of them under a valley tile.
function fits(map: GameMap, cell: string, tile: number): boolean {
  const hex = map.hexes[cell];
  if (!hex || hex.piece !== tile) return false;
  if (hex.cave || hex.shrine || hex.skull || hex.tunnel || hex.tavern || hex.finish) return false;
  if (hex.arrow !== undefined || hex.start !== undefined) return false;

  return hex.terrain !== "demon" && hex.terrain !== "swamp";
}

// True when El Dorado can be reached from every start space without mountains or the `closed` spaces.
function reachable(map: GameMap, closed: Set<string>): boolean {
  return map.starts.every((start) => {
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const cell = queue.pop() as string;
      if (map.hexes[cell].finish) return true;
      for (const next of [...map.adjacent[cell], ...(map.tunnels[cell] ?? [])]) {
        if (seen.has(next) || closed.has(next) || map.hexes[next].terrain === "mountain") continue;
        seen.add(next);
        queue.push(next);
      }
    }

    return false;
  });
}
