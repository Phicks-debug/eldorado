// A bun worker that labels decisions by Monte Carlo rollouts. It plays games with the rollout policy (`neural` for the
// shipped bot, or a scripted bot such as `balanced` or `balanced:3000`) in every seat and, at a sampled share of
// decisions, tries up to `width` candidates: the reference first (the scripted policy's choice, or the shipped bot's
// guide's when the policy is `neural`, so self-play labels judge the same proposals the bot overrules), then the
// policy's own, then others of the same kind and at least one of another kind. Each
// candidate is played out to the end `rollouts` times with the rollout policy in every seat; rollout k uses the same
// shuffle of hidden cards and the same future luck for every candidate, so their differences are less noisy. With a
// `horizon` a rollout stops that many rounds later and a value network scores it (truncated rollouts). With
// `rollouts` 0 nothing is played out: the decision keeps its candidates, the reference first, for imitation, and every
// decision gets the acting player's final reward of the game (`results`) as a value target.
import { readFileSync } from "node:fs";
import { chooseAction } from "../bot/bot.ts";
import {
  afterstates,
  candidates,
  defaultOptions,
  guideParams,
  outcome,
  rolloutValue,
  seededRandom,
  withAction,
} from "../bot/neural/player.ts";
import { encode } from "../bot/neural/encode.ts";
import { loadNet, predict } from "../bot/neural/net.ts";
import type { Net, NetFile } from "../bot/neural/net.ts";
import { DEFAULT_RULINGS, actor, applyAction, createGame } from "../engine/game.ts";
import type { Action, State } from "../engine/game.ts";
import { fitSetup } from "./net-games.ts";
import type { Modules } from "./net-games.ts";

declare const self: Worker;

export interface RolloutJob {
  map: string;
  modules: Modules;
  players: number;
  seed: number;
  // The chance that a decision is labelled, by the type of the reference action there; 0 for types not listed.
  shares: Record<string, number>;
  // "neural" for the shipped bot, or a guide name for a scripted bot (guideParams).
  policy: string;
  // Who plays the rollouts, named as `policy`.
  rolloutPolicy: string;
  rollouts: number;
  width: number;
  cap: number;
  // Rounds a rollout plays before `value` scores it; 0 plays to the end.
  horizon: number;
  // Path of the value network's weights (an MLP weights file) for truncated rollouts.
  value: string | null;
}

// Labelled decisions while a batch is collected.
interface Packed {
  offsets: number[];
  index: number[];
  value: number[];
  starts: number[];
  chosen: number[];
  kinds: string[];
  q: number[];
  qa: number[];
  qb: number[];
  results: number[];
}

// The labelled decisions of a batch, packed as in net-worker.ts. Candidate c has the mean reward `q[c]` over all
// rollouts, and `qa[c]` and `qb[c]` over the first and the second half. Decision d is of kind `kinds[d]` (the type
// of the reference action) and the reference is its candidate `chosen[d]`, always the first.
export interface RolloutReply {
  type: "done";
  games: number;
  offsets: Int32Array;
  index: Uint16Array;
  value: Float32Array;
  starts: Int32Array;
  chosen: Int32Array;
  kinds: string[];
  q: Float32Array;
  qa: Float32Array;
  qb: Float32Array;
  results: Float32Array;
}

// Value networks by path, loaded once per worker.
const values = new Map<string, Net>();

self.onmessage = (event: MessageEvent<{ jobs: RolloutJob[] }>): void => {
  const out: Packed = {
    offsets: [0],
    index: [],
    value: [],
    starts: [0],
    chosen: [],
    kinds: [],
    q: [],
    qa: [],
    qb: [],
    results: [],
  };
  for (const job of event.data.jobs) labelGame(job, out);
  const reply: RolloutReply = {
    type: "done",
    games: event.data.jobs.length,
    offsets: Int32Array.from(out.offsets),
    index: Uint16Array.from(out.index),
    value: Float32Array.from(out.value),
    starts: Int32Array.from(out.starts),
    chosen: Int32Array.from(out.chosen),
    kinds: out.kinds,
    q: Float32Array.from(out.q),
    qa: Float32Array.from(out.qa),
    qb: Float32Array.from(out.qb),
    results: Float32Array.from(out.results),
  };
  self.postMessage(reply);
};

// --- private helpers ---

// The candidates to label: the reference choice, the policy's if it differs, then others drawn at random, of the same
// kind as the reference while they last but always at least one of another kind.
function chooseList(
  all: Action[],
  first: number,
  own: number,
  width: number,
  random: () => number,
): Action[] {
  const kind = all[first].t;
  const taken = new Set([first, own]);
  const same = shuffled(
    all.map((_, at) => at).filter((at) => !taken.has(at) && all[at].t === kind),
    random,
  );
  const other = shuffled(
    all.map((_, at) => at).filter((at) => !taken.has(at) && all[at].t !== kind),
    random,
  );
  const lead = own === first ? [first] : [first, own];
  const room = Math.max(0, width - lead.length);
  const fromSame = same.slice(0, other.length > 0 ? room - 1 : room);
  const fromOther = other.slice(0, room - fromSame.length);

  return [...lead, ...fromSame, ...fromOther].map((at) => all[at]);
}

// Plays one game and appends its labelled decisions to `out`.
function labelGame(job: RolloutJob, out: Packed): void {
  const random = seededRandom(job.seed);
  const { map, modules } = fitSetup(job.map, job.modules);
  const state = createGame(map, {
    players: Array.from({ length: job.players }, (_, at) => ({
      name: `seat ${at + 1}`,
      bot: null,
    })),
    ...modules,
    seed: job.seed,
    rulings: DEFAULT_RULINGS,
    log: false,
  });
  const name = job.policy === "neural" ? (defaultOptions().guide?.name ?? "balanced") : job.policy;
  const params = guideParams(name);
  const reference = (node: State): Action => chooseAction(node, name, params);
  const policy = playerOf(job.policy);
  const rollout = job.rolloutPolicy === job.policy ? policy : playerOf(job.rolloutPolicy);
  const cut = job.horizon > 0 ? { rounds: job.horizon, value: valueOf(job.value) } : null;
  const actors: number[] = [];
  while (!state.over && state.round <= job.cap) {
    const action = policy(state);
    const proposal = job.policy === "neural" ? reference(state) : action;
    if (random() < (job.shares[proposal.t] ?? 0)) {
      const all = candidates(state);
      const first = withAction(all, proposal);
      const own = withAction(all, action);
      if (all.length >= 2) {
        const list = chooseList(all, first, own, job.width, random);
        const rewards = list.map(() => [] as number[]);
        for (let k = 0; k < job.rollouts; k++) {
          const seed = Math.floor(random() * 2 ** 32);
          list.forEach((candidate, c) =>
            rewards[c].push(rolloutValue(state, candidate, seed, job.cap, rollout, cut)),
          );
        }
        actors.push(actor(state));
        for (const input of afterstates(state, list).inputs) {
          for (let i = 0; i < input.index.length; i++) {
            out.index.push(input.index[i]);
            out.value.push(input.value[i]);
          }
          out.offsets.push(out.index.length);
        }
        out.starts.push(out.offsets.length - 1);
        out.chosen.push(0);
        out.kinds.push(proposal.t);
        const half = Math.floor(job.rollouts / 2);
        for (const runs of job.rollouts > 0 ? rewards : []) {
          out.q.push(mean(runs));
          out.qa.push(mean(runs.slice(0, half)));
          out.qb.push(mean(runs.slice(half)));
        }
      }
    }
    applyAction(state, action, true);
  }
  for (const seat of actors) out.results.push(outcome(state, seat));
}

// A bot by name as a function: "neural" for the shipped bot, else a scripted bot with guideParams.
function playerOf(name: string): (state: State) => Action {
  if (name === "neural") return (node: State): Action => chooseAction(node, "neural");
  const params = guideParams(name);

  return (node: State): Action => chooseAction(node, name, params);
}

// The value network at `path` as a function of the position for one player, clipped to the range of rewards.
function valueOf(path: string | null): (state: State, me: number) => number {
  if (!path) throw new Error("a rollout horizon needs a value network");
  let net = values.get(path);
  if (!net) {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    net = loadNet((raw.net ?? raw) as NetFile);
    values.set(path, net);
  }
  const model = net;

  return (state: State, me: number): number =>
    Math.max(-1.5, Math.min(1, predict(model, encode(state, me))));
}

function mean(list: number[]): number {
  return list.reduce((sum, x) => sum + x, 0) / Math.max(1, list.length);
}

function shuffled(list: number[], random: () => number): number[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }

  return list;
}
