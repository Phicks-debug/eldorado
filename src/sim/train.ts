// Tunes the bot's weights by self-play. Each generation mutates the current best weights, plays the mutants against
// it on several maps and keeps a mutant only when it clearly wins more. Writes the result to src/bot/tuned.json,
// which the bot named "tuned" plays with.
// Example: bun run train --generations 10 --games 280 --maps first-game,hills-of-gold,serpentine
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BALANCED } from "../bot/bot.ts";
import type { BotParams } from "../bot/bot.ts";
import { buildMap } from "../engine/map.ts";
import type { GameMap } from "../engine/map.ts";
import { OFFICIAL_MAPS, officialMap } from "../engine/maps.ts";
import { playBatch } from "./run.ts";

const MUTANTS = 6;
const KEEP_ABOVE = 0.54;
// A kept mutant must also win this share on fresh seeds.
const CONFIRM_ABOVE = 0.52;
const TUNABLE: (keyof BotParams)[] = [
  "buy",
  "block",
  "token",
  "powerExp",
  "econ",
  "draw",
  "trim",
  "native",
  "item",
  "late",
  "minBuy",
  "deck",
];

const args = parseArgs(process.argv.slice(2));
const generations = Number(args.generations ?? 10);
const games = Number(args.games ?? 280);
const maps: GameMap[] = (args.maps ? args.maps.split(",") : OFFICIAL_MAPS.map((map) => map.id)).map(
  (id) => buildMap(officialMap(id)),
);
let seed = Number(args.seed ?? 11);
let best: BotParams = { ...BALANCED };
const random = seeded(seed);

console.log(
  `training: ${generations} generations, ${MUTANTS} mutants each, ${games} games per mutant over ${maps.length} maps`,
);
for (let generation = 1; generation <= generations; generation++) {
  let winner: BotParams | null = null;
  let winnerRate = KEEP_ABOVE;
  for (let mutant = 0; mutant < MUTANTS; mutant++) {
    const candidate = mutate(best, random);
    const rate = duel(candidate, best);
    if (rate > winnerRate) {
      winner = candidate;
      winnerRate = rate;
    }
  }
  if (winner) {
    // Confirm on fresh seeds so one lucky batch does not get kept.
    const confirmed = duel(winner, best);
    if (confirmed > CONFIRM_ABOVE) best = winner;
    console.log(
      `generation ${generation}: mutant won ${(winnerRate * 100).toFixed(1)}%, confirm ${(confirmed * 100).toFixed(1)}% -> ${confirmed > CONFIRM_ABOVE ? "kept" : "dropped"}`,
    );
  } else {
    console.log(`generation ${generation}: no mutant beat ${(KEEP_ABOVE * 100).toFixed(0)}%`);
  }
}

const final = duel(best, BALANCED);
console.log(`tuned vs balanced: ${(final * 100).toFixed(1)}% of wins (50% = no gain)`);
console.log(JSON.stringify(best, null, 1));
writeFileSync(join(import.meta.dir, "..", "bot", "tuned.json"), JSON.stringify(best, null, 1));

// Share of decided games won by `candidate` in 4-player games, two seats each, seating rotated.
function duel(candidate: BotParams, base: BotParams): number {
  let wins = 0;
  let decided = 0;
  const perMap = Math.max(4, Math.floor(games / maps.length / 4) * 4);
  for (const map of maps) {
    seed += 1000;
    const summary = playBatch(map, ["candidate", "base", "candidate2", "base2"], perMap, seed, {
      caves: true,
      params: { candidate: candidate, candidate2: candidate, base: base, base2: base },
    });
    wins += summary.bots.candidate.wins + summary.bots.candidate2.wins;
    decided += summary.games - summary.unfinished;
  }

  return decided > 0 ? wins / decided : 0;
}

function mutate(params: BotParams, next: () => number): BotParams {
  const out = { ...params };
  for (const name of TUNABLE) {
    if (next() < 0.5) out[name] = Math.max(0, params[name] * (1 + (next() - 0.5) * 0.6));
  }

  return out;
}

function parseArgs(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i++) {
    if (list[i].startsWith("--")) out[list[i].slice(2)] = list[i + 1] ?? "true";
  }

  return out;
}

function seeded(start: number): () => number {
  let state = start >>> 0;

  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
