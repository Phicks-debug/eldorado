// A bun worker that plays games for the neural bot's trainer and its test. It receives the networks, then batches of
// games to play, and answers each batch with the results and the packed records of the recorded seats.
import { seededRandom } from "../bot/neural/player.ts";
import type { NeuralOptions } from "../bot/neural/player.ts";
import type { Net } from "../bot/neural/net.ts";
import { fitSetup, modulesLabel, playRecorded } from "./net-games.ts";
import type { Modules, Seat } from "./net-games.ts";

declare const self: Worker;

// A seat as the main thread names it: a scripted bot, the current network, or network number `pool` of the pool.
// `teacher` names the scripted bot whose choices a network seat records (DAgger), or null to record its own.
export type SeatSpec =
  | { kind: "script"; name: string; noise: number }
  | { kind: "net"; pool: number | null; teacher: string | null };

// `share` is the chance that a decision of a recorded seat is kept. A `temperature` above 0 makes the current network
// draw its actions from the softmax of its scores divided by it instead of playing the best.
export interface Job {
  map: string;
  modules: Modules;
  seats: SeatSpec[];
  seed: number;
  cap: number;
  record: boolean[];
  share: number;
  temperature: number;
}

export interface NetMessage {
  sizes: number[];
  weights: Float32Array[];
  biases: Float32Array[];
}

export type ToWorker =
  | {
      type: "nets";
      current: NetMessage;
      pool: NetMessage[];
      shaping: number;
      search: number;
      guide: NeuralOptions["guide"];
      samples: number;
      rollouts: number;
    }
  | { type: "games"; jobs: Job[] };

// How one game ended. `setup` names the modules it was played with (modulesLabel), which can be fewer than the
// job asked for when the map cannot hold one.
export interface GameOutcome {
  job: Job;
  setup: string;
  over: boolean;
  winner: number | null;
  rounds: number;
}

// The recorded decisions of a batch, packed. Candidate c uses entries `offsets[c]` to `offsets[c + 1]` of `index`
// and `value`. Decision d has candidates `starts[d]` to `starts[d + 1]`, played `chosen[d]` (counted from its first
// candidate), the guide proposed `proposed[d]` (-1 for none), and its seat ended the game with `results[d]`.
export interface FromWorker {
  type: "done";
  games: GameOutcome[];
  offsets: Int32Array;
  index: Uint16Array;
  value: Float32Array;
  starts: Int32Array;
  chosen: Int32Array;
  proposed: Int32Array;
  results: Float32Array;
  potentials: Float32Array;
}

let current: Net | null = null;
let pool: Net[] = [];
let shaping = 0;
let search = 0;
let samples = 1;
let rollouts = 0;
let guide: NeuralOptions["guide"] = null;
let random = seededRandom(Math.floor(Math.random() * 2 ** 32));

self.onmessage = (event: MessageEvent<ToWorker>): void => {
  const message = event.data;
  if (message.type === "nets") {
    current = toNet(message.current);
    pool = message.pool.map(toNet);
    shaping = message.shaping;
    search = message.search;
    samples = message.samples;
    rollouts = message.rollouts;
    guide = message.guide;
    return;
  }
  random = seededRandom(message.jobs[0]?.seed ?? 0);
  const games: GameOutcome[] = [];
  const offsets: number[] = [0];
  const index: number[] = [];
  const value: number[] = [];
  const starts: number[] = [0];
  const chosen: number[] = [];
  const proposed: number[] = [];
  const results: number[] = [];
  const potentials: number[] = [];
  for (const job of message.jobs) {
    const seats = job.seats.map((spec) => toSeat(spec, job.temperature));
    const { map, modules } = fitSetup(job.map, job.modules);
    const played = playRecorded(
      map,
      modules,
      seats,
      job.seed,
      job.cap,
      job.record,
      job.share,
      random,
    );
    games.push({
      job: job,
      setup: modulesLabel(modules),
      over: played.over,
      winner: played.winner,
      rounds: played.rounds,
    });
    played.groups.forEach((list, seat) => {
      for (const group of list) {
        for (const input of group.inputs) {
          for (let k = 0; k < input.index.length; k++) {
            index.push(input.index[k]);
            value.push(input.value[k]);
          }
          offsets.push(index.length);
        }
        starts.push(offsets.length - 1);
        chosen.push(group.chosen);
        proposed.push(group.proposed);
        results.push(played.results[seat]);
        potentials.push(group.potential);
      }
    });
  }
  const reply: FromWorker = {
    type: "done",
    games: games,
    offsets: Int32Array.from(offsets),
    index: Uint16Array.from(index),
    value: Float32Array.from(value),
    starts: Int32Array.from(starts),
    chosen: Int32Array.from(chosen),
    proposed: Int32Array.from(proposed),
    results: Float32Array.from(results),
    potentials: Float32Array.from(potentials),
  };
  self.postMessage(reply);
};

// --- private helpers ---

function toNet(message: NetMessage): Net {
  return {
    sizes: message.sizes,
    weights: message.weights,
    biases: message.biases,
    act: message.sizes.slice(1).map((size) => new Float32Array(size)),
  };
}

function toSeat(spec: SeatSpec, temperature: number): Seat {
  if (spec.kind === "script") return spec;
  const net = spec.pool === null ? current : pool[spec.pool];
  if (!net) throw new Error("the worker has no network for this seat");
  const options: NeuralOptions = {
    net: net,
    shaping: shaping,
    temperature: spec.pool === null ? temperature : 0,
    random: random,
    search: spec.pool === null ? search : 0,
    guide: guide,
    samples: samples,
    rollouts: rollouts,
  };

  return { kind: "net", options: options, teacher: spec.teacher };
}
