// The bot named "neural". A trained network scores the position after each legal action, from what the acting player
// may know, and the bot plays the action with the best score. Use: chooseNeural(state).
import { actor, applyAction, cloneState, legalActions } from "../../engine/game.ts";
import { VALLEYS } from "../../engine/valleys.ts";
import { STRATEGIES, chooseAction } from "../bot.ts";
import type { Action, State } from "../../engine/game.ts";
import type { BotParams } from "../bot.ts";
import { FEATURE_VERSION, encode, progress } from "./encode.ts";
import type { Sparse } from "./encode.ts";
import { loadNet, predict } from "./net.ts";
import type { Net, NetFile } from "./net.ts";
import weights from "./weights.json";

// A stalled game (round cap reached with no finish) costs every seat more than a loss (research/ai-training.md 3.5).
export const STALL_PENALTY = -1.5;
// The largest hand whose every discard choice is offered at the end of a turn.
const MAX_SPLIT_HAND = 6;
// Rollout search (research/ai-training.md 5.10): rollouts are played only when the network rates its best other
// candidate above the guide's choice by more than ROLLOUT_MARGIN, and the bot switches only when the rollouts favour
// it by more than SWITCH_LEAD on average. Rollouts stop at ROLLOUT_CAP rounds.
const ROLLOUT_MARGIN = 0;
const SWITCH_LEAD = 0.05;
const ROLLOUT_CAP = 150;
// Turn search: how many of the best-scored actions are followed further at each step, and how many actions deep.
const SEARCH_WIDTH = 3;
const SEARCH_DEPTH = 8;

// How the bot plays. `shaping` is the weight of the progress lead added to the network's score. `temperature` above
// 0 draws the action from the softmax of the scores divided by it instead of taking the best (training only). `search` is how many positions
// the bot may score to look further ahead within its own turn; 0 scores only the position right after each action.
// `guide` names a scripted bot whose choice gets `bonus` added to its score, so the network overrules it only where
// it rates another action higher by more than that. With `kinds` it may overrule only when the guide's choice is of
// one of those action types; any other decision is the guide's. A kind written "buy@base" counts only on maps with
// base-game pieces only: no Heroes & Hexes tiles or tavern, no Dangers & Muisca pieces; "buy@nomuisca" counts on
// maps without Dangers & Muisca pieces. `samples` is how many shuffles of the hidden cards each action is scored
// under, averaged (1 scores one shuffle). `rollouts` above 0 (with a guide) plays the guide's
// choice and the network's best other candidate out to the end that many times each before overruling the guide.
export interface NeuralOptions {
  net: Net;
  shaping: number;
  temperature: number;
  random: () => number;
  search: number;
  guide: { name: string; bonus: number; kinds: string[] | null } | null;
  samples: number;
  rollouts: number;
}

// Actions tried on copies of the game: what the player saw after each, and its score.
export interface Scored {
  actions: Action[];
  inputs: Sparse[];
  scores: number[];
  children: State[];
}

// One decision: the action, its place in `scored.actions`, the scored actions (null when only one was legal), and
// the place of the guide's proposal (-1 without a guide).
export interface Decision {
  action: Action;
  index: number;
  scored: Scored | null;
  proposed: number;
}

let shipped: NeuralOptions | null = null;

// Picks the next action for whoever must act.
export function chooseNeural(state: State, options: NeuralOptions = defaultOptions()): Action {
  return decide(state, options).action;
}

// Tries each action on its own copy of the game, with the hidden cards and tokens shuffled first so no copy can peek
// at a draw, and returns the positions they lead to and what the acting player sees in each. Each `sample` number
// gives another shuffle; all actions share the same one.
export function afterstates(
  state: State,
  actions: Action[],
  sample = 0,
): { children: State[]; inputs: Sparse[] } {
  const me = actor(state);
  const root = cloneState(state);
  hide(root, me, seededRandom((stateSeed(state) + Math.imul(sample, 0x9e3779b9)) >>> 0));
  const hand = state.players[me].hand;
  const children = actions.map((action) => {
    const child = cloneState(root);
    applyAction(child, action, true);

    return child;
  });
  const inputs = children.map((child, at) => {
    const action = actions[at];

    return encode(child, me, action.t === "end" ? keptCards(hand, action.discard) : null);
  });

  return { children: children, inputs: inputs };
}

// The legal actions, with every distinct discard choice at the end of a turn instead of only "keep all" and
// "discard all" (research/ai-training.md 3.3).
export function candidates(state: State): Action[] {
  const legal = legalActions(state);
  const end = legal.find((action) => action.t === "end");
  const hand = state.players[actor(state)].hand;
  if (!end || hand.length > MAX_SPLIT_HAND) return legal;
  const seen = new Set<string>();
  const ends: Action[] = [];
  for (let mask = 0; mask < 1 << hand.length; mask++) {
    const discard = hand.filter((_, at) => (mask & (1 << at)) !== 0).sort();
    const key = discard.join("+");
    if (seen.has(key)) continue;
    seen.add(key);
    ends.push({ t: "end", discard: discard });
  }

  return [...legal.filter((action) => action.t !== "end"), ...ends];
}

// Scores every candidate and picks one: the best, a softmax draw when sampling, or the best line of the turn search.
export function decide(state: State, options: NeuralOptions): Decision {
  const legal = candidates(state);
  if (legal.length === 1) return { action: legal[0], index: 0, scored: null, proposed: -1 };
  const guide = options.guide;
  const proposal = guide ? chooseAction(state, guide.name, guideParams(guide.name)) : null;
  const proposed = proposal ? withAction(legal, proposal) : -1;
  if (guide?.kinds && proposal && !opensTo(guide.kinds, proposal.t, state))
    return { action: proposal, index: proposed, scored: null, proposed: proposed };
  const scored = scoreActions(state, legal, options);
  if (guide && proposal && proposed >= 0 && options.rollouts > 0) {
    const index = rolloutSearch(state, scored, proposed, options);
    const action = index === proposed ? proposal : legal[index];

    return { action: action, index: index, scored: scored, proposed: proposed };
  }
  if (guide && proposed >= 0) scored.scores[proposed] += guide.bonus;
  const index =
    options.temperature > 0
      ? softmaxDraw(scored.scores, options.temperature, options.random)
      : options.search > 0
        ? searchTurn(scored, actor(state), options)
        : argmax(scored.scores);

  // The proposal itself, not the equal candidate: card lists in another order would change the discard pile's order.
  const action = proposal && index === proposed ? proposal : legal[index];

  return { action: action, index: index, scored: scored, proposed: proposed };
}

// The shipped weights with greedy play. Throws when the weights were made for another feature layout.
export function defaultOptions(): NeuralOptions {
  shipped ??= optionsFrom(weights as NetFile);

  return shipped;
}

// Greedy play with a weights file and the settings stored in its `meta`. Throws when the weights were made for a
// feature layout this encoder cannot give.
export function optionsFrom(file: NetFile): NeuralOptions {
  if (file.featureVersion < 1 || file.featureVersion > FEATURE_VERSION)
    throw new Error(
      `neural weights are for feature layout ${file.featureVersion}, the encoder is ${FEATURE_VERSION}`,
    );

  return {
    net: loadNet(file),
    shaping: Number(file.meta.shaping ?? 0),
    temperature: 0,
    random: seededRandom(1),
    search: Number(file.meta.search ?? 0),
    samples: Number(file.meta.samples ?? 1),
    rollouts: Number(file.meta.rollouts ?? 0),
    guide: file.meta.guide
      ? {
          name: String(file.meta.guide),
          bonus: Number(file.meta.bonus),
          kinds: file.meta.kinds ? String(file.meta.kinds).split(",") : null,
        }
      : null,
  };
}

// The weights of a guide named like "balanced", or "balanced:1000" for that bot with 1000 search nodes per decision.
export function guideParams(name: string): BotParams {
  const [base, nodes] = name.split(":");
  const params = STRATEGIES[base];

  return nodes ? { ...params, nodes: Number(nodes) } : params;
}

// Shuffles what `me` cannot know in a copy, so trying an action on it cannot peek at a hidden draw, cave token or
// face-down valley tile.
export function hide(state: State, me: number, random: () => number): void {
  const mix = (list: string[]): void => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
  };
  mix(state.players[me].draw);
  for (const stack of Object.values(state.caves)) mix(stack);
  mix(state.market.tribe);
  if (state.heroes) {
    mix(state.heroes.curses);
    mix(state.heroes.heroPile);
    mix(state.heroes.supply);
  }
  const down = state.valleys.filter((valley) => valley.rot === null);
  if (down.length === 0) return;
  const shown = new Set(state.valleys.filter((valley) => valley.rot !== null).map((v) => v.tile));
  const unknown = Object.keys(VALLEYS).filter((id) => !shown.has(id));
  mix(unknown);
  down.forEach((valley, at) => (valley.tile = unknown[at]));
}

// The final reward of seat `me`: +1 for the single winner, -1/(n-1) for each loser, winners of a shared victory split
// what the losers pay, and STALL_PENALTY for everyone when nobody finished (research/ai-training.md 3.4).
export function outcome(state: State, me: number): number {
  const n = state.players.length;
  if (!state.over || state.finished.length === 0) return STALL_PENALTY;
  if (state.winner !== null) return state.winner === me ? 1 : -1 / (n - 1);
  const k = state.finished.length;

  return state.finished.includes(me) ? (n - k) / (k * (n - 1)) : -1 / (n - 1);
}

// The potential of the progress bonus: my progress minus the average progress of the others. A function of the
// position only, so it cannot change which strategy is best (Ng, Harada and Russell 1999).
export function potential(state: State, me: number): number {
  const others = state.players.length - 1;
  let theirs = 0;
  for (let seat = 0; seat < state.players.length; seat++)
    if (seat !== me) theirs += progress(state, seat);

  return progress(state, me) - theirs / Math.max(1, others);
}

// Scores the position each action leads to for the acting player: the network's output plus the shaping share of the
// progress lead, averaged over `options.samples` shuffles of the hidden cards. The positions returned are the first
// shuffle's.
export function scoreActions(state: State, actions: Action[], options: NeuralOptions): Scored {
  const me = actor(state);
  const { children, inputs } = afterstates(state, actions);
  const score = (found: number[], at: number, child: State): number =>
    found[at] + (options.shaping === 0 ? 0 : options.shaping * potential(child, me));
  const first = inputs.map((input) => predict(options.net, input));
  const scores = inputs.map((_, at) => score(first, at, children[at]));
  for (let sample = 1; sample < options.samples; sample++) {
    const more = afterstates(state, actions, sample);
    const found = more.inputs.map((input) => predict(options.net, input));
    more.inputs.forEach((_, at) => (scores[at] += score(found, at, more.children[at])));
  }
  if (options.samples > 1) scores.forEach((_, at, list) => (list[at] /= options.samples));

  return { actions: actions, inputs: inputs, scores: scores, children: children };
}

// The reward of the acting player after `action` and a game played out by `policy` in every seat. Everything the
// player cannot know is reshuffled from `seed`, including the opponents' hands, and the game's own luck restarts
// from it, so rollouts with the same seed give different actions the same luck. With `cut`, the rollout stops
// `cut.rounds` rounds later and `cut.value` scores the position for the player instead (a truncated rollout).
export function rolloutValue(
  state: State,
  action: Action,
  seed: number,
  cap: number,
  policy: (state: State) => Action,
  cut: { rounds: number; value: (state: State, me: number) => number } | null = null,
): number {
  const me = actor(state);
  const copy = cloneState(state);
  const random = seededRandom(seed);
  hide(copy, me, random);
  copy.players.forEach((player, at) => {
    if (at === me) return;
    const pool = [...player.hand, ...player.draw];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    player.hand = pool.slice(0, player.hand.length);
    player.draw = pool.slice(player.hand.length);
  });
  copy.seed = Math.floor(random() * 2 ** 32);
  applyAction(copy, action, true);
  const stop = cut ? Math.min(cap, state.round + cut.rounds) : cap;
  while (!copy.over && copy.round <= stop) applyAction(copy, policy(copy), true);
  if (cut && !copy.over && copy.round <= cap) return cut.value(copy, me);

  return outcome(copy, me);
}

// A fast seeded random number source (mulberry32).
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;

  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The place of `action` in `list`, added at the end when the list does not hold it yet.
export function withAction(list: Action[], action: Action): number {
  const wanted = keyOf(action);
  const found = list.findIndex((other) => keyOf(other) === wanted);
  if (found >= 0) return found;
  list.push(action);

  return list.length - 1;
}

// --- private helpers ---

function argmax(values: number[]): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;

  return best;
}

// The cards of `hand` left after taking out `discard`, one copy per copy discarded.
function keptCards(hand: string[], discard: string[]): string[] {
  const left = [...hand];
  for (const id of discard) {
    const at = left.indexOf(id);
    if (at >= 0) left.splice(at, 1);
  }

  return left;
}

// The same text for the same action, whatever the order of its fields and card lists.
function keyOf(action: Action): string {
  const fields = action as Record<string, unknown>;

  return Object.keys(fields)
    .sort()
    .map((name) => {
      const value = fields[name];
      const text = Array.isArray(value) ? value.map((item) => JSON.stringify(item)).sort() : value;

      return `${name}=${JSON.stringify(text)}`;
    })
    .join("|");
}

// The best score the bot can reach from `node` with more actions of its own this turn, or -Infinity when the turn
// is over. Follows the SEARCH_WIDTH best actions at each step while the budget lasts.
function lookAhead(
  node: State,
  me: number,
  options: NeuralOptions,
  depth: number,
  budget: { left: number },
): number {
  const mine = !node.over && node.current === me && actor(node) === me;
  if (!mine || depth > SEARCH_DEPTH || budget.left <= 0) return -Infinity;
  const legal = candidates(node);
  budget.left -= legal.length;
  const scored = scoreActions(node, legal, options);
  const order = ranked(scored.scores);
  let best = scored.scores[order[0]];
  for (const at of order.slice(0, SEARCH_WIDTH)) {
    if (budget.left <= 0) break;
    if (legal[at].t === "end") continue;
    best = Math.max(best, lookAhead(scored.children[at], me, options, depth + 1, budget));
  }

  return best;
}

// Whether the network may overrule the guide's action of type `kind` in this game (see NeuralOptions).
function opensTo(kinds: string[], kind: string, state: State): boolean {
  if (kinds.includes(kind)) return true;
  if (kinds.includes(`${kind}@nomuisca`) && !state.map.sets.includes("muisca")) return true;

  return kinds.includes(`${kind}@base`) && state.map.sets.every((set) => set === "base");
}

// Indices of `values`, highest value first.
function ranked(values: number[]): number[] {
  return values.map((_, at) => at).sort((a, b) => values[b] - values[a]);
}

// The guide's choice, or the network's best other candidate when it scores higher by more than ROLLOUT_MARGIN and
// `options.rollouts` paired rollouts by the guide favour it by more than SWITCH_LEAD on average.
function rolloutSearch(
  state: State,
  scored: Scored,
  proposed: number,
  options: NeuralOptions,
): number {
  let challenger = -1;
  scored.scores.forEach((score, at) => {
    if (at !== proposed && (challenger < 0 || score > scored.scores[challenger])) challenger = at;
  });
  if (challenger < 0 || scored.scores[challenger] - scored.scores[proposed] <= ROLLOUT_MARGIN)
    return proposed;
  const guide = options.guide;
  if (!guide) return proposed;
  const params = guideParams(guide.name);
  const policy = (node: State): Action => chooseAction(node, guide.name, params);
  const random = seededRandom(stateSeed(state));
  let lead = 0;
  for (let k = 0; k < options.rollouts; k++) {
    const seed = Math.floor(random() * 2 ** 32);
    lead +=
      rolloutValue(state, scored.actions[challenger], seed, ROLLOUT_CAP, policy) -
      rolloutValue(state, scored.actions[proposed], seed, ROLLOUT_CAP, policy);
  }

  return lead / options.rollouts > SWITCH_LEAD ? challenger : proposed;
}

// The first action of the best line found by looking further ahead from the best-scored actions.
function searchTurn(scored: Scored, me: number, options: NeuralOptions): number {
  const order = ranked(scored.scores);
  const budget = { left: options.search - scored.actions.length };
  let best = order[0];
  let bestValue = scored.scores[best];
  for (const at of order.slice(0, SEARCH_WIDTH)) {
    const ahead = lookAhead(scored.children[at], me, options, 1, budget);
    const value = Math.max(scored.scores[at], ahead);
    if (value > bestValue) {
      bestValue = value;
      best = at;
    }
  }

  return best;
}

function softmaxDraw(scores: number[], temperature: number, random: () => number): number {
  const top = Math.max(...scores);
  const weights = scores.map((score) => Math.exp((score - top) / temperature));
  let roll = random() * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0) return i;
  }

  return weights.length - 1;
}

// A hash of the public course of the game, so the same position always hides its secrets the same way.
function stateSeed(state: State): number {
  let hash = 2166136261;
  const mix = (n: number): void => {
    hash = Math.imul(hash ^ n, 16777619) >>> 0;
  };
  mix(state.seed);
  mix(state.round);
  mix(state.current);
  for (const player of state.players) {
    mix(player.hand.length);
    mix(player.draw.length);
    mix(player.discard.length);
    mix(player.played.length);
    for (const piece of player.pieces) for (const char of piece.hex ?? "") mix(char.charCodeAt(0));
  }
  mix(state.turn.active ? state.turn.active.left : -1);
  mix(state.turn.pending.length);

  return hash;
}
