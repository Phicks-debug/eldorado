// Labels decisions of `balanced` games by Monte Carlo rollouts (rollout-worker.ts) and saves them for train-judge.ts.
// Each batch becomes one file in --dir, so a stopped run resumes where it ended. At the end it prints, per kind of
// decision, how much the best candidate by rollouts beats the one `balanced` played: the best is chosen with the first
// half of the rollouts and measured with the second, so luck cannot inflate the gain.
//   bun src/sim/rollouts.ts --games 200 --share buy=0.3,move=0.03 --rollouts 16 --width 6 --dir checkpoints/rollouts
// --share names the chance of labelling a decision by the type of `balanced`'s action (end, buy, play, move, ...).
// --policy plays the games and rollouts with another bot instead of `balanced`: `neural` for the shipped bot, or
// `balanced:3000` for `balanced` with a deeper search (Expert Iteration's next step). --wide 0.5 plays half the games
// with random expansion modules, as train-net.ts does; --layouts 0.5 plays half of those on generated maps with
// expansion pieces (default a third). --rollout-policy plays the rollouts with another bot than --policy (a cheaper
// one); --horizon 3 --value <weights> stops each rollout 3 rounds on and scores it with that value network.
// --rollouts 0 records imitation and value data instead: candidates with the reference first and the final reward.
// --minutes 60 stops starting games after an hour. --log <file> appends one line for the run: labels per hour, the
// rollout noise of its labels and the load average (--run names it, --kind describes the rollouts).
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { seededRandom } from "../bot/neural/player.ts";
import { trainingSetup } from "./net-games.ts";
import type { RolloutJob, RolloutReply } from "./rollout-worker.ts";

const CAP = 150;
const PLAYERS = 4;

// A saved batch: the reply's arrays as base64 text.
export interface Chunk {
  games: number;
  kinds: string[];
  arrays: Record<string, string>;
}

// One labelled decision read back from a chunk.
export interface Labelled {
  kind: string;
  inputs: { index: Uint16Array; value: Float32Array }[];
  q: Float32Array;
  qa: Float32Array;
  qb: Float32Array;
  // The acting player's final reward in the game the decision came from; NaN in chunks saved before round 5.
  result: number;
}

const ARRAYS = [
  "offsets",
  "index",
  "value",
  "starts",
  "chosen",
  "q",
  "qa",
  "qb",
  "results",
] as const;

// Reads every labelled decision saved in `dir`, from chunk number `from` up to (not including) `to`.
export function readLabels(dir: string, from = 0, to = Infinity): Labelled[] {
  const out: Labelled[] = [];
  for (const name of chunkNames(dir).slice(from, to)) {
    const chunk: Chunk = JSON.parse(readFileSync(join(dir, name), "utf8"));
    const offsets = new Int32Array(fromBase64(chunk.arrays.offsets));
    const index = new Uint16Array(fromBase64(chunk.arrays.index));
    const value = new Float32Array(fromBase64(chunk.arrays.value));
    const starts = new Int32Array(fromBase64(chunk.arrays.starts));
    const q = new Float32Array(fromBase64(chunk.arrays.q));
    const qa = new Float32Array(fromBase64(chunk.arrays.qa));
    const qb = new Float32Array(fromBase64(chunk.arrays.qb));
    const results = chunk.arrays.results
      ? new Float32Array(fromBase64(chunk.arrays.results))
      : null;
    for (let d = 0; d + 1 < starts.length; d++) {
      const inputs = [];
      for (let c = starts[d]; c < starts[d + 1]; c++)
        inputs.push({
          index: index.subarray(offsets[c], offsets[c + 1]),
          value: value.subarray(offsets[c], offsets[c + 1]),
        });
      out.push({
        kind: chunk.kinds[d],
        inputs: inputs,
        q: q.subarray(starts[d], starts[d + 1]),
        qa: qa.subarray(starts[d], starts[d + 1]),
        qb: qb.subarray(starts[d], starts[d + 1]),
        result: results ? results[d] : Number.NaN,
      });
    }
  }

  return out;
}

if (import.meta.main) await generate();

// --- private helpers ---

export function chunkNames(dir: string): string[] {
  if (!existsSync(dir)) return [];

  return readdirSync(dir)
    .filter((name) => name.startsWith("chunk-"))
    .sort();
}

function fromBase64(text: string): ArrayBuffer {
  return Uint8Array.from(Buffer.from(text, "base64")).buffer;
}

async function generate(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const dir = args.dir ?? "checkpoints/rollouts";
  const games = Number(args.games ?? 200);
  const workerCount = Number(args.workers ?? 5);
  mkdirSync(dir, { recursive: true });
  let next = chunkNames(dir).length;
  const first = next;
  const wide = Number(args.wide ?? 0);
  // --offset numbers the games from there, so a second run in another folder plays other games.
  const offset = Number(args.offset ?? 0);
  const layouts = Number(args.layouts ?? 1 / 3);
  const make = (at: number): RolloutJob => {
    const random = seed(at + offset);
    const setup = trainingSetup(seededRandom(random), wide, layouts);
    return {
      map: setup.map,
      modules: setup.modules,
      players: PLAYERS,
      seed: random,
      shares: parseShares(args.share ?? "end=0.2"),
      policy: args.policy ?? "balanced",
      rolloutPolicy: args["rollout-policy"] ?? args.policy ?? "balanced",
      rollouts: Number(args.rollouts ?? 16),
      width: Number(args.width ?? 6),
      cap: CAP,
      horizon: Number(args.horizon ?? 0),
      value: args.value ?? null,
    };
  };
  console.log(
    `rollouts: ${games} games from chunk ${first}, ${workerCount} workers, ${JSON.stringify(make(first))}`,
  );
  const started = performance.now();
  const stopAt = started + Number(args.minutes ?? Infinity) * 60000;
  const loads = [loadavg()[0]];
  let done = 0;
  await new Promise<void>((resolve) => {
    let busy = 0;
    const workers = Array.from(
      { length: workerCount },
      () => new Worker(new URL("./rollout-worker.ts", import.meta.url).href),
    );
    const dispatch = (worker: Worker): void => {
      if (next >= first + games || performance.now() > stopAt) {
        if (busy === 0) {
          for (const other of workers) other.terminate();
          resolve();
        }
        return;
      }
      busy += 1;
      worker.postMessage({ jobs: [make(next)] });
      next += 1;
    };
    for (const worker of workers) {
      worker.onerror = (event: ErrorEvent): void => {
        console.error(`worker failed: ${event.message}`);
        process.exit(1);
      };
      worker.onmessage = (event: MessageEvent<RolloutReply>): void => {
        busy -= 1;
        save(dir, event.data);
        done += 1;
        if (done % 10 === 0) {
          loads.push(loadavg()[0]);
          console.log(`${done} games, ${Math.round((performance.now() - started) / 1000)}s`);
        }
        dispatch(worker);
      };
      dispatch(worker);
    }
  });
  const seconds = (performance.now() - started) / 1000;
  const fresh = readLabels(dir, first);
  report(readLabels(dir));
  const job = make(first);
  const line = {
    run: args.run ?? dir,
    policy: job.policy,
    rolloutPolicy: job.rolloutPolicy,
    rolloutKind:
      args.kind ??
      (job.rollouts === 0
        ? "none (imitation and value data)"
        : `${job.rollouts} rollouts, ${job.horizon > 0 ? `cut after ${job.horizon} rounds` : "to the end"}`),
    games: done,
    labels: fresh.length,
    seconds: Math.round(seconds),
    labelsPerHour: Math.round((fresh.length * 3600) / Math.max(1, seconds)),
    noise: round5(noiseOf(fresh)),
    load: round5(loads.reduce((sum, x) => sum + x, 0) / loads.length),
    workers: workerCount,
  };
  console.log(JSON.stringify(line));
  if (args.log) appendFileSync(args.log, `${JSON.stringify(line)}\n`);
}

// The rollout noise in the labels' differences to the reference: half the halves' disagreement, squared, which is
// the variance of the full mean's difference when the halves are independent.
export function noiseOf(labels: Labelled[]): number {
  let sum = 0;
  let count = 0;
  for (const label of labels)
    for (let c = 1; c < label.q.length; c++) {
      sum += ((label.qa[c] - label.qa[0] - (label.qb[c] - label.qb[0])) / 2) ** 2;
      count += 1;
    }

  return sum / Math.max(1, count);
}

function round5(x: number): number {
  return Number(x.toFixed(5));
}

function parseArgs(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i++) {
    if (list[i].startsWith("--")) out[list[i].slice(2)] = list[i + 1] ?? "true";
  }

  return out;
}

// Per kind of decision: how many, the unbiased gain of the rollout choice over `balanced`'s, and its 95% interval.
// "buy=0.3,end=0.2" as a share per kind.
function parseShares(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of text.split(",")) {
    const [kind, share] = part.split("=");
    out[kind] = Number(share);
  }

  return out;
}

function report(labels: Labelled[]): void {
  const kinds = new Map<string, number[]>();
  for (const label of labels) {
    if (label.q.length === 0) continue;
    let best = 0;
    for (let c = 1; c < label.qa.length; c++) if (label.qa[c] > label.qa[best]) best = c;
    const gains = kinds.get(label.kind) ?? [];
    gains.push(label.qb[best] - label.qb[0]);
    kinds.set(label.kind, gains);
  }
  console.log(`${labels.length} labelled decisions`);
  for (const [kind, gains] of kinds) {
    const m = gains.reduce((sum, x) => sum + x, 0) / gains.length;
    const variance =
      gains.reduce((sum, x) => sum + (x - m) ** 2, 0) / Math.max(1, gains.length - 1);
    const half = 1.96 * Math.sqrt(variance / gains.length);
    console.log(
      `${kind.padEnd(10)} ${String(gains.length).padStart(6)} decisions, gain ${m.toFixed(4)} +- ${half.toFixed(4)}`,
    );
  }
}

function save(dir: string, reply: RolloutReply): void {
  const arrays: Record<string, string> = {};
  for (const name of ARRAYS) {
    const array = reply[name];
    arrays[name] = Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString("base64");
  }
  const chunk: Chunk = { games: reply.games, kinds: reply.kinds, arrays: arrays };
  const name = `chunk-${String(chunkNames(dir).length).padStart(6, "0")}.json`;
  writeFileSync(join(dir, name), JSON.stringify(chunk));
}

// A game seed from a game number, spread over 32 bits.
function seed(at: number): number {
  let t = (at * 0x9e3779b9 + 0x12345) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);

  return (t ^ (t >>> 13)) >>> 0;
}
