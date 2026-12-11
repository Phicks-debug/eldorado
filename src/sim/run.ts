// Runs whole games between bots and collects what a map or strategy study needs.
import { STRATEGIES, chooseAction } from "../bot/bot.ts";
import type { BotParams } from "../bot/bot.ts";
import { DEFAULT_RULINGS, actor, applyAction, createGame } from "../engine/game.ts";
import type { Rulings, State } from "../engine/game.ts";
import type { GameMap } from "../engine/map.ts";

const MAX_ROUNDS = 150;
// A game that needs more actions than this counts as unfinished, so a bot that repeats itself cannot hang a run.
const MAX_ACTIONS = 50000;

// Rounds, cards bought, stops, blockades and cave tokens count finished games only, so a stalled game cannot
// skew them. Win rates count every game.
export interface BatchSummary {
  games: number;
  unfinished: number;
  averageRounds: number;
  bots: Record<string, { games: number; wins: number; winRate: number }>;
  seats: { games: number; wins: number; winRate: number }[];
  bought: Record<string, { total: number; byWinners: number }>;
  // How often a piece ended a turn on each space after moving there in that turn.
  stops: Record<string, number>;
  blockadesTaken: number;
  tokensTaken: number;
}

export interface GameResult {
  // False when the game hit the round or action limit. A finished game has no winner when the victory is shared.
  finished: boolean;
  winner: number | null;
  rounds: number;
  bots: string[];
  bought: string[][];
  stops: Record<string, number>;
  blockades: number[];
  // Cave tokens taken out of the caves by all players.
  tokens: number;
}

export interface SimOptions {
  caves: boolean;
  // Play with the Heroes & Hexes expansion.
  heroes?: boolean;
  // Play with the Muisca tribe cards and cave tokens of Dangers & Muisca.
  muisca?: boolean;
  // Play with the Dragons and the Treasures modules.
  dragons?: boolean;
  treasures?: boolean;
  // Play with the Mysteries valley tiles, face up with `valleysUp`.
  mysteries?: boolean;
  valleysUp?: boolean;
  rulings?: Rulings;
  params?: Record<string, BotParams>;
}

// Plays `games` games one step at a time and returns the summary with the last step. A server takes the steps
// between its other work. The seating runs through every order of the bots: each bot sits in each seat equally
// often when `games` is a multiple of the number of bots, and behind each other bot equally often over all orders.
// It throws before the first game when the map cannot hold the chosen modules.
export function* batchSteps(
  map: GameMap,
  bots: string[],
  games: number,
  seed: number,
  options: SimOptions,
): Generator<void, BatchSummary> {
  const summary: BatchSummary = {
    games: games,
    unfinished: 0,
    averageRounds: 0,
    bots: {},
    seats: bots.map(() => ({ games: 0, wins: 0, winRate: 0 })),
    bought: {},
    stops: {},
    blockadesTaken: 0,
    tokensTaken: 0,
  };
  for (const bot of bots) summary.bots[bot] = { games: 0, wins: 0, winRate: 0 };

  let rounds = 0;
  const orders = seatings(bots);
  for (let game = 0; game < games; game++) {
    const seating = orders[game % orders.length];
    const result = playGame(map, seating, seed + game * 7919, options);
    seating.forEach((bot, seat) => {
      summary.bots[bot].games += 1;
      summary.seats[seat].games += 1;
    });
    yield;
    if (!result.finished) {
      summary.unfinished += 1;
      continue;
    }
    rounds += result.rounds;
    summary.tokensTaken += result.tokens;
    seating.forEach((bot, seat) => {
      if (result.winner === seat) {
        summary.bots[bot].wins += 1;
        summary.seats[seat].wins += 1;
      }
      for (const id of result.bought[seat]) {
        const entry = (summary.bought[id] ??= { total: 0, byWinners: 0 });
        entry.total += 1;
        if (result.winner === seat) entry.byWinners += 1;
      }
      summary.blockadesTaken += result.blockades[seat];
    });
    for (const [cell, count] of Object.entries(result.stops))
      summary.stops[cell] = (summary.stops[cell] ?? 0) + count;
  }

  summary.averageRounds = rounds / Math.max(1, games - summary.unfinished);
  for (const entry of [...Object.values(summary.bots), ...summary.seats])
    entry.winRate = entry.wins / Math.max(1, entry.games);

  return summary;
}

// Plays `games` games in one go. See `batchSteps` for the seating.
export function playBatch(
  map: GameMap,
  bots: string[],
  games: number,
  seed: number,
  options: SimOptions,
): BatchSummary {
  const steps = batchSteps(map, bots, games, seed, options);
  let step = steps.next();
  while (!step.done) step = steps.next();

  return step.value;
}

// Plays one game to the end. `bots` are strategy names, one per seat, seat 0 moves first.
export function playGame(
  map: GameMap,
  bots: string[],
  seed: number,
  options: SimOptions,
): GameResult {
  const state = createGame(map, {
    players: bots.map((bot, seat) => ({ name: `${bot} ${seat + 1}`, bot: bot })),
    caves: options.caves,
    seed: seed,
    rulings: options.rulings ?? DEFAULT_RULINGS,
    log: false,
    heroes: options.heroes,
    muisca: options.muisca,
    dragons: options.dragons,
    treasures: options.treasures,
    mysteries: options.mysteries,
    valleysUp: options.valleysUp,
  });
  const bought: string[][] = bots.map(() => []);
  const stops: Record<string, number> = {};
  const inCaves = caveTokens(state);
  let from = positions(state, state.current);

  for (
    let actions = 0;
    !state.over && state.round <= MAX_ROUNDS && actions < MAX_ACTIONS;
    actions++
  ) {
    const seat = actor(state);
    const action = chooseAction(
      state,
      bots[seat],
      options.params?.[bots[seat]] ?? STRATEGIES[bots[seat]],
    );
    applyAction(state, action, true);
    if (action.t === "buy") bought[seat].push(action.target);
    if (action.t !== "end") continue;
    for (const [at, cell] of positions(state, seat).entries()) {
      if (cell !== null && cell !== from[at]) stops[cell] = (stops[cell] ?? 0) + 1;
    }
    from = positions(state, state.current);
  }

  return {
    finished: state.over,
    winner: state.over ? state.winner : null,
    rounds: state.round,
    bots: bots,
    bought: bought,
    stops: stops,
    blockades: state.players.map((player) => player.blockades.length),
    tokens: inCaves - caveTokens(state),
  };
}

function caveTokens(state: State): number {
  return Object.values(state.caves).reduce((sum, stack) => sum + stack.length, 0);
}

// Every order of the list. Names that occur twice give orders that occur twice, which keeps the counts even.
function permutations(list: string[]): string[][] {
  if (list.length <= 1) return [list];

  return list.flatMap((item, at) =>
    permutations(list.filter((_, other) => other !== at)).map((rest) => [item, ...rest]),
  );
}

// Every order of the bots, grouped so that each run of `bots.length` orders puts every bot in every seat once.
function seatings(bots: string[]): string[][] {
  const [first, ...rest] = bots;

  return permutations(rest).flatMap((tail) => {
    const base = [first, ...tail];

    return base.map((_, shift) => base.map((_, seat) => base[(seat + shift) % base.length]));
  });
}

function positions(state: State, seat: number): (string | null)[] {
  return state.players[seat].pieces.map((piece) => piece.hex);
}
