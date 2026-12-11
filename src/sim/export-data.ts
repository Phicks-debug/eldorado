// Writes label folders (rollouts.ts) as flat binary arrays for the PyTorch trainer in tools/train, with the held-out
// split of train-judge.ts: decisions in runs of ten, every eighth run held out, counted after the --kinds filter.
//   bun src/sim/export-data.ts --labels checkpoints/rollouts-end,checkpoints/rollouts-self1 --kinds end,buy --out $TMPDIR/labels
// writes <out>.json (sizes and where each array is) and one <out>.<name>.bin per array.
import { appendFileSync, writeFileSync } from "node:fs";
import { CONFIG_SLOTS, FEATURES } from "../bot/neural/encode.ts";
import { chunkNames, readLabels } from "./rollouts.ts";
import type { Labelled } from "./rollouts.ts";

const HELD_OUT_EVERY = 8;
// Chunks read at once, so a large folder never sits in memory whole.
const STEP = 50;
const KINDS = [
  "end",
  "buy",
  "move",
  "step",
  "play",
  "cards",
  "choose",
  "native",
  "demon",
  "dragon",
  "treasure",
  "lift",
  "store",
  "pick",
  "blockade",
  "sacrifice",
  "stop",
];
// Config switches that make a position an expansion position: heroes, muisca, dragons, treasures.
const EXPANSION_SLOTS = CONFIG_SLOTS.slice(1);

const args = parseArgs(process.argv.slice(2));
const out = args.out ?? "labels";
const kinds = args.kinds ? args.kinds.split(",") : null;
const names = [
  "offsets",
  "index",
  "value",
  "starts",
  "q",
  "results",
  "kind",
  "expansion",
  "heldOut",
];
for (const name of names) writeFileSync(`${out}.${name}.bin`, new Uint8Array(0));
let decisions = 0;
let candidates = 0;
let entries = 0;
let withQ = true;
write("offsets", Int32Array.of(0));
write("starts", Int32Array.of(0));
for (const dir of (args.labels ?? "").split(",")) {
  const chunks = chunkNames(dir).length;
  for (let at = 0; at < chunks; at += STEP)
    appendDecisions(
      readLabels(dir, at, at + STEP).filter((label) => !kinds || kinds.includes(label.kind)),
    );
}
writeFileSync(
  `${out}.json`,
  JSON.stringify({
    features: FEATURES,
    decisions: decisions,
    candidates: candidates,
    entries: entries,
    hasQ: withQ,
    kinds: KINDS,
    labels: args.labels,
    kindFilter: kinds,
  }),
);
console.log(`${decisions} decisions, ${candidates} candidates, ${entries} entries to ${out}`);

// --- private helpers ---

function appendDecisions(labels: Labelled[]): void {
  const offsets: number[] = [];
  const index: number[] = [];
  const value: number[] = [];
  const starts: number[] = [];
  const q: number[] = [];
  const results: number[] = [];
  const kind: number[] = [];
  const expansion: number[] = [];
  const heldOut: number[] = [];
  for (const label of labels) {
    for (const input of label.inputs) {
      for (let k = 0; k < input.index.length; k++) {
        index.push(input.index[k]);
        value.push(input.value[k]);
      }
      entries += input.index.length;
      candidates += 1;
      offsets.push(entries);
    }
    starts.push(candidates);
    if (label.q.length === label.inputs.length) q.push(...label.q);
    else withQ = false;
    results.push(label.result);
    kind.push(Math.max(0, KINDS.indexOf(label.kind)));
    expansion.push(isExpansion(label) ? 1 : 0);
    heldOut.push(Math.floor(decisions / 10) % HELD_OUT_EVERY === 0 ? 1 : 0);
    decisions += 1;
  }
  write("offsets", Int32Array.from(offsets));
  write("index", Uint16Array.from(index));
  write("value", Float32Array.from(value));
  write("starts", Int32Array.from(starts));
  write("q", Float32Array.from(q));
  write("results", Float32Array.from(results));
  write("kind", Uint8Array.from(kind));
  write("expansion", Uint8Array.from(expansion));
  write("heldOut", Uint8Array.from(heldOut));
}

// Whether the reference position has an expansion module on, as train-judge.ts groups labels (caves alone is base).
function isExpansion(label: Labelled): boolean {
  const input = label.inputs[0];
  for (let k = 0; k < input.index.length; k++)
    if (input.value[k] !== 0 && EXPANSION_SLOTS.includes(input.index[k])) return true;

  return false;
}

function parseArgs(list: string[]): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (let i = 0; i < list.length; i++) {
    if (list[i].startsWith("--")) parsed[list[i].slice(2)] = list[i + 1] ?? "true";
  }

  return parsed;
}

function write(name: string, array: Int32Array | Uint16Array | Float32Array | Uint8Array): void {
  appendFileSync(
    `${out}.${name}.bin`,
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
  );
}
