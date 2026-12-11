// Trains the neural bot. The network scores the position after each candidate action; the bot plays the softmax of
// those scores (training) or the best one (play). Bun workers play the games, the main thread learns.
// Stage 1, imitate: copy the scripted bot `balanced` (cross-entropy on its choices).
//   bun run train:net --stage imitate --games 20000
// Stage 2, reinforce: policy gradient with the game result as reward, against balanced, other scripted bots and
// older copies of itself (research/ai-training.md 3.4 to 3.6).
//   bun run train:net --stage reinforce --games 50000 --resume
// Stage 3, dagger: the network plays (greedy) and `balanced` labels the positions it reaches; a quarter of the games
// stay scripted so the buffer keeps the scripted bot's own positions (Ross et al. 2011).
//   bun run train:net --stage dagger --games 30000 --resume
// Any stage: --wide 0.5 plays half the games with random expansion modules and maps (research/ai-training.md 5.7).
// Ship a checkpoint: bun run train:net --export checkpoints/net/net-70000.json
// Ship a judge (research/ai-training.md 5.9): add --guide balanced --bonus 0.05 --kinds end, and --samples 8 to
// average each score over 8 shuffles of the hidden cards.
// Checkpoints go to --dir (default checkpoints/net), so a run can stop and resume.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FEATURES, FEATURE_VERSION } from "../bot/neural/encode.ts";
import {
  adamStep,
  backprop,
  createAdam,
  createNet,
  loadNet,
  predict,
  saveNet,
  zeroParams,
} from "../bot/neural/net.ts";
import type { Adam, Net, NetFile, Params } from "../bot/neural/net.ts";
import { seededRandom } from "../bot/neural/player.ts";
import { guideFrom, trainingSetup } from "./net-games.ts";
import type { FromWorker, Job, NetMessage, SeatSpec, ToWorker } from "./net-worker.ts";

const HIDDEN = [128, 64];
// Decisions per learning step.
const BATCH = { imitate: 128, reinforce: 512, dagger: 128 };
const BUFFER = 40000;
// Recorded decisions in the buffer before imitation starts learning.
const MIN_BUFFER = 5000;
// Share of each recorded seat's decisions kept, per stage.
const SHARE = { imitate: 0.3, reinforce: 1, dagger: 0.3 };
// The baseline of the policy gradient: this many times the progress lead before the decision, the slope of the final
// reward over the lead measured on 120 scripted games (2.3, rounded down).
const BASELINE = 2;
// Default weight of the entropy bonus (--entropy). 0.03 flattened the imitation policy within 3,000 games: its push
// towards uniform play is steady while the win signal is noisy (research/ai-training.md, results).
const ENTROPY = 0;
// Default softmax temperature of the reinforce stage (--temperature). At 1 the imitation network won 0.26 times its
// expected share against balanced while sampling, against 0.62 when greedy, so the games teach a weaker player.
const TEMPERATURE = 1;
const JOB_GAMES = 2;
// Games between sending the current weights to the workers, per stage.
const SEND_EVERY = { imitate: 500, reinforce: 60, dagger: 200 };
const POOL_EVERY = 5000;
const POOL_SIZE = 20;
const CHECKPOINT_EVERY = 5000;
const LOG_EVERY = 1000;
// Round after which a training game counts as stalled, by player count (research/ai-training.md 3.5).
const CAP_TWO = 100;
const CAP_MORE = 60;
const IMITATE_NOISE = 0.1;
// Share of dagger games played by scripted seats only, as in the imitate stage.
const DAGGER_SCRIPTED = 0.25;
const TEACHER = "balanced";
// Opponents in the reinforce stage and their shares. "pool" is a random older copy of the network.
const OPPONENTS: [string, number][] = [
  ["balanced", 12],
  ["pool", 5],
  ["builder", 1],
  ["thin", 1],
  ["rush", 1],
];

type Stage = "imitate" | "reinforce" | "dagger";

interface Group {
  inputs: { index: Uint16Array; value: Float32Array }[];
  chosen: number;
  proposed: number;
  result: number;
  potential: number;
}

interface Checkpoint {
  net: NetFile;
  adamM: NetFile;
  adamV: NetFile;
  adamT: number;
  games: number;
  pool: string[];
}

// Running counts between two log lines. `versus` holds, per opponent kind, decided games, wins of the current
// network's seats and the wins expected at chance level.
interface Tally {
  games: number;
  stalled: number;
  rounds: number;
  loss: number;
  hits: number;
  groups: number;
  steps: number;
  versus: Record<string, { decided: number; wins: number; expected: number }>;
}

const args = parseArgs(process.argv.slice(2));
const dir = args.dir ?? "checkpoints/net";
const entropyWeight = Number(args.entropy ?? ENTROPY);
const temperature = Number(args.temperature ?? TEMPERATURE);
// Share of training games with random modules and expansion maps (0 trains on the base game with caves only).
const wide = Number(args.wide ?? 0);

if (args.export) exportWeights(args.export);
else await train();

// --- private helpers ---

async function train(): Promise<void> {
  const stage = args.stage ?? "imitate";
  if (stage !== "imitate" && stage !== "reinforce" && stage !== "dagger")
    throw new Error(`unknown stage ${stage}`);
  const target = Number(args.games ?? 20000);
  const workerCount = Number(args.workers ?? 6);
  const replay = Number(args.replay ?? 3);
  const rate = Number(args.lr ?? (stage === "reinforce" ? 0.00002 : 0.001));
  const random = seededRandom(Number(args.seed ?? Date.now() % 2 ** 32));
  mkdirSync(dir, { recursive: true });

  const latest = join(dir, "latest.json");
  const saved: Checkpoint | null =
    args.resume && existsSync(latest) ? JSON.parse(readFileSync(latest, "utf8")) : null;
  const net = saved ? loadNet(saved.net) : createNet([FEATURES, ...HIDDEN, 1], 1);
  const adam = saved && stage !== "reinforce" ? restoreAdam(saved) : createAdam(net);
  const pool: Net[] = (saved?.pool ?? []).map((name) =>
    loadNet(JSON.parse(readFileSync(join(dir, name), "utf8"))),
  );
  const poolNames = saved?.pool.slice() ?? [];
  const startGames = saved?.games ?? 0;
  let games = startGames;
  let dispatched = startGames;
  const end = startGames + target;
  console.log(
    `${stage}: ${target} games from game ${startGames}, ${workerCount} workers, rate ${rate}, entropy ${entropyWeight}, temperature ${temperature}, wide ${wide}, guide ${args.guide ?? "none"} ${args.bonus ?? ""}`,
  );

  const buffer: Group[] = [];
  let head = 0;
  let received = 0;
  let used = 0;
  let tally = newTally();
  const last = { send: games, pool: games, checkpoint: games, log: games };
  const started = performance.now();
  let busy = 0;

  const workers = Array.from(
    { length: workerCount },
    () => new Worker(new URL("./net-worker.ts", import.meta.url).href),
  );
  const sendNets = (): void => {
    const message: ToWorker = {
      type: "nets",
      current: toMessage(net),
      pool: pool.map(toMessage),
      shaping: 0,
      search: 0,
      guide: guideFrom(args.guide, args.bonus, args.kinds),
      samples: 1,
      rollouts: 0,
    };
    for (const worker of workers) worker.postMessage(message);
  };
  const dispatch = (worker: Worker): void => {
    if (dispatched >= end) return;
    const jobs: Job[] = [];
    for (let i = 0; i < JOB_GAMES && dispatched < end; i++) {
      jobs.push(
        stage === "imitate"
          ? imitateJob(random, dispatched)
          : stage === "dagger"
            ? daggerJob(random, dispatched)
            : reinforceJob(random, dispatched, pool.length),
      );
      dispatched += 1;
    }
    busy += 1;
    const message: ToWorker = { type: "games", jobs: jobs };
    worker.postMessage(message);
  };
  for (const worker of workers) {
    worker.onerror = (event: ErrorEvent): void => {
      console.error(`worker failed: ${event.message}`);
      process.exit(1);
    };
    worker.onmessage = (event: MessageEvent<FromWorker>): void => {
      busy -= 1;
      for (const group of unpack(event.data)) {
        received += 1;
        if (stage === "reinforce") buffer.push(group);
        else if (buffer.length < BUFFER) buffer.push(group);
        else buffer[head] = group;
        head = (head + 1) % BUFFER;
      }
      for (const game of event.data.games)
        count(tally, game.job, game.over, game.winner, game.rounds);
      games += event.data.games.length;
      dispatch(worker);
    };
  }
  sendNets();
  for (const worker of workers) dispatch(worker);

  // Imitate and dagger learn from a replay buffer, each decision about `replay` times. Reinforce learns from each fresh
  // decision once, in the order the games arrive, since the policy gradient needs games of the current policy.
  const grads = zeroParams(net);
  const size = BATCH[stage];
  while (busy > 0 || (stage === "reinforce" && buffer.length >= size)) {
    const ready =
      stage === "reinforce"
        ? buffer.length >= size
        : buffer.length >= MIN_BUFFER && used < replay * received;
    if (ready) {
      for (const g of [...grads.weights, ...grads.biases]) g.fill(0);
      const batch =
        stage === "reinforce"
          ? buffer.splice(0, size)
          : Array.from({ length: size }, () => buffer[Math.floor(random() * buffer.length)]);
      const centre = batch.reduce((sum, group) => sum + rawAdvantage(group), 0) / batch.length;
      for (const group of batch) {
        const { loss, hit } = learn(
          net,
          group,
          stage,
          guideFrom(args.guide, args.bonus, args.kinds)?.bonus ?? 0,
          centre,
          grads,
        );
        tally.loss += loss;
        tally.hits += hit ? 1 : 0;
        tally.groups += 1;
      }
      adamStep(net, grads, adam, rate, size);
      used += size;
      tally.steps += 1;
    }
    await new Promise((resolve) => setImmediate(resolve));
    if (games - last.send >= SEND_EVERY[stage]) {
      last.send = games;
      sendNets();
    }
    if (stage === "reinforce" && games - last.pool >= POOL_EVERY) {
      last.pool = games;
      const name = `pool-${games}.json`;
      writeFileSync(
        join(dir, name),
        JSON.stringify(saveNet(net, FEATURE_VERSION, { games: games })),
      );
      pool.push(loadNet(saveNet(net, FEATURE_VERSION, {})));
      poolNames.push(name);
      if (pool.length > POOL_SIZE) {
        pool.shift();
        poolNames.shift();
      }
      // At once, so no worker gets a game against the new pool network before the network itself.
      last.send = games;
      sendNets();
    }
    if (games - last.checkpoint >= CHECKPOINT_EVERY) {
      last.checkpoint = games;
      checkpoint(net, adam, games, poolNames);
    }
    if (games - last.log >= LOG_EVERY) {
      last.log = games;
      const seconds = (performance.now() - started) / 1000;
      console.log(logLine(tally, games, seconds, (games - startGames) / seconds));
      tally = newTally();
    }
  }
  for (const worker of workers) worker.terminate();
  checkpoint(net, adam, games, poolNames);
  console.log(`done: ${games} games`);
}

function checkpoint(net: Net, adam: Adam, games: number, pool: string[]): void {
  const file = saveNet(net, FEATURE_VERSION, { shaping: 0, games: games });
  const data: Checkpoint = {
    net: file,
    adamM: saveNet({ ...net, weights: adam.m.weights, biases: adam.m.biases }, FEATURE_VERSION, {}),
    adamV: saveNet({ ...net, weights: adam.v.weights, biases: adam.v.biases }, FEATURE_VERSION, {}),
    adamT: adam.t,
    games: games,
    pool: pool,
  };
  writeFileSync(join(dir, "latest.json"), JSON.stringify(data));
  writeFileSync(join(dir, `net-${games}.json`), JSON.stringify(file));
}

function count(tally: Tally, job: Job, over: boolean, winner: number | null, rounds: number): void {
  tally.games += 1;
  if (!over) {
    tally.stalled += 1;
    return;
  }
  tally.rounds += rounds;
  const learner = (seat: SeatSpec): boolean => seat.kind === "net" && seat.pool === null;
  const mine = job.seats.filter(learner).length;
  if (mine === 0 || mine === job.seats.length || winner === null) return;
  const other = job.seats.find((seat) => !learner(seat)) as SeatSpec;
  const kind = other.kind === "script" ? other.name : "pool";
  const entry = (tally.versus[kind] ??= { decided: 0, wins: 0, expected: 0 });
  entry.decided += 1;
  entry.expected += mine / job.seats.length;
  if (learner(job.seats[winner])) entry.wins += 1;
}

// One dagger game: one to n-1 seats are the current network playing its best action while `balanced` labels its
// positions, the others are balanced. Some games are fully scripted instead (DAGGER_SCRIPTED).
function daggerJob(random: () => number, index: number): Job {
  if (random() < DAGGER_SCRIPTED) return imitateJob(random, index);
  const players = playerCount(random);
  const mine = 1 + Math.floor(random() * (players - 1));
  const seats: SeatSpec[] = [];
  for (let at = 0; at < players; at++)
    seats.push(
      at < mine
        ? { kind: "net", pool: null, teacher: TEACHER }
        : { kind: "script", name: TEACHER, noise: 0 },
    );
  shuffle(seats, random);

  return {
    ...trainingSetup(random, wide),
    seats: seats,
    seed: index * 7919 + 13,
    cap: players === 2 ? CAP_TWO : CAP_MORE,
    record: seats.map((seat) => seat.kind === "net"),
    share: SHARE.dagger,
    temperature: 0,
  };
}

// Writes the shipped weights. With --guide (and --bonus, --kinds) the bot plays as that guide and the network only
// overrules it, as in eval-net.ts.
function exportWeights(path: string): void {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const file: NetFile = raw.net ?? raw;
  const out = join(import.meta.dir, "..", "bot", "neural", "weights.json");
  const guide = guideFrom(args.guide, args.bonus, args.kinds);
  const samples = Number(args.samples ?? 1);
  const meta = guide
    ? {
        ...file.meta,
        from: path,
        guide: guide.name,
        bonus: guide.bonus,
        kinds: args.kinds ?? "",
        samples: samples,
      }
    : { ...file.meta, from: path, samples: samples };
  writeFileSync(out, JSON.stringify({ ...file, meta: meta }, null, 2));
  console.log(`wrote ${out} from ${path}`);
}

function imitateJob(random: () => number, index: number): Job {
  const players = playerCount(random);
  const seats: SeatSpec[] = Array.from({ length: players }, () => ({
    kind: "script",
    name: "balanced",
    noise: IMITATE_NOISE,
  }));

  return {
    ...trainingSetup(random, wide),
    seats: seats,
    seed: index * 7919 + 13,
    cap: players === 2 ? CAP_TWO : CAP_MORE,
    record: seats.map(() => true),
    share: SHARE.imitate,
    temperature: 0,
  };
}

// Adds one decision's gradient to `grads`. Imitate and dagger: cross-entropy towards the scripted bot's choice.
// Reinforce: policy gradient, the advantage times the gradient of the log chance of the action played at the
// sampling temperature, plus the entropy bonus. The advantage is the result minus the baseline, minus `centre`, its
// average over the batch. Without that centring a bot that loses most games sees mostly negative advantages, which
// push every played action down and flatten the policy until it plays at random (seen twice in training). The guide's
// bonus is added to its proposal, as in play. Returns the loss and whether the best-scored candidate was played.
function learn(
  net: Net,
  group: Group,
  stage: Stage,
  bonus: number,
  centre: number,
  grads: Params,
): { loss: number; hit: boolean } {
  const scores = group.inputs.map(
    (input, i) => predict(net, input) + (i === group.proposed ? bonus : 0),
  );
  const top = Math.max(...scores);
  const scale = stage === "reinforce" ? temperature : 1;
  const exps = scores.map((score) => Math.exp((score - top) / scale));
  const total = exps.reduce((sum, e) => sum + e, 0);
  const p = exps.map((e) => e / total);
  const entropy = -p.reduce((sum, pi) => sum + (pi > 0 ? pi * Math.log(pi) : 0), 0);
  const hit = scores.indexOf(top) === group.chosen;
  if (stage !== "reinforce") {
    group.inputs.forEach((input, i) =>
      backprop(net, input, p[i] - (i === group.chosen ? 1 : 0), grads),
    );

    return { loss: -Math.log(Math.max(1e-12, p[group.chosen])), hit: hit };
  }
  const advantage = rawAdvantage(group) - centre;
  group.inputs.forEach((input, i) => {
    const policy = -advantage * ((i === group.chosen ? 1 : 0) - p[i]);
    const spread = p[i] > 0 ? entropyWeight * p[i] * (Math.log(p[i]) + entropy) : 0;
    backprop(net, input, (policy + spread) / scale, grads);
  });

  return { loss: advantage * advantage, hit: hit };
}

function logLine(tally: Tally, games: number, seconds: number, speed: number): string {
  const versus = Object.entries(tally.versus)
    .map(
      ([kind, v]) =>
        `${kind} ${v.decided > 0 ? (v.wins / v.expected).toFixed(2) : "-"}x/${v.decided}`,
    )
    .join(" ");

  return [
    `games ${games}`,
    `${Math.round(seconds)}s`,
    `${speed.toFixed(1)} games/s`,
    `loss ${(tally.loss / Math.max(1, tally.groups)).toFixed(4)}`,
    `agree ${((100 * tally.hits) / Math.max(1, tally.groups)).toFixed(1)}%`,
    `steps ${tally.steps}`,
    `stalled ${tally.stalled}/${tally.games}`,
    `rounds ${(tally.rounds / Math.max(1, tally.games - tally.stalled)).toFixed(1)}`,
    `wins/expected: ${versus}`,
  ].join(" | ");
}

function newTally(): Tally {
  return { games: 0, stalled: 0, rounds: 0, loss: 0, hits: 0, groups: 0, steps: 0, versus: {} };
}

function parseArgs(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i++) {
    if (!list[i].startsWith("--")) continue;
    const next = list[i + 1];
    out[list[i].slice(2)] = next === undefined || next.startsWith("--") ? "true" : next;
  }

  return out;
}

function pick(random: () => number, weighted: [string, number][]): string {
  const total = weighted.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [name, weight] of weighted) {
    roll -= weight;
    if (roll < 0) return name;
  }

  return weighted[weighted.length - 1][0];
}

function playerCount(random: () => number): number {
  const roll = random();

  return roll < 0.25 ? 2 : roll < 0.6 ? 3 : 4;
}

// One reinforce game: one to n-1 seats are the learning network, the others all one kind of opponent.
function reinforceJob(random: () => number, index: number, pooled: number): Job {
  const players = playerCount(random);
  const mine = 1 + Math.floor(random() * (players - 1));
  let kind = pick(random, OPPONENTS);
  if (kind === "pool" && pooled === 0) kind = "balanced";
  const seats: SeatSpec[] = [];
  for (let at = 0; at < players; at++) {
    if (at < mine) seats.push({ kind: "net", pool: null, teacher: null });
    else if (kind === "pool")
      seats.push({ kind: "net", pool: Math.floor(random() * pooled), teacher: null });
    else seats.push({ kind: "script", name: kind, noise: 0 });
  }
  shuffle(seats, random);

  return {
    ...trainingSetup(random, wide),
    seats: seats,
    seed: index * 7919 + 13,
    cap: players === 2 ? CAP_TWO : CAP_MORE,
    record: seats.map((seat) => seat.kind === "net" && seat.pool === null),
    share: SHARE.reinforce,
    temperature: temperature,
  };
}

// The final result minus the progress baseline, before centring.
function rawAdvantage(group: Group): number {
  return group.result - BASELINE * group.potential;
}

function restoreAdam(saved: Checkpoint): Adam {
  const m = loadNet(saved.adamM);
  const v = loadNet(saved.adamV);

  return {
    m: { weights: m.weights, biases: m.biases },
    v: { weights: v.weights, biases: v.biases },
    t: saved.adamT,
  };
}

function shuffle<T>(list: T[], random: () => number): void {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
}

function toMessage(net: Net): NetMessage {
  return {
    sizes: net.sizes,
    weights: net.weights.map((w) => w.slice()),
    biases: net.biases.map((b) => b.slice()),
  };
}

function unpack(reply: FromWorker): Group[] {
  const out: Group[] = [];
  for (let d = 0; d + 1 < reply.starts.length; d++) {
    const inputs = [];
    for (let c = reply.starts[d]; c < reply.starts[d + 1]; c++) {
      inputs.push({
        index: reply.index.subarray(reply.offsets[c], reply.offsets[c + 1]),
        value: reply.value.subarray(reply.offsets[c], reply.offsets[c + 1]),
      });
    }
    out.push({
      inputs: inputs,
      chosen: reply.chosen[d],
      proposed: reply.proposed[d],
      result: reply.results[d],
      potential: reply.potentials[d],
    });
  }

  return out;
}
