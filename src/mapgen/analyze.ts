// Balance report for a map: what each space costs in turns, which routes exist, and a 0 to 100 score in named parts.
// The method and where every number comes from: research/map-balance.md.
import { CARDS, CURSES, STARTING_DECK, SYMBOLS, TERRAIN_SYMBOL, TOKENS } from "../engine/cards.ts";
import type { CardDef, Sym } from "../engine/cards.ts";
import { toPixel } from "../engine/hex.ts";
import { BLOCKADES, buildMap, downstream } from "../engine/map.ts";
import type { GameMap, Hex, MapDef } from "../engine/map.ts";
import { OFFICIAL_MAPS } from "../engine/maps.ts";

// Cards drawn per turn (research/base-rules.md section 4, phase 3).
const HAND = 4;
// Market cards a bot holds after t of its own turns: HELD_MAX x (1 - e^(-t / HELD_TURNS)). Fitted to 630 bot decks
// on the seven printed maps (research/map-balance.md 4.1).
export const HELD_MAX = 6;
export const HELD_TURNS = 5;
// Share of a turn that is lost while a piece stands still. The hand still buys a card, and the rules count a card
// without coins as half a coin when buying (research/base-rules.md section 6).
const STANDING_LOSS = 0.5;
// What a card without a coin symbol is worth when buying (research/base-rules.md section 6). A card spent on rubble or
// a base camp can be any card, so it is taken to be one of these.
const HALF_COIN = 0.5;
// Turns one coin of buying power is worth. A card spent on a space cannot buy: a card with coins loses its power in
// coins, any other card half a coin. A turn standing still keeps 1 - STANDING_LOSS of its worth by buying with the
// whole hand, and a starting hand holds 4 x 0.75 coins, so one coin is worth 0.5 / 3 turns.
const COIN_TURNS =
  (1 - STANDING_LOSS) /
  ((HAND * STARTING_DECK.reduce((sum, id) => sum + coinValue(CARDS[id]), 0)) /
    STARTING_DECK.length);
// Turns a base camp gives back per card it removes, as a share of (turns still to go / cards in the deck): a weak
// card no longer takes a place in the hand, so over R more turns a deck of N cards plays about R / N more useful
// cards. 1 is that estimate; bot games fit 0.5 to 2 about equally well (research/map-balance.md 4.5).
const THINNING = 1;
// Turns a bot has played per turn of route cost, to find the deck held on reaching a space. Measured on the test
// corridor: bots reach its middle after 8.2 turns and its last tile after 12.4 (map-balance.md 4.5).
const CLOCK_RATE = 1.25;
// Most a space can cost, in turns: a player without a card that pays buys one when the route needs it, so the wait
// for a rare card does not grow without end. Measured in bot games on a test corridor (map-balance.md 4.5), as the
// mean over the start, middle and end of the route. A space not listed has no ceiling.
const CEILING: Record<string, number> = {
  "machete 2": 0.59,
  "machete 3": 1.25,
  "machete 4": 3.03,
  "coin 2": 2.55,
  "coin 3": 2.67,
  "coin 4": 3.52,
  "paddle 2": 0.92,
  "paddle 3": 1.28,
  "paddle 4": 4.72,
  "swamp 2": 1.55,
  "swamp 3": 1.17,
  "swamp 4": 6.15,
};
// The deck is priced in steps of a quarter turn, up to LAST_TURN turns. Later turns use the last deck.
const CLOCK_STEPS = 4;
const LAST_TURN = 40;
// Turns at which the report prices each space: the first step, half way and the last steps of a printed game,
// whose bots take 17.6 rounds on average (map-balance.md 4.1). The cave token value uses the middle one.
const STAGE_TURNS: Record<string, number> = { start: 0, middle: 8, end: 16 };
// Straight line through the simulated game lengths of 52 maps: rounds = ROUNDS_BASE + ROUNDS_PER_TURN * route cost.
const ROUNDS_BASE = 2.0;
const ROUNDS_PER_TURN = 0.94;
// Predicted rounds below which a map is labelled easy, and below which it is labelled moderate.
const EASY_BELOW = 17;
const MODERATE_BELOW = 18.5;
// Highest power printed on a card (Giant Machete).
const MAX_POWER = 6;
// Cards a curse costs its owner, by curse id, read from the curse text (research/heroes-hexes.md 2.5).
const CURSE_CARDS: Record<string, number> = {
  torment: 2,
  paralysis: 1,
  voodoo: 2,
  misfortune: 2,
  cave_fever: 1,
  misery: 1,
  lethargy_machete: 2,
  lethargy_paddle: 1,
  lethargy_coin: 2,
};
// A passage this wide or narrower counts as narrow: two pieces can close it.
const NARROW = 2;
// Passage widths are counted up to this number. A full side between two large tiles is 7 spaces wide.
const WIDTH_LIMIT = 7;
// The shrines may lengthen the main route by up to this share of its steps without them. More puts them far off
// the route, against the rule to place them conveniently along it (research/muisca.md 4.5).
const SHRINE_DETOUR = 0.5;
// Two ways are both worth taking when one costs at most this share more than the other (the owner's "about 15%").
// The same margin decides which deck types have a fair route.
const FORK_MARGIN = 0.15;
// Fewest spaces of its own the other way of a fork needs, so stepping round one space is no fork.
const MIN_BRANCH = 3;
// Forks are searched over at most this many steps of the main route, two large tiles across.
const FORK_SPAN = 14;
// Forks and fair deck types a map needs (the owner's approved definition of balance and of a plot twist).
const MIN_FORKS = 2;
const MIN_FAIR_DECKS = 2;
// A turn of the chain of pieces of at least this many degrees is a curve. The printed maps turn either by at most
// 35 degrees or by at least 51.
const CURVE_ANGLE = 45;
// Score parts and their points. They add up to 100.
const PART_MAX: Record<string, number> = {
  "Route choices": 20,
  "Deck fairness": 10,
  "Start fairness": 10,
  "Terrain mix": 15,
  Shortcuts: 15,
  Bottlenecks: 10,
  Shape: 10,
  Caves: 10,
};
// Every measure of a map. `part` is the score part it counts for, null for the length measures the generator's
// styles steer. A measure with `need` scores by that minimum, every other one by the range of the printed maps.
// `unit` is the least distance outside that range at which a measure scores nothing.
const MEASURES: MeasureDef[] = [
  { name: "forks", part: "Route choices", unit: 1, need: MIN_FORKS },
  { name: "fair decks", part: "Deck fairness", unit: 1, need: MIN_FAIR_DECKS },
  { name: "start gap", part: "Start fairness", unit: 0.5 },
  { name: "longest run", part: "Terrain mix", unit: 1 },
  { name: "colour gap", part: "Terrain mix", unit: 0.05 },
  { name: "costliest quarter", part: "Terrain mix", unit: 0.05 },
  { name: "shortcut saving", part: "Shortcuts", unit: 0.05 },
  { name: "inner path harder", part: "Shortcuts", unit: 0.25 },
  { name: "narrow passages", part: "Bottlenecks", unit: 1 },
  { name: "narrowest", part: "Bottlenecks", unit: 1 },
  { name: "curves", part: "Shape", unit: 1 },
  { name: "straightness", part: "Shape", unit: 0.1 },
  { name: "start turn", part: "Shape", unit: 15 },
  { name: "end turn", part: "Shape", unit: 15 },
  { name: "caves worth it", part: "Caves", unit: 0.25 },
  { name: "rounds", part: null, unit: 1 },
  { name: "turns per step", part: null, unit: 0.05 },
  { name: "spaces", part: null, unit: 10 },
  { name: "steps", part: null, unit: 2 },
];
// Cost in the easy profile for a space the starting deck cannot pay.
const CLOSED = Infinity;
// Differences smaller than this are rounding: a measure this close to the printed range is inside it.
const ROUNDING = 1e-9;

// The 18 market cards of the base game, and the cost tables per deck profile, built once from the card list. A
// profile lists one table per quarter turn: the deck a player holds after that many turns. `invested` is the deck of
// a whole game, the same at every turn.
const MARKET = Object.values(CARDS).filter((card) => card.set === "base" && card.kind === "market");
// Share of each market card among the market cards the bots hold in turns 1 to 16 of 210 games on the seven printed
// maps (research/map-balance.md 4.1). Measured. A card not listed was never or almost never held.
export const MARKET_SHARE: Record<string, number> = {
  scout: 0.226,
  trailblazer: 0.213,
  jack: 0.136,
  captain: 0.114,
  giant_machete: 0.094,
  photographer: 0.058,
  pioneer: 0.044,
  journalist: 0.041,
  transmitter: 0.025,
  travel_log: 0.019,
  compass: 0.015,
  millionaire: 0.007,
  prop_plane: 0.006,
  treasure_chest: 0.001,
};
const TABLES: Record<string, CostTable[]> = {
  strong: staged(null),
  invested: [costTable(HELD_MAX, null)],
  jungle: staged("green"),
  river: staged("blue"),
  village: staged("yellow"),
};
// The starting deck alone: it has no route on a map with a shrine whose sacrifice it cannot make.
const STARTER = costTable(0, null);
const TOKEN_VALUE = tokenValue(tableAt(TABLES.strong, STAGE_TURNS.middle));
// The shrine plan of each cost table seen, and the grid it was made on (`shrinePlan`).
const plans = new WeakMap<Costs, { grid: Grid; plan: Plan | null }>();
// The values of every measure on the seven printed maps, lowest first, made on first use (`printedValues`).
let printed: Record<string, number[]> | null = null;

// A real route choice on the main route: two ways between the same two spaces that share no space in between.
export interface Fork {
  // The main route's way and the other way, each from the space where they split to the space where they meet.
  main: string[];
  branch: string[];
  // Turns of each way for the reference deck, less a token's worth for a cave only that way passes.
  turns: [number, number];
  // What sets the two ways apart: "shortcut" (the shorter way's spaces cost more), "colour" (one deck type prefers
  // each way), "cave", "curse" (demon spaces on one way only) or "tunnel".
  prices: string[];
}

export interface Measure {
  name: string;
  value: number;
  // Lowest and highest value on the seven printed maps, and their median.
  printed: [number, number];
  typical: number;
  // Score part the measure counts for, or null for a length measure that does not count.
  part: string | null;
  // The least distance outside the printed range at which the measure scores nothing, and the minimum it needs
  // instead of a range, if any.
  unit: number;
  need?: number;
  // 0 to 1: how well the value meets the printed range, or the minimum when the measure has one.
  share: number;
}

export interface MapAnalysis {
  hexes: number;
  // Cheapest route per deck profile, or null when the profile cannot get through. `strong` is the main route.
  routes: Record<string, RouteInfo | null>;
  // Share of the main route's power per symbol.
  mix: Record<Sym, number>;
  // Longest run of same-terrain steps on the main route.
  longestRun: number;
  // Number of narrow passages (1 or 2 spaces wide) every route has to pass.
  chokepoints: number;
  // Width in spaces of the narrowest passage on the way to El Dorado, counted up to 7.
  narrowest: number;
  passages: Passage[];
  // What the main route saves over the easy route, and what it demands.
  shortcut: {
    stepsSaved: number;
    turnsSaved: number;
    hardestCost: number;
    cardsBurned: number;
  } | null;
  // Predicted length of a three player game in rounds, and the label that goes with it. Separate from the score.
  predictedRounds: number;
  difficulty: Difficulty;
  // 0 to 100, the sum of `parts`. Higher means better balanced, not harder.
  score: number;
  parts: ScorePart[];
  // The cost table every map is measured with, in turns per space.
  weights: SpaceWeight[];
  layers: MapLayers;
  // True when the shrines add more than SHRINE_DETOUR of the steps to the main route. The generator skips such maps.
  shrinesFar: boolean;
  forks: Fork[];
  // Every measure with the printed range. The score is built from these.
  measures: Measure[];
  notes: string[];
}

// One number per space, for the layers the map screen can show. Closed spaces are left out.
export interface MapLayers {
  // Turns to enter the space.
  cost: Record<string, number>;
  // Extra turns of the cheapest route through the space, compared with the best route. 0 lies on a best route.
  detour: Record<string, number>;
  // Turns still to go from the space to El Dorado.
  toEnd: Record<string, number>;
}

export interface Passage {
  width: number;
  // Number of steps the passage stays this narrow.
  length: number;
  cells: string[];
}

export interface RouteInfo {
  steps: number;
  // Cost of the route in turns.
  effort: number;
  hardestCost: number;
  cardsBurned: number;
  // Curses drawn on demon and tunnel spaces along the route.
  curses: number;
  // Skull spaces crossed, where a turn may not end.
  skulls: number;
  path: string[];
}

export interface ScorePart {
  name: string;
  score: number;
  max: number;
  note: string;
}

export interface SpaceWeight {
  space: string;
  turns: number;
  why: string;
}

export type Difficulty = "easy" | "moderate" | "difficult";

interface CostTable {
  // Turns to enter a landscape space, by symbol and then by power 1 to 6. Infinity when no card pays.
  land: Record<Sym, number[]>;
  // Turns to enter a swamp space by its number: one card of exactly that power.
  swamp: number[];
  // Turns for the sacrifice at a shrine, by shrine colour.
  shrine: Record<string, number>;
  // Cards in the deck.
  size: number;
  card: number;
  curse: number;
  skull: number;
  blockade: number;
}

// What one deck profile pays on a map: turns to enter each cell, and the cost table each cell is priced with (the
// deck held on reaching it), which also prices a run through rapids from the cell, a skull, a blockade onto the cell
// and a shrine sacrifice. With `easy` only spaces a starting deck can pay are open.
interface Costs {
  cell: number[];
  table: CostTable[];
  easy: boolean;
}

interface Deck {
  cards: { card: CardDef; weight: number }[];
  size: number;
}

interface MeasureDef {
  name: string;
  part: string | null;
  unit: number;
  need?: number;
}

// The chain of pieces as the printed maps bend it: curves, how straight it runs, how it leaves the start row and how
// the end tile continues it, and on each curve whether the inner half costs more than the outer half.
interface Shape {
  curves: number;
  straightness: number;
  startTurn: number;
  endTurn: number;
  innerHarder: number;
}

// A map as numbered cells. `next` lists the cells a piece can step onto, `blocked` marks steps across a blockade.
interface Grid {
  map: GameMap;
  cells: string[];
  index: Map<string, number>;
  hexes: Hex[];
  next: number[][];
  blocked: boolean[][];
  // For every cell, the steps that lead onto it: the cell stepped from and its slot in that cell's `next`.
  into: { from: number; slot: number }[][];
  // For every rapids cell the cell its current carries a piece to, or -1 (M 4.3).
  flow: number[];
  starts: number[];
  finish: number[];
}

// One paddle card played through rapids: the cells it crosses, where the piece comes to rest, and the turns.
interface Run {
  to: number;
  cost: number;
  crossed: number[];
}

// `run` is the highest power one card pays in a row through rapids.
interface Walk {
  path: number[];
  cost: number;
  run: number;
}
// A search made by `spread`: the cost of each cell, the cell it was reached from, and the cells a rapids run crossed.
interface Field {
  dist: number[];
  parent: number[];
  via: (number[] | null)[];
}
// The searches of one cost table out of the start (key -1) and out of every shrine space, and the spaces its main
// route stops on.
interface Plan {
  fields: Map<number, Field>;
  stops: number[];
}
// A way through some shrine spaces: the turns it walks and the spaces it stops on.
interface Way {
  cost: number;
  stops: number[];
}

// Analyses a map definition. Throws when the map cannot be built. The score compares every measure with the range
// of the seven printed maps, and asks for at least MIN_FORKS forks and MIN_FAIR_DECKS fair deck types.
export function analyzeMap(def: MapDef): MapAnalysis {
  const { analysis, values, later } = examine(def);
  if (!values) return analysis;
  const seen = printedValues();
  const measures: Measure[] = MEASURES.map((entry) => {
    const range: [number, number] = [seen[entry.name][0], seen[entry.name].at(-1) as number];

    return {
      name: entry.name,
      value: values[entry.name],
      printed: range,
      typical: seen[entry.name][Math.floor(seen[entry.name].length / 2)],
      part: entry.part,
      unit: entry.unit,
      ...(entry.need === undefined ? {} : { need: entry.need }),
      share: shareOf(entry, values[entry.name], range),
    };
  });
  const parts: ScorePart[] = Object.entries(PART_MAX).map(([name, max]) => {
    const own = measures.filter((measure) => measure.part === name);
    const share = own.reduce((sum, measure) => sum + measure.share, 0) / own.length;

    return {
      name: name,
      score: Math.round(share * max),
      max: max,
      note: own.map((measure) => describe(measure)).join(" "),
    };
  });

  return {
    ...analysis,
    score: parts.reduce((sum, part) => sum + part.score, 0),
    parts: parts,
    measures: measures,
    notes: [
      ...parts.map((part) => `${part.name} ${part.score}/${part.max}: ${part.note}`),
      ...later,
    ],
  };
}

// The value of every measure on each of the seven printed maps, lowest first, by measure name.
export function printedValues(): Record<string, number[]> {
  if (printed) return printed;
  const out: Record<string, number[]> = {};
  for (const def of OFFICIAL_MAPS) {
    const { values } = examine(def);
    if (!values) throw new Error(`printed map ${def.id} has no route`);
    for (const [name, value] of Object.entries(values)) (out[name] ??= []).push(value);
  }
  for (const list of Object.values(out)) list.sort((a, b) => a - b);
  printed = out;

  return out;
}

// The cost table of the reference deck as a flat list, for the report and the document. `turns` is the price half
// way through a game; `why` adds the price on the first step and in the last turns, when the deck differs.
export function spaceWeights(): SpaceWeight[] {
  const stages = Object.values(STAGE_TURNS).map((turn) => tableAt(TABLES.strong, turn));
  const names: Record<Sym, string> = { machete: "jungle", coin: "village", paddle: "water" };
  const rows: { space: string; price: (table: CostTable) => number; why: string }[] = [];
  for (const sym of SYMBOLS) {
    for (let power = 1; power <= 4; power++) {
      rows.push({
        space: `${names[sym]} ${power}`,
        price: (table) => table.land[sym][power],
        why: `one ${sym} card of power ${power} or more`,
      });
    }
  }
  rows.push({
    space: "rubble, per card",
    price: (table) => table.card,
    why: "any card, discarded",
  });
  rows.push({
    space: "base camp, per card",
    price: (table) => table.card,
    why: "any card, removed from the game; on a map, less turns still to go / cards in the deck, at least 0",
  });
  rows.push({ space: "demon, per symbol", price: (table) => table.curse, why: "one curse" });
  for (let power = 1; power <= 4; power++) {
    rows.push({
      space: `swamp ${power}`,
      price: (table) => table.swamp[power],
      why: `one card of exactly power ${power}`,
    });
  }
  rows.push({
    space: "skull, extra",
    price: (table) => table.skull,
    why: "a turn may not end here",
  });
  rows.push({
    space: "blockade, extra",
    price: (table) => table.blockade,
    why: "average of the six",
  });
  const text = (turns: number): string => (Number.isFinite(turns) ? turns.toFixed(2) : "closed");
  const out: SpaceWeight[] = rows.map((row) => {
    const [first, middle, last] = stages.map((table) => row.price(table));

    return {
      space: row.space,
      turns: middle,
      why: `${row.why}; first step ${text(first)}, last turns ${text(last)}`,
    };
  });
  out.push({ space: "cave token, gain", turns: TOKEN_VALUE, why: "average of the 36 tokens" });

  return out;
}

// The cells from the search's source to `at`, following `parent`.
function branchTo(parent: Int32Array, at: number): number[] {
  const out: number[] = [];
  for (let cell = at; cell >= 0; cell = parent[cell]) out.push(cell);

  return out.reverse();
}

// Numbers the cells of a map and lists the steps a piece can take.
function buildGrid(map: GameMap): Grid {
  const cells = Object.keys(map.hexes);
  const index = new Map<string, number>(cells.map((cell, at) => [cell, at]));
  const hexes = cells.map((cell) => map.hexes[cell]);
  const next: number[][] = [];
  const blocked: boolean[][] = [];
  cells.forEach((cell, at) => {
    next[at] = [];
    blocked[at] = [];
    if (hexes[at].terrain === "mountain") return;
    for (const other of [...map.adjacent[cell], ...(map.tunnels[cell] ?? [])]) {
      const to = index.get(other) as number;
      if (hexes[to].terrain === "mountain" || hexes[to].terrain === "start") continue;
      next[at].push(to);
      blocked[at].push(map.edgeSpot[`${cell}|${other}`] !== undefined);
    }
  });

  const into: { from: number; slot: number }[][] = cells.map(() => []);
  next.forEach((list, from) => {
    list.forEach((to, slot) => into[to].push({ from: from, slot: slot }));
  });
  const flow = cells.map((cell, at) => {
    const to = downstream(map, cell);
    const slot = to === null ? -1 : next[at].indexOf(index.get(to) as number);

    return slot < 0 || blocked[at][slot] ? -1 : next[at][slot];
  });

  return {
    map: map,
    cells: cells,
    index: index,
    hexes: hexes,
    next: next,
    blocked: blocked,
    into: into,
    flow: flow,
    starts: map.starts.map((cell) => index.get(cell) as number),
    finish: map.finish.map((cell) => index.get(cell) as number),
  };
}

// What a deck profile pays on the map. Each cell is priced with the deck held when the cheapest way reaches it
// (`clockOf`). With `easy` only spaces a starting deck can pay stay open.
function cellCosts(grid: Grid, tables: CostTable[], easy: boolean): Costs {
  const { table, enter, total } = clockOf(grid, tables, easy);
  const cell = grid.hexes.map((hex, at) => {
    const price = priceOf(hex, table[at], easy);
    if (hex.terrain !== "basecamp" || !Number.isFinite(total)) return price;

    return Math.max(
      0,
      price - (hex.cost * THINNING * Math.max(0, total - enter[at])) / table[at].size,
    );
  });

  return { cell: cell, table: table, easy: easy };
}

// Cells ordered by cost, cheapest first, for the cheapest path searches.
class CellQueue {
  private cells: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.cells.length;
  }

  pop(): number {
    const top = this.cells[0];
    const at = this.cells.pop() as number;
    const key = this.keys.pop() as number;
    const length = this.cells.length;
    let slot = 0;
    while (length > 0) {
      let down = 2 * slot + 1;
      if (down >= length) break;
      if (down + 1 < length && this.keys[down + 1] < this.keys[down]) down += 1;
      if (this.keys[down] >= key) break;
      this.cells[slot] = this.cells[down];
      this.keys[slot] = this.keys[down];
      slot = down;
    }
    if (length > 0) {
      this.cells[slot] = at;
      this.keys[slot] = key;
    }

    return top;
  }

  push(at: number, key: number): void {
    let slot = this.cells.length;
    this.cells.push(at);
    this.keys.push(key);
    while (slot > 0) {
      const up = (slot - 1) >> 1;
      if (this.keys[up] <= key) break;
      this.cells[slot] = this.cells[up];
      this.keys[slot] = this.keys[up];
      slot = up;
    }
    this.cells[slot] = at;
    this.keys[slot] = key;
  }
}

// The way that walks the fewest turns.
function cheapest(ways: Way[]): Way {
  return ways.reduce((best, way) => (way.cost < best.cost ? way : best));
}

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

// The cost table each cell is priced with: the deck held after the turns the cheapest way from the start spaces takes
// to the cell before it. Each step of this search is priced with the deck of its own time, so a space far along the
// route is paid with a bigger deck than the same space next to the start.
function clockOf(
  grid: Grid,
  tables: CostTable[],
  easy: boolean,
): { table: CostTable[]; enter: number[]; total: number } {
  const size = grid.cells.length;
  const dist = Array.from({ length: size }, () => Infinity);
  const enter = Array.from({ length: size }, () => Infinity);
  const queue = new CellQueue();
  for (const at of grid.starts) {
    dist[at] = 0;
    enter[at] = 0;
    queue.push(at, 0);
  }
  const done = new Uint8Array(size);
  while (queue.size > 0) {
    const at = queue.pop();
    if (done[at] || grid.hexes[at].finish) continue;
    done[at] = 1;
    const table = tableAt(tables, dist[at] * CLOCK_RATE);
    grid.next[at].forEach((to, slot) => {
      const step =
        priceOf(grid.hexes[to], table, easy) + (grid.blocked[at][slot] ? table.blockade : 0);
      if (dist[at] + step >= dist[to]) return;
      dist[to] = dist[at] + step;
      enter[to] = dist[at];
      queue.push(to, dist[to]);
    });
  }

  return {
    table: enter.map((turns) => tableAt(tables, turns * CLOCK_RATE)),
    enter: enter,
    total: Math.min(...grid.finish.map((at) => dist[at])),
  };
}

// What a card is worth when buying: its power when it shows a coin, half a coin otherwise.
function coinValue(card: CardDef): number {
  return card.symbols.includes("coin") ? card.power : HALF_COIN;
}

// Share of the route's turns that falls in its costliest quarter of steps. 0.25 is even.
function costliestQuarter(cost: number[], path: number[]): number {
  const quarters = [0, 0, 0, 0];
  const steps = path.length - 1;
  let total = 0;
  for (let step = 1; step <= steps; step++) {
    quarters[Math.min(3, Math.floor(((step - 1) * 4) / steps))] += cost[path[step]];
    total += cost[path[step]];
  }

  return total > 0 ? Math.max(...quarters) / total : 1;
}

// The cost table of a deck with `bought` market cards. `focus` adds as many again, all of one card colour. Every
// price is the share of a hand the cards take, the wait for a card that pays, and the buying power those cards lose.
function costTable(bought: number, focus: string | null): CostTable {
  const deck = referenceDeck(bought, focus);
  const spend = (cards: number, coins: number): number => cards / HAND + COIN_TURNS * cards * coins;
  const land: Record<Sym, number[]> = { machete: [], coin: [], paddle: [] };
  for (const sym of SYMBOLS) {
    for (let power = 1; power <= MAX_POWER; power++) {
      const pays = (card: CardDef): boolean => card.symbols.includes(sym) && card.power >= power;
      const mean = meanOf(deck, pays, (card) => card.power);
      const price =
        mean === 0
          ? CLOSED
          : spend(power / mean, meanOf(deck, pays, coinValue)) + standing(share(deck, pays, true));
      // A card that pays this power also pays every lower one, so a space never costs less than the one below it.
      land[sym][power] = Math.max(
        Math.min(price, CEILING[`${sym} ${power}`] ?? CLOSED),
        land[sym][power - 1] ?? 0,
      );
    }
  }
  const swamp: number[] = [];
  for (let power = 1; power <= MAX_POWER; power++) {
    const pays = (card: CardDef): boolean => card.symbols.length > 0 && card.power === power;
    const chance = share(deck, pays, true);
    const price =
      chance === 0 ? CLOSED : spend(1, meanOf(deck, pays, coinValue)) + standing(chance);
    swamp[power] = Math.min(price, CEILING[`swamp ${power}`] ?? CLOSED);
  }
  const shrine: Record<string, number> = {};
  for (const colour of ["green", "blue", "yellow", "purple"]) {
    const pays = (card: CardDef): boolean =>
      card.color === colour || (card.color === "white" && colour !== "purple");
    shrine[colour] = spend(1, meanOf(deck, pays, coinValue)) + standing(share(deck, pays, false));
  }
  const curses = Object.values(CURSES);
  const curseCards =
    curses.reduce((sum, entry) => sum + entry.copies * (CURSE_CARDS[entry.id] ?? 1), 0) /
    curses.reduce((sum, entry) => sum + entry.copies, 0);
  const table: CostTable = {
    land: land,
    swamp: swamp,
    shrine: shrine,
    size: deck.size,
    card: spend(1, HALF_COIN),
    curse: spend(curseCards, HALF_COIN),
    skull: 0,
    blockade: 0,
  };
  table.skull =
    SYMBOLS.reduce(
      (sum, sym) => sum + standing(share(deck, (card) => card.symbols.includes(sym), true)),
      0,
    ) / SYMBOLS.length;
  table.blockade =
    BLOCKADES.reduce((sum, blockade) => {
      const sym = TERRAIN_SYMBOL[blockade.terrain];

      return sum + (sym ? land[sym][blockade.cost] : blockade.cost * table.card);
    }, 0) / Math.max(1, BLOCKADES.length);

  return table;
}

// One measure as text: its value and what it is held against.
function describe(measure: Measure): string {
  const text = (value: number): string =>
    Number.isInteger(value) ? String(value) : value.toFixed(2);
  const need = MEASURES.find((entry) => entry.name === measure.name)?.need;
  const range = `printed ${text(measure.printed[0])} to ${text(measure.printed[1])}`;

  return `${measure.name} ${text(measure.value)} (${need === undefined ? range : `needs ${need}, ${range}`}).`;
}

// Predicted game length as a label. The limits were the midpoints between the printed easy, moderate and difficult
// maps under the 2026-12-08 cost table and were kept as they were (research/map-balance.md section 5).
function difficultyOf(rounds: number): Difficulty {
  if (rounds < EASY_BELOW) return "easy";

  return rounds < MODERATE_BELOW ? "moderate" : "difficult";
}

// Everything `analyzeMap` reports except the score: routes, layers, forks and the value of every measure. `values`
// is null when no route reaches El Dorado. `later` holds the notes that follow the part notes.
function examine(def: MapDef): {
  analysis: MapAnalysis;
  values: Record<string, number> | null;
  later: string[];
} {
  const map = buildMap(def);
  const grid = buildGrid(map);
  const costs = cellCosts(grid, TABLES.strong, false);
  const cost = costs.cell;
  const decks = ["jungle", "river", "village"].map((name) => cellCosts(grid, TABLES[name], false));
  const routes: Record<string, RouteInfo | null> = {
    starter: map.shrines.some((colour) => STARTER.shrine[colour] === CLOSED)
      ? null
      : route(grid, cellCosts(grid, TABLES.strong, true)),
    jungle: route(grid, decks[0]),
    river: route(grid, decks[1]),
    village: route(grid, decks[2]),
    invested: route(grid, cellCosts(grid, TABLES.invested, false)),
    strong: route(grid, costs),
  };
  const strong = routes.strong;
  const weights = spaceWeights();
  const blank: MapAnalysis = {
    hexes: grid.cells.length,
    routes: routes,
    mix: { machete: 0, coin: 0, paddle: 0 },
    longestRun: 0,
    chokepoints: 0,
    narrowest: 0,
    passages: [],
    shortcut: null,
    predictedRounds: 0,
    difficulty: "difficult",
    score: 0,
    parts: [],
    weights: weights,
    layers: { cost: {}, detour: {}, toEnd: {} },
    shrinesFar: false,
    forks: [],
    measures: [],
    notes: ["No route reaches El Dorado."],
  };
  if (!strong) return { analysis: blank, values: null, later: [] };

  const main = strong.path.map((cell) => grid.index.get(cell) as number);
  const mix: Record<Sym, number> = { machete: 0, coin: 0, paddle: 0 };
  let power = 0;
  for (const at of main.slice(1)) {
    const sym = TERRAIN_SYMBOL[grid.hexes[at].terrain];
    if (!sym) continue;
    mix[sym] += grid.hexes[at].cost;
    power += grid.hexes[at].cost;
  }
  for (const sym of SYMBOLS) mix[sym] = power > 0 ? mix[sym] / power : 0;
  const supply = supplyShare();
  const colourGap = SYMBOLS.reduce((sum, sym) => sum + Math.abs(mix[sym] - supply[sym]) / 2, 0);

  const longestRun = longestRunOn(grid, main);
  const passages = narrowPassages(grid);
  const narrowest = widthOf(grid);
  const fast = routes.invested ?? strong;
  const easy = route(grid, cellCosts(grid, TABLES.invested, true));
  const shortcut = easy
    ? {
        stepsSaved: easy.steps - fast.steps,
        turnsSaved: easy.effort - fast.effort,
        hardestCost: fast.hardestCost,
        cardsBurned: fast.cardsBurned,
      }
    : null;
  const { detour, toEnd } = reach(grid, costs);
  const predictedRounds = ROUNDS_BASE + ROUNDS_PER_TURN * strong.effort;
  const forks = forksOf(grid, costs, main, decks);
  const shape = shapeOf(grid, cost);
  const efforts = [routes.jungle, routes.river, routes.village].map(
    (info) => info?.effort ?? Infinity,
  );
  const best = Math.min(...efforts);
  const starts = grid.starts.map((at) => toEnd[at]);
  const worth = grid.map.caves.filter((cave) =>
    grid.map.adjacent[cave].some((cell) => detour[grid.index.get(cell) ?? -1] <= TOKEN_VALUE),
  ).length;

  const values: Record<string, number> = {
    forks: forks.length,
    "fair decks": efforts.filter((effort) => effort < CLOSED && effort <= best * (1 + FORK_MARGIN))
      .length,
    "start gap": Math.max(...starts) - Math.min(...starts),
    "longest run": longestRun,
    "colour gap": colourGap,
    "costliest quarter": costliestQuarter(cost, main),
    "shortcut saving": easy ? Math.max(0, (easy.effort - fast.effort) / easy.effort) : 1,
    "inner path harder": shape.innerHarder,
    "narrow passages": passages.length,
    narrowest: narrowest,
    curves: shape.curves,
    straightness: shape.straightness,
    "start turn": shape.startTurn,
    "end turn": shape.endTurn,
    "caves worth it": grid.map.caves.length === 0 ? 0 : worth / Math.max(grid.map.caves.length, 2),
    rounds: predictedRounds,
    "turns per step": strong.effort / strong.steps,
    spaces: grid.cells.length,
    steps: strong.steps,
  };

  const shrines = shrineDetour(grid, strong);
  const shrinesFar = shrines !== null && shrines.added > shrines.plain * SHRINE_DETOUR;
  const later = [
    `Predicted length ${predictedRounds.toFixed(1)} rounds (${difficultyOf(predictedRounds)}). The main route costs ${strong.effort.toFixed(1)} turns over ${strong.steps} steps.`,
    ...expansionNotes(grid, def, strong, shrines, shrinesFar),
    `Space costs in turns: ${weights.map((weight) => `${weight.space} ${weight.turns.toFixed(2)}`).join(", ")}.`,
  ];
  const analysis: MapAnalysis = {
    ...blank,
    mix: mix,
    longestRun: longestRun,
    chokepoints: passages.length,
    narrowest: narrowest,
    passages: passages,
    shortcut: shortcut,
    predictedRounds: predictedRounds,
    difficulty: difficultyOf(predictedRounds),
    layers: layersOf(grid, cost, detour, toEnd),
    shrinesFar: shrinesFar,
    forks: forks,
    notes: later,
  };

  return { analysis: analysis, values: values, later: later };
}

// Notes on expansion pieces: curses, the tavern, skulls and shrines.
function expansionNotes(
  grid: Grid,
  def: MapDef,
  strong: RouteInfo,
  shrines: { added: number; plain: number } | null,
  shrinesFar: boolean,
): string[] {
  const map = grid.map;
  const notes: string[] = [];
  if (map.sets.includes("heroes")) {
    const tunnel = strong.path.some(
      (cell, at) => at > 0 && (map.tunnels[strong.path[at - 1]] ?? []).includes(cell),
    );
    notes.push(
      strong.curses === 0
        ? "The main route avoids every demon space, so curses are a free choice here."
        : `The main route draws ${strong.curses} curse(s)${tunnel ? " and uses a tunnel as a shortcut" : ""}.`,
    );
    if (!def.tavern)
      notes.push(
        "No hero tavern is placed. The setup sheet attaches it to the second terrain tile.",
      );
  }
  if (map.sets.includes("muisca")) {
    if (strong.skulls > 0)
      notes.push(
        `The main route crosses ${strong.skulls} skull space(s), where a turn may not end.`,
      );
    if (shrines)
      notes.push(
        `${map.shrines.length} shrine(s) must be visited before El Dorado. They add ${shrines.added} step(s) to the main route.`,
      );
    if (shrinesFar)
      notes.push(
        "The shrines lie far off the route. The rules ask for easy access for all players.",
      );
  }

  return notes;
}

// The fork between steps `from` and `to` of the main route with `branch` as the other way, or null when the two
// ways are no real choice (see `forksOf`).
function forkAt(
  grid: Grid,
  costs: Costs,
  decks: Costs[],
  main: number[],
  from: number,
  to: number,
  branch: number[],
): Fork | null {
  const inner = branch.slice(1, -1);
  const way = main.slice(from, to + 1);
  if (inner.length < MIN_BRANCH) return null;
  const onWay = new Set(way);
  const apart = inner.some((at) =>
    grid.map.adjacent[grid.cells[at]].every((cell) => !onWay.has(grid.index.get(cell) as number)),
  );
  if (!apart) return null;
  const shrines = (cells: number[]): string[] => cells.flatMap((at) => grid.hexes[at].shrine ?? []);
  const kept = shrines(inner);
  if (shrines(way.slice(1, -1)).some((color) => !kept.includes(color))) return null;
  const raw = [wayCost(grid, costs, way), wayCost(grid, costs, branch)];
  if (!Number.isFinite(raw[0]) || !Number.isFinite(raw[1])) return null;

  const caves = [way.slice(1, -1), inner].map(
    (cells) =>
      new Set(
        cells.flatMap((at) =>
          grid.map.adjacent[grid.cells[at]].filter((cell) => grid.map.hexes[cell].cave),
        ),
      ),
  );
  const own = caves.map((set, at) => [...set].filter((cell) => !caves[1 - at].has(cell)).length);
  const turns: [number, number] = [raw[0] - own[0] * TOKEN_VALUE, raw[1] - own[1] * TOKEN_VALUE];
  if (Math.abs(turns[0] - turns[1]) > FORK_MARGIN * Math.min(turns[0], turns[1])) return null;

  const prices: string[] = [];
  const hard = [way, branch].map((cells) => splitCost(grid, costs, cells) / (cells.length - 1));
  const short = way.length < branch.length ? 0 : 1;
  if (way.length !== branch.length && hard[short] > hard[1 - short] + ROUNDING)
    prices.push("shortcut");
  const prefer = decks.map((deck) => {
    const gap = splitCost(grid, deck, branch) - splitCost(grid, deck, way);

    return Math.abs(gap) < ROUNDING ? 0 : Math.sign(gap);
  });
  if (prefer.includes(1) && prefer.includes(-1)) prices.push("colour");
  if (own[0] + own[1] > 0) prices.push("cave");
  const demons = (cells: number[]): boolean =>
    cells.some((at) => grid.hexes[at].terrain === "demon");
  if (demons(inner) !== demons(way.slice(1, -1))) prices.push("curse");
  const tunnel = (cells: number[]): boolean =>
    cells.some(
      (at, step) =>
        step > 0 && (grid.map.tunnels[grid.cells[cells[step - 1]]] ?? []).includes(grid.cells[at]),
    );
  if (tunnel(way) || tunnel(branch)) prices.push("tunnel");
  if (prices.length === 0) return null;

  return {
    main: way.map((at) => grid.cells[at]),
    branch: branch.map((at) => grid.cells[at]),
    turns: turns,
    prices: prices,
  };
}

// Real route choices on the main route. From each space of the main route a search finds the cheapest ways that
// leave it and meet it again further on without touching it in between. Such a way is a fork when it has at least
// MIN_BRANCH spaces of its own, lies two spaces away from the main route somewhere (so a piece on it cannot step
// across), visits every shrine the main route's way visits, costs within FORK_MARGIN of that way and has a price
// of its own. Overlapping forks count once. Rapids are left out: a piece cannot rest on them, so they are no plain step.
function forksOf(grid: Grid, costs: Costs, main: number[], decks: Costs[]): Fork[] {
  const size = grid.cells.length;
  const pos = new Int32Array(size).fill(-1);
  main.forEach((at, step) => {
    if (pos[at] < 0) pos[at] = step;
  });
  const along = [0];
  for (let step = 1; step < main.length; step++)
    along.push(along[step - 1] + stepCost(grid, costs, main[step - 1], main[step]));

  const found: { from: number; to: number; fork: Fork }[] = [];
  const dist = new Float64Array(size);
  const parent = new Int32Array(size);
  for (let from = 0; from + 2 < main.length; from++) {
    const reach = along[Math.min(main.length - 1, from + FORK_SPAN)] - along[from];
    const limit =
      (Number.isFinite(reach) ? reach : (along.at(-1) ?? 0)) * (1 + FORK_MARGIN) + TOKEN_VALUE;
    dist.fill(Infinity);
    parent.fill(-1);
    dist[main[from]] = 0;
    const queue = new CellQueue();
    queue.push(main[from], 0);
    while (queue.size > 0) {
      const at = queue.pop();
      if (at !== main[from] && pos[at] >= 0) {
        const fork = forkAt(grid, costs, decks, main, from, pos[at], branchTo(parent, at));
        if (fork) found.push({ from: from, to: pos[at], fork: fork });
        continue;
      }
      grid.next[at].forEach((to, slot) => {
        if (grid.flow[to] >= 0 || (pos[to] >= 0 && (at === main[from] || pos[to] <= from))) return;
        if (pos[to] < 0 && grid.hexes[to].finish) return;
        const total =
          dist[at] + costs.cell[to] + (grid.blocked[at][slot] ? costs.table[to].blockade : 0);
        if (total > limit || total >= dist[to]) return;
        dist[to] = total;
        parent[to] = at;
        queue.push(to, total);
      });
    }
  }

  const out: Fork[] = [];
  let end = -1;
  for (const entry of found.sort((a, b) => a.to - b.to || b.from - a.from)) {
    if (entry.from < end) continue;
    out.push(entry.fork);
    end = entry.to;
  }

  return out;
}

// The three map layers by cell name. Closed spaces are left out.
function layersOf(grid: Grid, cost: number[], detour: number[], toEnd: number[]): MapLayers {
  const layers: MapLayers = { cost: {}, detour: {}, toEnd: {} };
  grid.cells.forEach((cell, at) => {
    if (cost[at] < CLOSED) layers.cost[cell] = cost[at];
    if (toEnd[at] < CLOSED) layers.toEnd[cell] = toEnd[at];
    if (detour[at] < CLOSED) layers.detour[cell] = detour[at];
  });

  return layers;
}

// Longest run of steps on one terrain along a path.
function longestRunOn(grid: Grid, path: number[]): number {
  let longest = 0;
  let run = 0;
  let last = "";
  for (const at of path.slice(1)) {
    run = grid.hexes[at].terrain === last ? run + 1 : 1;
    last = grid.hexes[at].terrain;
    longest = Math.max(longest, run);
  }

  return longest;
}

// Largest number of routes from the start spaces to El Dorado that share no space, counted up to `limit`. That is
// also the width of the narrowest passage. `role` is 0 for a cell left out, 1 for a normal cell, 2 for a source
// and 3 for a goal. `seen` is filled with what the start side still reaches: [entered, left] per cell.
function maxFlow(grid: Grid, role: number[], limit: number, seen: Uint8Array): number {
  const size = grid.cells.length;
  const used = new Uint8Array(size);
  const flow: number[][] = grid.next.map((list) => list.map(() => 0));
  const parent = new Int32Array(2 * size);
  const slotOf = new Int32Array(2 * size);
  let total = 0;
  while (total < limit) {
    seen.fill(0);
    const queue: number[] = [];
    for (let at = 0; at < size; at++) {
      if (role[at] !== 2) continue;
      seen[2 * at] = 1;
      seen[2 * at + 1] = 1;
      parent[2 * at + 1] = -1;
      queue.push(2 * at + 1);
    }
    let reached = -1;
    for (let head = 0; head < queue.length && reached < 0; head++) {
      const node = queue[head];
      const at = node >> 1;
      if (node % 2 === 1) {
        // Leaving a cell: step onto a neighbour, or undo the flow through this cell.
        for (let slot = 0; slot < grid.next[at].length; slot++) {
          const to = grid.next[at][slot];
          if (role[to] === 0 || role[to] === 2 || seen[2 * to]) continue;
          seen[2 * to] = 1;
          parent[2 * to] = node;
          slotOf[2 * to] = slot;
          if (role[to] === 3) {
            reached = 2 * to;
            break;
          }
          queue.push(2 * to);
        }
        if (reached < 0 && used[at] && !seen[2 * at]) {
          seen[2 * at] = 1;
          parent[2 * at] = node;
          slotOf[2 * at] = -1;
          queue.push(2 * at);
        }
      } else {
        // Entering a cell: pass through it when it is free, or push flow back to where it came from.
        if (!used[at] && !seen[2 * at + 1]) {
          seen[2 * at + 1] = 1;
          parent[2 * at + 1] = node;
          queue.push(2 * at + 1);
        }
        for (const { from, slot } of grid.into[at]) {
          if (flow[from][slot] === 0 || role[from] === 0 || seen[2 * from + 1]) continue;
          seen[2 * from + 1] = 1;
          parent[2 * from + 1] = node;
          slotOf[2 * from + 1] = slot;
          queue.push(2 * from + 1);
        }
      }
    }
    if (reached < 0) return total;
    for (let node = reached; parent[node] >= 0; node = parent[node]) {
      const before = parent[node];
      const at = node >> 1;
      const from = before >> 1;
      if (node % 2 === 0 && before % 2 === 1 && from !== at) flow[from][slotOf[node]] += 1;
      else if (node % 2 === 1 && before % 2 === 0 && from === at) used[at] = 1;
      else if (node % 2 === 0 && before % 2 === 1) used[at] = 0;
      else flow[at][slotOf[node]] -= 1;
    }
    total += 1;
  }

  return total;
}

// Mean of `value` over the cards in the deck that match, 0 when none match.
function meanOf(
  deck: Deck,
  pays: (card: CardDef) => boolean,
  value: (card: CardDef) => number,
): number {
  let weight = 0;
  let total = 0;
  for (const entry of deck.cards) {
    if (!pays(entry.card)) continue;
    weight += entry.weight;
    total += entry.weight * value(entry.card);
  }

  return weight === 0 ? 0 : total / weight;
}

// Mean screen position of some cells, in hex radii.
function middle(grid: Grid, cells: number[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const at of cells) {
    const point = toPixel(grid.hexes[at].q, grid.hexes[at].r, 1);
    x += point.x;
    y += point.y;
  }

  return { x: x / cells.length, y: y / cells.length };
}

// Every passage of at most NARROW spaces that all routes cross, in order from the start. A corridor that stays
// narrow for several steps is one passage.
function narrowPassages(grid: Grid): Passage[] {
  const role: number[] = grid.hexes.map((hex) => (hex.terrain === "mountain" ? 0 : 1));
  for (const at of grid.starts) role[at] = 2;
  for (const at of grid.finish) role[at] = 3;
  const cuts: number[][] = [];
  splitAt(grid, role, cuts);

  const out: Passage[] = [];
  let last: number[] = [];
  for (const cut of cuts) {
    const before = out[out.length - 1];
    const joined =
      before !== undefined &&
      before.width === cut.length &&
      cut.every((at) => last.some((other) => other === at || grid.next[other].includes(at)));
    if (joined) {
      before.length += 1;
      before.cells.push(...cut.map((at) => grid.cells[at]));
    } else {
      out.push({ width: cut.length, length: 1, cells: cut.map((at) => grid.cells[at]) });
    }
    last = cut;
  }

  return out;
}

// Every order of the given items.
function orders<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];

  return items.flatMap((item, at) =>
    orders(items.filter((_, other) => other !== at)).map((rest) => [item, ...rest]),
  );
}

// Turns to enter one space with a deck's cost table, the skull extra included. Infinity when the deck cannot enter.
function priceOf(hex: Hex, table: CostTable, easy: boolean): number {
  const sym = TERRAIN_SYMBOL[hex.terrain];
  let turns: number;
  if (sym) turns = easy && hex.cost > 1 ? CLOSED : (table.land[sym][hex.cost] ?? CLOSED);
  else if (hex.terrain === "swamp")
    turns = easy && hex.cost > 1 ? CLOSED : (table.swamp[hex.cost] ?? CLOSED);
  else if (hex.terrain === "demon") turns = (hex.demons ?? 1) * table.curse;
  else if (hex.terrain === "rubble" || hex.terrain === "basecamp") turns = hex.cost * table.card;
  else turns = CLOSED;

  return turns + (hex.skull ? table.skull : 0);
}

// What one paddle card can do from `at` through the rapids next to it: the cells it crosses, the cell the piece
// comes to rest on, and the turns. A piece that stops on rapids is carried one space on, so the card pays every
// space it crosses in one go, like one water space of their summed power (M 4.3).
function rapidsRuns(grid: Grid, at: number, costs: Costs): Run[] {
  const out: Run[] = [];
  const table = costs.table[at];
  const row = (power: number): number =>
    costs.easy && power > 1 ? CLOSED : (table.land.paddle[power] ?? CLOSED);
  const rest = (to: number, power: number, crossed: number[], extra: number): void => {
    const skull = grid.hexes[to].skull ? table.skull : 0;
    out.push({ to: to, cost: row(power) + extra + skull, crossed: crossed });
  };
  const go = (cell: number, power: number, crossed: number[], extra: number): void => {
    rest(grid.flow[cell], power, crossed, extra);
    grid.next[cell].forEach((to, slot) => {
      const total = power + grid.hexes[to].cost;
      const open = grid.hexes[to].terrain === "water" && !grid.blocked[cell][slot];
      if (!open || crossed.includes(to) || row(total) === CLOSED) return;
      if (grid.flow[to] >= 0) go(to, total, [...crossed, to], extra);
      else rest(to, total, [...crossed, to], extra);
    });
  };
  grid.next[at].forEach((to, slot) => {
    const power = grid.hexes[to].cost;
    if (grid.flow[to] < 0 || row(power) === CLOSED) return;
    go(to, power, [to], grid.blocked[at][slot] ? table.blockade : 0);
  });

  return out;
}

// The deck costs are measured with: the 8 starting cards plus `bought` market cards, split as in MARKET_SHARE.
// `focus` adds as many cards again from one card colour, split by copies.
function referenceDeck(bought: number, focus: string | null): Deck {
  const focused = MARKET.filter((card) => card.color === focus);
  const focusCopies = focused.reduce((sum, card) => sum + card.copies, 0);
  const cards = [
    ...STARTING_DECK.map((id) => ({ card: CARDS[id], weight: 1 })),
    ...MARKET.map((card) => ({ card: card, weight: bought * (MARKET_SHARE[card.id] ?? 0) })),
    ...focused.map((card) => ({ card: card, weight: (bought * card.copies) / focusCopies })),
  ];

  return { cards: cards, size: cards.reduce((sum, entry) => sum + entry.weight, 0) };
}

// Cheapest route under a cost table. With shrines on the map the route first stops on the shrine spaces that
// `shrinePlan` picks, and pays one sacrifice at each.
function route(grid: Grid, costs: Costs): RouteInfo | null {
  const map = grid.map;
  const plan = shrinePlan(grid, costs);
  if (!plan) return null;
  const path: number[] = [];
  let effort = 0;
  let hardestCost = 0;
  let from = -1;
  for (const to of plan.stops) {
    const leg = trace(grid, plan.fields.get(from) as Field, to);
    path.push(...(path.length > 0 ? leg.path.slice(1) : leg.path));
    effort += leg.cost;
    hardestCost = Math.max(hardestCost, leg.run);
    const shrine = grid.hexes[to].shrine;
    if (shrine) effort += costs.table[to].shrine[shrine] ?? costs.table[to].card;
    from = to;
  }

  let cardsBurned = map.shrines.length;
  let curses = 0;
  let skulls = 0;
  for (const at of path.slice(1)) {
    const hex = grid.hexes[at];
    if (TERRAIN_SYMBOL[hex.terrain]) hardestCost = Math.max(hardestCost, hex.cost);
    else if (hex.terrain === "rubble" || hex.terrain === "basecamp") cardsBurned += hex.cost;
    else if (hex.terrain === "demon") curses += hex.demons ?? 1;
    if (hex.skull) skulls += 1;
  }

  return {
    steps: path.length - 1,
    effort: effort,
    hardestCost: hardestCost,
    cardsBurned: cardsBurned,
    curses: curses,
    skulls: skulls,
    path: path.map((at) => grid.cells[at]),
  };
}

// For every cell the extra turns of the cheapest route through it and the turns still to go from it. It follows the
// same legs as `route`: the shrine spaces `shrinePlan` picks, one sacrifice at each, then El Dorado. A cell that
// two legs cross counts for the earlier leg.
function reach(grid: Grid, costs: Costs): { detour: number[]; toEnd: number[] } {
  const legs: { out: number[]; back: number[]; cost: number; fee: number }[] = [];
  const plan = shrinePlan(grid, costs) ?? { fields: new Map<number, Field>(), stops: [] };
  let from = -1;
  for (const goal of plan.stops) {
    const out = (plan.fields.get(from) as Field).dist;
    const shrine = grid.hexes[goal].shrine;
    legs.push({
      out: out,
      back: spread(grid, costs, shrine ? [goal] : grid.finish, true).dist,
      cost: out[goal],
      fee: shrine ? (costs.table[goal].shrine[shrine] ?? costs.table[goal].card) : 0,
    });
    from = goal;
  }

  const detour = grid.cells.map(() => CLOSED);
  const toEnd = grid.cells.map(() => CLOSED);
  let rest = 0;
  for (const leg of legs.toReversed()) {
    grid.cells.forEach((_, at) => {
      const extra = Math.max(0, leg.out[at] + leg.back[at] - leg.cost);
      if (extra < CLOSED && extra <= detour[at] + 1e-9) {
        detour[at] = extra;
        toEnd[at] = leg.back[at] + leg.fee + rest;
      }
    });
    rest += leg.cost + leg.fee;
  }

  return { detour: detour, toEnd: toEnd };
}

// How the chain of pieces bends (see `Shape`). Each piece is the mean of its spaces. The start row and El Dorado
// are points of their own, so the chain runs from the start tile through every piece to El Dorado.
function shapeOf(grid: Grid, cost: number[]): Shape {
  const pieces: number[][] = [];
  grid.hexes.forEach((hex, at) => {
    if (hex.piece >= 0) (pieces[hex.piece] ??= []).push(at);
  });
  const chain = [...pieces.map((cells) => middle(grid, cells)), middle(grid, grid.finish)];
  const last = pieces.length;
  const heading = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
    Math.atan2(b.y - a.y, b.x - a.x);
  const turnAt = (at: number): number =>
    turnOf(heading(chain[at - 1], chain[at]), heading(chain[at], chain[at + 1]));

  let curves = 0;
  let harder = 0;
  let walked = 0;
  for (let at = 1; at < last; at++) {
    const turn = turnAt(at);
    if (Math.abs(turn) < CURVE_ANGLE) continue;
    curves += 1;
    const bisector = heading(chain[at - 1], chain[at]) + (turn * Math.PI) / 360;
    const sums = [0, 0];
    const counts = [0, 0];
    for (const cell of pieces[at]) {
      if (!(cost[cell] < CLOSED)) continue;
      const point = toPixel(grid.hexes[cell].q, grid.hexes[cell].r, 1);
      const side = turnOf(bisector, Math.atan2(point.y - chain[at].y, point.x - chain[at].x));
      const inner = Math.sign(side) === Math.sign(turn) ? 0 : 1;
      sums[inner] += cost[cell];
      counts[inner] += 1;
    }
    if (sums[0] / Math.max(1, counts[0]) > sums[1] / Math.max(1, counts[1])) harder += 1;
  }
  for (let at = 1; at <= last; at++)
    walked += Math.hypot(chain[at].x - chain[at - 1].x, chain[at].y - chain[at - 1].y);
  const start = middle(grid, grid.starts);

  return {
    curves: curves,
    straightness: Math.hypot(chain[last].x - chain[0].x, chain[last].y - chain[0].y) / walked,
    startTurn: Math.abs(turnOf(heading(chain[0], start), heading(chain[0], chain[1]))),
    endTurn: last < 2 ? 0 : Math.abs(turnAt(last - 1)),
    innerHarder: curves === 0 ? 0 : harder / curves,
  };
}

// Share of the cards in a deck that match. The Native steps onto any space, so `native` counts it in.
function share(deck: Deck, pays: (card: CardDef) => boolean, native: boolean): number {
  let weight = 0;
  for (const entry of deck.cards) {
    if (pays(entry.card) || (native && entry.card.id === "native")) weight += entry.weight;
  }

  return weight / deck.size;
}

// 0 to 1: how well a value meets its measure. With a minimum: the share of it reached. Otherwise 1 inside the
// printed range, falling to 0 at the width of the range (at least `unit`) outside it.
function shareOf(entry: MeasureDef, value: number, range: [number, number]): number {
  if (entry.need !== undefined) return clamp(value / entry.need);
  const outside = Math.max(0, range[0] - value, value - range[1]);
  if (outside < ROUNDING) return 1;

  return 1 - clamp(outside / Math.max(range[1] - range[0], entry.unit));
}

// Steps the shrines add to the main route, and the steps of the main route without them. Null on a map without
// shrines, or when no route gets through without them.
function shrineDetour(grid: Grid, strong: RouteInfo): { added: number; plain: number } | null {
  if (grid.map.shrines.length === 0) return null;
  const plain = route(
    { ...grid, map: { ...grid.map, shrines: [] } },
    cellCosts(grid, TABLES.strong, false),
  );

  return plain ? { added: strong.steps - plain.steps, plain: plain.steps } : null;
}

// The spaces the main route under `costs` stops on: the shrine spaces in visiting order, then El Dorado. Each shrine
// covers three spaces, so the order and the space taken at each shrine are chosen together: all 24 orders, each
// priced over every space of every shrine. Null when no order reaches El Dorado. Kept per cost table.
function shrinePlan(grid: Grid, costs: Costs): Plan | null {
  const kept = plans.get(costs);
  if (kept?.grid === grid) return kept.plan;
  const cells = grid.map.shrines.map((colour) =>
    grid.cells.flatMap((_, at) => (grid.hexes[at].shrine === colour ? [at] : [])),
  );
  const fields = new Map<number, Field>([[-1, spread(grid, costs, grid.starts, false)]]);
  for (const at of cells.flat()) fields.set(at, spread(grid, costs, [at], false));
  const step = (way: Way, to: number): Way => ({
    cost: way.cost + (fields.get(way.stops.at(-1) ?? -1) as Field).dist[to],
    stops: [...way.stops, to],
  });
  let best: Way = { cost: Infinity, stops: [] };
  for (const order of orders(cells.map((_, at) => at))) {
    let ways: Way[] = [{ cost: 0, stops: [] }];
    for (const shrine of order)
      ways = cells[shrine].map((to) => cheapest(ways.map((way) => step(way, to))));
    best = cheapest([best, ...ways.flatMap((way) => grid.finish.map((to) => step(way, to)))]);
  }
  const plan = best.cost < Infinity ? { fields: fields, stops: best.stops } : null;
  plans.set(costs, { grid: grid, plan: plan });

  return plan;
}

// Turns to walk a list of cells with the deck held at its first cell, so two ways from one space are compared
// without the small differences of reaching their spaces at different times.
function splitCost(grid: Grid, costs: Costs, cells: number[]): number {
  const table = costs.table[cells[0]];
  let total = 0;
  for (let step = 1; step < cells.length; step++) {
    const slot = grid.next[cells[step - 1]].indexOf(cells[step]);
    total +=
      priceOf(grid.hexes[cells[step]], table, costs.easy) +
      (grid.blocked[cells[step - 1]][slot] ? table.blockade : 0);
  }

  return total;
}

// Finds every narrow passage between the sources and the goals of `role`, start side first.
function splitAt(grid: Grid, role: number[], cuts: number[][]): void {
  const seen = new Uint8Array(2 * grid.cells.length);
  const width = maxFlow(grid, role, NARROW + 1, seen);
  if (width === 0 || width > NARROW) return;
  const cut: number[] = [];
  grid.cells.forEach((_, at) => {
    if (role[at] === 1 && seen[2 * at] && !seen[2 * at + 1]) cut.push(at);
  });
  if (width < NARROW) {
    const near = role.map((value, at) => {
      if (cut.includes(at)) return 3;
      if (value === 2) return 2;

      return value === 1 && seen[2 * at + 1] ? 1 : 0;
    });
    splitAt(grid, near, cuts);
  }
  cuts.push(cut);
  const far = role.map((value, at) => {
    if (cut.includes(at)) return 2;
    if (value === 3) return 3;

    return value === 1 && !seen[2 * at] ? 1 : 0;
  });
  splitAt(grid, far, cuts);
}

// Cheapest cost from the sources to every cell, or with `back` from every cell to the nearest source. A piece
// cannot rest on rapids: it is carried on, so those cells are reached and left by the runs of `rapidsRuns`. `via`
// lists the cells such a run crossed on the way to a cell.
function spread(grid: Grid, costs: Costs, sources: number[], back: boolean): Field {
  const cost = costs.cell;
  const size = grid.cells.length;
  const dist = Array.from({ length: size }, () => Infinity);
  const parent = Array.from({ length: size }, () => -1);
  const via: (number[] | null)[] = Array.from({ length: size }, () => null);
  const landing: { from: number; cost: number }[][] = grid.cells.map(() => []);
  if (back) {
    grid.cells.forEach((_, from) => {
      for (const run of rapidsRuns(grid, from, costs))
        landing[run.to].push({ from: from, cost: run.cost });
    });
  }
  const queue = new CellQueue();
  for (const at of sources) {
    dist[at] = 0;
    queue.push(at, 0);
  }
  const done = new Uint8Array(size);
  while (queue.size > 0) {
    const at = queue.pop();
    if (done[at]) continue;
    done[at] = 1;
    if (back) {
      for (const { from, slot } of grid.flow[at] >= 0 ? [] : grid.into[at]) {
        if (grid.hexes[from].finish) continue;
        const step = cost[at] + (grid.blocked[from][slot] ? costs.table[at].blockade : 0);
        if (dist[at] + step < dist[from] - 1e-9) {
          dist[from] = dist[at] + step;
          parent[from] = at;
          queue.push(from, dist[from]);
        }
      }
      for (const run of landing[at]) {
        if (grid.hexes[run.from].finish || dist[at] + run.cost >= dist[run.from] - 1e-9) continue;
        dist[run.from] = dist[at] + run.cost;
        parent[run.from] = at;
        queue.push(run.from, dist[run.from]);
      }
      continue;
    }
    if (grid.hexes[at].finish) continue;
    for (let slot = 0; slot < grid.next[at].length; slot++) {
      const to = grid.next[at][slot];
      if (grid.flow[to] >= 0) continue;
      const step = cost[to] + (grid.blocked[at][slot] ? costs.table[to].blockade : 0);
      if (dist[at] + step < dist[to] - 1e-9) {
        dist[to] = dist[at] + step;
        parent[to] = at;
        via[to] = null;
        queue.push(to, dist[to]);
      }
    }
    for (const run of rapidsRuns(grid, at, costs)) {
      if (dist[at] + run.cost >= dist[run.to] - 1e-9) continue;
      dist[run.to] = dist[at] + run.cost;
      parent[run.to] = at;
      via[run.to] = run.crossed;
      queue.push(run.to, dist[run.to]);
    }
  }

  return { dist: dist, parent: parent, via: via };
}

// One cost table per quarter turn up to LAST_TURN: the starting deck plus the market cards a bot holds by then.
function staged(focus: string | null): CostTable[] {
  return Array.from({ length: LAST_TURN * CLOCK_STEPS + 1 }, (_, step) =>
    costTable(HELD_MAX * (1 - Math.exp(-step / CLOCK_STEPS / HELD_TURNS)), focus),
  );
}

// Expected turns a piece stands still before a hand of four holds a card that pays, when `chance` of the cards do.
function standing(chance: number): number {
  if (chance <= 0) return CLOSED;
  const miss = (1 - chance) ** HAND;

  return (STANDING_LOSS * miss) / (1 - miss);
}

// Turns to step from one cell onto a neighbour: the cell, and the blockade when one stands between. A step onto
// rapids or between cells that do not touch costs Infinity, because a piece cannot rest there.
function stepCost(grid: Grid, costs: Costs, from: number, to: number): number {
  const slot = grid.next[from].indexOf(to);
  if (slot < 0 || grid.flow[to] >= 0) return Infinity;

  return costs.cell[to] + (grid.blocked[from][slot] ? costs.table[to].blockade : 0);
}

// Share of all movement power per symbol in the starting deck and the market together. Jokers count for each symbol.
function supplyShare(): Record<Sym, number> {
  const out: Record<Sym, number> = { machete: 0, coin: 0, paddle: 0 };
  const cards = [
    ...STARTING_DECK.map((id) => ({ card: CARDS[id], copies: 1 })),
    ...MARKET.map((card) => ({ card: card, copies: card.copies })),
  ];
  let total = 0;
  for (const { card, copies } of cards) {
    for (const sym of card.symbols) {
      out[sym] += copies * card.power;
      total += copies * card.power;
    }
  }
  for (const sym of SYMBOLS) out[sym] /= total;

  return out;
}

// The cost table of a profile after `turns` turns. Past the last table, and for a cell no way reaches, the last one.
function tableAt(tables: CostTable[], turns: number): CostTable {
  return tables[Math.min(tables.length - 1, Math.round(turns * CLOCK_STEPS))];
}

// What a cave token is worth in turns: the average over the 36 base tokens. A movement token is worth the easy
// spaces its power pays, the Native token one average space, every other token one card.
function tokenValue(table: CostTable): number {
  const tokens = Object.values(TOKENS).filter((token) => token.set === "base");
  const space = SYMBOLS.reduce((sum, sym) => sum + table.land[sym][1], 0) / SYMBOLS.length;
  let value = 0;
  let copies = 0;
  for (const token of tokens) {
    copies += token.copies;
    if (token.symbols.length === 1)
      value += token.copies * token.power * table.land[token.symbols[0]][1];
    else value += token.copies * (token.id === "t_native" ? space : table.card);
  }

  return copies === 0 ? 0 : value / copies;
}

// The cheapest path to `found` in a search made by `spread`.
function trace(grid: Grid, field: Field, found: number): Walk {
  const path: number[] = [];
  let run = 0;
  for (let at = found; at >= 0; at = field.parent[at]) {
    const crossed = field.via[at] ?? [];
    path.unshift(...crossed.filter((cell) => cell !== at), at);
    run = Math.max(
      run,
      crossed.reduce((sum, cell) => sum + grid.hexes[cell].cost, 0),
    );
  }

  return { path: path, cost: field.dist[found], run: run };
}

// The turn from one heading to another in degrees, from -180 to 180. Positive turns one way, negative the other.
function turnOf(from: number, to: number): number {
  let turn = ((to - from) * 180) / Math.PI;
  while (turn > 180) turn -= 360;
  while (turn <= -180) turn += 360;

  return turn;
}

// Turns to walk a list of cells step by step under `costs`.
function wayCost(grid: Grid, costs: Costs, cells: number[]): number {
  let total = 0;
  for (let step = 1; step < cells.length; step++)
    total += stepCost(grid, costs, cells[step - 1], cells[step]);

  return total;
}

// Width of the narrowest passage on the whole map, counted up to WIDTH_LIMIT.
function widthOf(grid: Grid): number {
  const role: number[] = grid.hexes.map((hex) => (hex.terrain === "mountain" ? 0 : 1));
  for (const at of grid.starts) role[at] = 2;
  for (const at of grid.finish) role[at] = 3;

  return maxFlow(grid, role, WIDTH_LIMIT, new Uint8Array(2 * grid.cells.length));
}
