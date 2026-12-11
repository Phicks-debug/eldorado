// A small fully connected network with ReLU hidden layers and one linear output, written out by hand so it runs in
// bun and in the browser with no dependency. The first layer reads a sparse input and skips inputs past its size, so
// a network for feature layout 1 reads the layout 1 prefix of a layout 2 input. Training uses `backprop` per example
// and `adamStep` per batch; play uses `predict`.
import type { Sparse } from "./encode.ts";

const ADAM_BETA1 = 0.9;
const ADAM_BETA2 = 0.999;
const ADAM_EPSILON = 1e-8;
// About how many inputs of the first layer are non-zero at once (143 on average in a measured game). The first
// layer's starting weights are sized for that count instead of the full input length.
const ACTIVE_INPUTS = 150;

// `weights[l][i * out + j]` joins input i of layer l to its output j. `act` is scratch space for `predict`.
export interface Net {
  sizes: number[];
  weights: Float32Array[];
  biases: Float32Array[];
  act: Float32Array[];
}

// Same shape as the network's numbers: one gradient or one Adam moment per weight.
export interface Params {
  weights: Float32Array[];
  biases: Float32Array[];
}

export interface Adam {
  m: Params;
  v: Params;
  t: number;
}

// The weights file: layer sizes and each layer's numbers as base64 text of 32-bit floats.
export interface NetFile {
  featureVersion: number;
  sizes: number[];
  weights: string[];
  biases: string[];
  meta: Record<string, number | string>;
}

// Adds `gradient` (the loss's derivative by the network's output for this input) times the output's derivative by
// every weight to `grads`.
export function backprop(net: Net, input: Sparse, gradient: number, grads: Params): void {
  const layers = net.sizes.length - 1;
  const acts: Float32Array[] = [];
  let current = firstLayer(net, input, new Float32Array(net.sizes[1]));
  acts.push(current);
  for (let l = 1; l < layers; l++) {
    current = denseLayer(net, l, current, new Float32Array(net.sizes[l + 1]), l < layers - 1);
    acts.push(current);
  }

  let delta = new Float32Array([gradient]);
  for (let l = layers - 1; l >= 1; l--) {
    const below = acts[l - 1];
    const outs = net.sizes[l + 1];
    const ins = net.sizes[l];
    const w = net.weights[l];
    const gw = grads.weights[l];
    const gb = grads.biases[l];
    const next = new Float32Array(ins);
    for (let j = 0; j < outs; j++) gb[j] += delta[j];
    for (let i = 0; i < ins; i++) {
      const a = below[i];
      let back = 0;
      const row = i * outs;
      for (let j = 0; j < outs; j++) {
        gw[row + j] += a * delta[j];
        back += w[row + j] * delta[j];
      }
      next[i] = a > 0 ? back : 0;
    }
    delta = next;
  }
  const hidden = net.sizes[1];
  const g0 = grads.weights[0];
  for (let j = 0; j < hidden; j++) grads.biases[0][j] += delta[j];
  for (let k = 0; k < input.index.length; k++) {
    if (input.index[k] >= net.sizes[0]) continue;
    const row = input.index[k] * hidden;
    const x = input.value[k];
    for (let j = 0; j < hidden; j++) g0[row + j] += x * delta[j];
  }
}

// One Adam update with the summed gradients of a batch of `count` examples.
export function adamStep(net: Net, grads: Params, adam: Adam, rate: number, count: number): void {
  adam.t += 1;
  const fix1 = 1 - ADAM_BETA1 ** adam.t;
  const fix2 = 1 - ADAM_BETA2 ** adam.t;
  const scale = 1 / count;
  const update = (p: Float32Array, g: Float32Array, m: Float32Array, v: Float32Array): void => {
    for (let i = 0; i < p.length; i++) {
      const gi = g[i] * scale;
      m[i] = ADAM_BETA1 * m[i] + (1 - ADAM_BETA1) * gi;
      v[i] = ADAM_BETA2 * v[i] + (1 - ADAM_BETA2) * gi * gi;
      p[i] -= (rate * (m[i] / fix1)) / (Math.sqrt(v[i] / fix2) + ADAM_EPSILON);
    }
  };
  for (let l = 0; l < net.weights.length; l++) {
    update(net.weights[l], grads.weights[l], adam.m.weights[l], adam.v.weights[l]);
    update(net.biases[l], grads.biases[l], adam.m.biases[l], adam.v.biases[l]);
  }
}

// A network with random weights (He initialisation) from a seed.
export function createNet(sizes: number[], seed: number): Net {
  let state = seed >>> 0;
  const uniform = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const net = emptyNet(sizes);
  net.weights.forEach((w, l) => {
    const spread = Math.sqrt(6 / (l === 0 ? Math.min(sizes[0], ACTIVE_INPUTS) : sizes[l]));
    for (let i = 0; i < w.length; i++) w[i] = (uniform() * 2 - 1) * spread;
  });

  return net;
}

export function createAdam(net: Net): Adam {
  return { m: zeroParams(net), v: zeroParams(net), t: 0 };
}

export function loadNet(file: NetFile): Net {
  const net = emptyNet(file.sizes);
  file.weights.forEach((text, l) => net.weights[l].set(fromBase64(text)));
  file.biases.forEach((text, l) => net.biases[l].set(fromBase64(text)));

  return net;
}

// The network's output for one input.
export function predict(net: Net, input: Sparse): number {
  const layers = net.sizes.length - 1;
  let current = firstLayer(net, input, net.act[0]);
  for (let l = 1; l < layers; l++)
    current = denseLayer(net, l, current, net.act[l], l < layers - 1);

  return current[0];
}

export function saveNet(
  net: Net,
  featureVersion: number,
  meta: Record<string, number | string>,
): NetFile {
  return {
    featureVersion: featureVersion,
    sizes: net.sizes,
    weights: net.weights.map(toBase64),
    biases: net.biases.map(toBase64),
    meta: meta,
  };
}

export function zeroParams(net: Net): Params {
  return {
    weights: net.weights.map((w) => new Float32Array(w.length)),
    biases: net.biases.map((b) => new Float32Array(b.length)),
  };
}

// --- private helpers ---

function denseLayer(
  net: Net,
  l: number,
  input: Float32Array,
  out: Float32Array,
  relu: boolean,
): Float32Array {
  const ins = net.sizes[l];
  const outs = net.sizes[l + 1];
  const w = net.weights[l];
  out.set(net.biases[l]);
  for (let i = 0; i < ins; i++) {
    const a = input[i];
    if (a === 0) continue;
    const row = i * outs;
    for (let j = 0; j < outs; j++) out[j] += a * w[row + j];
  }
  if (relu) for (let j = 0; j < outs; j++) if (out[j] < 0) out[j] = 0;

  return out;
}

function emptyNet(sizes: number[]): Net {
  const weights: Float32Array[] = [];
  const biases: Float32Array[] = [];
  for (let l = 0; l + 1 < sizes.length; l++) {
    weights.push(new Float32Array(sizes[l] * sizes[l + 1]));
    biases.push(new Float32Array(sizes[l + 1]));
  }

  return {
    sizes: sizes,
    weights: weights,
    biases: biases,
    act: sizes.slice(1).map((size) => new Float32Array(size)),
  };
}

function firstLayer(net: Net, input: Sparse, out: Float32Array): Float32Array {
  const hidden = net.sizes[1];
  const w = net.weights[0];
  out.set(net.biases[0]);
  for (let k = 0; k < input.index.length; k++) {
    if (input.index[k] >= net.sizes[0]) continue;
    const row = input.index[k] * hidden;
    const x = input.value[k];
    for (let j = 0; j < hidden; j++) out[j] += x * w[row + j];
  }
  if (net.sizes.length > 2) for (let j = 0; j < hidden; j++) if (out[j] < 0) out[j] = 0;

  return out;
}

function fromBase64(text: string): Float32Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);

  return new Float32Array(bytes.buffer);
}

function toBase64(values: Float32Array): string {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  let raw = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000));

  return btoa(raw);
}
