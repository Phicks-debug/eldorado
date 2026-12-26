// Generates maps from the real terrain pieces. Pieces join the way the official layouts do (a full shared side on
// one grid). Each candidate is measured by analyzeMap against the seven printed maps and the wanted style. Random
// chains come first, then the best chain is improved one piece at a time. The best few maps then play a short batch
// of bot games, and the first whose seats win about equally often is returned.
// The method and where every number comes from: research/map-balance.md section 10.
import { DIRS, key, parse, rotate, toPixel } from "../engine/hex.ts";
import { PIECES, buildMap, placeHexes } from "../engine/map.ts";
import type { EndPlacement, GameMap, MapDef, Placement, TavernPlacement } from "../engine/map.ts";
import type { Axial } from "../engine/hex.ts";
import { OFFICIAL_MAPS } from "../engine/maps.ts";
import { batchSteps } from "../sim/run.ts";
import { analyzeMap, printedValues } from "./analyze.ts";
import type { MapAnalysis } from "./analyze.ts";

// The two sides of each physical base game piece (research/base-tiles.md: physical_pieces).
const LARGE_PAIRS: [string, string][] = [
  ["C", "D"],
  ["E", "F"],
  ["G", "H"],
  ["I", "J"],
  ["K", "L"],
  ["M", "N"],
];
// The three Heroes & Hexes tiles. The pairing is inferred from the official routes (research/heroes-hexes.md section 4).
const HERO_PAIRS: [string, string][] = [
  ["S", "T"],
  ["U", "V"],
  ["W", "X"],
];
const STRIP_PAIRS: [string, string][] = [
  ["O", "P"],
  ["Q", "R"],
];
// Dangers & Muisca pieces the generator lays on top of the route: both mountain passes, two rapids pieces, one small
// swamp and the four shrines (research/muisca.md 4.2 to 4.5).
const RAPIDS = ["river_a", "river_b", "river_c", "lake_a", "lake_skulls", "whirlpool"];
const SWAMPS = ["swamp_small_1", "swamp_small_2"];
const PASSES = ["mountain_pass_rubble", "mountain_pass_basecamp"];
const SHRINES = ["shrine_yellow", "shrine_green", "shrine_blue", "shrine_purple_face_1"];
// A full shared side gives 7 touching pairs between two large tiles and 7 or 8 along a strip.
const FULL_SEAM = 7;
// The tavern is a row of three spaces: lying against a tile side it touches the tile in at least this many pairs.
const TAVERN_SEAM = 5;
// Fewest spaces that cut the start off from El Dorado on a map the generator returns.
const MIN_WIDTH = 2;
// Cell coordinates stay well inside half of this on any map the box can build.
const CELL_SPAN = 4096;
// Rounding slack in degrees when an angle is held against the printed range.
const ANGLE_SLACK = 0.5;
// Most rounds of `attempts` candidates the search runs while no candidate is good.
const EXTRA_BUDGET = 3;
// Share of the attempts spent on random chains before the search starts to improve the best one.
const EXPLORE_SHARE = 1 / 3;
// Points lost per `unit` of a length measure outside the style's range, and per round off `targetRounds` beyond one.
const MISS_WEIGHT = 10;
// Points for a map whose measures all sit at the printed median, falling to 0 at a printed range's width away.
const TYPICAL_WEIGHT = 5;
// Points per fork, for a style that asks for more forks than the score does (Twisty).
const FORK_BONUS = 5;
// Points for a good map, more than any other map can gain, so a good map always beats one that is not.
const GOOD_BONUS = 50;
// The bots of the seat check, and how many of the best maps it may try.
export const SEAT_BOTS = ["balanced", "rush", "builder"];
const SEAT_CANDIDATES = 3;
// Largest gap between the best and the worst seat's win rate the check accepts over SEAT_GAMES games. Measured on
// the printed maps: 10 batches of 30 games each give gaps of 0 to 0.47, and 65 of 70 stay at or under 0.30. Over
// 300 games the printed maps show gaps of 0.01 to 0.06, the floor for longer checks.
export const SEAT_GAMES = 30;
const SEAT_SPREAD = 0.3;
const SEAT_FLOOR = 0.06;
// Win rates are shares of whole games, so a gap within this of the limit is rounding.
const ROUNDING = 1e-9;

// The wanted kind of map. Balanced follows the printed maps on every measure. The others move one thing past the
// printed maps: Short and Long the game length, Easy and Hard the turns per step, Twisty the number of forks, Big
// the size.
export type Style = "balanced" | "short" | "long" | "easy" | "hard" | "twisty" | "big";

export interface GenerateOptions {
  // Number of large terrain tiles after the start tile, 2 to 6, and of terrain strips, 0 to 2. Used only without a
  // style: a style picks its own pieces.
  tiles?: number;
  strips?: number;
  seed: number;
  // How many candidate maps to build and measure.
  attempts: number;
  // Use the three Heroes & Hexes tiles and attach the hero tavern to the second terrain tile.
  heroes?: boolean;
  // Lay Dangers & Muisca pieces on top of the route: mountain passes, rapids, a swamp and the four shrines.
  muisca?: boolean;
  // Wanted game length in predicted rounds. Replaces the style's length range by one round either side.
  targetRounds?: number;
  style?: Style;
  // Bot games per candidate in the seat check. 0 or missing skips the check.
  seatGames?: number;
}

export interface GeneratedMap {
  def: MapDef;
  analysis: MapAnalysis;
  tried: number;
  valid: number;
  // True when the map meets every printed range, the forks and the style.
  good: boolean;
  seats: SeatCheck | null;
}

// The bot games on a finished map: win rate per seat, the gap between the best and the worst seat, the most that
// gap may be, and games that hit the round limit.
export interface SeatCheck {
  games: number;
  winRates: number[];
  spread: number;
  limit: number;
  unfinished: number;
  passed: boolean;
}

interface StyleDef {
  // Piece counts a chain is built from: [large tiles after the start tile, strips].
  pieces: [number, number][];
  // Wanted range of the length measures, from the printed values of each measure (lowest first).
  ranges: (seen: Record<string, number[]>) => Record<string, [number, number]>;
  // Forks the style asks for beyond the score's own minimum, 0 for none.
  forks: number;
}

// Every style. A range either keeps a length measure inside the printed range or pushes it past the printed maps,
// with 0 or Infinity for an open end. `printedPieces` gives the piece counts the printed maps use.
const STYLES: Record<Style, StyleDef> = {
  balanced: {
    pieces: printedPieces(),
    ranges: (seen) => ({
      rounds: printedRange(seen.rounds),
      "turns per step": printedRange(seen["turns per step"]),
      spaces: printedRange(seen.spaces),
    }),
    forks: 0,
  },
  short: {
    pieces: [
      [3, 0],
      [3, 1],
    ],
    ranges: (seen) => ({
      rounds: [0, seen.rounds[0]],
      "turns per step": printedRange(seen["turns per step"]),
    }),
    forks: 0,
  },
  long: {
    pieces: [
      [6, 1],
      [6, 2],
    ],
    ranges: (seen) => ({
      rounds: [seen.rounds.at(-1) as number, Infinity],
      "turns per step": printedRange(seen["turns per step"]),
    }),
    forks: 0,
  },
  // Easy stays below every printed map but the lowest on turns per step. The lowest, Witch's Cauldron, walks 60
  // cheap steps, and no Easy search for seeds 1 to 6 got below it (research/map-balance.md 10.2).
  easy: {
    pieces: printedPieces(),
    ranges: (seen) => ({
      rounds: [0, seen.rounds.at(-1) as number],
      "turns per step": [0, seen["turns per step"][1]],
    }),
    forks: 0,
  },
  hard: {
    pieces: printedPieces(),
    ranges: (seen) => ({
      rounds: [seen.rounds[0], Infinity],
      "turns per step": [seen["turns per step"].at(-1) as number, Infinity],
    }),
    forks: 0,
  },
  twisty: {
    pieces: printedPieces(),
    ranges: (seen) => ({
      rounds: printedRange(seen.rounds),
      "turns per step": printedRange(seen["turns per step"]),
    }),
    forks: 3,
  },
  big: {
    pieces: [[6, 2]],
    ranges: (seen) => ({ spaces: [seen.spaces.at(-1) as number, Infinity] }),
    forks: 0,
  },
};
export const STYLE_NAMES = Object.keys(STYLES) as Style[];

// Builds the map a game is played on. A Heroes & Hexes game on a map without a hero tavern gets one against the
// second terrain tile, village side up: the setup sheet always attaches the tavern there (H 3.1). Throws when the
// tavern fits nowhere there, because heroes could not be hired.
export function gameMap(def: MapDef, heroes: boolean): GameMap {
  const map = buildMap(def);
  if (def.tavern || !(heroes || map.sets.includes("heroes"))) return map;
  const spot = tavernOptions(def.placements, def.end)[0];
  if (!spot)
    throw new Error("the hero tavern does not fit against the second terrain tile of this map");

  return buildMap({ ...def, tavern: { ...spot, side: "village" } });
}

// Every place the end tile can sit on the last piece: a corner cell whose three outside neighbours are free.
export function endOptions(placements: Placement[]): EndPlacement[] {
  const taken = new Set<string>();
  placements.forEach((placement, index) => {
    for (const hex of placeHexes(placement, index)) taken.add(key(hex.q, hex.r));
  });
  const last = placeHexes(placements[placements.length - 1], placements.length - 1);
  const out: EndPlacement[] = [];
  for (const hex of last) {
    for (let rot = 0; rot < 6; rot++) {
      const cells = [DIRS[(3 + rot) % 6], DIRS[(4 + rot) % 6], DIRS[(5 + rot) % 6]];
      const free = cells.every(([dq, dr]) => !taken.has(key(hex.q + dq, hex.r + dr)));
      const others = [DIRS[rot % 6], DIRS[(1 + rot) % 6], DIRS[(2 + rot) % 6]];
      const backed = others.every(([dq, dr]) => taken.has(key(hex.q + dq, hex.r + dr)));
      if (free && backed) out.push({ side: "jungle", q: hex.q, r: hex.r, rot: rot });
    }
  }

  return out;
}

// Builds and measures at least `attempts` candidate maps and returns the best one. See `generateSteps`.
export function generateMap(options: GenerateOptions): GeneratedMap {
  const steps = generateSteps(options);
  let step = steps.next();
  while (!step.done) step = steps.next();

  return step.value;
}

// The search behind `generateMap`, one candidate or one bot game per step, so a server can answer other requests in
// between. The search runs in rounds of `attempts` candidates, and stops after a round that found a good map or after
// EXTRA_BUDGET rounds. The first third of a round are random chains. After that each candidate is the round's best
// map so far with one piece turned over, turned round or moved, and the pieces behind it joined on again. A map
// with a passage one space wide is not valid: no printed map has one (research/map-balance.md section 7). Nor is a
// map whose shrines lie far off the route (research/muisca.md 4.5). With `seatGames` the best few maps then play
// bot games, best first, and the first that passes the seat check is returned; when none passes, the fairest.
export function* generateSteps(options: GenerateOptions): Generator<void, GeneratedMap> {
  const random = seeded(options.seed);
  const style = STYLES[options.style ?? "balanced"];
  const pieces =
    options.style === undefined && options.tiles !== undefined
      ? [[options.tiles, options.strips ?? 0] as [number, number]]
      : style.pieces;
  const ranges = style.ranges(printedValues());
  if (options.targetRounds !== undefined)
    ranges.rounds = [options.targetRounds - 1, options.targetRounds + 1];
  const explore = Math.max(1, Math.ceil(options.attempts * EXPLORE_SHARE));
  const pool: { map: GeneratedMap; value: number }[] = [];
  let climb: { def: MapDef; value: number } | null = null;
  let valid = 0;
  let tried = 0;

  const budget = options.attempts * EXTRA_BUDGET;
  for (let attempt = 0; attempt < budget; attempt++) {
    const round = attempt % options.attempts;
    if (round === 0 && attempt > 0) {
      if (pool.some((entry) => entry.map.good)) break;
      climb = null;
    }
    if (attempt > 0) yield;
    tried += 1;
    const def: MapDef | null =
      climb && round >= explore
        ? changed(climb.def, options, random, attempt)
        : randomChain(options, pick(pieces, random), random, attempt);
    if (!def) continue;
    let analysis: MapAnalysis;
    try {
      analysis = analyzeMap(def);
    } catch {
      continue;
    }
    if (!analysis.routes.strong || analysis.narrowest < MIN_WIDTH || analysis.shrinesFar) continue;
    valid += 1;
    // Expansion pieces add length and cost on purpose, so the length measures judge the layout under them. Every
    // scored measure and the forks still judge the whole map.
    const layout =
      (def.overlays ?? []).length > 0 || def.tavern
        ? analyzeMap({ ...def, overlays: [], tavern: undefined })
        : analysis;
    const measures = analysis.measures.map((measure) =>
      measure.part === null
        ? (layout.measures.find((entry) => entry.name === measure.name) ?? measure)
        : measure,
    );
    const { value, good } = judge({ ...analysis, measures: measures }, ranges, style.forks);
    if (!climb || value > climb.value) climb = { def: def, value: value };
    const same = pool.findIndex((entry) => sameLayout(entry.map.def, def));
    if (same >= 0 && pool[same].value >= value) continue;
    if (same >= 0) pool.splice(same, 1);
    pool.push({
      map: { def: def, analysis: analysis, tried: 0, valid: 0, good: good, seats: null },
      value: value,
    });
    pool.sort((a, b) => b.value - a.value);
    pool.splice(SEAT_CANDIDATES);
  }
  if (pool.length === 0) throw new Error("no valid map found, try more attempts or fewer pieces");

  let chosen = pool[0].map;
  const games = options.seatGames ?? 0;
  if (games > 0) {
    const limit = seatLimit(games);
    let fairest: GeneratedMap | null = null;
    const good = pool.filter((entry) => entry.map.good);
    for (const { map } of good.length > 0 ? good : pool) {
      const summary = yield* batchSteps(
        gameMap(map.def, options.heroes === true),
        SEAT_BOTS,
        games,
        options.seed,
        { caves: true, heroes: options.heroes, muisca: options.muisca },
      );
      const winRates = summary.seats.map((seat) => seat.winRate);
      const spread = Math.max(...winRates) - Math.min(...winRates);
      map.seats = {
        games: games,
        winRates: winRates,
        spread: spread,
        limit: limit,
        unfinished: summary.unfinished,
        passed: seatsEven(spread, games) && summary.unfinished === 0,
      };
      if (map.seats.passed) {
        fairest = map;
        break;
      }
      if (!fairest?.seats || spread < fairest.seats.spread) fairest = map;
    }
    chosen = fairest ?? chosen;
  }
  chosen.tried = tried;
  chosen.valid = valid;

  return chosen;
}

// Every position where `tile` at `rot` shares a full side with the last placed piece and touches no other piece.
export function joinOptions(placements: Placement[], tile: string, rot: number): Placement[] {
  const owner = new Map<number, number>();
  placements.forEach((placement, index) => {
    for (const hex of placeHexes(placement, index)) owner.set(pack(hex.q, hex.r), index);
  });
  const lastIndex = placements.length - 1;
  const local = PIECES[tile].hexes.map((hex) => rotate(hex.q, hex.r, rot));
  const own = new Set(local.map((hex) => pack(hex.q, hex.r)));
  const border = local.filter((hex) =>
    DIRS.some(([dq, dr]) => !own.has(pack(hex.q + dq, hex.r + dr))),
  );

  const origins = new Map<number, { q: number; r: number }>();
  for (const hex of placeHexes(placements[lastIndex], lastIndex)) {
    for (const [dq, dr] of DIRS) {
      const q = hex.q + dq;
      const r = hex.r + dr;
      if (owner.has(pack(q, r))) continue;
      for (const part of border)
        origins.set(pack(q - part.q, r - part.r), { q: q - part.q, r: r - part.r });
    }
  }

  const out: Placement[] = [];
  for (const { q, r } of origins.values()) {
    let touching = 0;
    let ok = true;
    for (const hex of local) {
      if (owner.has(pack(q + hex.q, r + hex.r))) {
        ok = false;
        break;
      }
      for (const [dq, dr] of DIRS) {
        const other = owner.get(pack(q + hex.q + dq, r + hex.r + dr));
        if (other === undefined) continue;
        if (other !== lastIndex) {
          ok = false;
          break;
        }
        touching += 1;
      }
      if (!ok) break;
    }
    if (ok && touching >= FULL_SEAM && !touchesStartRow(placements, lastIndex, local, q, r)) {
      out.push({ tile: tile, q: q, r: r, rot: rot });
    }
  }

  return out.sort((a, b) => a.q - b.q || a.r - b.r);
}

// Every place a Dangers & Muisca piece can lie on top of piece `index`: fully on that piece, not on a start, cave,
// demon or tunnel space, not on another overlay, and no current that carries a piece off the terrain piece.
export function overlayOptions(def: MapDef, tile: string, index: number): Placement[] {
  const under = new Map<string, boolean>();
  for (const hex of placeHexes(def.placements[index], index)) {
    const special =
      hex.start !== undefined ||
      hex.cave === true ||
      hex.tunnel === true ||
      hex.terrain === "demon";
    under.set(key(hex.q, hex.r), !special);
  }
  for (const overlay of def.overlays ?? []) {
    for (const hex of placeHexes(overlay, -3)) {
      for (const [dq, dr] of [[0, 0], ...DIRS]) under.delete(key(hex.q + dq, hex.r + dr));
    }
  }
  under.delete(key(def.end.q, def.end.r));

  const out: Placement[] = [];
  const seen = new Set<string>();
  for (const cell of under.keys()) {
    const { q, r } = parse(cell);
    for (let rot = 0; rot < 6; rot++) {
      const placement = { tile: tile, q: q, r: r, rot: rot };
      const hexes = placeHexes(placement, -3);
      const fits = hexes.every((hex) => {
        if (under.get(key(hex.q, hex.r)) !== true) return false;
        if (hex.arrow === undefined) return true;
        const [dq, dr] = DIRS[hex.arrow];

        return under.has(key(hex.q + dq, hex.r + dr));
      });
      const id = hexes
        .map(
          (hex) =>
            `${hex.q},${hex.r},${hex.terrain},${hex.cost},${hex.arrow ?? ""},${hex.skull ?? ""}`,
        )
        .sort()
        .join(" ");
      if (!fits || seen.has(id)) continue;
      seen.add(id);
      out.push(placement);
    }
  }

  return out.sort((a, b) => a.q - b.q || a.r - b.r || a.rot - b.rot);
}

// What keeps a valid map from a fair game under the printed rules, as sentences: no room for the hero tavern, a
// shrine no piece can reach, start spaces that cannot win. The map editor shows them and still saves the map.
export function playProblems(def: MapDef): string[] {
  const map = buildMap(def);
  const problems: string[] = [];
  const tavern = def.tavern !== undefined || tavernOptions(def.placements, def.end).length > 0;
  if (map.sets.includes("heroes") && !tavern)
    problems.push("No game can start: the hero tavern has no room at the second terrain tile.");
  const regions: Set<string>[] = [];
  const exits = map.starts.map((start) =>
    map.adjacent[start]
      .filter((cell) => !["mountain", "start"].includes(map.hexes[cell].terrain))
      .map((cell) => {
        const region = regions.find((known) => known.has(cell)) ?? reach(map, cell);
        if (!regions.includes(region)) regions.push(region);

        return region;
      }),
  );
  const holds = (region: Set<string>, colour: string): boolean =>
    [...region].some((cell) => map.hexes[cell].shrine === colour);
  const wins = (region: Set<string>): boolean =>
    map.finish.some((cell) => region.has(cell)) &&
    map.shrines.every((colour) => holds(region, colour));
  const closed = map.shrines.filter((colour) => !regions.some((region) => holds(region, colour)));
  const stuck = map.starts.filter((_, at) => !exits[at].some(wins));
  if (closed.length > 0)
    problems.push(
      `No piece can reach the ${closed.join(", ")} shrine${closed.length > 1 ? "s" : ""}, so El Dorado never opens.`,
    );
  else if (stuck.length > 0)
    problems.push(
      `Start space${stuck.length > 1 ? "s" : ""} ${stuck.map((cell) => map.hexes[cell].start).join(", ")} cannot win without crossing a start space.`,
    );

  return problems;
}

// True when the gap between the best and the worst seat's win rate over `games` bot games is within the seat check.
export function seatsEven(spread: number, games: number): boolean {
  return spread <= seatLimit(games) + ROUNDING;
}

// Every place the hero tavern can lie against the second terrain tile: all three spaces touch that tile and
// nothing else. A strip is no terrain tile (H 3.1).
export function tavernOptions(placements: Placement[], end: EndPlacement): TavernPlacement[] {
  const index = placements.findIndex(
    (placement, at) => at > 0 && PIECES[placement.tile].kind === "large",
  );
  if (index < 0) return [];
  const owner = new Map<string, number>();
  placements.forEach((placement, at) => {
    for (const hex of placeHexes(placement, at)) owner.set(key(hex.q, hex.r), at);
  });
  for (let turn = 3; turn < 6; turn++) {
    const [dq, dr] = DIRS[(turn + end.rot) % 6];
    owner.set(key(end.q + dq, end.r + dr), -1);
  }

  const seen = new Set<string>();
  const out: TavernPlacement[] = [];
  for (const [cell, at] of owner) {
    if (at !== index) continue;
    const { q, r } = parse(cell);
    for (const [dq, dr] of DIRS) {
      for (let rot = 0; rot < 6; rot++) {
        const row = [0, 1, 2].map((step) => rotate(step, 0, rot));
        for (const anchor of row) {
          const origin = { q: q + dq - anchor.q, r: r + dr - anchor.r };
          const cells = row.map((hex) => key(origin.q + hex.q, origin.r + hex.r));
          const id = cells.slice().sort().join(" ");
          if (seen.has(id)) continue;
          seen.add(id);
          if (tavernFits(cells, owner, index))
            out.push({ side: "village", q: origin.q, r: origin.r, rot: rot });
        }
      }
    }
  }

  return out.sort((a, b) => a.q - b.q || a.r - b.r || a.rot - b.rot);
}

// Mean screen position of some cells, in hex radii.
function centre(cells: Axial[]): { x: number; y: number } {
  const points = cells.map((cell) => toPixel(cell.q, cell.r, 1));

  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  };
}

// A copy of `def` with one change: the piece at a random position may show its other side and is joined on
// anew, and so is every piece behind it. The last position changes only the end tile, the tavern and the overlays.
function changed(
  def: MapDef,
  options: GenerateOptions,
  random: () => number,
  attempt: number,
): MapDef | null {
  const count = def.placements.length;
  const from = 1 + Math.floor(random() * count);
  const placements = def.placements.slice(0, from);
  for (let at = from; at < count; at++) {
    const old = def.placements[at].tile;
    const tile = at === from && random() < 0.5 ? otherSide(old) : old;
    const choices = joins(placements, tile);
    if (choices.length === 0) return null;
    placements.push(pick(choices, random));
  }

  return finished(options, placements, random, attempt);
}

// Adds the end tile, the hero tavern and the Dangers & Muisca pieces to a chain of terrain pieces. The end tile
// continues the chain at an angle the printed maps use.
function finished(
  options: GenerateOptions,
  placements: Placement[],
  random: () => number,
  attempt: number,
): MapDef | null {
  const count = placements.length;
  const before = centre(placeHexes(placements[count - 2], 0));
  const last = centre(placeHexes(placements[count - 1], 0));
  const ends = endOptions(placements).filter((end) => {
    const cells = [3, 4, 5].map((turn) => {
      const [dq, dr] = DIRS[(turn + end.rot) % 6];

      return { q: end.q + dq, r: end.r + dr };
    });

    return printedTurn("end turn", turnOf(before, last, last, centre(cells)));
  });
  if (ends.length === 0) return null;
  const end = pick(ends, random);
  end.side = random() < 0.5 ? "jungle" : "water";
  const def: MapDef = {
    id: `generated-${options.seed}-${attempt}`,
    name: `Generated ${options.seed}/${attempt}`,
    placements: placements,
    end: end,
  };
  if (options.heroes) {
    const taverns = tavernOptions(placements, end);
    if (taverns.length === 0) return null;
    def.tavern = { ...pick(taverns, random), side: random() < 0.5 ? "village" : "rubble" };
  }
  if (options.muisca) {
    const tiles = [
      ...shuffled(SHRINES, random),
      ...PASSES,
      ...shuffled(RAPIDS, random).slice(0, 2),
      pick(SWAMPS, random),
    ];
    def.overlays = [];
    const terrain = placements.length - 1;
    for (const [at, tile] of tiles.entries()) {
      let choices: Placement[] = [];
      for (let step = 0; step < terrain && choices.length === 0; step++)
        choices = overlayOptions(def, tile, 1 + ((at + step) % terrain));
      if (choices.length > 0) def.overlays.push(pick(choices, random));
      else if (SHRINES.includes(tile)) return null;
    }
  }

  return def;
}

// Every place `tile` can join the chain at any turn. The first piece after the start tile only goes where it
// leaves the start tile at an angle the printed maps use.
function joins(placements: Placement[], tile: string): Placement[] {
  const out: Placement[] = [];
  for (let rot = 0; rot < 6; rot++) out.push(...joinOptions(placements, tile, rot));
  if (placements.length > 1) return out;
  const start = placeHexes(placements[0], 0);
  const middle = centre(start);
  const row = centre(start.filter((hex) => hex.start !== undefined));

  return out.filter((option) =>
    printedTurn("start turn", turnOf(middle, row, middle, centre(placeHexes(option, 1)))),
  );
}

// What the search maximises, and whether the map is good. The balance score, less MISS_WEIGHT for each `unit` a
// length measure lies outside the style's range, plus up to TYPICAL_WEIGHT for measures near the printed median.
// A style that asks for more forks than the score does earns FORK_BONUS per fork. Good means every scored measure
// sits inside its printed range or meets its minimum, the length measures meet the style and there are enough forks.
// A good map earns GOOD_BONUS.
function judge(
  analysis: MapAnalysis,
  ranges: Record<string, [number, number]>,
  forks: number,
): { value: number; good: boolean } {
  let miss = 0;
  let typical = 0;
  let counted = 0;
  for (const measure of analysis.measures) {
    const range = ranges[measure.name];
    if (range)
      miss += Math.max(0, range[0] - measure.value, measure.value - range[1]) / measure.unit;
    if (measure.part === null || measure.need !== undefined) continue;
    const width = Math.max(measure.printed[1] - measure.printed[0], measure.unit);
    typical += Math.max(0, 1 - Math.abs(measure.value - measure.typical) / width);
    counted += 1;
  }
  const inside = analysis.measures.every((measure) => measure.part === null || measure.share === 1);
  const need = analysis.measures.find((measure) => measure.name === "forks")?.need ?? 0;
  const bonus = forks > need ? FORK_BONUS * analysis.forks.length : 0;
  const good = inside && miss === 0 && analysis.forks.length >= Math.max(forks, need);

  return {
    value:
      analysis.score -
      MISS_WEIGHT * miss +
      (TYPICAL_WEIGHT * typical) / Math.max(1, counted) +
      bonus +
      (good ? GOOD_BONUS : 0),
    good: good,
  };
}

// The other side of a physical piece.
function otherSide(tile: string): string {
  const pair = [...LARGE_PAIRS, ...HERO_PAIRS, ...STRIP_PAIRS].find((sides) =>
    sides.includes(tile),
  );
  if (!pair) return tile;

  return pair[0] === tile ? pair[1] : pair[0];
}

// One number per cell, for the join search: it looks up many thousands of cells per map.
function pack(q: number, r: number): number {
  return (q + CELL_SPAN / 2) * CELL_SPAN + r + CELL_SPAN / 2;
}

function pick<T>(list: T[], random: () => number): T {
  return list[Math.floor(random() * list.length)];
}

// The piece counts of the printed maps: [large tiles after the start tile, strips], each count once.
function printedPieces(): [number, number][] {
  const out: [number, number][] = [];
  for (const def of OFFICIAL_MAPS) {
    const kinds = def.placements.slice(1).map((placement) => PIECES[placement.tile].kind);
    const count: [number, number] = [
      kinds.filter((kind) => kind === "large").length,
      kinds.filter((kind) => kind === "strip").length,
    ];
    if (!out.some((seen) => seen[0] === count[0] && seen[1] === count[1])) out.push(count);
  }

  return out;
}

// Lowest and highest of the printed values of a measure.
function printedRange(seen: number[]): [number, number] {
  return [seen[0], seen.at(-1) as number];
}

// True when a turn in degrees, either way, lies inside the printed range of the measure.
function printedTurn(measure: string, turn: number): boolean {
  const [low, high] = printedRange(printedValues()[measure]);

  return Math.abs(turn) >= low - ANGLE_SLACK && Math.abs(turn) <= high + ANGLE_SLACK;
}

// A chain of `pieces` ([large tiles, strips]) in random order, each piece on a random side, joined on at random. A
// strip goes anywhere but last, as on the printed maps.
function randomChain(
  options: GenerateOptions,
  pieces: [number, number],
  random: () => number,
  attempt: number,
): MapDef | null {
  const [tiles, stripCount] = pieces;
  const placements: Placement[] = [{ tile: random() < 0.5 ? "A" : "B", q: 0, r: 0, rot: 0 }];
  const base = shuffled(LARGE_PAIRS, random);
  const large = options.heroes
    ? shuffled(
        [...HERO_PAIRS.slice(0, tiles), ...base.slice(0, Math.max(0, tiles - HERO_PAIRS.length))],
        random,
      )
    : base.slice(0, tiles);
  const strips = shuffled(STRIP_PAIRS, random).slice(0, stripCount);
  const order: [string, string][] = large.slice();
  for (const strip of strips)
    order.splice(Math.floor(random() * Math.max(1, order.length)), 0, strip);

  for (const pair of order) {
    const tile = pair[random() < 0.5 ? 0 : 1];
    const choices = joins(placements, tile);
    if (choices.length === 0) return null;
    placements.push(pick(choices, random));
  }

  return finished(options, placements, random, attempt);
}

// The spaces a piece can walk to from the space `from`: through tunnels, never over mountains or start spaces.
function reach(map: GameMap, from: string): Set<string> {
  const seen = new Set<string>([from]);
  const queue = [from];
  while (queue.length > 0) {
    const cell = queue.pop() as string;
    for (const next of [...map.adjacent[cell], ...(map.tunnels[cell] ?? [])]) {
      const terrain = map.hexes[next].terrain;
      if (seen.has(next) || terrain === "mountain" || terrain === "start") continue;
      seen.add(next);
      queue.push(next);
    }
  }

  return seen;
}

// True when two maps lay the same pieces in the same places.
function sameLayout(a: MapDef, b: MapDef): boolean {
  const layout = (def: MapDef): string =>
    JSON.stringify([def.placements, def.end, def.tavern, def.overlays]);

  return layout(a) === layout(b);
}

function seeded(seed: number): () => number {
  let state = seed >>> 0;

  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(list: T[], random: () => number): T[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }

  return out;
}

function tavernFits(cells: string[], owner: Map<string, number>, index: number): boolean {
  let touching = 0;
  for (const cell of cells) {
    if (owner.has(cell)) return false;
    const { q, r } = parse(cell);
    let own = 0;
    for (const [dq, dr] of DIRS) {
      const other = owner.get(key(q + dq, r + dr));
      if (other === undefined) continue;
      if (other !== index) return false;
      own += 1;
    }
    if (own === 0) return false;
    touching += own;
  }

  return touching >= TAVERN_SEAM;
}

// The start spaces must stay on the outer edge: nothing may be joined against them.
function touchesStartRow(
  placements: Placement[],
  lastIndex: number,
  local: { q: number; r: number }[],
  q: number,
  r: number,
): boolean {
  if (lastIndex !== 0) return false;
  const starts = new Set(
    placeHexes(placements[0], 0)
      .filter((hex) => hex.start !== undefined)
      .map((hex) => key(hex.q, hex.r)),
  );
  for (const hex of local) {
    for (const [dq, dr] of DIRS) {
      if (starts.has(key(q + hex.q + dq, r + hex.r + dr))) return true;
    }
  }

  return false;
}

// The turn in degrees, from -180 to 180, from the heading a to b to the heading c to d.
function turnOf(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number },
): number {
  let turn =
    ((Math.atan2(d.y - c.y, d.x - c.x) - Math.atan2(b.y - a.y, b.x - a.x)) * 180) / Math.PI;
  while (turn > 180) turn -= 360;
  while (turn <= -180) turn += 360;

  return turn;
}

// The largest gap between the best and the worst seat's win rate the seat check accepts over `games` bot games.
function seatLimit(games: number): number {
  return Math.max(SEAT_FLOOR, SEAT_SPREAD * Math.sqrt(SEAT_GAMES / games));
}
