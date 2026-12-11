// Times the neural bot per decision, as research/ai-training.md 5.10 did: 6 four-player games on `serpentine` and
// `swamplands` played by the first candidate in every seat, with every other candidate and `balanced` timed on the
// same positions. One thread, so run it with nothing else of yours going and report the load average it prints.
//   bun src/sim/time-net.ts --weights src/bot/neural/weights.json,other.json --candidate round4,other --log timing.jsonl
import { appendFileSync, readFileSync } from "node:fs";
import { loadavg } from "node:os";
import { chooseAction } from "../bot/bot.ts";
import { decide, optionsFrom } from "../bot/neural/player.ts";
import { DEFAULT_RULINGS, applyAction, createGame } from "../engine/game.ts";
import { BASE_WITH_CAVES, mapByName } from "./net-games.ts";

const MAPS = ["serpentine", "swamplands"];
const SEEDS = 3;
const CAP = 150;

// What one bot's times come to.
interface Summary {
  positions: number;
  meanMs: number;
  medianMs: number;
  under5ms: number;
  p99Ms: number;
  maxMs: number;
}

const args = parseArgs(process.argv.slice(2));
const paths = (args.weights ?? "src/bot/neural/weights.json").split(",");
const names = args.candidate ? args.candidate.split(",") : paths;
const files = paths.map((path) => {
  const raw = JSON.parse(readFileSync(path, "utf8"));

  return raw.net ?? raw;
});
const bots = files.map((file) => optionsFrom(file));
const loadBefore = loadavg()[0];
const times: number[][] = [...bots.map(() => []), []];
for (const map of MAPS) {
  for (let s = 0; s < SEEDS; s++) {
    const state = createGame(mapByName(map, false), {
      players: [0, 1, 2, 3].map((at) => ({ name: `seat ${at + 1}`, bot: null })),
      ...BASE_WITH_CAVES,
      seed: 900001 + s * 7919,
      rulings: DEFAULT_RULINGS,
      log: false,
    });
    while (!state.over && state.round <= CAP) {
      let action = null;
      for (const [at, options] of bots.entries()) {
        const started = performance.now();
        const chosen = decide(state, options).action;
        times[at].push(performance.now() - started);
        action ??= chosen;
      }
      const started = performance.now();
      chooseAction(state, "balanced");
      times[bots.length].push(performance.now() - started);
      applyAction(state, action ?? chooseAction(state, "balanced"), true);
    }
  }
}
const load = Number(((loadBefore + loadavg()[0]) / 2).toFixed(2));
const rows = [
  ...names.map((name, at) => ({ name: name, arch: String(files[at].meta?.arch ?? "mlp") })),
  { name: "balanced", arch: "script" },
];
for (const [at, { name, arch }] of rows.entries()) {
  const summary = summarize(times[at]);
  console.log(
    `${name}: ${summary.positions} decisions, mean ${summary.meanMs} ms, median ${summary.medianMs} ms, ${(100 * summary.under5ms).toFixed(1)}% under 5 ms, 99% under ${summary.p99Ms} ms, slowest ${summary.maxMs} ms, load ${load}`,
  );
  if (args.log)
    appendFileSync(
      args.log,
      `${JSON.stringify({ candidate: name, arch: arch, ...summary, load: load })}\n`,
    );
}

// --- private helpers ---

function parseArgs(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i++) {
    if (list[i].startsWith("--")) out[list[i].slice(2)] = list[i + 1] ?? "true";
  }

  return out;
}

function summarize(times: number[]): Summary {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (share: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
  const round = (ms: number): number => Number(ms.toFixed(3));

  return {
    positions: times.length,
    meanMs: round(times.reduce((sum, t) => sum + t, 0) / times.length),
    medianMs: round(at(0.5)),
    under5ms: Number((times.filter((t) => t < 5).length / times.length).toFixed(4)),
    p99Ms: round(at(0.99)),
    maxMs: round(sorted[sorted.length - 1]),
  };
}
