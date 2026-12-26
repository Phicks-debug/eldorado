// The changes the map editor makes to a map: put a piece anywhere, move it, turn it, flip it or take it off.
// Every change returns a new map and leaves the old one alone, so the maps screen can show a change before it is made.
import { DIRS, key, rotate, toPixel } from "../engine/hex.ts";
import type { Axial } from "../engine/hex.ts";
import { PIECES, buildMap, placeHexes } from "../engine/map.ts";
import type { EndPlacement, Hex, MapDef, Placement } from "../engine/map.ts";
import { endOptions, overlayOptions, tavernOptions } from "../mapgen/generate.ts";

// Names of the expansion pieces, from the component lists in research/muisca.md 2 and 5 and heroes-hexes.md 1.
const PIECE_NAMES: Record<string, string> = {
  tavern_village: "Hero tavern",
  tavern_rubble: "Hero tavern",
  skull_strip: "Skull strip",
  mountain_pass_rubble: "Mountain pass, rubble",
  mountain_pass_basecamp: "Mountain pass, base camp",
  river_a: "River A",
  river_b: "River B",
  river_c: "River C, skulls",
  lake_a: "Lake",
  lake_skulls: "Lake, skulls",
  whirlpool: "Whirlpool",
  swamp_small_1: "Swamp tile 1",
  swamp_small_2: "Swamp tile 2",
  swamp_strip: "Swamp strip",
  shrine_yellow: "Yellow shrine",
  shrine_green: "Green shrine",
  shrine_blue: "Blue shrine",
  shrine_purple_face_1: "Purple shrine",
};
// The sides of El Dorado and of the hero tavern, in the order a flip goes through them.
const END_SIDES = ["jungle", "water"] as const;
const TAVERN_SIDES = ["village", "rubble"] as const;
const TURNS = DIRS.length;

// The ids the editor gives El Dorado and the hero tavern. Every other thing on a map goes by the id of its piece.
export const END = "el_dorado";
export const TAVERN = "tavern";
// The Dangers & Muisca skull piece joins the route like a terrain piece (M 4.1).
export const SKULL_STRIP = "skull_strip";

// What a change gives: the changed map, or null when it cannot be made. `note` says why not, or what else moved.
export interface Edit {
  map: MapDef | null;
  note: string;
}

// A place a thing can go: where it sits and the spaces it then covers.
export interface Spot {
  at: Turned;
  hexes: Hex[];
}

// A position on the grid with a turn of 0 to 5 clockwise steps.
export interface Turned extends Axial {
  rot: number;
}

// Flips a thing to its other side: a two-sided terrain piece, the tavern or the entry of El Dorado.
export function flip(map: MapDef, id: string): Edit {
  const next = copy(map);
  if (id === END) {
    next.end.side = END_SIDES[(END_SIDES.indexOf(next.end.side) + 1) % END_SIDES.length];

    return { map: next, note: "" };
  }
  if (id === TAVERN && next.tavern) {
    const side = TAVERN_SIDES.indexOf(next.tavern.side);
    next.tavern.side = TAVERN_SIDES[(side + 1) % TAVERN_SIDES.length];

    return { map: next, note: "" };
  }
  const at = next.placements.findIndex((entry) => entry.tile === id);
  const other = PIECES[id]?.other;
  if (at < 0 || !other) return { map: null, note: `${pieceName(id)} has one side.` };
  next.placements[at].tile = other;

  return settle(next, other, false);
}

// What kind of thing an id names: a terrain piece, a piece laid on top, the tavern or El Dorado.
export function kindOf(id: string): "piece" | "overlay" | "tavern" | "end" {
  if (id === END) return "end";
  if (id === TAVERN || PIECES[id]?.kind === "tavern") return "tavern";

  return PIECES[id]?.kind === "overlay" && id !== SKULL_STRIP ? "overlay" : "piece";
}

// The name of a thing as the editor shows it.
export function pieceName(id: string): string {
  if (id === END) return "El Dorado";
  if (id === TAVERN) return "Hero tavern";

  return PIECE_NAMES[id] ?? `Tile ${id}`;
}

// The space of a piece nearest its middle, before any turn. A piece is held and turned around it.
export function pivot(tile: string): Axial {
  const hexes = PIECES[tile].hexes;
  const points = hexes.map((hex) => toPixel(hex.q, hex.r, 1));
  const midX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const midY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  let best = 0;
  points.forEach((point, index) => {
    const nearer =
      Math.hypot(point.x - midX, point.y - midY) <
      Math.hypot(points[best].x - midX, points[best].y - midY);
    if (nearer) best = index;
  });

  return { q: hexes[best].q, r: hexes[best].r };
}

// Puts a terrain piece on the map, or moves it when it is on the map already. It may go anywhere it touches
// another piece and covers none. What lies on a moved piece moves with it. With `follow`, El Dorado goes to a
// corner of a newly added piece.
export function putPiece(map: MapDef, tile: string, to: Turned, follow: boolean): Edit {
  const next = copy(map);
  const at = next.placements.findIndex(
    (entry) => entry.tile === tile || entry.tile === PIECES[tile].other,
  );
  const old = at >= 0 ? next.placements[at] : null;
  const placement: Placement = { tile: tile, q: to.q, r: to.r, rot: mod(to.rot) };
  const index = old ? at : next.placements.length;
  const taken = new Set<string>();
  next.placements.forEach((entry, other) => {
    if (other !== index) for (const hex of placeHexes(entry, other)) taken.add(key(hex.q, hex.r));
  });
  const own = placeHexes(placement, index);
  if (own.some((hex) => taken.has(key(hex.q, hex.r))))
    return { map: null, note: "It covers another piece there." };
  const touches = own.some((hex) =>
    DIRS.some(([dq, dr]) => taken.has(key(hex.q + dq, hex.r + dr))),
  );
  if (taken.size > 0 && !touches) return { map: null, note: "Put it against another piece." };
  if (old && old.tile === tile) carryAlong(next, at, old, placement);
  next.placements[index] = placement;

  return settle(next, tile, follow && !old);
}

// Puts El Dorado, the tavern or a piece laid on top on one of its spots from `spotsFor`.
export function putSpot(map: MapDef, id: string, spot: Spot): Edit {
  const next = copy(map);
  const kind = kindOf(id);
  if (kind === "end") next.end = { side: next.end.side, ...spot.at };
  else if (kind === "tavern") next.tavern = { side: next.tavern?.side ?? "village", ...spot.at };
  else
    next.overlays = [
      ...(next.overlays ?? []).filter((entry) => entry.tile !== id),
      { tile: id, ...spot.at },
    ];

  return checked(next, tidy(next));
}

// Takes a thing off the map. The start tile and El Dorado stay.
export function remove(map: MapDef, id: string): Edit {
  const next = copy(map);
  const kind = kindOf(id);
  if (kind === "end") return { map: null, note: "El Dorado stays on the map. Drag it to move it." };
  if (kind === "tavern") {
    delete next.tavern;

    return { map: next, note: "" };
  }
  if (kind === "overlay") {
    next.overlays = (next.overlays ?? []).filter((entry) => entry.tile !== id);

    return { map: next, note: "" };
  }
  const at = next.placements.findIndex((entry) => entry.tile === id);
  if (at <= 0) return { map: null, note: "The start tile stays on the map." };
  next.placements.splice(at, 1);

  return settle(next, null, false);
}

// The name of the way a group of spaces lies, wherever it is on the grid: two spots of a piece with the same
// shape show the piece turned the same way.
export function shapeOf(hexes: Hex[]): string {
  const first = hexes.reduce((low, hex) =>
    hex.q < low.q || (hex.q === low.q && hex.r < low.r) ? hex : low,
  );

  return mark(hexes.map((hex) => ({ ...hex, q: hex.q - first.q, r: hex.r - first.r })));
}

// Every spot El Dorado, the tavern or a piece laid on top can go, with the thing itself taken off the map first.
export function spotsFor(map: MapDef, id: string): Spot[] {
  const kind = kindOf(id);
  if (kind === "end")
    return endSpots(map.placements).map((spot) => ({
      at: { q: spot.q, r: spot.r, rot: spot.rot },
      hexes: endHexes({ ...spot, side: map.end.side }),
    }));
  if (kind === "tavern") {
    const side = map.tavern?.side ?? "village";

    return tavernOptions(map.placements, map.end).map((spot) => ({
      at: { q: spot.q, r: spot.r, rot: spot.rot },
      hexes: placeHexes({ tile: `tavern_${side}`, q: spot.q, r: spot.r, rot: spot.rot }, -2),
    }));
  }
  if (kind !== "overlay") return [];
  const base = { ...map, overlays: (map.overlays ?? []).filter((entry) => entry.tile !== id) };

  return map.placements
    .flatMap((_, index) => (index > 0 ? overlayOptions(base, id, index) : []))
    .map((spot) => ({ at: { q: spot.q, r: spot.r, rot: spot.rot }, hexes: placeHexes(spot, -3) }));
}

// The id of the thing on a cell, or null on an empty one. A piece laid on top comes before the piece under it.
export function thingAt(map: MapDef, cell: string): string | null {
  for (const id of thingIds(map)) {
    if (thingHexes(map, id).some((hex) => key(hex.q, hex.r) === cell)) return id;
  }

  return null;
}

// The spaces a thing on the map covers.
export function thingHexes(map: MapDef, id: string): Hex[] {
  const kind = kindOf(id);
  if (kind === "end") return endHexes(map.end);
  if (kind === "tavern") {
    const tavern = map.tavern;

    return tavern
      ? placeHexes({ tile: `tavern_${tavern.side}`, q: tavern.q, r: tavern.r, rot: tavern.rot }, -2)
      : [];
  }
  if (kind === "overlay") {
    const overlay = (map.overlays ?? []).find((entry) => entry.tile === id);

    return overlay ? placeHexes(overlay, -3) : [];
  }
  const at = map.placements.findIndex((entry) => entry.tile === id);

  return at < 0 ? [] : placeHexes(map.placements[at], at);
}

// The ids of everything on a map, the things on top first.
export function thingIds(map: MapDef): string[] {
  return [
    ...(map.overlays ?? []).map((entry) => entry.tile),
    ...(map.tavern ? [TAVERN] : []),
    END,
    ...map.placements.map((entry) => entry.tile),
  ];
}

// Turns a thing one step clockwise where it lies. A piece that does not fit that way is turned on until it does.
// El Dorado goes to its next free corner instead.
export function turn(map: MapDef, id: string): Edit {
  const kind = kindOf(id);
  const spots = kind === "piece" ? [] : spotsFor(map, id);
  if (kind === "end") {
    const at = spots.findIndex((spot) => same(spot.at, map.end));
    const next = spots[(at + 1) % spots.length];

    return next && spots.length > 1
      ? putSpot(map, id, next)
      : { map: null, note: "El Dorado has no other free corner." };
  }
  const tavern = map.tavern;
  const placed =
    kind === "tavern"
      ? tavern && { tile: `tavern_${tavern.side}`, q: tavern.q, r: tavern.r, rot: tavern.rot }
      : [...map.placements, ...(map.overlays ?? [])].find((entry) => entry.tile === id);
  if (!placed) return { map: null, note: "" };
  const hold = pivot(placed.tile);
  const before = rotate(hold.q, hold.r, placed.rot);
  for (let step = 1; step < TURNS; step++) {
    const after = rotate(hold.q, hold.r, placed.rot + step);
    const to: Turned = {
      q: placed.q + before.q - after.q,
      r: placed.r + before.r - after.r,
      rot: mod(placed.rot + step),
    };
    if (kind === "piece") {
      const edit = putPiece(map, id, to, false);
      if (edit.map) return edit;
      continue;
    }
    const wanted = mark(placeHexes({ tile: placed.tile, ...to }, -3));
    const spot = spots.find((entry) => mark(entry.hexes) === wanted);
    if (spot) return putSpot(map, id, spot);
  }

  return { map: null, note: `${pieceName(id)} does not fit turned here. Move it first.` };
}

// Moves what lies on a terrain piece along with it: the pieces laid on top, El Dorado on one of its corners, and
// the tavern when the piece is the tile the tavern lies against.
function carryAlong(map: MapDef, at: number, from: Placement, to: Placement): void {
  const steps = mod(to.rot - from.rot);
  const cells = new Set(placeHexes(from, at).map((hex) => key(hex.q, hex.r)));
  const move = (thing: Turned): void => {
    const turned = rotate(thing.q - from.q, thing.r - from.r, steps);
    thing.q = to.q + turned.q;
    thing.r = to.r + turned.r;
    thing.rot = mod(thing.rot + steps);
  };
  for (const overlay of map.overlays ?? []) {
    const first = placeHexes(overlay, -3)[0];
    if (cells.has(key(first.q, first.r))) move(overlay);
  }
  if (cells.has(key(map.end.q, map.end.r))) move(map.end);
  const host = map.placements.findIndex(
    (entry, index) => index > 0 && PIECES[entry.tile].kind === "large",
  );
  if (map.tavern && host === at) move(map.tavern);
}

// The edit that gives `map` when it builds, or the reason it does not.
function checked(map: MapDef, notes: string[]): Edit {
  try {
    buildMap(map);
  } catch (error) {
    return { map: null, note: error instanceof Error ? error.message : String(error) };
  }

  return { map: map, note: notes.join(" ") };
}

function copy(map: MapDef): MapDef {
  return JSON.parse(JSON.stringify(map)) as MapDef;
}

// The three spaces of El Dorado around its corner.
function endHexes(end: EndPlacement): Hex[] {
  return [3, 4, 5].map((side) => {
    const [dq, dr] = DIRS[(side + end.rot) % TURNS];

    return { q: end.q + dq, r: end.r + dr, terrain: end.side, cost: 1, piece: -1, finish: true };
  });
}

// Every corner El Dorado can sit on: the free corners of each terrain piece, and of the start tile while it is
// the only piece.
function endSpots(placements: Placement[], only?: number): EndPlacement[] {
  const hosts = placements
    .map((_, index) => index)
    .filter((index) => index > 0 || placements.length === 1);

  return hosts
    .filter((index) => only === undefined || index === only)
    .flatMap((index) =>
      endOptions([...placements.filter((_, other) => other !== index), placements[index]]),
    );
}

// What a group of spaces is, to tell two ways of laying a piece apart: its cells with their terrain and marks.
function mark(hexes: Hex[]): string {
  return hexes
    .map(
      (hex) => `${hex.q},${hex.r},${hex.terrain},${hex.cost},${hex.arrow ?? ""},${hex.skull ?? ""}`,
    )
    .sort()
    .join(" ");
}

// A turn as 0 to 5 clockwise steps.
function mod(rot: number): number {
  return ((rot % TURNS) + TURNS) % TURNS;
}

// Puts the terrain pieces in route order: the start tile, then every piece by how many pieces lie between it and
// the start. The blockades and the tavern go by this order, so it must not depend on the order of dropping.
function order(map: MapDef): void {
  if (map.blockadeSpots) return;
  const cells = map.placements.map(
    (entry, index) => new Set(placeHexes(entry, index).map((hex) => key(hex.q, hex.r))),
  );
  const touching = (a: number, b: number): boolean =>
    [...cells[a]].some((cell) => {
      const [q, r] = cell.split(",").map(Number);

      return DIRS.some(([dq, dr]) => cells[b].has(key(q + dq, r + dr)));
    });
  const steps = map.placements.map((_, index) => (index === 0 ? 0 : Infinity));
  const queue = [0];
  for (let head = 0; head < queue.length; head++) {
    for (let other = 1; other < cells.length; other++) {
      if (steps[other] !== Infinity || !touching(queue[head], other)) continue;
      steps[other] = steps[queue[head]] + 1;
      queue.push(other);
    }
  }
  map.placements = map.placements
    .map((entry, index) => ({ entry: entry, steps: steps[index], index: index }))
    .sort((a, b) => (a.steps === b.steps ? a.index - b.index : a.steps < b.steps ? -1 : 1))
    .map((item) => item.entry);
}

function same(a: Turned, b: Turned): boolean {
  return a.q === b.q && a.r === b.r && a.rot === b.rot;
}

// After the terrain pieces changed: keeps El Dorado on a free corner, the tavern and the pieces laid on top on
// legal spots, and the pieces in route order. `tile` is the piece that was put down, or null after a removal.
// With `jump`, El Dorado goes to that piece when it has a free corner.
function settle(map: MapDef, tile: string | null, jump: boolean): Edit {
  const notes: string[] = [];
  const index = map.placements.findIndex((entry) => entry.tile === tile);
  const here = index >= 0 ? endSpots(map.placements, index) : [];
  const stays = endSpots(map.placements).some((spot) => same(spot, map.end));
  if (!stays || (jump && here.length > 0)) {
    const pool = here.length > 0 ? here : endSpots(map.placements);
    if (pool.length === 0) return { map: null, note: "El Dorado would have no free corner left." };
    const start = toPixel(map.placements[0].q, map.placements[0].r, 1);
    const far = (spot: EndPlacement): number => {
      const point = toPixel(spot.q, spot.r, 1);

      return Math.hypot(point.x - start.x, point.y - start.y);
    };
    const spot = pool.reduce((best, entry) => (far(entry) > far(best) ? entry : best));
    map.end = { ...spot, side: map.end.side };
    notes.push(jump ? "El Dorado moved onto it." : "El Dorado moved to a free corner.");
  }
  notes.push(...tidy(map));
  order(map);

  return checked(map, notes);
}

// Keeps the tavern and the pieces laid on top on legal spots after something under them changed. One that fits
// nowhere near is taken off. Returns what happened, in words.
function tidy(map: MapDef): string[] {
  const notes: string[] = [];
  const tavern = map.tavern;
  if (tavern) {
    const spots = spotsFor(map, TAVERN);
    const wanted = mark(thingHexes(map, TAVERN));
    const spot = spots.find((entry) => mark(entry.hexes) === wanted) ?? spots[0];
    if (!spot) {
      delete map.tavern;
      notes.push("The hero tavern no longer fits and was taken off.");
    } else {
      if (mark(spot.hexes) !== wanted) notes.push("The hero tavern moved to a free spot.");
      map.tavern = { side: tavern.side, ...spot.at };
    }
  }
  const kept: Placement[] = [];
  const gone: string[] = [];
  for (const overlay of map.overlays ?? []) {
    const hexes = placeHexes(overlay, -3);
    const host = map.placements.findIndex(
      (entry, index) =>
        index > 0 &&
        placeHexes(entry, index).some((hex) => hex.q === hexes[0].q && hex.r === hexes[0].r),
    );
    const wanted = mark(hexes);
    const spot =
      host > 0
        ? overlayOptions({ ...map, overlays: kept }, overlay.tile, host).find(
            (entry) => mark(placeHexes(entry, -3)) === wanted,
          )
        : undefined;
    if (spot) kept.push(spot);
    else gone.push(pieceName(overlay.tile));
  }
  if (map.overlays) map.overlays = kept;
  if (gone.length > 0)
    notes.push(
      `${gone.join(", ")} no longer ${gone.length > 1 ? "fit and were" : "fits and was"} taken off.`,
    );

  return notes;
}
