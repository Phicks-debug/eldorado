// The neural bot: its hand-written gradients, what its observation may see, and that it only plays legal actions.
import { describe, expect, test } from "bun:test";
import { chooseAction } from "../src/bot/bot.ts";
import { FEATURES, encode } from "../src/bot/neural/encode.ts";
import type { Sparse } from "../src/bot/neural/encode.ts";
import { backprop, createNet, predict, zeroParams } from "../src/bot/neural/net.ts";
import { decide, seededRandom } from "../src/bot/neural/player.ts";
import { DEFAULT_RULINGS, actor, applyAction, createGame } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { mapByName } from "../src/sim/net-games.ts";

describe("neural bot", () => {
  test("hand-written gradients match numeric gradients", () => {
    const net = createNet([12, 7, 5, 1], 3);
    const input = { index: [0, 3, 4, 9, 11], value: [1, 0.5, -0.25, 2, 0.75] };
    const target = 0.3;
    const grads = zeroParams(net);
    backprop(net, input, predict(net, input) - target, grads);
    const loss = (): number => 0.5 * (predict(net, input) - target) ** 2;
    const step = 1e-2;
    let checked = 0;
    net.weights.forEach((w, l) => {
      for (const params of [w, net.biases[l]]) {
        const grad = params === w ? grads.weights[l] : grads.biases[l];
        for (let i = 0; i < params.length; i++) {
          const kept = params[i];
          params[i] = kept + step;
          const up = loss();
          params[i] = kept - step;
          const down = loss();
          params[i] = kept;
          expect(Math.abs(grad[i] - (up - down) / (2 * step))).toBeLessThan(2e-3);
          checked += 1;
        }
      }
    });
    expect(checked).toBe(12 * 7 + 7 + 7 * 5 + 5 + 5 + 1);
  });

  test("the observation is the same whatever the hidden cards, cave tokens and seed are", () => {
    const state = midGame();
    const me = actor(state);
    const before = dense(encode(state, me));
    const random = seededRandom(5);
    const shuffle = (list: string[]): void => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
    };
    shuffle(state.players[me].draw);
    state.players.forEach((player, seat) => {
      if (seat === me) return;
      const unseen = [...player.hand, ...player.draw];
      shuffle(unseen);
      player.hand = unseen.slice(0, player.hand.length);
      player.draw = unseen.slice(player.hand.length);
    });
    const stacks = Object.values(state.caves);
    const tokens = stacks.flat();
    shuffle(tokens);
    for (const stack of stacks) stack.splice(0, stack.length, ...tokens.splice(0, stack.length));
    state.seed = (state.seed + 12345) >>> 0;

    expect(dense(encode(state, me))).toEqual(before);
  });

  test("neural seats pass the engine's legality check on every action", () => {
    const state = newGame(2, 9);
    let actions = 0;
    for (; !state.over && actions < 400; actions++)
      applyAction(state, chooseAction(state, "neural"));

    expect(actions).toBeGreaterThan(50);
  });

  test("a kind written end@base keeps the judge out on maps with expansion pieces", () => {
    const options = {
      net: createNet([FEATURES, 4, 1], 1),
      shaping: 0,
      temperature: 0,
      random: seededRandom(1),
      search: 0,
      samples: 1,
      rollouts: 0,
      guide: { name: "balanced", bonus: 0.05, kinds: ["end@base"] },
    };
    const heroes = createGame(mapByName("gen:1:h", false), {
      players: [0, 1, 2, 3].map((at) => ({ name: `p${at}`, bot: null })),
      caves: true,
      seed: 3,
      rulings: DEFAULT_RULINGS,
      log: false,
    });

    expect(decide(atEnd(newGame(4, 3)), options).scored).not.toBeNull();
    expect(decide(atEnd(heroes), options).scored).toBeNull();
  });

  test("a kind written end@nomuisca keeps the judge out only on maps with Dangers & Muisca pieces", () => {
    const options = {
      net: createNet([FEATURES, 4, 1], 1),
      shaping: 0,
      temperature: 0,
      random: seededRandom(1),
      search: 0,
      samples: 1,
      rollouts: 0,
      guide: { name: "balanced", bonus: 0.05, kinds: ["end@nomuisca"] },
    };
    const on = (map: string): State =>
      createGame(mapByName(map, false), {
        players: [0, 1, 2, 3].map((at) => ({ name: `p${at}`, bot: null })),
        caves: true,
        seed: 3,
        rulings: DEFAULT_RULINGS,
        log: false,
      });

    expect(decide(atEnd(on("gen:1:h")), options).scored).not.toBeNull();
    expect(decide(atEnd(on("gen:1:m")), options).scored).toBeNull();
    expect(decide(atEnd(on("gen:1:hm")), options).scored).toBeNull();
  });
});

// Plays `balanced` until it would end a turn with cards in hand.
function atEnd(state: State): State {
  for (;;) {
    const action = chooseAction(state, "balanced");
    if (action.t === "end" && state.players[actor(state)].hand.length > 0) return state;
    applyAction(state, action, true);
  }
}

function dense(input: Sparse): number[] {
  const out = Array.from({ length: FEATURES }, () => 0);
  for (let k = 0; k < input.index.length; k++) out[input.index[k]] = input.value[k];

  return out;
}

function midGame(): State {
  const state = newGame(4, 4);
  while (state.round < 6) applyAction(state, chooseAction(state, "balanced"), true);

  return state;
}

function newGame(players: number, seed: number): State {
  return createGame(buildMap(officialMap("hills-of-gold")), {
    players: Array.from({ length: players }, (_, at) => ({ name: `p${at}`, bot: null })),
    caves: true,
    seed: seed,
    rulings: DEFAULT_RULINGS,
    log: false,
  });
}
