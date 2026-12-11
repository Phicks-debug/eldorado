// Turns the research files into the compact data the engine loads. Run with `bun run data`.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ARROWS = ["E", "SE", "SW", "W", "NW", "NE"];
const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "src", "data");

interface RawHex {
  q: number;
  r: number;
  terrain: string;
  cost: number | null;
  cave?: boolean | null;
  demons?: number;
  tunnel?: boolean;
  skull?: boolean;
  arrow?: string;
  shrine?: string;
}

interface RawTile {
  id: string;
  kind: string;
  other_side?: string;
  start_hexes?: { q: number; r: number; start: number }[];
  hexes: RawHex[];
}

interface RawLayout {
  name: string;
  difficulty: string;
  source: string;
  tiles: { tile: string; origin: { q: number; r: number }; rotation_cw: number }[];
  end_tile: {
    side: string;
    anchor: { q: number; r: number };
    rotation_cw: number;
    entry_hexes: RawHex[];
  };
  global_hexes: unknown;
  seams: { from: string; to: string; blockade: unknown; adjacent_hex_pairs_from_to: unknown }[];
}

interface RawBase {
  tiles: Record<string, RawTile>;
  strips: Record<string, RawTile>;
  blockades: { list: unknown };
  layouts: RawLayout[];
}

interface RawHeroes {
  tiles: RawTile[];
  tavern: { sides: { side: string; hexes: RawHex[] }[] };
}

interface OutHex {
  q: number;
  r: number;
  t: string;
  c: number;
  cave?: true;
  start?: number;
  demons?: number;
  tunnel?: true;
  skull?: true;
  arrow?: number;
  shrine?: string;
}

interface OutPiece {
  id: string;
  set: string;
  kind: string;
  other?: string;
  confidence: string;
  hexes: OutHex[];
}

const base = readJson("data/base-tiles.json") as RawBase;
const heroes = readJson("data/heroes-hexes-tiles.json") as RawHeroes;
const muisca = readJson("data/muisca-tiles.json") as { tiles: RawTile[] };

const pieces: OutPiece[] = [];

for (const group of [base.tiles, base.strips]) {
  for (const [id, tile] of Object.entries(group)) {
    const starts = new Map<string, number>();
    for (const s of tile.start_hexes ?? []) starts.set(`${s.q},${s.r}`, s.start);
    pieces.push({
      id: id,
      set: "base",
      kind: tile.kind,
      other: tile.other_side,
      confidence: "two image passes, equal to one independent digital source on every hex",
      hexes: tile.hexes.map((h) => convert(h, starts.get(`${h.q},${h.r}`))),
    });
  }
}

const heroPairs: Record<string, string> = { S: "T", T: "S", U: "V", V: "U", W: "X", X: "W" };
for (const tile of heroes.tiles) {
  pieces.push({
    id: tile.id,
    set: "heroes",
    kind: "large",
    other: heroPairs[tile.id],
    confidence: "transcribed by eye from photos, two passes, no digital source to compare",
    hexes: tile.hexes.map((h) => convert(h, undefined)),
  });
}
for (const side of heroes.tavern.sides) {
  pieces.push({
    id: `tavern_${side.side}`,
    set: "heroes",
    kind: "tavern",
    confidence: "read from one photo",
    hexes: side.hexes.map((h) => convert(h, undefined)),
  });
}

for (const tile of muisca.tiles) {
  pieces.push({
    id: tile.id,
    set: "muisca",
    kind: "overlay",
    confidence: "front face only, read from publisher art in two passes",
    hexes: tile.hexes.map((h) => convert(h, undefined)),
  });
}

const maps = base.layouts.map((layout) => ({
  id: slug(layout.name),
  name: layout.name,
  difficulty: layout.difficulty,
  official: true,
  source: layout.source,
  placements: layout.tiles.map((t) => ({
    tile: t.tile,
    q: t.origin.q,
    r: t.origin.r,
    rot: t.rotation_cw,
  })),
  end: {
    side: layout.end_tile.side,
    q: layout.end_tile.anchor.q,
    r: layout.end_tile.anchor.r,
    rot: layout.end_tile.rotation_cw,
  },
}));

// The research layouts double as fixtures: every global hex and every seam is checked by the tests.
const fixtures = base.layouts.map((layout) => ({
  id: slug(layout.name),
  hexes: layout.global_hexes,
  finish: layout.end_tile.entry_hexes.map((h) => [h.q, h.r, h.terrain, h.cost]),
  seams: layout.seams.map((s) => ({
    from: s.from,
    to: s.to,
    blockade: s.blockade,
    pairs: s.adjacent_hex_pairs_from_to,
  })),
}));

mkdirSync(OUT, { recursive: true });
writeFileSync(
  join(OUT, "tiles.json"),
  JSON.stringify({ blockades: base.blockades.list, pieces: pieces }),
);
writeFileSync(join(OUT, "maps.json"), JSON.stringify(maps, null, 1));
writeFileSync(join(ROOT, "tests", "layout-fixtures.json"), JSON.stringify(fixtures));
console.log(`wrote ${pieces.length} pieces, ${maps.length} official maps`);

function convert(h: RawHex, start: number | undefined): OutHex {
  const tunnel = h.terrain === "tunnel" || h.tunnel === true;
  const out: OutHex = { q: h.q, r: h.r, t: tunnel ? "demon" : h.terrain, c: h.cost ?? 0 };
  if (h.cave) out.cave = true;
  if (start !== undefined) out.start = start;
  if (h.demons) out.demons = h.demons;
  if (tunnel) out.tunnel = true;
  if (h.skull) out.skull = true;
  if (h.arrow) out.arrow = arrowIndex(h.arrow);
  if (h.shrine) out.shrine = h.shrine;

  return out;
}

function arrowIndex(name: string): number {
  const index = ARROWS.indexOf(name);
  if (index < 0) throw new Error(`unknown arrow ${name}`);

  return index;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(join(ROOT, path), "utf8"));
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
