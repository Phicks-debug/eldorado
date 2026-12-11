// Axial hex math. Pointy-top cells, +q east, +r south-east, as defined in research/base-tiles.md section 2.

// E, SE, SW, W, NW, NE. One clockwise rotation step moves a direction to the next index.
export const DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];

export interface Axial {
  q: number;
  r: number;
}

// Returns the map key of a cell.
export function key(q: number, r: number): string {
  return `${q},${r}`;
}

// Returns the six neighbour keys of a cell, in DIRS order.
export function neighbours(cell: string): string[] {
  const { q, r } = parse(cell);

  return DIRS.map(([dq, dr]) => key(q + dq, r + dr));
}

// Reads a map key back into coordinates.
export function parse(cell: string): Axial {
  const comma = cell.indexOf(",");

  return { q: Number(cell.slice(0, comma)), r: Number(cell.slice(comma + 1)) };
}

// Turns a cell around the origin by `steps` clockwise steps of 60 degrees.
export function rotate(q: number, r: number, steps: number): Axial {
  let out = { q: q, r: r };
  for (let i = 0; i < ((steps % 6) + 6) % 6; i++) out = { q: -out.r, r: out.q + out.r };

  return out;
}

// Screen position of a cell centre for a hex of the given outer radius.
export function toPixel(q: number, r: number, size: number): { x: number; y: number } {
  return { x: size * Math.sqrt(3) * (q + r / 2), y: size * 1.5 * r };
}
