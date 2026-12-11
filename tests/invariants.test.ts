// Property tests: random legal play must keep the rules' bookkeeping intact after every single action.
// The properties follow from research/base-rules.md: cards only move between piles (R 4, R 6), cave tokens only leave
// the game when played (R 8.3), and pieces never stand on mountains or share a hex (R 5.4, R 8.4 for the one exception).
import { expect, test } from "bun:test";
import { applyAction, cloneState, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { LAYOUTS, cardTotal, newGame } from "./helpers.ts";

const ACTIONS_PER_RUN = 400;
const PLAYER_COUNTS = [2, 3, 4];

interface Run {
  map: string;
  players: number;
  kind: "plain" | "rich" | "late";
  seed: number;
}

// Three runs per official layout. Plain: a new game without caves. Rich: a caves game where every player starts with
// bought cards and cave tokens, so random play also reaches action cards, items and tokens. Late: a caves game where
// every piece starts next to El Dorado, so random play also reaches the final round and the end of the game.
const RUNS: Run[] = LAYOUTS.flatMap((layout, index) => [
  { map: layout.id, players: PLAYER_COUNTS[index % 3], kind: "plain", seed: 11 + index },
  { map: layout.id, players: PLAYER_COUNTS[(index + 1) % 3], kind: "rich", seed: 101 + index },
  { map: layout.id, players: PLAYER_COUNTS[(index + 2) % 3], kind: "late", seed: 201 + index },
]);

test.each(RUNS.map((run) => [run.kind, run.map, run.players, run.seed, run] as const))(
  "%s random play on %s, %i players, seed %i keeps every invariant",
  (_kind, _map, _players, _seed, run) => {
    const state = newGame({
      map: run.map,
      players: run.players,
      caves: run.kind !== "plain",
      seed: run.seed,
    });
    const random = generator(run.seed);
    if (run.kind === "rich") enrich(state, random);
    if (run.kind === "late") startNearElDorado(state);
    const cards = cardTotal(state);
    const tokens = tokenTotal(state);
    const problems: string[] = [];

    for (let step = 0; step < ACTIONS_PER_RUN && !state.over && problems.length === 0; step++) {
      const legal = legalActions(state);
      if (legal.length === 0)
        problems.push(`step ${step}: no legal action while the game is not over`);
      for (const action of legal) {
        try {
          applyAction(cloneState(state), action);
        } catch (error) {
          problems.push(
            `step ${step}: legal action ${JSON.stringify(action)} threw: ${String(error)}`,
          );
        }
      }
      if (problems.length > 0) break;

      const action = legal[Math.floor(random() * legal.length)];
      const sharedBefore = sharedHexes(state);
      const passActive = state.turn.passOccupied;
      applyAction(state, action);
      problems.push(
        ...check(state, cards, tokens, sharedBefore, passActive).map(
          (text) => `step ${step}, after ${JSON.stringify(action)}: ${text}`,
        ),
      );
    }

    if (state.over) problems.push(...checkEnd(state));

    expect(problems).toEqual([]);
  },
);

// Returns the invariants the state breaks.
function check(
  state: State,
  cards: number,
  tokens: number,
  sharedBefore: string[],
  passActive: boolean,
): string[] {
  const problems: string[] = [];
  if (cardTotal(state) !== cards)
    problems.push(`the game holds ${cardTotal(state)} cards, it started with ${cards}`);
  if (tokenTotal(state) !== tokens)
    problems.push(`the game holds ${tokenTotal(state)} cave tokens, it started with ${tokens}`);
  for (const [id, pile] of Object.entries(state.market.piles)) {
    if (pile < 0 || pile > 3) problems.push(`market pile ${id} holds ${pile} cards`);
  }
  for (const player of state.players) {
    for (const piece of player.pieces) {
      if (piece.hex !== null && state.map.hexes[piece.hex].terrain === "mountain")
        problems.push(`${player.name} stands on mountain ${piece.hex}`);
    }
  }
  const fresh = sharedHexes(state).filter((cell) => !sharedBefore.includes(cell));
  if (fresh.length > 0 && !passActive)
    problems.push(`two pieces share ${fresh.join(" ")} without the pass-occupied token`);

  return problems;
}

// Returns what is wrong with a finished game: it must offer no action and its winner must have every piece on El Dorado (R 9).
function checkEnd(state: State): string[] {
  const problems: string[] = [];
  if (legalActions(state).length > 0) problems.push("the finished game still offers actions");
  const home = state.players.map((player) => player.pieces.every((piece) => piece.finished));
  if (state.winner === null ? home.includes(true) : !home[state.winner])
    problems.push(`winner ${state.winner} does not match the pieces on El Dorado`);

  return problems;
}

// Gives every player 6 cards bought from random market piles and 3 tokens taken from random caves, so the totals stay true.
function enrich(state: State, random: () => number): void {
  for (const player of state.players) {
    for (let i = 0; i < 6; i++) {
      const piles = Object.keys(state.market.piles).filter((id) => state.market.piles[id] > 0);
      const id = piles[Math.floor(random() * piles.length)];
      state.market.piles[id] -= 1;
      player.draw.splice(Math.floor(random() * (player.draw.length + 1)), 0, id);
    }
    for (let i = 0; i < 3; i++) {
      const caves = Object.keys(state.caves).filter((cave) => state.caves[cave].length > 0);
      const token = state.caves[caves[Math.floor(random() * caves.length)]].pop();
      if (token) player.tokens.push(token);
    }
  }
  for (let slot = 0; slot < state.market.board.length; slot++) {
    const id = state.market.board[slot];
    if (id !== null && state.market.piles[id] === 0) state.market.board[slot] = null;
  }
}

// A small seeded random number generator (mulberry32), so a failing run can be replayed.
function generator(seed: number): () => number {
  let value = seed >>> 0;

  return (): number => {
    value = (value + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(value ^ (value >>> 15), value | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

// Hexes that hold more than one piece.
function sharedHexes(state: State): string[] {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const player of state.players) {
    for (const piece of player.pieces) {
      if (piece.hex === null) continue;
      if (seen.has(piece.hex)) shared.add(piece.hex);
      seen.add(piece.hex);
    }
  }

  return [...shared];
}

// Moves every piece onto its own free cell as close to the finishing spaces as possible.
function startNearElDorado(state: State): void {
  const queue = state.map.finish.slice();
  const seen = new Set(queue);
  const free: string[] = [];
  for (let at = 0; at < queue.length; at++) {
    for (const cell of state.map.adjacent[queue[at]]) {
      const hex = state.map.hexes[cell];
      if (seen.has(cell) || hex.terrain === "mountain" || hex.terrain === "start") continue;
      seen.add(cell);
      queue.push(cell);
      free.push(cell);
    }
  }
  for (const piece of state.players.flatMap((player) => player.pieces))
    piece.hex = free.shift() as string;
}

// Cave tokens anywhere: in caves, in front of players, or played and out of the game.
function tokenTotal(state: State): number {
  let total = state.usedTokens.length;
  for (const pile of Object.values(state.caves)) total += pile.length;
  for (const player of state.players) total += player.tokens.length;

  return total;
}
