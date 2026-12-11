// Games for training and testing the neural bot: maps by name, seats that are a network or a scripted bot, and one
// recorded game. A recorded decision keeps what the player would see after each candidate action and which one was
// played, so the same record serves imitation (copy the scripted bot) and policy gradient (reinforce what won).
import { STRATEGIES, chooseAction } from "../bot/bot.ts";
import type { Sparse } from "../bot/neural/encode.ts";
import {
  afterstates,
  candidates,
  decide,
  outcome,
  potential,
  withAction,
} from "../bot/neural/player.ts";
import type { NeuralOptions } from "../bot/neural/player.ts";
import {
  DEFAULT_RULINGS,
  actor,
  applyAction,
  createGame,
  legalActions,
  setupProblem,
} from "../engine/game.ts";
import type { Action, State } from "../engine/game.ts";
import type { GameMap, MapDef } from "../engine/map.ts";
import { officialMap } from "../engine/maps.ts";
import { gameMap, generateMap } from "../mapgen/generate.ts";

// Candidate maps the generator builds and measures for one generated map.
const GENERATOR_ATTEMPTS = 20;
// Actions after which a game counts as stalled whatever the round, so a looping bot cannot hang a worker.
const MAX_ACTIONS = 20000;

// Official maps the network trains on. `serpentine` and `swamplands` are kept for the final test.
export const TRAINING_MAPS = [
  "first-game",
  "hills-of-gold",
  "home-stretch",
  "winding-paths",
  "witch-s-cauldron",
];
export const HELD_OUT_MAPS = ["serpentine", "swamplands"];
// Seeds of generated maps: training, selection of checkpoints, and the final test A2. The ranges never overlap.
export const GENERATED_TRAINING = { first: 1, count: 400 };
export const GENERATED_SELECTION = { first: 10001, count: 10 };
export const GENERATED_FINAL = { first: 20001, count: 20 };
// Added 2026-12-09 after the first sets were looked at too often: 40 selection maps and a fresh final set, run once.
export const GENERATED_SELECTION_40 = { first: 30001, count: 40 };
export const GENERATED_FINAL_2 = { first: 40001, count: 20 };
export const GENERATED_FINAL_3 = { first: 60001, count: 20 };
// Generated maps with expansion pieces, named "gen:<seed>:<layout>": h lays Heroes & Hexes tiles, m Dangers & Muisca
// pieces, hm both. Fewer seeds than base maps, because each one takes seconds to generate. Final test: the same
// layouts on seeds from GENERATED_FINAL.
export const LAYOUTS = ["h", "m", "hm"];
// In games with random modules (trainingSetup's `wide`): the chance of caves and of each expansion module.
const CAVES_CHANCE = 0.8;
const MODULE_CHANCE = 0.35;
// Round 4 widened the training seeds of each layout from 20 to 200 maps.
export const LAYOUT_TRAINING = { first: 1, count: 200 };
export const MODULE_NAMES = ["caves", "heroes", "muisca", "dragons", "treasures", "mysteries"];
export const BASE_WITH_CAVES: Modules = {
  caves: true,
  heroes: false,
  muisca: false,
  dragons: false,
  treasures: false,
  mysteries: false,
};

// The modules of one game: the base game's caves and the expansion modules.
export interface Modules {
  caves: boolean;
  heroes: boolean;
  muisca: boolean;
  dragons: boolean;
  treasures: boolean;
  mysteries: boolean;
}

// One seat: a scripted bot by name (with `noise`, the chance it plays a random legal action) or a network. A network
// with a `teacher` records the teacher's choice in the positions the network reaches, not its own (DAgger).
export type Seat =
  | { kind: "script"; name: string; noise: number }
  | { kind: "net"; options: NeuralOptions; teacher: string | null };

// One recorded decision: what the player saw after each candidate, the one played, the guide's proposal (-1 for
// none), and the progress lead before it.
export interface Group {
  inputs: Sparse[];
  chosen: number;
  proposed: number;
  potential: number;
}

export interface PlayedGame {
  over: boolean;
  winner: number | null;
  rounds: number;
  // Indexed by seat: the recorded decisions and the seat's final reward.
  groups: Group[][];
  results: number[];
}

const defCache = new Map<string, MapDef>();
const mapCache = new Map<string, GameMap>();

// The guide from command line words (--guide balanced --bonus 2 --kinds buy,end, or --guide balanced:1000 for more
// search nodes): a scripted bot whose choice gets a
// score bonus, optionally only open to overruling at decisions where its choice is of the listed action types.
export function guideFrom(
  name: string | undefined,
  bonus: string | undefined,
  kinds: string | undefined,
): NeuralOptions["guide"] {
  if (!name) return null;
  const base = name.split(":")[0];
  if (!Object.hasOwn(STRATEGIES, base) || base === "neural")
    throw new Error(`unknown guide bot ${name}`);

  return { name: name, bonus: Number(bonus ?? 2), kinds: kinds ? kinds.split(",") : null };
}

// The map and modules a game is played with. A module the map cannot hold is left out (the hero tavern does not fit,
// too few terrain tiles for dragons or treasures), and the modules of the map's own pieces are switched on.
export function fitSetup(name: string, wanted: Modules): { map: GameMap; modules: Modules } {
  let heroes = wanted.heroes;
  let map: GameMap;
  try {
    map = mapByName(name, heroes);
  } catch {
    heroes = false;
    map = mapByName(name, false);
  }
  const modules: Modules = {
    caves: wanted.caves,
    heroes: heroes || map.sets.includes("heroes"),
    muisca: wanted.muisca || map.sets.includes("muisca"),
    dragons: wanted.dragons && setupProblem(map, 2, true, false) === null,
    treasures: wanted.treasures && setupProblem(map, 2, false, true) === null,
    mysteries: wanted.mysteries,
  };

  return { map: map, modules: modules };
}

// A map by name: an official map id, "gen:<seed>" for a generated base-game map, or "gen:<seed>:<layout>" for one
// with expansion pieces (LAYOUTS). With `heroes` the hero tavern is added; throws when it does not fit.
export function mapByName(name: string, heroes: boolean): GameMap {
  const key = `${name}|${heroes}`;
  const cached = mapCache.get(key);
  if (cached) return cached;
  let def = defCache.get(name);
  if (!def) {
    const [kind, seed, layout = ""] = name.split(":");
    def =
      kind === "gen"
        ? generateMap({
            seed: Number(seed),
            attempts: GENERATOR_ATTEMPTS,
            heroes: layout.includes("h"),
            muisca: layout.includes("m"),
          }).def
        : officialMap(name);
    defCache.set(name, def);
  }
  const map = gameMap(def, heroes);
  mapCache.set(key, map);

  return map;
}

// "caves+heroes" for a set of modules, "base" when none is on.
export function modulesLabel(modules: Modules): string {
  const on = MODULE_NAMES.filter((name) => modules[name as keyof Modules]);

  return on.length > 0 ? on.join("+") : "base";
}

// The modules named in "caves+dragons" or "caves,dragons"; "base" for none. Throws on an unknown name.
export function parseModules(text: string): Modules {
  const names = text === "base" ? [] : text.split(/[+,]/);
  for (const name of names)
    if (!MODULE_NAMES.includes(name)) throw new Error(`unknown module ${name}`);
  const on = (name: string): boolean => names.includes(name);

  return {
    caves: on("caves"),
    heroes: on("heroes"),
    muisca: on("muisca"),
    dragons: on("dragons"),
    treasures: on("treasures"),
    mysteries: on("mysteries"),
  };
}

// Plays one game with the given modules. A seat with `record[seat]` keeps each of its decisions that had a choice, with
// chance `share`. `cap` is the round after which the game counts as stalled.
export function playRecorded(
  map: GameMap,
  modules: Modules,
  seats: Seat[],
  seed: number,
  cap: number,
  record: boolean[],
  share: number,
  random: () => number,
): PlayedGame {
  const state = createGame(map, {
    players: seats.map((_, at) => ({ name: `seat ${at + 1}`, bot: null })),
    caves: modules.caves,
    seed: seed,
    rulings: DEFAULT_RULINGS,
    log: false,
    heroes: modules.heroes,
    muisca: modules.muisca,
    dragons: modules.dragons,
    treasures: modules.treasures,
    mysteries: modules.mysteries,
  });
  const groups: Group[][] = seats.map(() => []);
  for (let actions = 0; !state.over && state.round <= cap && actions < MAX_ACTIONS; actions++) {
    const me = actor(state);
    const seat = seats[me];
    const keep = record[me] && random() < share;
    const before = keep ? potential(state, me) : 0;
    if (seat.kind === "net") {
      const decision = decide(state, seat.options);
      if (keep && seat.teacher) {
        const group = expertGroup(state, scripted(state, seat.teacher), before);
        if (group) groups[me].push(group);
      } else if (keep && decision.scored)
        groups[me].push({
          inputs: decision.scored.inputs,
          chosen: decision.index,
          proposed: decision.proposed,
          potential: before,
        });
      applyAction(state, decision.action, true);
      continue;
    }
    const expert = scripted(state, seat.name);
    if (keep) {
      const group = expertGroup(state, expert, before);
      if (group) groups[me].push(group);
    }
    // With noise the bot sometimes plays a random action, but the record keeps what it wanted, so a copy of it
    // also learns how it recovers from positions it would not reach by itself.
    const legal = legalActions(state);
    const noisy = seat.noise > 0 && random() < seat.noise;
    applyAction(state, noisy ? legal[Math.floor(random() * legal.length)] : expert, true);
  }

  return {
    over: state.over,
    winner: state.winner,
    rounds: state.round,
    groups: groups,
    results: seats.map((_, at) => outcome(state, at)),
  };
}

// The map and modules of one training game. A share `wide` of the games draws random modules and a share `layouts`
// of those (a third by default) a generated map with expansion pieces; the rest of them split evenly between official
// and generated base maps. The games that are not wide are base games with caves, half on the five official training
// maps and half on generated ones.
export function trainingSetup(
  random: () => number,
  wide: number,
  layouts = 1 / 3,
): { map: string; modules: Modules } {
  const official = (): string => TRAINING_MAPS[Math.floor(random() * TRAINING_MAPS.length)];
  const generated = (): string =>
    `gen:${GENERATED_TRAINING.first + Math.floor(random() * GENERATED_TRAINING.count)}`;
  if (random() >= wide)
    return { map: random() < 0.5 ? official() : generated(), modules: BASE_WITH_CAVES };
  const roll = random();
  const layout = LAYOUTS[Math.floor(random() * LAYOUTS.length)];
  const seed = LAYOUT_TRAINING.first + Math.floor(random() * LAYOUT_TRAINING.count);
  const base = (1 - layouts) / 2;
  const map = roll < base ? official() : roll < 2 * base ? generated() : `gen:${seed}:${layout}`;
  const on = (): boolean => random() < MODULE_CHANCE;

  return {
    map: map,
    modules: {
      caves: random() < CAVES_CHANCE,
      heroes: on(),
      muisca: on(),
      dragons: on(),
      treasures: on(),
      mysteries: on(),
    },
  };
}

// --- private helpers ---

// The candidates of a scripted bot's decision with the action it played, or null when it had no choice.
function expertGroup(state: State, action: Action, before: number): Group | null {
  const list = candidates(state);
  const chosen = withAction(list, action);
  if (list.length < 2) return null;

  return {
    inputs: afterstates(state, list).inputs,
    chosen: chosen,
    proposed: -1,
    potential: before,
  };
}

// The action the scripted bot `name` would play.
function scripted(state: State, name: string): Action {
  if (!Object.hasOwn(STRATEGIES, name)) throw new Error(`unknown bot ${name}`);

  return chooseAction(state, name, STRATEGIES[name]);
}
