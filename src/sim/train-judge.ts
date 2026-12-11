// Trains the network as a judge of `balanced`'s decisions from rollout labels (rollouts.ts). For each labelled
// decision the network learns, for each other candidate, how much its rollout reward beats that of `balanced`'s choice
// (the first candidate), as the difference of their two scores. Decisions
// are taken in runs of ten (consecutive decisions of one game) and every eighth run is held out. On those it reports, per margin, how much reward overruling `balanced`
// would gain per decision when the network rates another candidate higher by more than that margin.
//   bun src/sim/train-judge.ts --labels checkpoints/rollouts --init src/bot/neural/weights.json --out checkpoints/judge
// --labels a,b reads several label folders, one after the other. Without --init it starts from random weights with
// hidden layers --hidden (default 128,64).
// Test any network as a judge without training: --init <file> --epochs 0. --init a.json,b.json starts from the
// average of networks of the same shape (checkpoint averaging).
// --progress <file> appends one JSON line per epoch for charts, named by --run (default the --out folder) and
// --iteration. Labels are grouped by the modules their positions show (Mysteries is not visible in the features).
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { CONFIG_SLOTS, FEATURES, FEATURE_VERSION } from "../bot/neural/encode.ts";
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
import type { Net, NetFile } from "../bot/neural/net.ts";
import { seededRandom } from "../bot/neural/player.ts";
import { readLabels } from "./rollouts.ts";
import type { Labelled } from "./rollouts.ts";

const BATCH = 32;
const HELD_OUT_EVERY = 8;
const MARGINS = [0, 0.02, 0.05, 0.1, 0.2];
const CONFIG_NAMES = ["caves", "heroes", "muisca", "dragons", "treasures"];

// How a network does on held-out labels: squared error of the score differences, reward gained per decision and
// share of decisions overruled at each margin, and the gain of a perfect judge.
interface HeldOut {
  decisions: number;
  error: number;
  gains: number[];
  overrules: number[];
  bestPossible: number;
}

const args = parseArgs(process.argv.slice(2));
const kinds = args.kinds ? args.kinds.split(",") : null;
const all = (args.labels ?? "checkpoints/rollouts")
  .split(",")
  .flatMap((dir) => readLabels(dir))
  .filter((label) => !kinds || kinds.includes(label.kind));
const epochs = Number(args.epochs ?? 20);
const train = all.filter((_, at) => Math.floor(at / 10) % HELD_OUT_EVERY !== 0);
const test = all.filter((_, at) => Math.floor(at / 10) % HELD_OUT_EVERY === 0);
const net = args.init
  ? averaged(
      args.init.split(",").map((path) => loadNet(rawNet(JSON.parse(readFileSync(path, "utf8"))))),
    )
  : createNet([FEATURES, ...(args.hidden ?? "128,64").split(",").map(Number), 1], 7);
// --scale shrinks the last layer of the starting network, so its scores start near the size of reward differences.
const scale = Number(args.scale ?? 1);
net.weights[net.weights.length - 1].forEach((w, at, list) => (list[at] = w * scale));
net.biases[net.biases.length - 1].forEach((b, at, list) => (list[at] = b * scale));
const adam = createAdam(net);
const grads = zeroParams(net);
const rate = Number(args.lr ?? 0.0003);
const random = seededRandom(Number(args.seed ?? 5));
const out = args.out ?? "checkpoints/judge";
mkdirSync(out, { recursive: true });
console.log(
  `judge: ${train.length} training and ${test.length} held-out decisions, kinds ${kinds?.join(",") ?? "all"}, rate ${rate}`,
);
const modules = countBy(train.map(modulesOf));
logEpoch(0, null);
for (let epoch = 1; epoch <= epochs; epoch++) {
  const order = train.map((_, at) => at);
  shuffle(order, random);
  let loss = 0;
  for (let start = 0; start < order.length; start += BATCH) {
    for (const g of [...grads.weights, ...grads.biases]) g.fill(0);
    const batch = order.slice(start, start + BATCH);
    for (const at of batch) loss += learn(net, train[at], grads);
    adamStep(net, grads, adam, rate, batch.length);
  }
  logEpoch(epoch, loss / train.length);
  const file = saveNet(net, FEATURE_VERSION, {
    shaping: 0,
    epoch: epoch,
    judge: args.labels ?? "",
  });
  writeFileSync(join(out, `judge-${epoch}.json`), JSON.stringify(file));
}

// --- private helpers ---

// The first network with every weight and bias replaced by the mean over all of them.
function averaged(nets: Net[]): Net {
  const [first, ...rest] = nets;
  const params = (one: Net): Float32Array[] => [...one.weights, ...one.biases];
  params(first).forEach((array, at) => {
    for (const other of rest) {
      const add = params(other)[at];
      for (let i = 0; i < array.length; i++) array[i] += add[i];
    }
    for (let i = 0; i < array.length; i++) array[i] /= nets.length;
  });

  return first;
}

function countBy(names: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const name of names) out[name] = (out[name] ?? 0) + 1;

  return out;
}

// Held-out squared error of the score differences to `balanced`'s choice, and the reward gained per decision by
// overruling `balanced` (the first candidate) at each margin, with how often it overrules.
function evaluateNet(judge: Net, labels: Labelled[]): HeldOut {
  let error = 0;
  let count = 0;
  const gains = MARGINS.map(() => 0);
  const overrules = MARGINS.map(() => 0);
  let oracle = 0;
  for (const label of labels) {
    const scores = label.inputs.map((input) => predict(judge, input));
    for (let c = 1; c < scores.length; c++) {
      error += (scores[c] - scores[0] - (label.q[c] - label.q[0])) ** 2;
      count += 1;
    }
    let best = 0;
    for (let c = 1; c < scores.length; c++) if (scores[c] > scores[best]) best = c;
    MARGINS.forEach((margin, m) => {
      if (best === 0 || scores[best] - scores[0] <= margin) return;
      gains[m] += label.q[best] - label.q[0];
      overrules[m] += 1;
    });
    oracle += Math.max(...label.q) - label.q[0];
  }
  const n = Math.max(1, labels.length);

  return {
    decisions: labels.length,
    error: error / Math.max(1, count),
    gains: gains.map((gain) => gain / n),
    overrules: overrules.map((overrule) => overrule / n),
    bestPossible: oracle / n,
  };
}

// Adds the gradient of one decision's squared error to `grads` and returns the error.
function learn(judge: Net, label: Labelled, into: ReturnType<typeof zeroParams>): number {
  const scores = label.inputs.map((input) => predict(judge, input));
  let error = 0;
  let first = 0;
  for (let c = 1; c < scores.length; c++) {
    const residual = scores[c] - scores[0] - (label.q[c] - label.q[0]);
    error += residual * residual;
    backprop(judge, label.inputs[c], 2 * residual, into);
    first -= 2 * residual;
  }
  backprop(judge, label.inputs[0], first, into);

  return error;
}

// Prints the held-out result of the current network and appends it to the --progress file.
function logEpoch(epoch: number, trainLoss: number | null): void {
  const held = evaluateNet(net, test);
  const base = evaluateNet(
    net,
    test.filter((label) => modulesOf(label) === "caves" || modulesOf(label) === "base"),
  );
  const wide = evaluateNet(
    net,
    test.filter((label) => modulesOf(label) !== "caves" && modulesOf(label) !== "base"),
  );
  const loss = trainLoss === null ? "" : `train loss ${trainLoss.toFixed(5)} | `;
  console.log(`epoch ${epoch}: ${loss}${summary(held)}`);
  console.log(`  base labels ${summary(base)}`);
  console.log(`  expansion labels ${summary(wide)}`);
  if (!args.progress) return;
  const at = MARGINS.indexOf(0.05);
  const row = {
    run: args.run ?? basename(out),
    iteration: args.iteration === undefined ? null : Number(args.iteration),
    epoch: epoch,
    labels: train.length,
    heldOutLabels: test.length,
    labelDirs: args.labels ?? "checkpoints/rollouts",
    kinds: kinds?.join(",") ?? "all",
    modules: modules,
    rate: rate,
    trainLoss: trainLoss === null ? null : round5(trainLoss),
    heldOutError: round5(held.error),
    gainAtMargin005: round5(held.gains[at]),
    overruleShareAtMargin005: round5(held.overrules[at]),
    bestPossible: round5(held.bestPossible),
    base: {
      labels: base.decisions,
      heldOutError: round5(base.error),
      gainAtMargin005: round5(base.gains[at]),
    },
    expansion: {
      labels: wide.decisions,
      heldOutError: round5(wide.error),
      gainAtMargin005: round5(wide.gains[at]),
    },
  };
  appendFileSync(args.progress, `${JSON.stringify(row)}\n`);
}

// The config switches the position shows, as "caves+heroes", or "base" when none is on.
function modulesOf(label: Labelled): string {
  const input = label.inputs[0];
  const on = new Set<number>();
  for (let i = 0; i < input.index.length; i++) if (input.value[i] !== 0) on.add(input.index[i]);
  const names = CONFIG_NAMES.filter((_, at) => on.has(CONFIG_SLOTS[at]));

  return names.length > 0 ? names.join("+") : "base";
}

function parseArgs(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i++) {
    if (list[i].startsWith("--")) out[list[i].slice(2)] = list[i + 1] ?? "true";
  }

  return out;
}

// A network file from a weights file or a trainer checkpoint.
function rawNet(raw: { net?: NetFile } & NetFile): NetFile {
  return raw.net ?? raw;
}

function round5(x: number): number {
  return Number(x.toFixed(5));
}

function shuffle(list: number[], randomness: () => number): void {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(randomness() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
}

// The held-out result as one line of text.
function summary(held: HeldOut): string {
  const parts = MARGINS.map(
    (margin, m) =>
      `m${margin} ${held.gains[m].toFixed(4)} (${(100 * held.overrules[m]).toFixed(0)}%)`,
  );

  return `${held.decisions} decisions, held-out error ${held.error.toFixed(5)} | gain per decision ${parts.join(" ")} | best possible ${held.bestPossible.toFixed(4)}`;
}
