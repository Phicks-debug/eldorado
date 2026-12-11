// Builds a playable hex map from terrain pieces placed on one shared grid.
import tilesData from "../data/tiles.json";
import { DIRS, key, neighbours, rotate } from "./hex.ts";

// Finish cells of the end tile around its anchor at rotation 0: left, middle, right (research/base-tiles.md section 9).
// Shrines in the Dangers & Muisca box. A game with shrines needs the artifact of each (M 4.5).
const SHRINE_COUNT = 4;
const END_CELLS: readonly (readonly [number, number])[] = [
  [-1, 0],
  [0, -1],
  [1, -1],
];

export type Terrain =
  | "jungle"
  | "village"
  | "water"
  | "rubble"
  | "basecamp"
  | "mountain"
  | "start"
  | "demon"
  | "swamp";

export interface BlockadeDef {
  number: number;
  terrain: Terrain;
  cost: number;
}

export interface BlockadeSpot {
  a: number;
  b: number;
  edges: [string, string][];
}

export interface EndPlacement {
  side: "jungle" | "water";
  q: number;
  r: number;
  rot: number;
}

export interface GameMap {
  def: MapDef;
  hexes: Record<string, Hex>;
  adjacent: Record<string, string[]>;
  spots: BlockadeSpot[];
  edgeSpot: Record<string, number>;
  starts: string[];
  finish: string[];
  caves: string[];
  // Heroes & Hexes: for each tunnel space, the other tunnel spaces on the same terrain tile.
  tunnels: Record<string, string[]>;
  // Expansion sets whose pieces are on this map, for example ["base", "heroes"].
  sets: string[];
  // Dangers & Muisca: whether any space has a skull, and the shrine colours on the map.
  skulls: boolean;
  shrines: string[];
}

export interface Hex {
  q: number;
  r: number;
  terrain: Terrain;
  cost: number;
  piece: number;
  cave?: true;
  start?: number;
  finish?: true;
  demons?: number;
  tunnel?: true;
  skull?: true;
  arrow?: number;
  shrine?: string;
  tavern?: true;
  // Mysteries: a space of a face-down valley tile, which counts as a mountain, or of a face-up one.
  mist?: true;
  valley?: true;
}

export interface MapDef {
  id: string;
  name: string;
  placements: Placement[];
  end: EndPlacement;
  blockadeSpots?: [number, number][];
  // Heroes & Hexes: the hero games tavern, three spaces in a row joined to a terrain tile.
  tavern?: TavernPlacement;
  // Dangers & Muisca: small pieces laid on top of terrain tiles or next to the route.
  overlays?: Placement[];
  difficulty?: string;
  official?: boolean;
  source?: string;
}

export interface PieceDef {
  id: string;
  set: string;
  kind: string;
  other?: string;
  confidence: string;
  hexes: PieceHex[];
}

export interface PieceHex {
  q: number;
  r: number;
  t: string;
  c: number;
  cave?: boolean;
  start?: number;
  demons?: number;
  tunnel?: boolean;
  skull?: boolean;
  arrow?: number;
  shrine?: string;
}

export interface Placement {
  tile: string;
  q: number;
  r: number;
  rot: number;
}

export interface TavernPlacement {
  side: "village" | "rubble";
  q: number;
  r: number;
  rot: number;
}

export const BLOCKADES: BlockadeDef[] = tilesData.blockades as BlockadeDef[];
export const PIECES: Record<string, PieceDef> = Object.fromEntries(
  (tilesData.pieces as PieceDef[]).map((piece) => [piece.id, piece]),
);

// Builds the map, or throws with the first problem found. Use `checkMap` to collect problems without throwing.
export function buildMap(def: MapDef): GameMap {
  const hexes: Record<string, Hex> = {};
  def.placements.forEach((placement, index) => {
    for (const hex of placeHexes(placement, index)) {
      const cell = key(hex.q, hex.r);
      if (hexes[cell]) throw new Error(`piece ${placement.tile} overlaps another piece at ${cell}`);
      hexes[cell] = hex;
    }
  });

  const sets = new Set<string>(def.placements.map((placement) => PIECES[placement.tile].set));
  if (def.tavern) {
    sets.add("heroes");
    for (const hex of placeHexes(
      { tile: `tavern_${def.tavern.side}`, q: def.tavern.q, r: def.tavern.r, rot: def.tavern.rot },
      -2,
    )) {
      const cell = key(hex.q, hex.r);
      if (hexes[cell]) throw new Error(`the tavern overlaps a terrain piece at ${cell}`);
      hexes[cell] = { ...hex, tavern: true };
    }
  }
  for (const overlay of def.overlays ?? []) {
    sets.add(PIECES[overlay.tile].set);
    for (const hex of placeHexes(overlay, -3)) {
      const cell = key(hex.q, hex.r);
      const under = hexes[cell];
      if (under && (under.start !== undefined || under.tavern))
        throw new Error(`piece ${overlay.tile} covers a start or tavern space at ${cell}`);
      hexes[cell] = { ...hex, piece: under ? under.piece : -3 };
    }
  }

  if (!hexes[key(def.end.q, def.end.r)])
    throw new Error("the end tile anchor is not on a terrain piece");
  const finish: string[] = [];
  for (const [dq, dr] of END_CELLS) {
    const turned = rotate(dq, dr, def.end.rot);
    const cell = key(def.end.q + turned.q, def.end.r + turned.r);
    if (hexes[cell]) throw new Error(`the end tile overlaps a terrain piece at ${cell}`);
    hexes[cell] = {
      q: def.end.q + turned.q,
      r: def.end.r + turned.r,
      terrain: def.end.side,
      cost: 1,
      piece: -1,
      finish: true,
    };
    finish.push(cell);
  }

  const adjacent: Record<string, string[]> = {};
  for (const cell of Object.keys(hexes))
    adjacent[cell] = neighbours(cell).filter((other) => hexes[other] !== undefined);

  const spots = buildSpots(def, hexes, adjacent);
  const edgeSpot: Record<string, number> = {};
  spots.forEach((spot, index) => {
    for (const [from, to] of spot.edges) {
      edgeSpot[`${from}|${to}`] = index;
      edgeSpot[`${to}|${from}`] = index;
    }
  });

  const starts = Object.keys(hexes)
    .filter((cell) => hexes[cell].start !== undefined)
    .sort((a, b) => (hexes[a].start ?? 0) - (hexes[b].start ?? 0));
  if (starts.length !== 4)
    throw new Error(
      `a map needs exactly one start tile with 4 start spaces, found ${starts.length}`,
    );

  const caves = Object.keys(hexes)
    .filter((cell) => hexes[cell].cave)
    .sort((a, b) => hexes[a].piece - hexes[b].piece);

  const tunnels: Record<string, string[]> = {};
  const tunnelCells = Object.keys(hexes).filter((cell) => hexes[cell].tunnel);
  for (const cell of tunnelCells) {
    tunnels[cell] = tunnelCells.filter(
      (other) => other !== cell && hexes[other].piece === hexes[cell].piece,
    );
  }

  return {
    def: def,
    hexes: hexes,
    adjacent: adjacent,
    spots: spots,
    edgeSpot: edgeSpot,
    starts: starts,
    finish: finish,
    caves: caves,
    tunnels: tunnels,
    sets: [...sets],
    skulls: Object.values(hexes).some((hex) => hex.skull === true),
    shrines: [
      ...new Set(Object.values(hexes).flatMap((hex) => (hex.shrine ? [hex.shrine] : []))),
    ].sort(),
  };
}

// Lists every problem that stops a map from being playable: no way to El Dorado, a piece used more often than the
// box holds it, or some but not all of the shrines. An empty list means the map is valid.
export function checkMap(def: MapDef): string[] {
  let map: GameMap;
  try {
    map = buildMap(def);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }

  const problems: string[] = [];
  const seen = new Set<string>([map.starts[0]]);
  const queue = [map.starts[0]];
  while (queue.length > 0) {
    const cell = queue.pop() as string;
    for (const next of map.adjacent[cell]) {
      if (seen.has(next) || map.hexes[next].terrain === "mountain") continue;
      seen.add(next);
      queue.push(next);
    }
  }
  if (!map.finish.some((cell) => seen.has(cell)))
    problems.push("no path leads from the start tile to El Dorado");
  const used = [...def.placements, ...(def.overlays ?? [])].map((placement) => placement.tile);
  for (const tile of new Set(used)) {
    const other = PIECES[tile].other;
    if (used.indexOf(tile) !== used.lastIndexOf(tile))
      problems.push(`piece ${tile} is on the map twice, the box holds one`);
    else if (other && tile < other && used.includes(other))
      problems.push(`pieces ${tile} and ${other} are the two sides of one piece`);
  }
  if (map.shrines.length > 0 && map.shrines.length < SHRINE_COUNT)
    problems.push(`a map with shrines needs all four, this one has ${map.shrines.length}`);

  return problems;
}

// The space the current on `cell` leads to, or null: no arrow, the edge of the map, or mountains (M 4.3).
export function downstream(map: GameMap, cell: string): string | null {
  const hex = map.hexes[cell];
  if (hex.arrow === undefined) return null;
  const [dq, dr] = DIRS[hex.arrow];
  const to = key(hex.q + dq, hex.r + dr);
  const next = map.hexes[to];

  return !next || next.terrain === "mountain" ? null : to;
}

// Returns the cells of one placed piece in map coordinates.
export function placeHexes(placement: Placement, index: number): Hex[] {
  const piece = PIECES[placement.tile];
  if (!piece) throw new Error(`unknown terrain piece ${placement.tile}`);

  return piece.hexes.map((source) => {
    const turned = rotate(source.q, source.r, placement.rot);
    const hex: Hex = {
      q: placement.q + turned.q,
      r: placement.r + turned.r,
      terrain: source.t as Terrain,
      cost: source.c,
      piece: index,
    };
    if (source.cave) hex.cave = true;
    if (source.start !== undefined) hex.start = source.start;
    if (source.demons) hex.demons = source.demons;
    if (source.tunnel) hex.tunnel = true;
    if (source.skull) hex.skull = true;
    if (source.arrow !== undefined) hex.arrow = (source.arrow + placement.rot) % DIRS.length;
    if (source.shrine) hex.shrine = source.shrine;

    return hex;
  });
}

// One blockade spot per connection between two terrain pieces. A strip only gets one, on its starting side.
function buildSpots(
  def: MapDef,
  hexes: Record<string, Hex>,
  adjacent: Record<string, string[]>,
): BlockadeSpot[] {
  const seams = new Map<string, BlockadeSpot>();
  for (const [cell, hex] of Object.entries(hexes)) {
    for (const other of adjacent[cell]) {
      const next = hexes[other];
      if (hex.piece < 0 || next.piece < 0 || hex.piece >= next.piece) continue;
      const id = `${hex.piece}-${next.piece}`;
      let seam = seams.get(id);
      if (!seam) {
        seam = { a: hex.piece, b: next.piece, edges: [] };
        seams.set(id, seam);
      }
      seam.edges.push([cell, other]);
    }
  }

  const all = [...seams.values()].sort((x, y) => x.a - y.a || x.b - y.b);
  if (def.blockadeSpots) {
    const wanted = new Set(
      def.blockadeSpots.map(([a, b]) => `${Math.min(a, b)}-${Math.max(a, b)}`),
    );

    return all.filter((seam) => wanted.has(`${seam.a}-${seam.b}`));
  }

  return all.filter((seam) => PIECES[def.placements[seam.a].tile].kind !== "strip");
}
