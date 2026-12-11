// Differential test of the rules engine against the Lean model in lean/ (base game with caves).
// Usage: `cd lean && lake build`, then `bun scripts/lean-diff.ts [--games 60] [--seed 1] [--show 3]`.
// Bots play random legal moves on the printed maps. Each situation is written as JSON; the Lean executable lists the
// legal actions, carries out the engine's next action and checks random payments. Every difference is printed.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CARDS, TOKENS } from "../src/engine/cards.ts";
import {
  DEFAULT_RULINGS,
  applyAction,
  cloneState,
  createGame,
  legalActions,
} from "../src/engine/game.ts";
import type { Action, Payment, State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import type { GameMap } from "../src/engine/map.ts";
import { OFFICIAL_MAPS } from "../src/engine/maps.ts";

const ROOT = join(import.meta.dir, "..");
const EXE = join(ROOT, "lean", ".lake", "build", "bin", "eldorado-check");
const MAX_ACTIONS = 600;
const PAYMENTS_PER_CASE = 3;
const DISTANCES = new Map<string, Map<string, number>>();
const BASE_CARDS = Object.values(CARDS)
  .filter((def) => def.set === "base")
  .map((def) => def.id);
const BASE_TOKENS = Object.values(TOKENS)
  .filter((def) => def.set === "base")
  .map((def) => def.id);
// Rulings the Lean model is written for (research/base-rules.md section 10 open questions).
const MODEL_RULINGS = {
  moveAfterBuy: false,
  transmitterFillsVacancy: false,
  enterStartSpaces: false,
};

interface Case {
  id: number;
  map: string;
  current: number;
  pieces: (string | null)[][];
  locks: string[][];
  hand: string[];
  draw: string[];
  discard: string[];
  played: string[];
  tokens: string[];
  removed: string[];
  used: string[];
  owned: number[];
  blockades: ({ number: number; terrain: string; cost: number; owner: number | null } | null)[];
  caves: [string, string[]][];
  board: (string | null)[];
  piles: [string, number][];
  active: { id: string; sym: string; left: number; piece: number } | null;
  bought: boolean;
  passOccupied: boolean;
  anySymbol: boolean;
  lastItem: string | null;
  pending: number | null;
  action: Action | null;
  payments: { target: string; pay: Payment[] }[];
}

interface Expected {
  legal: string[];
  post: Summary | null;
  shuffledPost: Summary | null;
  payments: boolean[];
}

interface Answer {
  id?: number;
  legal?: string[];
  post?: Summary | null;
  payments?: boolean[];
  error?: string;
}

type Summary = Record<string, unknown>;

interface Difference {
  group: string;
  text: string;
}

const args = readArgs(process.argv.slice(2));
const games = Number(args.games ?? 60);
const seed = Number(args.seed ?? 1);
const show = Number(args.show ?? 3);

main();

// Plays the games, runs the Lean model on every situation and prints the differences.
function main(): void {
  if (!existsSync(EXE)) {
    console.error(`missing ${EXE}. Run \`lake build\` in lean/ first.`);
    process.exit(2);
  }
  for (const [name, value] of Object.entries(MODEL_RULINGS)) {
    if (DEFAULT_RULINGS[name as keyof typeof MODEL_RULINGS] !== value)
      console.log(
        `note: DEFAULT_RULINGS.${name} is no longer ${value}; the model follows the old ruling`,
      );
  }

  const random = mulberry32(seed);
  const cases: Case[] = [];
  const expected: Expected[] = [];
  const mapsJson: Record<string, unknown> = {};
  for (let game = 0; game < games; game++) {
    const def = OFFICIAL_MAPS[game % OFFICIAL_MAPS.length];
    const map = buildMap(def);
    mapsJson[def.id] ??= exportMap(map);
    const players = 2 + (game % 3);
    const state = createGame(map, {
      players: Array.from({ length: players }, (_, at) => ({ name: `P${at}`, bot: "random" })),
      caves: true,
      seed: seed * 1000 + game,
      rulings: { ...DEFAULT_RULINGS },
      log: false,
    });
    playGame(state, random, cases, expected);
  }

  const dir = join(tmpdir(), "eldorado-lean");
  mkdirSync(dir, { recursive: true });
  const mapsPath = join(dir, "maps.json");
  const casesPath = join(dir, "cases.jsonl");
  writeFileSync(mapsPath, JSON.stringify(mapsJson));
  writeFileSync(casesPath, cases.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  const run = Bun.spawnSync([EXE, mapsPath, casesPath], { stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) {
    console.error(run.stderr.toString());
    process.exit(2);
  }
  const answers = run.stdout
    .toString()
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Answer);

  const differences = compareAll(cases, expected, answers);
  const counts = new Map<string, Difference[]>();
  for (const difference of differences) {
    const list = counts.get(difference.group) ?? [];
    list.push(difference);
    counts.set(difference.group, list);
  }
  const moves = cases.filter((entry) => entry.action !== null).length;
  const payments = cases.reduce((total, entry) => total + entry.payments.length, 0);
  console.log(
    `${games} games, ${cases.length} situations, ${moves} actions carried out, ${payments} payments checked`,
  );
  console.log(`input: ${casesPath}`);
  console.log(
    `actions carried out by kind: ${formatCounts(cases.flatMap((entry) => (entry.action ? [kindOf(actionKey(entry.action))] : [])))}`,
  );
  console.log(
    `legal actions seen by kind: ${formatCounts(expected.flatMap((want) => want.legal.map(kindOf)))}`,
  );
  if (differences.length === 0) {
    console.log("no differences between the engine and the Lean model");

    return;
  }
  console.log(`${differences.length} differences in ${counts.size} groups`);
  for (const [group, list] of [...counts.entries()].sort()) {
    console.log(`\n== ${group} (${list.length})`);
    for (const difference of list.slice(0, show)) console.log(difference.text);
  }
  process.exitCode = 1;
}

// Compares the engine's results with the model's answers, case by case.
function compareAll(cases: Case[], expected: Expected[], answers: Answer[]): Difference[] {
  const out: Difference[] = [];
  if (answers.length !== cases.length)
    out.push({ group: "answers", text: `${cases.length} cases, ${answers.length} answers` });
  cases.forEach((entry, at) => {
    const answer = answers[at];
    const want = expected[at];
    if (!answer || answer.error) {
      out.push({ group: "model error", text: `case ${entry.id}: ${answer?.error}` });

      return;
    }
    const model = new Set(answer.legal ?? []);
    const engine = new Set(want.legal);
    for (const key of engine) {
      if (!model.has(key))
        out.push({ group: `engine only: ${kindOf(key)}`, text: describeCase(entry, key) });
    }
    for (const key of model) {
      if (!engine.has(key))
        out.push({ group: `model only: ${kindOf(key)}`, text: describeCase(entry, key) });
    }
    if (entry.action && answer.post) {
      const engineSummary = answer.post.shuffled === true ? want.shuffledPost : want.post;
      const fields = Object.keys(answer.post).filter(
        (field) => canonical((engineSummary ?? {})[field]) !== canonical(answer.post?.[field]),
      );
      if (fields.length > 0) {
        const lines = fields.map(
          (field) =>
            `    ${field}: engine ${JSON.stringify((engineSummary ?? {})[field])} model ${JSON.stringify(answer.post?.[field])}`,
        );
        out.push({
          group: `effect: ${entry.action.t} ${fields.join(",")}`,
          text: `${describeCase(entry, actionKey(entry.action))}\n${lines.join("\n")}`,
        });
      }
    }
    want.payments.forEach((verdict, index) => {
      if (answer.payments?.[index] === verdict) return;
      const payment = entry.payments[index];
      out.push({
        group: `payment: engine ${verdict ? "accepts" : "refuses"}`,
        text: `${describeCase(entry, `buy|${payment.target}`)}\n    pay ${JSON.stringify(payment.pay)}`,
      });
    });
  });

  return out;
}

// One situation in a few lines, for a difference report.
function describeCase(entry: Case, key: string): string {
  const flags = [
    entry.bought ? "bought" : "",
    entry.passOccupied ? "passOccupied" : "",
    entry.anySymbol ? "anySymbol" : "",
    entry.lastItem ? `lastItem=${entry.lastItem}` : "",
    entry.active ? `active=${JSON.stringify(entry.active)}` : "",
    entry.pending !== null ? `pending=${entry.pending}` : "",
  ].filter((flag) => flag !== "");

  return [
    `  case ${entry.id} on ${entry.map}: ${key}`,
    `    pieces ${JSON.stringify(entry.pieces)} (player ${entry.current})`,
    `    hand ${entry.hand.join(",")} | tokens ${entry.tokens.join(",")} | ${flags.join(" ")}`,
  ].join("\n");
}

// Plays one game with random legal actions, recording a situation before every action.
function playGame(state: State, random: () => number, cases: Case[], expected: Expected[]): void {
  for (let step = 0; step < MAX_ACTIONS && !state.over; step++) {
    if (
      state.turn.pending.length === 0 &&
      state.turn.active === null &&
      !state.turn.acted &&
      random() < 0.3
    )
      enrich(state, random);
    const legal = legalActions(state);
    const action = choose(state, legal, random);
    const entry = exportCase(state, cases.length, action);
    entry.payments = randomPayments(state, random);
    const want: Expected = {
      legal: [...new Set(legal.map(actionKey))],
      post: null,
      shuffledPost: null,
      payments: entry.payments.map((payment) => accepts(state, payment.target, payment.pay)),
    };
    if (entry.action) {
      const next = cloneState(state);
      applyAction(next, action);
      want.post = summarize(next, state.current, false);
      want.shuffledPost = summarize(next, state.current, true);
    }
    cases.push(entry);
    expected.push(want);
    applyAction(state, action);
  }
}

// --- private helpers ---

// True when the engine accepts this purchase.
function accepts(state: State, target: string, pay: Payment[]): boolean {
  try {
    applyAction(cloneState(state), { t: "buy", target: target, pay: pay });

    return true;
  } catch {
    return false;
  }
}

// JSON text with object keys sorted, so two values compare equal whatever their key order.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    return `{${entries.map(([field, inner]) => `${JSON.stringify(field)}:${canonical(inner)}`).join(",")}}`;
  }

  return JSON.stringify(value) ?? "null";
}

// The comparison key of an engine action. Must match `Action.key` in lean/Eldorado/Io.lean.
function actionKey(action: Action): string {
  const join = (cards: string[] | undefined): string => (cards ?? []).slice().sort().join("+");
  switch (action.t) {
    case "move":
      return `move|${action.id}|${action.sym}|${action.piece}|${action.to}`;
    case "step":
      return `step|${action.to}`;
    case "stop":
      return "stop";
    case "cards":
      return `cards|${action.piece}|${action.to}|${join(action.cards)}`;
    case "native":
      return `native|${action.id}|${action.piece}|${action.to}`;
    case "blockade":
      if (action.id) return `blockade|${action.spot}|${action.piece}|${action.id}|${action.sym}`;
      if (action.native) return `blockade|${action.spot}|${action.piece}|native:${action.native}`;
      if (action.cards)
        return `blockade|${action.spot}|${action.piece}|cards:${join(action.cards)}`;

      return `blockade|${action.spot}|${action.piece}`;
    case "play":
      return `play|${action.id}|${action.target ?? ""}|${join(action.cards)}`;
    case "buy":
      return `buy|${action.target}`;
    case "choose":
      return `choose|${join(action.cards)}`;
    case "end":
      return "end";
    default:
      return `unmodelled|${action.t}`;
  }
}

// Picks the next action: mostly anything but ending the turn, and half the time the move closest to El Dorado,
// so games reach the finishing spaces.
function choose(state: State, legal: Action[], random: () => number): Action {
  const steps = distances(state.map);
  const moves = legal.filter((action) => "to" in action && steps.has(action.to));
  if (moves.length > 0 && random() < 0.5) {
    const best = Math.min(
      ...moves.map((action) => ("to" in action ? (steps.get(action.to) ?? 0) : 0)),
    );
    const closest = moves.filter((action) => "to" in action && steps.get(action.to) === best);

    return closest[Math.floor(random() * closest.length)];
  }
  const others = legal.filter((action) => action.t !== "end");
  const pool = others.length > 0 && random() < 0.85 ? others : legal;

  return pool[Math.floor(random() * pool.length)];
}

// Spaces to the nearest finishing space for every space of a map, ignoring costs and blockades. Cached per map.
function distances(map: GameMap): Map<string, number> {
  const cached = DISTANCES.get(map.def.id);
  if (cached) return cached;
  const out = new Map<string, number>(map.finish.map((cell) => [cell, 0]));
  const queue = map.finish.slice();
  while (queue.length > 0) {
    const cell = queue.shift() as string;
    for (const next of map.adjacent[cell]) {
      if (out.has(next) || map.hexes[next].terrain === "mountain") continue;
      out.set(next, (out.get(cell) as number) + 1);
      queue.push(next);
    }
  }
  DISTANCES.set(map.def.id, out);

  return out;
}

// Gives the player random cards and cave tokens at the start of a turn, so rarer situations come up.
function enrich(state: State, random: () => number): void {
  const player = state.players[state.current];
  const cards = 1 + Math.floor(random() * 3);
  for (let i = 0; i < cards; i++)
    player.hand.push(BASE_CARDS[Math.floor(random() * BASE_CARDS.length)]);
  const tokens = Math.floor(random() * 4);
  for (let i = 0; i < tokens; i++)
    player.tokens.push(BASE_TOKENS[Math.floor(random() * BASE_TOKENS.length)]);
}

// The situation in the JSON shape lean/Eldorado/Io.lean reads.
function exportCase(state: State, id: number, action: Action | null): Case {
  const player = state.players[state.current];
  const turn = state.turn;
  const pending = turn.pending[0];

  return {
    id: id,
    map: state.map.def.id,
    current: state.current,
    pieces: state.players.map((entry) => entry.pieces.map((piece) => piece.hex)),
    locks: player.pieces.map((piece) => piece.caveLock.slice()),
    hand: player.hand.slice(),
    draw: player.draw.slice(),
    discard: player.discard.slice(),
    played: player.played.slice(),
    tokens: player.tokens.slice(),
    removed: state.removed.slice(),
    used: state.usedTokens.slice(),
    owned: player.blockades.slice(),
    blockades: state.blockades.map((blockade) => (blockade ? { ...blockade } : null)),
    caves: Object.entries(state.caves).map(([cell, pile]) => [cell, pile.slice()]),
    board: state.market.board.slice(),
    piles: Object.entries(state.market.piles),
    active: turn.active ? { ...turn.active } : null,
    bought: turn.bought,
    passOccupied: turn.passOccupied,
    anySymbol: turn.anySymbol,
    lastItem: turn.lastItem,
    pending: pending?.kind === "remove" ? pending.max : null,
    action: action,
    payments: [],
  };
}

// The map in the JSON shape lean/Eldorado/Io.lean reads.
function exportMap(map: GameMap): unknown {
  return {
    hexes: Object.entries(map.hexes).map(([cell, hex]) => [
      cell,
      hex.terrain,
      hex.cost,
      hex.cave === true,
      hex.finish === true,
    ]),
    adjacent: Object.entries(map.adjacent),
    edges: Object.entries(map.edgeSpot),
  };
}

// "kind count" pairs, most frequent first.
function formatCounts(kinds: string[]): string {
  const counts = new Map<string, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([kind, count]) => `${kind} ${count}`)
    .join(", ");
}

// The action kind of a key, with the card for plays and the payment for blockades: "move", "play t_keep".
function kindOf(key: string): string {
  const parts = key.split("|");
  if (parts[0] === "play") return `play ${parts[1]}`;
  if (parts[0] !== "blockade") return parts[0];
  if (parts.length === 3) return "blockade active";
  if (parts[3].startsWith("cards:")) return "blockade cards";

  return parts[3].startsWith("native:") ? "blockade native" : "blockade source";
}

// Small seeded random number generator, so a run can be repeated with --seed.
function mulberry32(start: number): () => number {
  let a = start >>> 0;

  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Random purchases to check: any pile, paid with a random part of the hand and tokens, each at full or half value.
function randomPayments(state: State, random: () => number): { target: string; pay: Payment[] }[] {
  const player = state.players[state.current];
  const piles = Object.keys(state.market.piles);
  const out: { target: string; pay: Payment[] }[] = [];
  for (let i = 0; i < PAYMENTS_PER_CASE; i++) {
    const pay: Payment[] = [];
    for (const id of [...player.hand, ...player.tokens]) {
      if (random() < 0.5) pay.push({ id: id, half: random() < 0.4 });
    }
    out.push({ target: piles[Math.floor(random() * piles.length)], pay: pay });
  }

  return out;
}

function readArgs(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i += 2) out[list[i].replace(/^--/, "")] = list[i + 1];

  return out;
}

// The parts of a situation the effect check compares. Must match `summary` in lean/Eldorado/Io.lean.
function summarize(state: State, index: number, shuffled: boolean): Summary {
  const player = state.players[index];
  const turn = state.turn;
  const sorted = (list: string[]): string[] => list.slice().sort();
  const pending = turn.pending[0];
  const piles: Summary = shuffled
    ? {
        cards: sorted([...player.hand, ...player.draw, ...player.discard]),
        handSize: player.hand.length,
        drawSize: player.draw.length,
        discardSize: player.discard.length,
      }
    : { hand: sorted(player.hand), draw: sorted(player.draw), discard: sorted(player.discard) };

  return {
    ...piles,
    played: sorted(player.played),
    removed: sorted(state.removed),
    used: sorted(state.usedTokens),
    tokens: sorted(player.tokens),
    pieces: player.pieces.map((piece) => piece.hex),
    locks: player.pieces.map((piece) => sorted(piece.caveLock)),
    caves: Object.entries(state.caves)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([cell, pile]) => [cell, pile.length]),
    owners: state.blockades.map((blockade) => blockade?.owner ?? null),
    owned: player.blockades.slice().sort((a, b) => a - b),
    active: turn.active
      ? {
          id: turn.active.id,
          sym: turn.active.sym,
          left: turn.active.left,
          piece: turn.active.piece,
        }
      : null,
    bought: turn.bought,
    passOccupied: turn.passOccupied,
    anySymbol: turn.anySymbol,
    lastItem: turn.lastItem,
    pending: pending?.kind === "remove" ? pending.max : null,
    board: state.market.board.slice(),
    piles: Object.entries(state.market.piles).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    shuffled: shuffled,
  };
}
