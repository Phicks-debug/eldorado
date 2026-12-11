// Bot players. A bot is a set of weights (BotParams) driving one search-and-evaluate policy, so strategies can be
// compared and tuned by self-play. Use: chooseAction(state) returns the next action for the acting player.
import {
  CARDS,
  FREE_MOVES,
  SYMBOLS,
  TERRAIN_SYMBOL,
  TOKENS,
  TREASURES,
  colorsOf,
  isToken,
} from "../engine/cards.ts";
import type { Sym } from "../engine/cards.ts";
import {
  actor,
  applyAction,
  buyable,
  carried,
  cloneState,
  detectorNear,
  legalActions,
  treasurePaid,
} from "../engine/game.ts";
import type { Action, State } from "../engine/game.ts";
import type { GameMap } from "../engine/map.ts";
import { VALLEYS } from "../engine/valleys.ts";
import { chooseNeural } from "./neural/player.ts";
import tuned from "./tuned.json";

// Path cost of entering a landscape cell by its printed cost. High costs need one strong card, so they cost more than their number.
const ENTRY_WEIGHT = [0, 1, 2.5, 5, 8, 12];
const FINISH_BONUS = 1000;
// Score lost per action in a planned line, so the shortest line to the same result wins.
const STEP_COST = 0.01;
// Extra path cost for a hex the player's deck cannot pay for yet: it stands for the turns needed to buy a card first.
const UNPAYABLE = 14;
// The same when no card left in the market pays for it either: a long way round is better than waiting.
const SOLD_OUT = 60;
// Path cost of one curse, and the score lost for each black-border curse a player still carries.
const CURSE_WEIGHT = 3;
const CURSE_PENALTY = 3;
// Dangers & Muisca: path cost of one sacrifice at a shrine (high, so an artifact beats a purchase), extra path cost
// of a skull space, and the score lost for a piece standing on a skull space, where a turn may not end.
const ARTIFACT_COST = 12;
const SKULL_WEIGHT = 1;
const SKULL_PENALTY = 60;
// Path cost added for a piece on a shrine it cannot sacrifice at: it has to step off and come back (M 4.5).
const SHRINE_MISS = 6;
// Dragons and Treasures: extra path cost of a space a dragon closes, extra path cost of a treasure space (it has to
// be lifted first), the score of holding a treasure (two free steps), and cards and tokens that move a dragon.
const DRAGON_WEIGHT = 8;
// Mysteries: path cost of a face-down valley space. Its terrain is unknown until a piece stops next to it, and one
// space in nine is a mountain, so it costs more than a plain space of 2.
const MIST_WEIGHT = 4;
const TREASURE_WEIGHT = 14;
const TREASURE_VALUE = 3;
const DRAGON_PLAYS = ["dragon_whisperer", "t_dragon", "flare_gun"];
// Steps counted for a dragon that cannot get clear of the bot's route, and the number of steps from which a Flare
// Gun is worth buying even when the deck holds a card of the dragon's colour.
const DRAGON_STUCK = 99;
const FLARE_STEPS = 3;
// Cards in hand at the start of a turn.
const HAND_SIZE = 4;
// Coins the deck must still bring in one hand. Below this it can no longer buy its way out of trouble.
const PURSE_FLOOR = 3;
// Spaces ahead on the route where a base camp already counts for the size of the deck, and the cards the deck
// should be able to lose beyond what the camp takes, so that a hand with enough of them comes up soon.
const CAMP_REACH = 2;
const CAMP_SLACK = 2;
// Extra path cost of a space held by a piece that waits for the bot's own space, and the penalty for staying on
// that space. It is above the cost of a treasure or an unpayable space, so the bot takes one of those, or steps
// aside, instead of waiting for ever.
const DEADLOCK_WEIGHT = 20;
// How many pieces in a row the route may be led around, and how many steps ahead the route is checked for them.
const DEADLOCK_PASSES = 3;
const DEADLOCK_REACH = 3;
// Path fields kept per map before the cache is cleared.
const FIELD_CACHE = 400;
// Most power one card spends in a row against a current, and how many times in a row the route may be led around
// rapids the deck cannot pay.
const RUN_MAX = ENTRY_WEIGHT.length - 1;
const DRY_PASSES = 3;
// A card that pays a shrine is kept in hand when the shrine is at most this many steps ahead.
const SHRINE_REACH = 4;
// Cards and tokens the bot plays as soon as it holds them, before it moves.
const EARLY_PLAYS = [
  "t_draw",
  "cartographer",
  "compass",
  "scientist",
  "travel_log",
  "cave_explorer",
  "magellan",
];
const STARTERS = ["explorer", "sailor", "traveler"];
// Worth of each move that ignores space requirements, as a multiple of the Native.
const FREE_VALUE: Record<string, number> = {
  geologist: 0.4,
  shaman: 1.2,
  nathan: 1.6,
  gertrude: 2.5,
  isabella: 1.2,
  guide: 0.8,
};

export interface BotParams {
  // Value of one unit of remaining path cost.
  dist: number;
  // Weight of a card's value when deciding what to buy.
  buy: number;
  // Value of holding one blockade (tiebreak).
  block: number;
  // Value of holding one cave token.
  token: number;
  // Exponent on card power: above 1 favours few strong cards over many weak ones.
  powerExp: number;
  // Value of coin power for future purchases.
  econ: number;
  // Value per card an action card draws.
  draw: number;
  // Value per card an action card can remove from the deck.
  trim: number;
  // Value of the Native.
  native: number;
  // Factor applied to single-use cards.
  item: number;
  // How fast buying loses value as the finish gets closer.
  late: number;
  // A card is bought only when its value is above this.
  minBuy: number;
  // Weight of the average card quality of the deck.
  deck: number;
  // Value of being able to pay for every symbol the route needs. Stops the bot from trimming or skipping a card it depends on.
  unlock: number;
  // Search nodes per decision.
  nodes: number;
}

// `dist`: path cost from a space to El Dorado. `next`: the space a piece at rest moves to next. `via`: for a move
// through rapids, the spaces its one card crosses before the piece comes to rest on `next` (M 4.3).
export interface PathField {
  dist: Record<string, number>;
  next: Record<string, string | null>;
  via: Record<string, string[]>;
}

interface Context {
  me: number;
  params: BotParams;
  powers: Record<Sym, number>;
  field: PathField;
  // Spaces the route avoids because the piece on them will not leave, and the bot's own spaces such a piece waits
  // for.
  avoid: string[];
  claimed: string[];
  values: Record<string, number>;
  // Hardest hex per symbol on the route ahead, and what every hex ahead costs.
  hardest: Record<Sym, number>;
  route: RouteCosts;
  // Cards that get the bot past what stops it right now. When none can be paid, coins come first.
  urgent: Set<string>;
}

// What a deck is short of on its route besides symbols: the shrine colours no card is left for, the swamp powers
// too few cards have, the runs against a current too few paddle cards pay, and the cards missing to fill a hand
// once the shrines and base camps ahead took theirs. `rest` is the deck without the card each shrine takes
// (R 5.5, M 4.3, M 4.4, M 4.5).
interface Gaps {
  rest: string[];
  shrines: string[];
  swamps: number[];
  runs: number[];
  short: number;
}

// The cost of every landscape space ahead per symbol, of every base camp ahead, and the powers of the swamp spaces
// and of the runs against a current ahead. A run is what one paddle card pays in a row. A swamp or run power is
// listed as often as one turn has to pay it: once, or once for each of a stretch of skull spaces. `treasures` are
// the treasures lying on spaces ahead.
type RouteCosts = Record<Sym | "swamp" | "camp" | "run", number[]> & { treasures: string[] };

// For one dragon in the way: the steps it needs from each space to a space clear of the route of the bot's pieces.
interface DragonPlan {
  color: string;
  need: Record<string, number>;
}

// The bot's own random numbers, kept apart from the game's `state.seed`.
interface RandomStream {
  seed: number;
}

export const BALANCED: BotParams = {
  dist: 1,
  buy: 0.55,
  block: 0.6,
  token: 1.2,
  powerExp: 1.25,
  econ: 0.5,
  draw: 1.6,
  trim: 1.4,
  native: 3.5,
  item: 0.5,
  late: 1.2,
  minBuy: 1.2,
  deck: 2,
  unlock: 8,
  nodes: 220,
};

// Named strategies for simulations. "rush" spends on movement, "builder" spends early turns on the deck, "tuned"
// holds the weights from the last `bun run train`. "neural" plays with the trained network in src/bot/neural/ and
// ignores these weights.
export const STRATEGIES: Record<string, BotParams> = {
  balanced: BALANCED,
  tuned: tuned,
  rush: { ...BALANCED, buy: 0.3, econ: 0.2, late: 2, minBuy: 2 },
  builder: { ...BALANCED, buy: 0.9, econ: 0.9, late: 0.7, minBuy: 0.8, trim: 2 },
  thin: { ...BALANCED, trim: 3, draw: 2.2, deck: 4 },
  greedy: { ...BALANCED, buy: 0.05, econ: 0, minBuy: 99, deck: 0, nodes: 60 },
  neural: BALANCED,
};

const fields = new WeakMap<GameMap, Map<string, PathField>>();

// Picks the next action for whoever must act. `kind` is a strategy name or "random".
export function chooseAction(state: State, kind: string, params?: BotParams): Action {
  if (kind === "neural") return chooseNeural(state);
  const legal = legalActions(state);
  if (kind === "random") return legal[randomIndex(botStream(state), legal.length)];
  const me = actor(state);
  const weights = params ?? STRATEGIES[kind] ?? BALANCED;
  const powers = strongest(ownedCards(state, me), state.players[me].tokens);
  const jam = deadlocks(state, me, powers);
  const context: Context = {
    me: me,
    params: weights,
    powers: powers,
    field: pathField(state, powers, missing(state, me), jam.avoid),
    avoid: jam.avoid,
    claimed: jam.claimed,
    values: {},
    hardest: { machete: 0, coin: 0, paddle: 0 },
    route: { machete: [], coin: [], paddle: [], swamp: [], camp: [], run: [], treasures: [] },
    urgent: new Set(),
  };
  context.values = cardValues(state, context);
  for (let pass = 0; pass < DRY_PASSES; pass++) {
    const dry = dryRuns(state, context);
    if (dry.length === 0) break;
    context.avoid = [...context.avoid, ...dry];
    context.field = pathField(state, powers, missing(state, me), context.avoid);
    context.hardest = { machete: 0, coin: 0, paddle: 0 };
    context.urgent = new Set();
    context.values = cardValues(state, context);
  }
  const player = state.players[me];

  if (state.turn.pending.length > 0) return permitted(legal, choosePending(state, context, legal));
  const reserved = shrineCard(state, context);
  const can = (id: string): boolean =>
    !(id === reserved && player.hand.filter((card) => card === id).length === 1) &&
    legal.some((action) => action.t === "play" && action.id === id);

  // A treasure can only be lifted before anything else is done, so that choice comes first (D 4.2).
  const liftable = legal.some((action) => action.t === "treasure");
  const early = liftable ? planMovement(state, context) : null;
  if (early?.t === "treasure") return early;

  if (state.turn.active === null) {
    const detector = detectorPlay(state, context, legal);
    if (detector) return detector;
    if (can("t_keep")) return { t: "play", id: "t_keep" };
    const lift = cheapestLift(state, context, legal);
    if (lift) return lift;
    const relief = dragonRelief(state, context, legal);
    if (relief) return relief;
    for (const id of EARLY_PLAYS) {
      if (can(id)) return { t: "play", id: id };
    }
  }

  const planned = liftable ? early : planMovement(state, context);
  if (planned) return planned;
  if (state.turn.active !== null) return legal.find((action) => action.t === "stop") ?? legal[0];

  if (can("lara")) return { t: "play", id: "lara" };
  if (can("t_banisher"))
    return { t: "play", id: "t_banisher", target: String(leader(state, context)) };
  if (can("henry")) {
    const target = bestCard(
      context,
      state.market.board.filter((id): id is string => id !== null && state.market.piles[id] > 0),
    );
    if (target) return { t: "play", id: "henry", target: target };
  }
  if (can("transmitter")) {
    const target = bestCard(
      context,
      Object.keys(state.market.piles).filter((id) => state.market.piles[id] > 0),
    );
    if (target) return { t: "play", id: "transmitter", target: target };
  }

  const buys = legal.flatMap((action) => (action.t === "buy" ? [action] : []));
  const offers = buys.map((action) => action.target);
  // When no card that would free the bot can be paid this turn, a coin card brings one within reach.
  const waiting =
    [...context.urgent].some((id) => state.market.piles[id] > 0) &&
    !offers.some((id) => context.urgent.has(id));
  const saving = waiting
    ? bestCard(
        context,
        offers.filter((id) => CARDS[id].symbols.includes("coin") && CARDS[id].power >= 2),
      )
    : null;
  // A card that frees the bot right now comes before any other card.
  const pressing = offers.filter((id) => context.urgent.has(id));
  const target = saving ?? bestCard(context, pressing) ?? bestCard(context, offers);
  const wanted =
    saving !== null ||
    thinDeck(state, context) ||
    (target !== null && context.values[target] >= Math.min(weights.minBuy, weights.unlock));
  if (target && wanted) return buys.find((action) => action.target === target) as Action;

  const weak = player.hand.find(
    (id) =>
      id === "demon" ||
      (STARTERS.includes(id) && ownedCards(state, me).length > 7 && spare(state, context, [id])),
  );
  const removal = legal.find(
    (action) => action.t === "play" && action.id === "t_remove" && action.cards?.[0] === weak,
  );
  if (weak && removal) return removal;

  const store = legal.find((action) => action.t === "store");
  if (store) return store;
  if (!legal.some((action) => action.t === "end")) return leaveSkull(state, context, legal);

  // A full hand kept after a turn without any action would come back unchanged, so it is discarded to draw new cards.
  const discard = player.hand.filter((id) => !worthKeeping(state, context, id));
  const frozen = !state.turn.acted && discard.length === 0 && player.hand.length >= HAND_SIZE;

  return { t: "end", discard: frozen ? player.hand.slice() : discard };
}

// Cheapest remaining path cost from every cell to El Dorado, given which blockades still stand. With `powers` (the
// strongest card a deck holds per symbol) hexes that deck cannot pay for count as far more expensive. `missing`
// lists the shrine colours the player still has to visit on the way (Dangers & Muisca). `avoid` lists spaces the
// route should go around.
export function pathField(
  state: State,
  powers?: Record<Sym, number>,
  missing: string[] = [],
  avoid: string[] = [],
): PathField {
  const map = state.map;
  const mask =
    state.blockades
      .map((blockade) => (blockade && blockade.owner === null ? blockade.number : "-"))
      .join(",") +
    (powers ? `:${powers.machete}${powers.coin}${powers.paddle}` : "") +
    (powers ? `:${Object.values(forSale(state)).join("")}` : "") +
    (missing.length > 0 ? `:${missing.join(",")}` : "") +
    (state.dragons.length > 0
      ? `:${state.dragons.map((dragon) => dragon.hex + (dragon.awake ? "!" : "")).join("/")}`
      : "") +
    `:${Object.keys(state.treasures).join("/")}` +
    (avoid.length > 0 ? `:${avoid.join("/")}` : "");
  let cache = fields.get(map);
  if (!cache || cache.size > FIELD_CACHE) {
    cache = new Map();
    fields.set(map, cache);
  }
  const cached = cache.get(mask);
  if (cached) return cached;

  const seeds: Record<string, number> = {};
  if (missing.length === 0) {
    for (const cell of map.finish) seeds[cell] = 0;
  }
  for (const color of missing) {
    const rest = pathField(
      state,
      powers,
      missing.filter((other) => other !== color),
      avoid,
    );
    for (const [cell, hex] of Object.entries(map.hexes)) {
      if (hex.shrine !== color || rest.dist[cell] === undefined) continue;
      seeds[cell] = Math.min(seeds[cell] ?? Infinity, rest.dist[cell] + ARTIFACT_COST);
    }
  }

  const field = spread(state, powers, seeds, avoid);
  cache.set(mask, field);

  return field;
}
function bestCard(context: Context, ids: string[]): string | null {
  let best: string | null = null;
  for (const id of ids) {
    if (best === null || context.values[id] > context.values[best]) best = id;
  }

  return best;
}

// Colours of the awake dragons in the way: those next to a piece, and those closing the next space of its path.
// A piece may not stop on a skull space, so the space behind one counts as the next space too (M 4.1).
function blockers(state: State, context: Context): string[] {
  const out: string[] = [];
  for (const piece of state.players[context.me].pieces) {
    if (piece.hex === null) continue;
    const ahead = stretch(state, context, piece.hex);
    for (const dragon of state.dragons) {
      if (!dragon.awake) continue;
      const near = state.map.adjacent[dragon.hex];
      if (near.includes(piece.hex) || ahead.some((at) => at === dragon.hex || near.includes(at)))
        out.push(dragon.color);
    }
  }

  return out;
}

// Start of the bot's own random stream: a hash of the game's seed and of how far the turn has come. It only reads
// the state, so the same state always gives the same stream and the game's shuffles stay as they are.
function botStream(state: State): RandomStream {
  const player = state.players[actor(state)];
  const turn = state.turn;
  const waiting = turn.pending[0];
  const parts = [
    state.seed,
    state.round,
    state.current,
    player.hand.length,
    player.draw.length,
    player.discard.length,
    player.played.length,
    player.tokens.length,
    player.curses.length,
    state.removed.length,
    state.usedTokens.length,
    state.heroes ? state.heroes.curses.length : -1,
    turn.pending.length,
    waiting && "left" in waiting ? waiting.left : -1,
    turn.active ? turn.active.left : -1,
  ];
  let hash = 2166136261;
  for (const part of parts) hash = Math.imul(hash ^ part, 16777619) >>> 0;
  for (const piece of player.pieces) {
    for (const char of piece.hex ?? "") hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  }

  return { seed: hash };
}

// Value of owning each card from here to the finish, given the terrain still ahead on this player's path.
function cardValues(state: State, context: Context): Record<string, number> {
  const params = context.params;
  const need: Record<Sym, number> = { machete: 0, coin: 0, paddle: 0 };
  const hardest = context.hardest;
  const own = context.powers;
  const owned = ownedCards(state, context.me);
  const tokens = state.players[context.me].tokens;
  context.route = routeCosts(state, context);
  const gap = gaps(context.route, owned, tokens, missing(state, context.me));
  for (const sym of SYMBOLS) {
    for (const cost of context.route[sym]) {
      need[sym] += cost;
      hardest[sym] = Math.max(hardest[sym], cost);
    }
  }
  const lack = shortfall(context.route, gap.rest, tokens);
  let remaining = 0;
  let pieces = 0;
  for (const piece of state.players[context.me].pieces) {
    if (piece.hex === null) continue;
    pieces += 1;
    remaining += context.field.dist[piece.hex] ?? 0;
  }
  const total = need.machete + need.coin + need.paddle || 1;
  const start = context.field.dist[state.map.starts[0]] || 1;
  const early = Math.min(1, remaining / Math.max(1, pieces) / start);
  const fade = Math.pow(early, params.late);

  const values: Record<string, number> = {};
  const movement = (id: string): number => {
    const def = CARDS[id];
    const each = def.symbols.map(
      (sym) =>
        ((3 * need[sym]) / total) *
        Math.pow(def.power, params.powerExp) *
        (def.power >= hardest[sym] ? 1.15 : 1),
    );
    const top = Math.max(0, ...each);
    let value = top + 0.35 * (each.reduce((sum, part) => sum + part, 0) - top);
    if (def.symbols.includes("coin")) value += params.econ * def.power * early;

    return def.item ? value * params.item : value;
  };
  // A card that covers a symbol or a swamp the route needs and the deck cannot pay yet keeps its value to the very
  // end.
  const unlocks = (id: string): boolean =>
    CARDS[id].symbols.some((sym) => lack[sym] > 0 && CARDS[id].power >= lack[sym]) ||
    (CARDS[id].symbols.length > 0 && gap.swamps.includes(CARDS[id].power)) ||
    gap.runs.some((power) => rows(id, power));
  // Cards that get the bot past what stops it. Each one is worth `unlock` more. The urgent ones answer what stops
  // it on the very next space.
  const needed = new Set<string>();
  const urgent = context.urgent;
  for (const id of Object.keys(CARDS)) {
    const def = CARDS[id];
    let value = 0;
    if (def.power > 0) value = movement(id);
    else if (id === "cartographer") value = params.draw * 2;
    else if (id === "compass") value = params.draw * 3 * params.item;
    else if (id === "scientist") value = params.draw + params.trim * early;
    else if (id === "travel_log")
      value = (params.draw * 2 + params.trim * 2 * early) * params.item * 1.4;
    else if (id === "native") value = params.native;
    else if (id === "demon") value = -1;
    else if (id === "cave_explorer") value = params.token * 1.5;
    else if (id === "magellan") value = params.token * 2.5;
    else if (id === "henry") value = params.draw * 2;
    else if (id === "lara") value = params.native * 0.5;
    else if (id === "dragon_whisperer") value = params.draw;
    else if (id === "metal_detector") value = Object.keys(state.treasures).length > 0 ? 1 : 0;
    else if (FREE_MOVES[id]) value = params.native * FREE_VALUE[id];
    values[id] = value * (def.starter || def.kind === "hero" ? 1 : fade);
    if (unlocks(id)) needed.add(id);
  }
  const piles = state.market.piles;
  // When no card left in the market pays for the route, the Native walks past the space instead.
  const locked = SYMBOLS.some((sym) => lack[sym] > 0);
  if (locked && !owned.includes("native") && ![...needed].some((id) => piles[id] > 0))
    needed.add("native");
  const step = nextCost(state, context.me, context.field);
  if (step && step.cost > own[step.sym]) {
    for (const id of Object.keys(piles)) {
      if (CARDS[id].symbols.includes(step.sym) && CARDS[id].power >= step.cost) urgent.add(id);
    }
    if (needed.has("native")) urgent.add("native");
  }
  // A shrine takes a card of its colour: a colour the deck has no card left for is worth buying into (M 4.5).
  for (const color of gap.shrines) {
    for (const id of Object.keys(CARDS)) if (pays(id, color)) needed.add(id);
  }
  // Right before such a shrine, or before a swamp or a run against a current the deck has too few cards for, that
  // card is urgent (M 4.3, M 4.4).
  for (const piece of state.players[context.me].pieces) {
    if (piece.hex === null) continue;
    for (const cell of [piece.hex, ...stretch(state, context, piece.hex)]) {
      const hex = state.map.hexes[cell];
      const shrine =
        hex.shrine !== undefined && gap.shrines.includes(hex.shrine) ? hex.shrine : null;
      const swamp = cell !== piece.hex && hex.terrain === "swamp" && gap.swamps.includes(hex.cost);
      const run = gap.runs.length > 0 ? runPower(state, context.field, cell) : 0;
      for (const id of Object.keys(piles)) {
        if (shrine !== null && pays(id, shrine)) urgent.add(id);
        if (swamp && CARDS[id].symbols.length > 0 && CARDS[id].power === hex.cost) urgent.add(id);
        if (run > 0 && rows(id, run)) urgent.add(id);
      }
    }
  }
  // A dragon in the way needs a card that moves it, and a Flare Gun when it has far to go (D 3.1, 4.1).
  const dragons = [...new Set(blockers(state, context))];
  const moves = (id: string, color: string): boolean =>
    pays(id, color) || DRAGON_PLAYS.includes(id);
  for (const color of dragons) {
    if (owned.some((id) => moves(id, color)) || tokens.includes("t_dragon")) continue;
    for (const id of Object.keys(CARDS)) if (moves(id, color)) urgent.add(id);
  }
  if (dragons.length > 0 && !owned.includes("flare_gun")) {
    const plans = dragons.map((color) => dragonPlan(state, context, color));
    if (dragonTrouble(state, plans) >= FLARE_STEPS) urgent.add("flare_gun");
  }
  // A treasure on the next space of the route is lifted for free with a Metal Detector (D 3.1).
  if (treasuresAhead(state, context).length > 0 && !owned.includes("metal_detector"))
    urgent.add("metal_detector");
  // A deck that cannot bring enough coins any more buys coin cards first.
  if (purse(owned, tokens) < PURSE_FLOOR) {
    for (const id of Object.keys(piles)) {
      if (CARDS[id].symbols.includes("coin") && CARDS[id].power >= 2) urgent.add(id);
    }
  }
  // An urgent card that waits in the reserve comes within reach once a market pile is empty, so the last cards of
  // the smallest pile are urgent too (R 3.5).
  const offered = buyable(state);
  const stocked = [...urgent].filter((id) => piles[id] > 0);
  if (stocked.length > 0 && !stocked.some((id) => offered.includes(id))) {
    const board = state.market.board.filter((id): id is string => id !== null && piles[id] > 0);
    const least = Math.min(...board.map((id) => piles[id]));
    for (const id of board) if (piles[id] === least) urgent.add(id);
  }
  for (const id of urgent) needed.add(id);
  for (const id of needed) values[id] += params.unlock;
  const others = Object.keys(state.market.piles).filter(
    (id) => id !== "transmitter" && state.market.piles[id] > 0,
  );
  values.transmitter = Math.max(0, ...others.map((id) => values[id])) * 0.85;

  return values;
}

// Lifts a curse with the least valuable cards. Cave fever is only worth lifting with a second token in hand.
function cheapestLift(state: State, context: Context, legal: Action[]): Action | null {
  const player = state.players[context.me];
  let best: Action | null = null;
  let bestCost = Infinity;
  for (const action of legal) {
    if (action.t !== "lift") continue;
    if (action.curse === "cave_fever" && player.tokens.length < 2) continue;
    const cost = action.cards.reduce(
      (sum, id) => sum + (isToken(id) ? context.params.token : (context.values[id] ?? 0)),
      0,
    );
    if (cost < bestCost) {
      best = action;
      bestCost = cost;
    }
  }

  return best;
}

function choosePending(state: State, context: Context, legal: Action[]): Action {
  const pending = state.turn.pending[0];
  const hand = state.players[context.me].hand;
  const dist = (cell: string): number => context.field.dist[cell] ?? 99;

  switch (pending.kind) {
    case "remove": {
      if (pending.only)
        return {
          t: "choose",
          cards: hand.filter((id) => id === pending.only).slice(0, pending.max),
        };
      const owned = ownedCards(state, context.me);
      const removable = hand
        .filter((id) => id === "demon" || STARTERS.includes(id))
        .sort((a, b) => context.values[a] - context.values[b]);
      const most = Math.min(pending.max, Math.max(0, owned.length - 6));

      return { t: "choose", cards: spared(state, context, removable, most) };
    }
    case "protect":
      return { t: "pick", option: "protect" };
    case "hero":
      return { t: "pick", option: bestCard(context, pending.options) ?? pending.options[0] };
    case "dragon": {
      const plans = [dragonPlan(state, context, pending.color)];
      let best: Action = { t: "pick", option: "skip" };
      let least = dragonTrouble(state, plans);
      for (const action of legal) {
        const child = cloneState(state);
        applyAction(child, action, true);
        const left = dragonTrouble(child, plans);
        if (left < least) {
          best = action;
          least = left;
        }
      }

      return best;
    }
    case "shift": {
      const from = state.players[pending.owner].pieces[pending.piece].hex as string;
      const own = pending.owner === context.me;
      const cells = legal.flatMap((action) =>
        action.t === "pick" && action.option !== "skip" ? [action.option] : [],
      );
      cells.sort((a, b) => (own ? dist(a) - dist(b) : dist(b) - dist(a)));
      if (cells.length === 0 || (pending.optional && dist(cells[0]) >= dist(from)))
        return { t: "pick", option: "skip" };

      return { t: "pick", option: cells[0] };
    }
    case "valley":
      return legal[0];
  }
}

// `avoid`: spaces close ahead on the bot's route held by another player's piece that will not leave, because its
// own route leads back along the bot's route or its deck cannot pay its next step. The bot's route goes around
// such a piece, and the route around it is checked the same way. `claimed`: the bot's own spaces such a piece
// waits for.
function deadlocks(
  state: State,
  me: number,
  powers: Record<Sym, number>,
): { avoid: string[]; claimed: string[] } {
  const avoid: string[] = [];
  const claimed: string[] = [];
  for (let pass = 0; pass < DEADLOCK_PASSES; pass++) {
    const field = pathField(state, powers, missing(state, me), avoid);
    const found: string[] = [];
    for (const piece of state.players[me].pieces) {
      let from = piece.hex;
      for (let ahead = 0; from && ahead < DEADLOCK_REACH; ahead++) {
        const here = from;
        const next = field.next[here] ?? null;
        if (!next) break;
        state.players.forEach((other, index) => {
          if (index === me || avoid.includes(next)) return;
          if (!other.pieces.some((entry) => entry.hex === next)) return;
          const theirPowers = strongest(ownedCards(state, index), other.tokens);
          const theirs = pathField(state, theirPowers, missing(state, index));
          const step = nextCost(state, index, theirs);
          const stopped =
            (step && step.cost > theirPowers[step.sym]) || swampStops(state, index, theirs);
          if (theirs.next[next] === here && ahead === 0) claimed.push(here);
          if (theirs.next[next] === here || stopped) found.push(next);
        });
        from = next;
      }
    }
    if (found.length === 0) break;
    avoid.push(...found);
  }

  return { avoid: avoid, claimed: claimed };
}

// The play of a Metal Detector that lifts a treasure and brings a piece closer to El Dorado, or null (D 3.1).
function detectorPlay(state: State, context: Context, legal: Action[]): Action | null {
  const dist = (cell: string): number => context.field.dist[cell] ?? 99;
  let best: Action | null = null;
  let nearest = Infinity;
  for (const action of legal) {
    if (action.t !== "play" || action.id !== "metal_detector" || !action.target) continue;
    const cell = action.target;
    const from =
      state.players[context.me].pieces[action.piece ?? detectorNear(state, context.me, cell)[0]]
        ?.hex;
    if (from && dist(from) > dist(cell) && dist(cell) < nearest) {
      best = action;
      nearest = dist(cell);
    }
  }

  return best;
}

// True when a deck of these cards has a route on which it pays every space of this symbol, with at most `most`
// treasures on it that the deck cannot lift.
function detours(state: State, context: Context, cards: string[], sym: Sym, most: number): boolean {
  const tokens = state.players[context.me].tokens;
  const route = routeCosts(state, { ...context, powers: strongest(cards, tokens) });

  return shortfall(route, cards, tokens)[sym] === 0 && locked(route, cards, tokens).length <= most;
}

// Steps a dragon needs from each space to one that is neither on the route of the bot's pieces nor next to it. The
// route is taken as if that dragon were gone, and the steps follow the dragon's movement rules (D 4.1).
function dragonPlan(state: State, context: Context, color: string): DragonPlan {
  const map = state.map;
  const others = state.dragons.filter((dragon) => dragon.color !== color);
  const field = pathField(
    { ...state, dragons: others },
    context.powers,
    missing(state, context.me),
    context.avoid,
  );
  const route = new Set<string>();
  for (const piece of state.players[context.me].pieces) {
    let cell = piece.hex;
    while (cell) {
      route.add(cell);
      for (const crossed of field.via[cell] ?? []) route.add(crossed);
      cell = field.next[cell] ?? null;
    }
  }
  const taken = new Set<string>(others.map((dragon) => dragon.hex));
  for (const player of state.players) {
    for (const piece of player.pieces) if (piece.hex !== null) taken.add(piece.hex);
  }
  const linked = (from: string, to: string): boolean => {
    const spot = map.edgeSpot[`${from}|${to}`];

    return spot === undefined || state.blockades[spot]?.owner !== null;
  };
  const stands = (cell: string): boolean => {
    const hex = map.hexes[cell];

    return (
      !hex.finish &&
      hex.start === undefined &&
      state.treasures[cell] === undefined &&
      !taken.has(cell)
    );
  };

  const need: Record<string, number> = {};
  const queue: string[] = [];
  for (const cell of Object.keys(map.hexes)) {
    if (!stands(cell) || route.has(cell)) continue;
    if (map.adjacent[cell].some((near) => route.has(near) && linked(cell, near))) continue;
    need[cell] = 0;
    queue.push(cell);
  }
  for (let at = 0; at < queue.length; at++) {
    const cell = queue[at];
    for (const near of map.adjacent[cell]) {
      if (need[near] !== undefined || !stands(near) || !linked(cell, near)) continue;
      need[near] = need[cell] + 1;
      queue.push(near);
    }
  }

  return { color: color, need: need };
}

// When a dragon is in the way, the play that brings it closest to a space clear of the bot's route, or null. Of
// two plays that do the same, the one with the less valuable card wins.
function dragonRelief(state: State, context: Context, legal: Action[]): Action | null {
  const colors = [...new Set(blockers(state, context))];
  if (colors.length === 0) return null;
  const plans = colors.map((color) => dragonPlan(state, context, color));
  let best: Action | null = null;
  let least = dragonTrouble(state, plans);
  let cheapest = Infinity;
  for (const action of legal) {
    if (action.t !== "dragon" && !(action.t === "play" && DRAGON_PLAYS.includes(action.id)))
      continue;
    const color = action.t === "dragon" ? action.color : action.target?.split(":")[0];
    if (color === undefined || !colors.includes(color)) continue;
    const child = cloneState(state);
    applyAction(child, action, true);
    let left = dragonTrouble(child, plans);
    if (child.turn.pending[0]?.kind === "dragon") {
      for (const pick of legalActions(child)) {
        const after = cloneState(child);
        applyAction(after, pick, true);
        left = Math.min(left, dragonTrouble(after, plans));
      }
    }
    const cost = isToken(action.id) ? context.params.token : (context.values[action.id] ?? 0);
    if (left < least || (best !== null && left === least && cost < cheapest)) {
      best = action;
      least = left;
      cheapest = cost;
    }
  }

  return best;
}

// Steps the dragons of these plans still need before each one is clear of the bot's route.
function dragonTrouble(state: State, plans: DragonPlan[]): number {
  let trouble = 0;
  for (const plan of plans) {
    const dragon = state.dragons.find((entry) => entry.color === plan.color);
    if (dragon) trouble += plan.need[dragon.hex] ?? DRAGON_STUCK;
  }

  return trouble;
}

// The rapids of every run on the bot's route when its deck has too few paddle cards for them and the market none
// that would do. There is no way through then, so the route is led around these spaces (M 4.3).
function dryRuns(state: State, context: Context): string[] {
  const player = state.players[context.me];
  const owned = ownedCards(state, context.me);
  const short = gaps(context.route, owned, player.tokens, missing(state, context.me)).runs;
  if (short.length === 0 || stocks(state, "paddle", Math.min(...short))) return [];
  const out: string[] = [];
  for (const piece of player.pieces) {
    let cell = piece.hex;
    while (cell) {
      out.push(...(context.field.via[cell] ?? []));
      cell = context.field.next[cell] ?? null;
    }
  }

  return out;
}

function entryWeight(
  map: GameMap,
  cell: string,
  powers: Record<Sym, number> | undefined,
  stock: Record<Sym, number>,
): number {
  const hex = map.hexes[cell];
  const skull = hex.skull ? SKULL_WEIGHT : 0;
  if (hex.mist) return MIST_WEIGHT;
  if (hex.terrain === "rubble" || hex.terrain === "basecamp") return hex.cost * 1.6 + skull;
  if (hex.terrain === "start") return 1;
  if (hex.terrain === "demon") return (hex.demons ?? 1) * CURSE_WEIGHT;
  const sym = TERRAIN_SYMBOL[hex.terrain];
  const top = powers ? Math.max(powers.machete, powers.coin, powers.paddle) : 0;
  let extra = 0;
  if (powers && sym && hex.cost > powers[sym]) extra = hex.cost > stock[sym] ? SOLD_OUT : UNPAYABLE;
  else if (powers && hex.terrain === "swamp" && hex.cost > top) extra = UNPAYABLE;

  return (ENTRY_WEIGHT[hex.cost] ?? 12) + skull + extra;
}

// Score of a position for the bot at a point where it could stop moving.
function evaluate(state: State, context: Context): number {
  const params = context.params;
  const player = state.players[context.me];
  const map = state.map;
  const field =
    map.shrines.length > 0
      ? pathField(state, context.powers, missing(state, context.me), context.avoid)
      : context.field;
  let score = 0;
  player.pieces.forEach((piece, at) => {
    score +=
      piece.hex === null
        ? FINISH_BONUS
        : -(field.dist[standpoint(state, context.me, at)] ?? field.dist[piece.hex] ?? 99) *
          params.dist;
    if (piece.hex !== null && map.hexes[piece.hex].skull) score -= SKULL_PENALTY;
    if (piece.hex !== null && context.claimed.includes(piece.hex))
      score -= DEADLOCK_WEIGHT * params.dist;
    if (piece.hex !== null && shrineMissed(state, context.me, at))
      score -= SHRINE_MISS * params.dist;
  });
  score +=
    player.blockades.length * params.block +
    player.tokens.length * params.token +
    player.treasures.length * TREASURE_VALUE -
    player.curses.length * CURSE_PENALTY;
  if (state.finished.includes(context.me)) score += FINISH_BONUS;

  const owned = ownedCards(state, context.me);
  let quality = 0;
  for (const id of owned) quality += context.values[id] ?? 0;
  score += (params.deck * quality) / Math.max(1, owned.length);
  const route = routeCosts(state, context);
  const gap = gaps(route, owned, player.tokens, missing(state, context.me));
  const lack = shortfall(route, gap.rest, player.tokens);
  for (const sym of SYMBOLS) {
    if (lack[sym] > 0) score -= params.unlock;
  }
  score -= (gap.shrines.length + gap.swamps.length + gap.runs.length) * params.unlock;

  if (!state.turn.bought) {
    let coins = 0;
    for (const id of player.hand)
      coins += CARDS[id].symbols.includes("coin") ? CARDS[id].power : 0.5;
    for (const id of player.tokens)
      if (TOKENS[id].symbols.includes("coin")) coins += TOKENS[id].power;
    let best = 0;
    for (const id of buyable(state)) {
      if (CARDS[id].cost <= coins && context.values[id] > best) best = context.values[id];
    }
    if (best >= params.minBuy) score += best * params.buy;
  }

  return score;
}

// The highest cost of each symbol that a card left in the market pays. The Native walks onto any space and
// tears down any blockade (R 5.5).
function forSale(state: State): Record<Sym, number> {
  const out: Record<Sym, number> = { machete: 0, coin: 0, paddle: 0 };
  for (const id of Object.keys(state.market.piles)) {
    if (state.market.piles[id] <= 0) continue;
    for (const sym of SYMBOLS) {
      if (id === "native") out[sym] = RUN_MAX;
      else if (CARDS[id].symbols.includes(sym)) out[sym] = Math.max(out[sym], CARDS[id].power);
    }
  }

  return out;
}

// Holds the deck against what the route asks besides symbols. Each shrine in `colors` takes its cheapest card out
// of the deck. Each swamp power of the route needs a card or token of exactly that power, each run against a
// current a paddle card or token of at least its power. The base camps ahead take cards too, and a hand should be
// left after them (R 5.5, M 4.3, M 4.4, M 4.5).
function gaps(route: RouteCosts, cards: string[], tokens: string[], colors: string[]): Gaps {
  const rest = cards.slice();
  const shrines: string[] = [];
  for (const color of colors) {
    const paying = rest
      .filter((id) => pays(id, color))
      .sort((a, b) => CARDS[a].cost - CARDS[b].cost)[0];
    if (paying === undefined) shrines.push(color);
    else rest.splice(rest.indexOf(paying), 1);
  }
  const powers = [
    ...rest.filter((id) => CARDS[id].symbols.length > 0).map((id) => CARDS[id].power),
    ...tokens.filter((id) => TOKENS[id].symbols.length > 0).map((id) => TOKENS[id].power),
  ];
  const swamps: number[] = [];
  for (const power of route.swamp) {
    const at = powers.indexOf(power);
    if (at < 0) swamps.push(power);
    else powers.splice(at, 1);
  }

  const paddles = [
    ...rest.filter((id) => rows(id, 1)).map((id) => CARDS[id].power),
    ...tokens.filter((id) => TOKENS[id].symbols.includes("paddle")).map((id) => TOKENS[id].power),
  ].sort((a, b) => a - b);
  const runs: number[] = [];
  for (const power of route.run.toSorted((a, b) => b - a)) {
    const at = paddles.findIndex((own) => own >= power);
    if (at < 0) runs.push(power);
    else paddles.splice(at, 1);
  }

  const camps = route.camp.reduce((sum, cost) => sum + cost, 0);

  return {
    rest: rest,
    shrines: shrines,
    swamps: swamps,
    runs: runs,
    short: Math.max(0, HAND_SIZE + camps - rest.length),
  };
}

// The opponent closest to El Dorado.
function leader(state: State, context: Context): number {
  let best = (context.me + 1) % state.players.length;
  let bestDist = Infinity;
  state.players.forEach((player, index) => {
    if (index === context.me) return;
    const total = player.pieces.reduce(
      (sum, piece) => sum + (piece.hex === null ? 0 : (context.field.dist[piece.hex] ?? 99)),
      0,
    );
    if (total < bestDist) {
      best = index;
      bestDist = total;
    }
  });

  return best;
}

// Used when the turn may not end because a piece stands on a skull space: the move that gets closest to El Dorado.
function leaveSkull(state: State, context: Context, legal: Action[]): Action {
  const moves = movementActions(state, context);

  return moves.length > 0 ? moves[0].action : legal[0];
}

// The treasures on the route that no hand drawn from these cards pays: a piece cannot enter their spaces (D 4.2).
// A Treasure Key token pays like a card, and each Metal Detector lifts one treasure without paying (D 3.1).
function locked(route: RouteCosts, cards: string[], tokens: string[]): string[] {
  const keys = tokens.filter((id) => id === "t_treasure2");
  const out = route.treasures.filter((id) => {
    const sym = TREASURES[id].sym;
    const hand =
      sym === undefined
        ? cards
        : cards
            .filter((card) => CARDS[card].symbols.includes(sym))
            .sort((a, b) => CARDS[b].power - CARDS[a].power)
            .slice(0, HAND_SIZE);

    return !treasurePaid(id, [...hand, ...keys]);
  });

  return out.slice(cards.filter((id) => id === "metal_detector").length);
}

// Shrine colours the player still has to collect.
function missing(state: State, index: number): string[] {
  const artifacts = state.players[index].artifacts;

  return state.map.shrines.filter((color) => !artifacts.includes(color));
}

function movementActions(state: State, context: Context): { action: Action; rank: number }[] {
  const out: { action: Action; rank: number }[] = [];
  const cheapest = new Map<string, { action: Action; cost: number }>();
  const pieces = state.players[context.me].pieces;
  const active = state.turn.active;
  const legal = legalActions(state);
  if (active && legal.some((action) => action.t === "stop")) {
    const here = pieces[active.piece].hex;
    const hex = here ? state.map.hexes[here] : null;
    if (hex && (hex.shrine || hex.arrow !== undefined))
      out.push({ action: { t: "stop" }, rank: -1 });
  }
  for (const action of legal) {
    if (action.t === "sacrifice") {
      const cost = CARDS[action.id].cost * 10 + (context.values[action.id] ?? 0);
      const slot = `s${action.piece}`;
      const known = cheapest.get(slot);
      if (!known || cost < known.cost) cheapest.set(slot, { action: action, cost: cost });
      continue;
    }
    if (action.t === "treasure") {
      const cost = removalCost(state, context, action.cards);
      if (cost === Infinity || robsShrine(state, context, action.cards)) continue;
      const slot = `t${action.piece}:${action.cell}`;
      const known = cheapest.get(slot);
      if (!known || cost < known.cost) cheapest.set(slot, { action: action, cost: cost });
      continue;
    }
    if (
      action.t === "move" ||
      action.t === "native" ||
      action.t === "step" ||
      action.t === "demon"
    ) {
      out.push({ action: action, rank: context.field.dist[action.to] ?? 99 });
    } else if (action.t === "blockade" && !action.cards) {
      out.push({ action: action, rank: -1 });
    } else if (action.t === "cards" || action.t === "blockade") {
      const cards = action.cards as string[];
      const camp = action.t === "cards" && state.map.hexes[action.to].terrain === "basecamp";
      const from = pieces[action.piece].hex;
      const due = camp && from !== null && context.field.next[from] === action.to;
      const cost = camp
        ? removalCost(state, context, cards, due ? cards.length : 0)
        : cards.reduce((sum, id) => sum + (context.values[id] ?? 0), 0);
      if (cost === Infinity || robsShrine(state, context, cards)) continue;
      const slot =
        action.t === "cards" ? `c${action.piece}:${action.to}` : `b${action.piece}:${action.spot}`;
      const known = cheapest.get(slot);
      if (!known || cost < known.cost) cheapest.set(slot, { action: action, cost: cost });
    }
  }
  for (const entry of cheapest.values()) {
    const action = entry.action;
    if (action.t === "sacrifice" || action.t === "treasure") {
      out.push({ action: action, rank: -2 });
      continue;
    }
    const hex = action.t === "cards" ? action.to : pieces[(action as { piece: number }).piece].hex;
    out.push({ action: action, rank: hex ? (context.field.dist[hex] ?? 99) : 0 });
  }

  return out.sort((a, b) => a.rank - b.rank);
}

// The symbol and power needed for the next step of a piece's route: the space itself or the blockade before it.
// The hardest of the player's pieces counts. Null when no next step asks for a symbol.
function nextCost(
  state: State,
  index: number,
  field: PathField,
): { sym: Sym; cost: number } | null {
  let out: { sym: Sym; cost: number } | null = null;
  for (const piece of state.players[index].pieces) {
    const next = piece.hex ? (field.next[piece.hex] ?? null) : null;
    if (!piece.hex || !next) continue;
    const run = runPower(state, field, piece.hex);
    const spot = state.map.edgeSpot[`${piece.hex}|${next}`];
    const blockade = spot === undefined ? null : state.blockades[spot];
    const step = blockade && blockade.owner === null ? blockade : state.map.hexes[next];
    const sym = run > 0 ? "paddle" : TERRAIN_SYMBOL[step.terrain];
    const cost = run > 0 ? run : step.cost;
    if (sym && (out === null || cost > out.cost)) out = { sym: sym, cost: cost };
  }

  return out;
}

function ownedCards(state: State, index: number): string[] {
  const player = state.players[index];

  return [...player.hand, ...player.draw, ...player.discard, ...player.played, ...player.stored];
}

// True when the card can be sacrificed at a shrine of that colour.
function pays(id: string, color: string): boolean {
  return colorsOf(id).includes(color);
}

// The legal choice that matches the wanted one, or the first legal choice when the rules do not allow it.
function permitted(legal: Action[], wanted: Action): Action {
  const name = (action: Action): string => {
    if (action.t === "choose") return `choose ${action.cards.toSorted().join()}`;

    return action.t === "pick" ? `pick ${action.option}` : JSON.stringify(action);
  };

  return legal.find((action) => name(action) === name(wanted)) ?? legal[0];
}

// Depth-first search over this turn's movement. Returns the first action of the best line, or null to stay put.
function planMovement(state: State, context: Context): Action | null {
  const root = cloneState(state);
  scramble(root, context.me, botStream(state));
  let bestValue = evaluate(root, context);
  let bestAction: Action | null = null;
  let nodes = 0;
  const seen = new Set<string>([positionKey(root, context.me)]);

  const visit = (node: State, first: Action | null, depth: number): void => {
    if (depth > 12) return;
    const options = movementActions(node, context);
    for (const option of options) {
      if (nodes >= context.params.nodes) return;
      nodes += 1;
      const child = cloneState(node);
      applyAction(child, option.action, true);
      const lead = first ?? option.action;
      const usable = !child.over && actor(child) === context.me && child.turn.pending.length === 0;
      const id = positionKey(child, context.me);
      if (seen.has(id)) continue;
      seen.add(id);
      const value = evaluate(child, context) - depth * STEP_COST;
      if (value > bestValue + 1e-9) {
        bestValue = value;
        bestAction = lead;
      }
      if (usable) visit(child, lead, depth + 1);
    }
  };
  visit(root, null, 0);

  return bestAction;
}

function positionKey(state: State, index: number): string {
  const player = state.players[index];
  const active = state.turn.active;

  return [
    player.pieces.map((piece) => piece.hex ?? "x").join(";"),
    player.hand.slice().sort().join("+"),
    player.tokens.slice().sort().join("+"),
    player.stored.join("+"),
    player.artifacts.join("+"),
    String(player.treasures.length),
    active ? `${active.id}:${active.left}:${active.piece}` : "",
    state.blockades.map((blockade) => (blockade ? (blockade.owner ?? "-") : "")).join(""),
    state.turn.bought ? "b" : "",
  ].join("|");
}

// The most coins these cards can bring in one hand, cave tokens included. A card without coins counts half a coin.
function purse(cards: string[], tokens: string[]): number {
  const worth = cards
    .map((id) => (CARDS[id].symbols.includes("coin") ? CARDS[id].power : 0.5))
    .sort((a, b) => b - a)
    .slice(0, HAND_SIZE);
  let total = worth.reduce((sum, coins) => sum + coins, 0);
  for (const id of tokens) if (TOKENS[id].symbols.includes("coin")) total += TOKENS[id].power;

  return total;
}

// Lists each power in `most` at least as often as it is in `run`. Returns an empty run for the next stretch.
function raise(most: number[], run: number[]): number[] {
  for (const power of new Set(run)) {
    const short =
      run.filter((other) => other === power).length -
      most.filter((other) => other === power).length;
    for (let n = 0; n < short; n++) most.push(power);
  }

  return [];
}

// Next number below `length` from the bot's random stream (mulberry32).
function randomIndex(stream: RandomStream, length: number): number {
  stream.seed = (stream.seed + 0x6d2b79f5) >>> 0;
  let mixed = Math.imul(stream.seed ^ (stream.seed >>> 15), stream.seed | 1);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

  return ((mixed ^ (mixed >>> 14)) >>> 0) % length;
}

// What the deck loses when these cards leave the game: their value, and `unlock` for each symbol of the route the
// rest no longer pays. Infinity when that symbol can neither be bought again nor be gone around, when the rest
// has no card left for a shrine, a swamp or a run against a current
// the deck could pay before, when it no longer fills a hand after the shrines and base camps ahead, or when the
// purse would fall below its floor while the market still has a card it can pay: such a deck cannot buy any more.
// `camp` is the cost of the base camp on the route these cards pay, or 0.
function removalCost(state: State, context: Context, cards: string[], camp: number = 0): number {
  const tokens = state.players[context.me].tokens;
  const owned = ownedCards(state, context.me);
  const rest = owned.slice();
  let cost = 0;
  for (const id of cards) {
    cost += context.values[id] ?? 0;
    const at = rest.indexOf(id);
    if (at >= 0) rest.splice(at, 1);
  }
  const colors = missing(state, context.me);
  const kept = gaps(context.route, owned, tokens, colors);
  const camps = context.route.camp.slice();
  if (camps.includes(camp)) camps.splice(camps.indexOf(camp), 1);
  const left = gaps({ ...context.route, camp: camps }, rest, tokens, colors);
  if (
    left.shrines.length > kept.shrines.length ||
    left.swamps.length > kept.swamps.length ||
    left.runs.length > kept.runs.length ||
    left.short > kept.short
  )
    return Infinity;
  const before = shortfall(context.route, kept.rest, tokens);
  const after = shortfall(context.route, left.rest, tokens);
  const most = locked(context.route, kept.rest, tokens).length;
  for (const sym of SYMBOLS) {
    if (before[sym] > 0 || after[sym] === 0) continue;
    if (!stocks(state, sym, after[sym]) && !detours(state, context, left.rest, sym, most))
      return Infinity;
    cost += context.params.unlock;
  }
  const piles = state.market.piles;
  const coins = purse(kept.rest, tokens);
  const buyable = Object.keys(piles).some((id) => piles[id] > 0 && CARDS[id].cost <= coins);
  const floor = buyable ? Math.min(PURSE_FLOOR, coins) : 0;

  return purse(left.rest, tokens) < floor ? Infinity : cost;
}

// True when these cards are all the hand holds for the shrine a piece is about to reach (M 4.5).
function robsShrine(state: State, context: Context, cards: string[]): boolean {
  const color = shrineAhead(state, context);
  if (color === null) return false;
  const paying = state.players[context.me].hand.filter((id) => pays(id, color));
  const taken = cards.filter((id) => !isToken(id) && pays(id, color));

  return paying.length > 0 && taken.length >= paying.length;
}

// What the spaces still ahead of the bot's pieces cost: along the route through every shrine the bot still has to
// visit and on to El Dorado.
function routeCosts(state: State, context: Context): RouteCosts {
  const out: RouteCosts = {
    machete: [],
    coin: [],
    paddle: [],
    swamp: [],
    camp: [],
    run: [],
    treasures: [],
  };
  for (const piece of state.players[context.me].pieces) {
    let colors = missing(state, context.me);
    let field = pathField(state, context.powers, colors, context.avoid);
    let cell = piece.hex;
    let turn: number[] = [];
    let runs: number[] = [];
    while (cell) {
      const next: string | null = field.next[cell] ?? null;
      if (next !== null) {
        const hex = state.map.hexes[next];
        const treasure = state.treasures[next];
        if (treasure !== undefined) out.treasures.push(treasure);
        const run = runPower(state, field, cell);
        const sym = run > 0 ? "paddle" : TERRAIN_SYMBOL[hex.terrain];
        if (sym) out[sym].push(run > 0 ? run : hex.cost);
        if (run > 0) runs.push(run);
        else if (hex.terrain === "swamp") turn.push(hex.cost);
        else if (hex.terrain === "basecamp") out.camp.push(hex.cost);
        if (!hex.skull) {
          turn = raise(out.swamp, turn);
          runs = raise(out.run, runs);
        }
        cell = next;
        continue;
      }
      const reached = state.map.hexes[cell].shrine;
      if (!reached || !colors.includes(reached)) break;
      colors = colors.filter((color) => color !== reached);
      field = pathField(state, context.powers, colors, context.avoid);
    }
    raise(out.swamp, turn);
    raise(out.run, runs);
  }

  return out;
}

// True when the card has paddles of at least this power.
function rows(id: string, power: number): boolean {
  return CARDS[id].symbols.includes("paddle") && CARDS[id].power >= power;
}

// The paddle power the one card needs that moves a piece at rest on `cell` through rapids, or 0 when its next
// move crosses none (M 4.3).
function runPower(state: State, field: PathField, cell: string): number {
  return (field.via[cell] ?? []).reduce((sum, crossed) => sum + state.map.hexes[crossed].cost, 0);
}

// True when the market still has a card with this symbol of at least this power.
function stocks(state: State, sym: Sym, power: number): boolean {
  const piles = state.market.piles;

  return Object.keys(piles).some(
    (id) => piles[id] > 0 && CARDS[id].symbols.includes(sym) && CARDS[id].power >= power,
  );
}

// Hides what the bot cannot know: the order of its draw pile and of every cave pile is shuffled in the search copy,
// and each face-down valley tile becomes one of the tiles not yet seen.
function scramble(state: State, index: number, stream: RandomStream): void {
  const mix = (list: string[]): void => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = randomIndex(stream, i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
  };
  mix(state.players[index].draw);
  for (const stack of Object.values(state.caves)) mix(stack);
  if (state.heroes) {
    mix(state.heroes.curses);
    mix(state.heroes.heroPile);
    mix(state.heroes.supply);
  }
  const shown = new Set(state.valleys.filter((valley) => valley.rot !== null).map((v) => v.tile));
  const unseen = Object.keys(VALLEYS).filter((id) => !shown.has(id));
  mix(unseen);
  state.valleys
    .filter((valley) => valley.rot === null)
    .forEach((valley, at) => (valley.tile = unseen[at]));
}

// The hardest space of the route per symbol that neither these cards nor these cave tokens pay, or 0. A card pays
// any number of spaces. A cave token or a single-use item card pays only one.
function shortfall(
  costs: Record<Sym, number[]>,
  cards: string[],
  tokens: string[],
): Record<Sym, number> {
  const own = strongest(
    cards.filter((id) => !CARDS[id].item),
    [],
  );
  const once = [
    ...tokens.map((id) => TOKENS[id]),
    ...cards.filter((id) => CARDS[id].item).map((id) => CARDS[id]),
  ];
  const out: Record<Sym, number> = { machete: 0, coin: 0, paddle: 0 };
  for (const sym of SYMBOLS) {
    const hard = costs[sym].filter((cost) => cost > own[sym]).sort((a, b) => b - a);
    if (hard.length === 0) continue;
    const left = once
      .filter((def) => def.symbols.includes(sym))
      .map((def) => def.power)
      .sort((a, b) => a - b);
    for (const cost of hard) {
      const at = left.findIndex((power) => power >= cost);
      if (at < 0) {
        out[sym] = cost;
        break;
      }
      left.splice(at, 1);
    }
  }

  return out;
}

// The colour of the shrine a piece will reach within a few steps, or null.
function shrineAhead(state: State, context: Context): string | null {
  const player = state.players[context.me];
  for (const piece of player.pieces) {
    let cell = piece.hex;
    for (let ahead = 0; cell && ahead <= SHRINE_REACH; ahead++) {
      const color = state.map.hexes[cell].shrine;
      if (color && !player.artifacts.includes(color) && context.field.next[cell] === null)
        return color;
      cell = context.field.next[cell] ?? null;
    }
  }

  return null;
}

// The least valuable card in hand that pays the shrine a piece will reach within a few steps, or null.
function shrineCard(state: State, context: Context): string | null {
  const color = shrineAhead(state, context);
  if (color === null) return null;
  const paying = state.players[context.me].hand.filter((id) => pays(id, color));

  return paying.sort((a, b) => CARDS[a].cost - CARDS[b].cost)[0] ?? null;
}

// True when the piece stands on a shrine whose artifact the player lacks and cannot sacrifice there now: the right
// to sacrifice comes with stopping on the shrine and needs a card of its colour in hand (M 4.5).
function shrineMissed(state: State, index: number, at: number): boolean {
  const player = state.players[index];
  const color = state.map.hexes[player.pieces[at].hex as string].shrine;
  if (!color || player.artifacts.includes(color)) return false;
  if (state.config.rulings.sacrificeAnyTime) return false;

  return state.turn.shrine !== at || !player.hand.some((id) => pays(id, color));
}

// True when the deck can lose these cards and still pay for the route and bring its coins.
function spare(state: State, context: Context, cards: string[]): boolean {
  const worth = cards.reduce((sum, id) => sum + (context.values[id] ?? 0), 0);

  return removalCost(state, context, cards) <= worth + 1e-9;
}

// The cards among `ids` the deck can lose together, taken in the given order and at most `max` of them.
function spared(state: State, context: Context, ids: string[], max: number): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (out.length < max && (id === "demon" || spare(state, context, [...out, id]))) out.push(id);
  }

  return out;
}

// Dijkstra backwards from the seed cells: the cheapest cost from every cell to reach a seed, plus the seed's own cost.
// Every space next to a dragon counts as closed, also when the dragon sleeps or a blockade stands between: the
// piece that comes near wakes the dragon and takes the blockade away (D 4.1). A piece that stops on rapids is
// carried on, so its card either pays the way through them in one go or the piece lands where the current leads.
// `dist` holds that state too, under `cell@power` for a card that has spent this much power (M 4.3).
function spread(
  state: State,
  powers: Record<Sym, number> | undefined,
  seeds: Record<string, number>,
  avoid: string[],
): PathField {
  const map = state.map;
  const stock = forSale(state);
  const closed = new Set<string>();
  for (const dragon of state.dragons) {
    closed.add(dragon.hex);
    for (const cell of map.adjacent[dragon.hex]) closed.add(cell);
  }
  const flow: Record<string, string> = {};
  const fed: Record<string, string[]> = {};
  for (const cell of Object.keys(map.hexes)) {
    const to = map.hexes[cell].arrow === undefined ? null : carried(state, cell);
    if (to === null) continue;
    flow[cell] = to;
    (fed[to] ??= []).push(cell);
  }
  const hazard = (cell: string): number =>
    (closed.has(cell) ? DRAGON_WEIGHT : 0) +
    (state.treasures[cell] !== undefined ? TREASURE_WEIGHT : 0) +
    (avoid.includes(cell) ? DEADLOCK_WEIGHT : 0);
  const standing = (from: string, to: string): boolean => {
    const spot = map.edgeSpot[`${from}|${to}`];

    return spot !== undefined && state.blockades[spot]?.owner === null;
  };
  // What the same card pays to move on to a water space after it has spent `spent` on the rapids before it.
  const onward = (cell: string, spent: number): number => {
    const hex = map.hexes[cell];
    const total = spent + hex.cost;
    const beyond = powers !== undefined && spent <= powers.paddle && total > powers.paddle;

    return (
      ENTRY_WEIGHT[total] -
      ENTRY_WEIGHT[spent] +
      (hex.skull ? SKULL_WEIGHT : 0) +
      (beyond ? UNPAYABLE : 0) +
      hazard(cell)
    );
  };

  const dist: Record<string, number> = { ...seeds };
  const step: Record<string, string | null> = {};
  const open = Object.keys(seeds);
  for (const cell of open) step[cell] = null;
  const relax = (node: string, total: number, to: string): void => {
    if (dist[node] !== undefined && total >= dist[node] - 1e-9) return;
    dist[node] = total;
    step[node] = to;
    if (!open.includes(node)) open.push(node);
  };
  while (open.length > 0) {
    let at = 0;
    for (let i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[at]]) at = i;
    const node = open.splice(at, 1)[0];
    const [cell, mark] = node.split("@");
    const spent = mark === undefined ? 0 : Number(mark);
    const hex = map.hexes[cell];
    if (hex.terrain === "mountain" && !hex.mist) continue;
    if (spent === 0) {
      for (const from of fed[cell] ?? []) {
        for (let power = 1; power <= RUN_MAX; power++) relax(`${from}@${power}`, dist[node], node);
      }
      if (flow[cell] !== undefined) continue;
    }
    if (spent === 0 || spent === hex.cost) {
      const enter = entryWeight(map, cell, powers, stock) + hazard(cell);
      for (const from of [...map.adjacent[cell], ...(map.tunnels[cell] ?? [])]) {
        const other = map.hexes[from];
        if (other.finish) continue;
        const spot = map.edgeSpot[`${from}|${cell}`];
        const blockade = spot === undefined ? null : state.blockades[spot];
        let extra = 0;
        if (blockade && blockade.owner === null) {
          const sym = TERRAIN_SYMBOL[blockade.terrain];
          const weight =
            blockade.terrain === "demon"
              ? blockade.cost * CURSE_WEIGHT
              : (ENTRY_WEIGHT[blockade.cost] ?? 12);
          const short = powers !== undefined && sym !== undefined && blockade.cost > powers[sym];
          extra = weight + 0.5 + (short ? (blockade.cost > stock[sym] ? SOLD_OUT : UNPAYABLE) : 0);
        }
        relax(from, dist[node] + enter + extra, node);
      }
    }
    if (hex.terrain !== "water") continue;
    for (const from of map.adjacent[cell]) {
      if (flow[from] === undefined || standing(from, cell)) continue;
      const last = spent === 0 ? RUN_MAX - hex.cost : spent - hex.cost;
      for (let before = spent === 0 ? 1 : last; before >= 1 && before <= last; before++) {
        relax(`${from}@${before}`, dist[node] + onward(cell, before), node);
      }
    }
  }

  const next: Record<string, string | null> = {};
  const via: Record<string, string[]> = {};
  for (const cell of Object.keys(map.hexes)) {
    if (step[cell] === undefined) continue;
    const crossed: string[] = [];
    let node = step[cell];
    while (node !== null && node.includes("@")) {
      crossed.push(node.split("@")[0]);
      node = step[node];
    }
    if (crossed.length > 0) {
      if (node !== null && node !== flow[crossed[crossed.length - 1]]) crossed.push(node);
      via[cell] = crossed;
    }
    next[cell] = node;
  }

  return { dist: dist, next: next, via: via };
}

// The key of a piece in a path field: its space, or the rapids state while a paddle card still moves it (M 4.3).
function standpoint(state: State, index: number, at: number): string {
  const hex = state.players[index].pieces[at].hex ?? "";
  const active = state.turn.active;
  if (index !== state.current || !active || active.piece !== at || active.sym !== "paddle")
    return hex;
  const power = isToken(active.id) ? TOKENS[active.id].power : CARDS[active.id].power;

  return `${hex}@${power - active.left}`;
}

// The spaces a piece on `from` has to reach with its next move: the next space of its route and, as long as that
// is a skull space, the one behind it (M 4.1).
function stretch(state: State, context: Context, from: string): string[] {
  const out: string[] = [];
  let cell = context.field.next[from] ?? null;
  while (cell) {
    out.push(cell);
    cell = state.map.hexes[cell].skull ? (context.field.next[cell] ?? null) : null;
  }

  return out;
}

// Strongest card or cave token per symbol among these cards and tokens.
function strongest(cards: string[], tokens: string[]): Record<Sym, number> {
  const out: Record<Sym, number> = { machete: 0, coin: 0, paddle: 0 };
  for (const id of cards) {
    const def = CARDS[id];
    for (const sym of def.symbols) out[sym] = Math.max(out[sym], def.power);
  }
  for (const id of tokens) {
    const def = TOKENS[id];
    for (const sym of def.symbols) out[sym] = Math.max(out[sym], def.power);
  }

  return out;
}

// True when the next space of a piece's route is a swamp no card or token of the player has the power for (M 4.4).
function swampStops(state: State, index: number, field: PathField): boolean {
  const player = state.players[index];
  const powers = [
    ...ownedCards(state, index).map((id) => CARDS[id].power),
    ...player.tokens.map((id) => TOKENS[id].power),
  ];

  return player.pieces.some((piece) => {
    const next = piece.hex ? (field.next[piece.hex] ?? null) : null;
    const hex = next ? state.map.hexes[next] : null;

    return hex !== null && hex.terrain === "swamp" && !powers.includes(hex.cost);
  });
}

// True when a base camp or treasure close ahead takes more cards out of the game than the deck can lose with some
// to spare, or when the deck would not fill a hand after the shrines and base camps ahead. Any card bought then
// helps.
function thinDeck(state: State, context: Context): boolean {
  const player = state.players[context.me];
  const owned = ownedCards(state, context.me);
  if (gaps(context.route, owned, player.tokens, missing(state, context.me)).short > 0) return true;
  let most = 0;
  for (const piece of player.pieces) {
    let cell = piece.hex ? (context.field.next[piece.hex] ?? null) : null;
    for (let ahead = 0; cell && ahead < CAMP_REACH; ahead++) {
      const hex = state.map.hexes[cell];
      const treasure = ahead === 0 ? state.treasures[cell] : undefined;
      if (hex.terrain === "basecamp") most = Math.max(most, hex.cost);
      if (treasure !== undefined)
        most = Math.max(most, TREASURES[treasure].any ?? TREASURES[treasure].colors?.length ?? 2);
      cell = context.field.next[cell] ?? null;
    }
  }
  if (most === 0) return false;
  const cheapFirst = owned.sort((a, b) => (context.values[a] ?? 0) - (context.values[b] ?? 0));

  return spared(state, context, cheapFirst, most + CAMP_SLACK).length < most + CAMP_SLACK;
}

// Treasure spaces that are the next space on the route of one of the bot's pieces.
function treasuresAhead(state: State, context: Context): string[] {
  const out: string[] = [];
  for (const piece of state.players[context.me].pieces) {
    const next = piece.hex ? (context.field.next[piece.hex] ?? null) : null;
    if (next && state.treasures[next] !== undefined) out.push(next);
  }

  return out;
}

// Keep a card for next turn only when it is strong and fits the terrain right ahead, or pays a run against a
// current that is next: one turn can need several of those.
function worthKeeping(state: State, context: Context, id: string): boolean {
  if (isToken(id)) return true;
  const def = CARDS[id];
  if (FREE_MOVES[id]) return true;
  if (shrineCard(state, context) === id) return true;
  for (const piece of state.players[context.me].pieces) {
    if (piece.hex === null) continue;
    for (const cell of [piece.hex, ...stretch(state, context, piece.hex)]) {
      const run = runPower(state, context.field, cell);
      if (run > 0 && rows(id, run)) return true;
    }
  }
  if (def.power < 2) return false;
  for (const piece of state.players[context.me].pieces) {
    let cell = piece.hex ? (context.field.next[piece.hex] ?? null) : null;
    for (let ahead = 0; cell && ahead < 2; ahead++) {
      const hex = state.map.hexes[cell];
      const sym = TERRAIN_SYMBOL[hex.terrain];
      if (sym && def.symbols.includes(sym) && hex.cost >= 2 && def.power >= hex.cost) return true;
      cell = context.field.next[cell] ?? null;
    }
  }

  return false;
}
