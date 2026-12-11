// Property tests for Heroes & Hexes: random legal play must keep the expansion's bookkeeping intact after every action.
// The properties follow from research/heroes-hexes.md: 15 demon cards that never go to the box (H 2.4), 20 curses that
// move between the pile, the players and the box (H 2.5), 54 cave tokens (H 3.1), 10 heroes (H 2.3), and red curses
// that never stay in front of a player (H 2.5).
import { expect, test } from "bun:test";
import { CURSES } from "../src/engine/cards.ts";
import { applyAction, cloneState, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { cardTotal } from "./helpers.ts";
import {
  HERO_SEEDS,
  afflict,
  curseTotal,
  demonTotal,
  heroGame,
  heroMap,
  heroTotal,
  heroesOf,
  tokenTotal,
} from "./heroes-helpers.ts";

const ACTIONS_PER_RUN = 400;
const PLAYER_COUNTS = [2, 3, 4];
const BLACK = Object.values(CURSES)
  .filter((curse) => !curse.red)
  .map((curse) => curse.id);

type Kind = "plain" | "rich" | "spread" | "late";

interface Run {
  map: number;
  players: number;
  kind: Kind;
  seed: number;
}

// Four runs per generated Heroes map. Plain: a new game. Rich: every player starts with bought cards, demon cards,
// cave tokens, a hero and sometimes a black curse, so random play reaches every card and token. Spread: a rich game
// with the pieces scattered over the map, so they meet demon spaces, tunnels and the tavern early. Late: a rich game
// with every piece next to El Dorado, so random play also reaches the end of the game.
const RUNS: Run[] = HERO_SEEDS.flatMap((map, index) => [
  { map: map, players: PLAYER_COUNTS[index % 3], kind: "plain" as Kind, seed: 11 + index },
  { map: map, players: PLAYER_COUNTS[(index + 1) % 3], kind: "rich" as Kind, seed: 101 + index },
  { map: map, players: PLAYER_COUNTS[(index + 2) % 3], kind: "spread" as Kind, seed: 201 + index },
  { map: map, players: PLAYER_COUNTS[index % 3], kind: "late" as Kind, seed: 301 + index },
]);

test.each(RUNS.map((run) => [run.kind, run.map, run.players, run.seed, run] as const))(
  "%s random play on Heroes map %i, %i players, seed %i keeps every invariant",
  (_kind, _map, _players, _seed, run) => {
    const state = heroGame(heroMap(run.map), {
      players: run.players,
      seed: run.seed,
      keepCaves: true,
    });
    const random = generator(run.seed);
    if (run.kind !== "plain") enrich(state, random);
    if (run.kind === "spread") scatter(state, random);
    if (run.kind === "late") startNearElDorado(state);
    const cards = allCards(state);
    const problems: string[] = check(state, cards).map(
      (text) => `before the first action: ${text}`,
    );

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

      const busy = legal.filter((action) => action.t !== "end");
      const pool = busy.length > 0 && random() < 0.7 ? busy : legal;
      const action = pool[Math.floor(random() * pool.length)];
      applyAction(state, action);
      problems.push(
        ...check(state, cards).map(
          (text) => `step ${step}, after ${JSON.stringify(action)}: ${text}`,
        ),
      );
    }

    if (state.over && legalActions(state).length > 0)
      problems.push("the finished game still offers actions");

    expect(problems).toEqual([]);
  },
);

test("the random runs together reach demon spaces, curses, the tavern and the end of a game", () => {
  let cursesDrawn = 0;
  let hired = 0;
  let finished = 0;
  for (const run of RUNS) {
    const state = heroGame(heroMap(run.map), {
      players: run.players,
      seed: run.seed,
      keepCaves: true,
    });
    const random = generator(run.seed);
    if (run.kind !== "plain") enrich(state, random);
    if (run.kind === "spread") scatter(state, random);
    if (run.kind === "late") startNearElDorado(state);
    const pile = heroesOf(state).curses.length;
    const hiredBefore = state.players.filter((player) => player.hired).length;
    for (let step = 0; step < ACTIONS_PER_RUN && !state.over; step++) {
      const legal = legalActions(state);
      const busy = legal.filter((action) => action.t !== "end");
      const pool = busy.length > 0 && random() < 0.7 ? busy : legal;
      applyAction(state, pool[Math.floor(random() * pool.length)]);
    }
    cursesDrawn += pile - heroesOf(state).curses.length;
    hired += state.players.filter((player) => player.hired).length - hiredBefore;
    if (state.over) finished += 1;
  }

  expect(cursesDrawn).toBeGreaterThan(0);
  expect(hired).toBeGreaterThan(0);
  expect(finished).toBeGreaterThan(0);
});

// Every card in the game: the base count of the helper plus the demon pile, the hero pile and heroes on offer.
function allCards(state: State): number {
  const heroes = heroesOf(state);
  let total = cardTotal(state) + heroes.demons + heroes.heroPile.length;
  for (const pending of state.turn.pending) {
    if (pending.kind === "hero") total += pending.options.length;
  }

  return total;
}

// Returns the invariants the state breaks.
function check(state: State, cards: number): string[] {
  const problems: string[] = [];
  const heroes = heroesOf(state);
  if (demonTotal(state) !== 15)
    problems.push(`the game holds ${demonTotal(state)} demon cards, not 15`);
  if (heroes.demons < 0) problems.push(`the demon pile holds ${heroes.demons} cards`);
  if (state.removed.includes("demon")) problems.push("a demon card lies in the box");
  if (curseTotal(state) !== 20) problems.push(`the game holds ${curseTotal(state)} curses, not 20`);
  if (tokenTotal(state) !== 54)
    problems.push(`the game holds ${tokenTotal(state)} cave tokens, not 54`);
  if (heroTotal(state) !== 10) problems.push(`the game holds ${heroTotal(state)} heroes, not 10`);
  if (allCards(state) !== cards)
    problems.push(`the game holds ${allCards(state)} cards, it started with ${cards}`);
  for (const [id, pile] of Object.entries(state.market.piles)) {
    if (pile < 0 || pile > 3) problems.push(`market pile ${id} holds ${pile} cards`);
  }
  for (const player of state.players) {
    for (const curse of player.curses) {
      if (CURSES[curse].red) problems.push(`the red curse ${curse} stays with ${player.name}`);
    }
    for (const piece of player.pieces) {
      if (piece.hex === null) continue;
      const hex = state.map.hexes[piece.hex];
      if (hex.terrain === "mountain" && (state.caves[piece.hex]?.length ?? 0) > 0)
        problems.push(`${player.name} stands on mountain ${piece.hex} that still has cave tokens`);
      if (hex.finish) problems.push(`${player.name} stands on the finishing space ${piece.hex}`);
    }
  }

  return problems;
}

// Gives every player cards from the market, demon cards, cave tokens from the supply and a hero, and some players a
// black curse. Everything is taken from its own pile, so the totals stay true.
function enrich(state: State, random: () => number): void {
  const heroes = heroesOf(state);
  state.players.forEach((player, index) => {
    for (let i = 0; i < 6; i++) {
      const piles = Object.keys(state.market.piles).filter((id) => state.market.piles[id] > 0);
      const id = piles[Math.floor(random() * piles.length)];
      state.market.piles[id] -= 1;
      player.draw.splice(Math.floor(random() * (player.draw.length + 1)), 0, id);
    }
    for (let i = 0; i < 2; i++) {
      heroes.demons -= 1;
      player.draw.splice(Math.floor(random() * (player.draw.length + 1)), 0, "demon");
    }
    for (let i = 0; i < 4; i++) {
      const token = heroes.supply.pop();
      if (token) player.tokens.push(token);
    }
    if (index % 2 === 0) {
      const hero = heroes.heroPile.pop();
      if (hero) {
        player.draw.splice(Math.floor(random() * (player.draw.length + 1)), 0, hero);
        player.hired = true;
      }
    } else {
      const curses = BLACK.filter((id) => heroes.curses.includes(id));
      afflict(state, index, curses[Math.floor(random() * curses.length)]);
    }
  });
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

// Puts every piece on its own random space that is not a mountain, a start or a finishing space.
function scatter(state: State, random: () => number): void {
  const free = Object.keys(state.map.hexes).filter((cell) => {
    const hex = state.map.hexes[cell];

    return hex.terrain !== "mountain" && hex.terrain !== "start" && !hex.finish;
  });
  for (const piece of state.players.flatMap((player) => player.pieces))
    piece.hex = free.splice(Math.floor(random() * free.length), 1)[0];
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
