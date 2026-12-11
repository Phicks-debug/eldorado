// Tests the neural bot against a scripted bot (research/ai-training.md 3.1 and 3.7): every distinct seating of the
// same seeds, greedy play, round cap 150, and the share of decided games won by a network seat with its 95% interval.
// Unfinished games count as losses for the network.
// Gate A1: bun src/sim/eval-net.ts --weights src/bot/neural/weights.json --maps serpentine,swamplands --seeds 400
// Selection: bun src/sim/eval-net.ts --weights checkpoints/net/net-50000.json --maps selection --seeds 20
// With the turn search as fallback: add --search 200 (positions judged per decision).
// Other modules: --modules caves+dragons (or base for none); --maps final-layouts for held-out generated maps with
// expansion pieces (selection-layouts to choose with). Results are grouped by map and by the modules actually played.
// --log <file> appends one JSON line per module set (and the total when there are several) for charts; --candidate
// names the bot in it (default the weights path) and --set the map set (default the --maps text).
import { appendFileSync, readFileSync } from "node:fs";
import { STRATEGIES } from "../bot/bot.ts";
import { loadNet } from "../bot/neural/net.ts";
import type { NetFile } from "../bot/neural/net.ts";
import {
  GENERATED_FINAL,
  GENERATED_FINAL_2,
  GENERATED_FINAL_3,
  GENERATED_SELECTION,
  GENERATED_SELECTION_40,
  LAYOUTS,
  guideFrom,
  parseModules,
} from "./net-games.ts";
import type { FromWorker, GameOutcome, Job, SeatSpec, ToWorker } from "./net-worker.ts";

const CAP = 150;
const JOB_GAMES = 6;
// Held-out generated maps with expansion pieces: this many seeds of GENERATED_FINAL for each layout.
const LAYOUT_SEEDS = 4;

interface Score {
  games: number;
  decided: number;
  wins: number;
  unfinished: number;
}

const args = parseArgs(process.argv.slice(2));
const opponent = args.opponent ?? "balanced";
if (!Object.hasOwn(STRATEGIES, opponent) || opponent === "neural")
  throw new Error(`unknown scripted opponent ${opponent}`);
const players = Number(args.players ?? 4);
const mine = Number(args.mine ?? Math.floor(players / 2));
const seeds = Number(args.seeds ?? 20);
// --seed-offset skips that many seeds, for a fresh set on the same maps.
const seedOffset = Number(args["seed-offset"] ?? 0);
const maps = mapList(args.maps ?? "selection");
const modules = parseModules(args.modules ?? "caves");
const raw = JSON.parse(readFileSync(args.weights ?? "src/bot/neural/weights.json", "utf8"));
const file: NetFile = raw.net ?? raw;
const model = loadNet(file);
const shaping = Number(args.shaping ?? file.meta.shaping ?? 0);
// The guide from the flags, or else the one stored with the weights, as the shipped bot plays.
const guide = args.guide
  ? guideFrom(args.guide, args.bonus, args.kinds)
  : file.meta.guide
    ? guideFrom(
        String(file.meta.guide),
        String(file.meta.bonus),
        file.meta.kinds ? String(file.meta.kinds) : undefined,
      )
    : null;
// Shuffles of the hidden cards each action is scored under: the flag, or else the weights' own setting.
const samples = Number(args.samples ?? file.meta.samples ?? 1);
const seatings = arrangements(mine, players - mine);

const jobs: Job[] = [];
for (const map of maps) {
  for (let seed = 0; seed < seeds; seed++) {
    for (const seating of seatings) {
      const seats: SeatSpec[] = seating.map((net) =>
        net
          ? { kind: "net", pool: null, teacher: null }
          : { kind: "script", name: opponent, noise: 0 },
      );
      jobs.push({
        map: map,
        modules: modules,
        seats: seats,
        seed: 900001 + (seed + seedOffset) * 7919,
        cap: CAP,
        record: seats.map(() => false),
        share: 0,
        temperature: 0,
      });
    }
  }
}
console.log(
  `${jobs.length} games: ${mine} network vs ${players - mine} ${opponent}, ${seatings.length} seatings x ${seeds} seeds x ${maps.length} maps, modules ${args.modules ?? "caves"}, weights ${args.weights ?? "shipped"}, guide ${guide ? `${guide.name} ${guide.bonus} ${guide.kinds?.join(",") ?? "all"}` : "none"}, samples ${samples}, rollouts ${args.rollouts ?? file.meta.rollouts ?? 0}`,
);

const started = performance.now();
const outcomes = await runJobs(jobs, Number(args.workers ?? 6));
const byMap = new Map<string, Score>();
const bySetup = new Map<string, Score>();
const total: Score = { games: 0, decided: 0, wins: 0, unfinished: 0 };
let rounds = 0;
for (const game of outcomes) {
  const name = `${game.job.map} ${game.setup}`;
  const score = byMap.get(name) ?? { games: 0, decided: 0, wins: 0, unfinished: 0 };
  byMap.set(name, score);
  const setup = bySetup.get(game.setup) ?? { games: 0, decided: 0, wins: 0, unfinished: 0 };
  bySetup.set(game.setup, setup);
  for (const entry of [score, setup, total]) {
    entry.games += 1;
    if (!game.over) entry.unfinished += 1;
    if (game.winner === null) continue;
    entry.decided += 1;
    if (game.job.seats[game.winner].kind === "net") entry.wins += 1;
  }
  rounds += game.rounds;
}
for (const [map, score] of byMap) console.log(line(map, score));
for (const [setup, score] of bySetup) console.log(line(`modules ${setup}`, score));
console.log(line("total", total));
if (args.log) {
  const rows = [...bySetup];
  if (rows.length > 1) rows.push(["total", total]);
  for (const [setup, score] of rows)
    appendFileSync(args.log, `${JSON.stringify(record(setup, score))}\n`);
}
console.log(
  `chance level ${((100 * mine) / players).toFixed(1)}%, average rounds ${(rounds / outcomes.length).toFixed(1)}, ${((performance.now() - started) / 1000).toFixed(0)}s`,
);

// --- private helpers ---

// Every distinct seating of `nets` network seats and `others` scripted seats, as true for a network seat.
function arrangements(nets: number, others: number): boolean[][] {
  if (nets === 0) return [Array(others).fill(false)];
  if (others === 0) return [Array(nets).fill(true)];

  return [
    ...arrangements(nets - 1, others).map((rest) => [true, ...rest]),
    ...arrangements(nets, others - 1).map((rest) => [false, ...rest]),
  ];
}

// The share of decided games won by a network seat, with unfinished games counted as losses, and its 95% interval.
function line(name: string, score: Score): string {
  const n = score.decided + score.unfinished;
  const p = score.wins / Math.max(1, n);
  const half = 1.96 * Math.sqrt((p * (1 - p)) / Math.max(1, n));

  return `${name.padEnd(30)} ${score.games} games, ${score.unfinished} unfinished, network won ${score.wins}/${n} = ${(100 * p).toFixed(1)}% +- ${(100 * half).toFixed(1)}`;
}

function mapList(text: string): string[] {
  const range = (first: number, count: number): string[] =>
    Array.from({ length: count }, (_, at) => `gen:${first + at}`);
  if (text === "selection") return range(GENERATED_SELECTION.first, GENERATED_SELECTION.count);
  if (text === "generated-final") return range(GENERATED_FINAL.first, GENERATED_FINAL.count);
  if (text === "selection40")
    return range(GENERATED_SELECTION_40.first, GENERATED_SELECTION_40.count);
  if (text === "final2") return range(GENERATED_FINAL_2.first, GENERATED_FINAL_2.count);
  if (text === "final3") return range(GENERATED_FINAL_3.first, GENERATED_FINAL_3.count);
  if (text === "selection-layouts")
    return LAYOUTS.flatMap((layout) =>
      range(GENERATED_SELECTION_40.first, LAYOUT_SEEDS).map((map) => `${map}:${layout}`),
    );
  if (text === "final-layouts")
    return LAYOUTS.flatMap((layout) =>
      range(GENERATED_FINAL.first, LAYOUT_SEEDS).map((map) => `${map}:${layout}`),
    );

  return text.split(",");
}

function parseArgs(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i++) {
    if (list[i].startsWith("--")) out[list[i].slice(2)] = list[i + 1] ?? "true";
  }

  return out;
}

// One evaluation row for the --log file, with the same share and interval as `line`.
function record(modulesPlayed: string, score: Score): Record<string, string | number> {
  const n = score.decided + score.unfinished;
  const p = score.wins / Math.max(1, n);

  return {
    candidate: args.candidate ?? args.weights ?? "shipped",
    set: args.set ?? args.maps ?? "selection",
    modules: modulesPlayed,
    players: players,
    games: score.games,
    won: score.wins,
    decided: score.decided,
    share: Number(p.toFixed(4)),
    plusMinus: Number((1.96 * Math.sqrt((p * (1 - p)) / Math.max(1, n))).toFixed(4)),
    unfinished: score.unfinished,
    guide: guide ? `${guide.name} ${guide.bonus} ${guide.kinds?.join(",") ?? "all"}` : "none",
    seeds: seeds,
    seedOffset: seedOffset,
  };
}

// Plays the jobs on `count` workers and returns every game.
function runJobs(all: Job[], count: number): Promise<GameOutcome[]> {
  const outcomes: GameOutcome[] = [];
  let next = 0;

  return new Promise((resolve) => {
    let busy = 0;
    const workers = Array.from(
      { length: count },
      () => new Worker(new URL("./net-worker.ts", import.meta.url).href),
    );
    const nets: ToWorker = {
      type: "nets",
      current: { sizes: model.sizes, weights: model.weights, biases: model.biases },
      pool: [],
      shaping: shaping,
      search: Number(args.search ?? 0),
      guide: guide,
      samples: samples,
      rollouts: Number(args.rollouts ?? file.meta.rollouts ?? 0),
    };
    const dispatch = (worker: Worker): void => {
      if (next >= all.length) {
        if (busy === 0) {
          for (const other of workers) other.terminate();
          resolve(outcomes);
        }
        return;
      }
      const message: ToWorker = { type: "games", jobs: all.slice(next, next + JOB_GAMES) };
      next += JOB_GAMES;
      busy += 1;
      worker.postMessage(message);
    };
    for (const worker of workers) {
      worker.onerror = (event: ErrorEvent): void => {
        console.error(`worker failed: ${event.message}`);
        process.exit(1);
      };
      worker.onmessage = (event: MessageEvent<FromWorker>): void => {
        busy -= 1;
        outcomes.push(...event.data.games);
        dispatch(worker);
      };
      worker.postMessage(nets);
      dispatch(worker);
    }
  });
}
