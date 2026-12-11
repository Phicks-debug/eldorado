// Turns a game state into the list of numbers the neural bot reads, seen from one player. It only reads what that
// player may know: no draw pile order, no opponent hand, no cave token, no seed (research/ai-training.md 3.2).
// Use: encode(state, me, kept) returns a sparse list; `FEATURES` is its full length. Layout 2 appends the cards kept
// at the end of the turn after the 805 numbers of layout 1, so a layout 1 network reads the same first 805.
import { CARDS, SYMBOLS, TERRAIN_SYMBOL, TOKENS } from "../../engine/cards.ts";
import type { Sym } from "../../engine/cards.ts";
import { buyable } from "../../engine/game.ts";
import type { Player, State } from "../../engine/game.ts";
import type { Terrain } from "../../engine/map.ts";
import { pathField } from "../bot.ts";
import type { PathField } from "../bot.ts";

// Bump when the layout changes. Weights for an older layout load only while their inputs are a prefix of this one.
export const FEATURE_VERSION = 2;
// Fixed slots, so a card or token added to the engine later shifts nothing. An id not listed gets no slot: it still
// counts in the totals (hand size, power per symbol) but has no slot of its own.
const CARD_SLOTS = [
  "explorer",
  "traveler",
  "sailor",
  "scout",
  "trailblazer",
  "pioneer",
  "giant_machete",
  "captain",
  "photographer",
  "journalist",
  "treasure_chest",
  "millionaire",
  "jack",
  "adventurer",
  "prop_plane",
  "transmitter",
  "cartographer",
  "compass",
  "scientist",
  "travel_log",
  "native",
  "cave_explorer",
  "geologist",
  "shaman",
  "canoer",
  "polly",
  "leeroy",
  "luna",
  "frank",
  "amelia",
  "christopher",
  "scrooge",
  "mary",
  "magellan",
  "henry",
  "nathan",
  "gertrude",
  "isabella",
  "lara",
  "demon",
  "sugamu",
  "tanduma",
  "motavita",
  "tesquesu",
  "nompani",
  "hanzahu",
  "quesusa",
  "nemequene",
  "flare_gun",
  "guide",
  "dragon_whisperer",
  "metal_detector",
];
const TOKEN_SLOTS = [
  "t_machete1",
  "t_machete2",
  "t_machete3",
  "t_coin1",
  "t_coin2",
  "t_paddle1",
  "t_paddle2",
  "t_draw",
  "t_remove",
  "t_replace",
  "t_keep",
  "t_pass",
  "t_native",
  "t_symbol",
  "t_banisher",
  "t_protection",
  "t_geologist",
  "t_market",
  "t_muisca_any",
  "t_muisca_own",
  "t_vicinity",
  "t_dragon",
  "t_swap",
  "t_treasure2",
];
const TERRAINS: Terrain[] = [
  "jungle",
  "village",
  "water",
  "rubble",
  "basecamp",
  "mountain",
  "start",
  "demon",
  "swamp",
];
const PENDING_KINDS = ["remove", "protect", "hero", "shift", "dragon"];
const ACTIVE_SYMS = ["machete", "coin", "paddle", "free"];
const C = CARD_SLOTS.length;
const K = TOKEN_SLOTS.length;
// Spaces of the cheapest path read ahead of each piece, and numbers per space.
const AHEAD = 6;
const CELL = TERRAINS.length + 4;
const PIECE = 9 + AHEAD * CELL;
const OPPONENT = 2 + C + 22;
// Distances are divided by this so they stay near 0 to 1.
const DIST_SCALE = 60;

// Offsets of each group in the list.
const GAME = 0;
const MINE = GAME + 17;
const MY_TOKENS = MINE + 3 * C;
const MY_TOTALS = MY_TOKENS + K;
const TURN = MY_TOTALS + 14;
const PIECES = TURN + 22;
const BLOCKADES = PIECES + 2 * PIECE;
const MARKET = BLOCKADES + 4;
const OPPONENTS = MARKET + 3 * C;
const EXTRAS = OPPONENTS + 3 * OPPONENT;
// Length of layout 1, the inputs of version 1 weights.
export const FEATURES_V1 = EXTRAS + 10;
// Layout 2: after "end turn", the cards kept in hand apart from the ones freshly drawn, and how many.
const KEPT = FEATURES_V1;
export const FEATURES = KEPT + C + 1;
// Slots of the config switches caves, heroes, muisca, dragons and treasures, in that order (Mysteries has none).
export const CONFIG_SLOTS = [GAME + 11, GAME + 12, GAME + 13, GAME + 14, GAME + 15];

const cardSlot = new Map(CARD_SLOTS.map((id, at) => [id, at]));
const tokenSlot = new Map(TOKEN_SLOTS.map((id, at) => [id, at]));

// Non-zero entries only: `index[i]` holds `value[i]`.
export interface Sparse {
  index: ArrayLike<number>;
  value: ArrayLike<number>;
}

// Where each player stands in the race: path cost left (with and without the deck's limits) and progress per piece.
interface Race {
  dist: number[];
  powered: number[];
  progress: number[];
  total: number;
}

// The observation of `state` for player `me`. `kept` lists the cards `me` kept in hand by the action that led here
// (an "end turn"); null for any other action.
export function encode(
  state: State,
  me: number,
  kept: string[] | null = null,
): { index: number[]; value: number[] } {
  const index: number[] = [];
  const value: number[] = [];
  const out = { index: index, value: value };
  const put = (at: number, value: number): void => {
    if (value === 0 || !Number.isFinite(value)) return;
    out.index.push(at);
    out.value.push(value);
  };
  const count = state.players.length;
  const player = state.players[me];
  const field = pathField(state);
  const start = startDist(state, field);

  put(GAME + Math.min(2, Math.max(0, count - 2)), 1);
  put(GAME + 3, Math.min(1, state.round / 30));
  put(GAME + 4, state.finalRound ? 1 : 0);
  put(GAME + 5 + Math.min(3, me), 1);
  put(GAME + 9, ((me - state.current + count) % count) / 3);
  put(GAME + 10, state.current === me ? 1 : 0);
  put(GAME + 11, state.config.caves ? 1 : 0);
  put(GAME + 12, state.config.heroes ? 1 : 0);
  put(GAME + 13, state.config.muisca ? 1 : 0);
  put(GAME + 14, state.config.dragons ? 1 : 0);
  put(GAME + 15, state.config.treasures ? 1 : 0);
  put(GAME + 16, state.market.board.includes(null) ? 1 : 0);

  cardCounts(player.hand, MINE, put);
  cardCounts(player.draw, MINE + C, put);
  cardCounts([...player.discard, ...player.played], MINE + 2 * C, put);
  for (const id of player.tokens) {
    const slot = tokenSlot.get(id);
    if (slot !== undefined) put(MY_TOKENS + slot, 1);
  }
  const owned = ownedCards(player);
  const strongest = strongestPower(owned, player.tokens);
  const total = totalPower(owned);
  put(MY_TOTALS, player.hand.length / 8);
  put(MY_TOTALS + 1, player.draw.length / 20);
  put(MY_TOTALS + 2, (player.discard.length + player.played.length) / 20);
  put(MY_TOTALS + 3, owned.length / 20);
  put(MY_TOTALS + 4, handCoins(player) / 10);
  put(MY_TOTALS + 5, player.tokens.length / 4);
  SYMBOLS.forEach((sym, at) => {
    put(MY_TOTALS + 6 + at, strongest[sym] / 6);
    put(MY_TOTALS + 9 + at, total[sym] / 20);
  });
  put(MY_TOTALS + 12, player.played.length / 6);

  encodeTurn(state, me, put);

  const race = raceOf(state, me, field, start);
  player.pieces.slice(0, 2).forEach((piece, at) => {
    const base = PIECES + at * PIECE;
    put(base, 1);
    put(base + 1, piece.finished ? 1 : 0);
    put(base + 2, race.progress[at]);
    put(base + 3, race.dist[at] / DIST_SCALE);
    put(base + 4, race.powered[at] / DIST_SCALE);
    put(base + 5, piece.caveLock.length / 2);
    if (piece.hex === null) return;
    const ahead = pathAhead(field, piece.hex);
    put(base + 6, caveTokensNear(state, piece.hex) / 4);
    const need = { machete: 0, coin: 0, paddle: 0 };
    for (const cell of ahead) {
      const sym = TERRAIN_SYMBOL[state.map.hexes[cell].terrain];
      if (sym) need[sym] = Math.max(need[sym], state.map.hexes[cell].cost);
    }
    SYMBOLS.forEach((sym, s) => put(base + 7 + s, need[sym] > strongest[sym] ? 1 : 0));
    ahead.slice(0, AHEAD).forEach((cell, step) => {
      const hex = state.map.hexes[cell];
      const cellBase = base + 9 + step * CELL;
      put(cellBase + TERRAINS.indexOf(hex.terrain), 1);
      put(cellBase + TERRAINS.length, hex.cost / 4);
      put(cellBase + TERRAINS.length + 1, hex.finish ? 1 : 0);
      put(cellBase + TERRAINS.length + 2, occupied(state, cell) ? 1 : 0);
      put(cellBase + TERRAINS.length + 3, caveTokensNear(state, cell) / 4);
    });
  });

  put(BLOCKADES, player.blockades.length / 2);
  put(BLOCKADES + 1, Math.max(0, ...player.blockades) / 6);
  put(BLOCKADES + 2, state.blockades.filter((b) => b !== null && b.owner === null).length / 6);
  put(BLOCKADES + 3, race.total);

  const buys = new Set(buyable(state));
  for (const id of state.market.board) {
    const slot = id === null ? undefined : cardSlot.get(id);
    if (slot !== undefined) put(MARKET + slot, 1);
  }
  for (const [id, left] of Object.entries(state.market.piles)) {
    const slot = cardSlot.get(id);
    if (slot === undefined) continue;
    put(MARKET + C + slot, left / 3);
    put(MARKET + 2 * C + slot, buys.has(id) && left > 0 ? 1 : 0);
  }

  for (let seat = 1; seat < count && seat <= 3; seat++) {
    const other = (me + seat) % count;
    const them = state.players[other];
    const base = OPPONENTS + (seat - 1) * OPPONENT;
    const theirs = ownedCards(them);
    const theirRace = raceOf(state, other, field, start);
    const best = strongestPower(theirs, them.tokens);
    const sum = totalPower(theirs);
    put(base, 1);
    put(base + 1, ((other - state.current + count) % count) / 3);
    cardCounts(theirs, base + 2, put);
    const rest = base + 2 + C;
    put(rest, them.tokens.length / 4);
    put(rest + 1, them.hand.length / 8);
    put(rest + 2, them.draw.length / 20);
    put(rest + 3, (them.discard.length + them.played.length) / 20);
    put(rest + 4, theirs.length / 20);
    them.pieces.slice(0, 2).forEach((piece, at) => {
      put(rest + 5 + at * 4, piece.finished ? 1 : 0);
      put(rest + 6 + at * 4, theirRace.progress[at]);
      put(rest + 7 + at * 4, theirRace.dist[at] / DIST_SCALE);
      put(rest + 8 + at * 4, theirRace.powered[at] / DIST_SCALE);
    });
    SYMBOLS.forEach((sym, at) => {
      put(rest + 13 + at, best[sym] / 6);
      put(rest + 16 + at, sum[sym] / 20);
    });
    put(rest + 19, them.blockades.length / 2);
    put(rest + 20, Math.max(0, ...them.blockades) / 6);
    put(rest + 21, theirRace.total - race.total);
  }

  put(EXTRAS, Object.values(state.caves).reduce((sum, stack) => sum + stack.length, 0) / 20);
  put(EXTRAS + 1, player.stored.length / 2);
  put(EXTRAS + 2, player.artifacts.length / 4);
  put(EXTRAS + 3, player.curses.length / 2);
  put(EXTRAS + 4, player.treasures.length / 2);
  put(EXTRAS + 5, player.lifted / 4);
  put(EXTRAS + 6, player.hired ? 1 : 0);
  put(EXTRAS + 7, state.dragons.filter((dragon) => dragon.awake).length / 4);
  put(EXTRAS + 8, Object.keys(state.treasures).length / 8);
  put(EXTRAS + 9, player.hand.filter((id) => !cardSlot.has(id)).length / 4);

  if (kept) {
    cardCounts(kept, KEPT, put);
    put(KEPT + C, kept.length / 8);
  }

  return out;
}

// How far `me` has come towards El Dorado, 0 at the start and 1 with every piece in. The bot's progress bonus is
// built on it (research/ai-training.md 3.4).
export function progress(state: State, me: number): number {
  const field = pathField(state);

  return raceOf(state, me, field, startDist(state, field)).total;
}

// --- private helpers ---

function cardCounts(ids: string[], base: number, put: (at: number, value: number) => void): void {
  const counts = new Map<number, number>();
  for (const id of ids) {
    const slot = cardSlot.get(id);
    if (slot !== undefined) counts.set(slot, (counts.get(slot) ?? 0) + 1);
  }
  for (const [slot, n] of counts) put(base + slot, n / 2);
}

function caveTokensNear(state: State, cell: string): number {
  let sum = 0;
  for (const next of state.map.adjacent[cell] ?? []) sum += state.caves[next]?.length ?? 0;

  return sum;
}

function encodeTurn(state: State, me: number, put: (at: number, value: number) => void): void {
  const turn = state.turn;
  const waiting = turn.pending[0];
  // A pending kind without a slot (the Mysteries "valley" choice, or one added to the engine later) gets none.
  const kind = waiting ? PENDING_KINDS.indexOf(waiting.kind) : -1;
  if (waiting && waiting.player === me) {
    if (kind >= 0) put(TURN + kind, 1);
    if (waiting.kind === "remove") put(TURN + 5, waiting.max / 4);
    if (waiting.kind === "shift") put(TURN + 5, waiting.left / 4);
  }
  if (state.current !== me) return;
  const active = turn.active;
  if (active) {
    put(TURN + 6, 1);
    put(TURN + 7 + ACTIVE_SYMS.indexOf(active.sym), 1);
    put(TURN + 11, active.left / 6);
    put(TURN + 12, active.piece);
  }
  put(TURN + 13, turn.bought ? 1 : 0);
  put(TURN + 14, turn.passOccupied ? 1 : 0);
  put(TURN + 15, turn.anySymbol ? 1 : 0);
  put(TURN + 16, turn.marketAccess ? 1 : 0);
  put(TURN + 17, turn.keepToken ? 1 : 0);
  put(TURN + 18, turn.moved ? 1 : 0);
  put(TURN + 19, turn.acted ? 1 : 0);
  put(TURN + 20, turn.shrine !== null ? 1 : 0);
  put(TURN + 21, turn.lift !== null ? 1 : 0);
}

function handCoins(player: Player): number {
  let coins = 0;
  for (const id of player.hand) {
    const def = CARDS[id];
    coins += def && def.symbols.includes("coin") ? def.power : 0.5;
  }
  for (const id of player.tokens) {
    const def = TOKENS[id];
    if (def && def.symbols.includes("coin")) coins += def.power;
  }

  return coins;
}

function occupied(state: State, cell: string): boolean {
  return state.players.some((player) => player.pieces.some((piece) => piece.hex === cell));
}

function ownedCards(player: Player): string[] {
  return [...player.hand, ...player.draw, ...player.discard, ...player.played];
}

// The spaces of the cheapest path from `from`, rapids crossings included, until El Dorado or a dead end.
function pathAhead(field: PathField, from: string): string[] {
  const out: string[] = [];
  let at: string | null = from;
  while (at !== null && out.length < AHEAD + 2) {
    for (const cell of field.via[at] ?? []) out.push(cell);
    at = field.next[at] ?? null;
    if (at !== null) out.push(at);
  }

  return out;
}

function raceOf(state: State, index: number, field: PathField, start: number): Race {
  const player = state.players[index];
  const powered = pathField(state, strongestPower(ownedCards(player), player.tokens));
  const race: Race = { dist: [], powered: [], progress: [], total: 0 };
  for (const piece of player.pieces) {
    const dist = piece.hex === null ? 0 : (field.dist[piece.hex] ?? start);
    race.dist.push(dist);
    race.powered.push(piece.hex === null ? 0 : (powered.dist[piece.hex] ?? DIST_SCALE * 2));
    race.progress.push(Math.max(0, Math.min(1, 1 - dist / start)));
  }
  race.total = race.progress.reduce((sum, p) => sum + p, 0) / Math.max(1, race.progress.length);

  return race;
}

// The longest path cost from a starting space with the blockades as they stand. Progress is measured against it.
function startDist(state: State, field: PathField): number {
  let most = 1;
  for (const cell of state.map.starts) most = Math.max(most, field.dist[cell] ?? 0);

  return most;
}

function strongestPower(cards: string[], tokens: string[]): Record<Sym, number> {
  const out: Record<Sym, number> = { machete: 0, coin: 0, paddle: 0 };
  for (const id of cards) {
    const def = CARDS[id];
    if (!def) continue;
    for (const sym of def.symbols) out[sym] = Math.max(out[sym], def.power);
  }
  for (const id of tokens) {
    const def = TOKENS[id];
    if (!def) continue;
    for (const sym of def.symbols) out[sym] = Math.max(out[sym], def.power);
  }

  return out;
}

function totalPower(cards: string[]): Record<Sym, number> {
  const out: Record<Sym, number> = { machete: 0, coin: 0, paddle: 0 };
  for (const id of cards) {
    const def = CARDS[id];
    if (!def) continue;
    for (const sym of def.symbols) out[sym] += def.power;
  }

  return out;
}
