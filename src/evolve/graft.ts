// Breeding brains that were never related. Crossover assumes that neuron 7 of one parent does the job of neuron 7 of the other,
// which holds inside one family and not between a track racer and an open-world driver: mixing their weights breaks both.
// A graft keeps every parent whole, side by side in one bigger brain (no connections between them yet), and breeds only how
// they share the wheel. With one parent's outputs at 1 and the others at 0 the child is exactly that parent, so the best parent
// is always within reach; training afterwards is free to grow connections between them.
import type { BrainSnapshot } from "../core";

/** How one parent takes part in the child. */
export type GraftGene = {
  /** How strongly it steers, accelerates, brakes and reverses. */
  output: [number, number, number, number];
  /** How strongly its senses reach it (1: as it was bred). */
  drive: number;
  /** Added to its neurons while a flag or waypoint is held (input 1, the mission's strength): positive wakes it, negative hushes it. */
  gate: number;
};
export const ONE = (gain = 1): GraftGene => ({ output: [gain, gain, gain, gain], drive: 1, gate: 0 });
/** Numbers per parent when the genes are flattened for a search. */
export const GENES = 6;
export const flatten = (genes: GraftGene[]): number[] => genes.flatMap((g) => [...g.output, g.drive, g.gate]);
export const unflatten = (v: ArrayLike<number>): GraftGene[] => Array.from({ length: v.length / GENES }, (_, k) => ({
  output: [v[k * GENES], v[k * GENES + 1], v[k * GENES + 2], v[k * GENES + 3]], drive: v[k * GENES + 4], gate: v[k * GENES + 5],
}));

export function graft(parents: BrainSnapshot[], genes: GraftGene[]): BrainSnapshot {
  if (parents.length < 2 || parents.length !== genes.length) throw new Error("a graft needs two or more parents and a gene for each");
  const inputs = parents[0].inputCount;
  if (parents.some((p) => p.inputCount !== inputs)) throw new Error("the parents must read the same inputs");
  const hidden = parents.reduce((a, p) => a + p.hiddenCount, 0), outputs = 4;
  const inputWeights = new Array<number>(hidden * inputs).fill(0), recurrentWeights = new Array<number>(hidden * hidden).fill(0);
  const outputWeights = new Array<number>(outputs * hidden).fill(0), bias = new Array<number>(hidden).fill(0);
  let offset = 0;
  parents.forEach((p, k) => {
    const h = p.hiddenCount, g = genes[k];
    for (let n = 0; n < h; n += 1) {
      const at = offset + n;
      for (let i = 0; i < inputs; i += 1) inputWeights[at * inputs + i] = p.inputWeights[n * inputs + i] * g.drive + (i === 1 ? g.gate : 0);
      for (let m = 0; m < h; m += 1) recurrentWeights[at * hidden + offset + m] = p.recurrentWeights[n * h + m];
      for (let o = 0; o < outputs; o += 1) outputWeights[o * hidden + at] = (p.outputWeights[o * h + n] ?? 0) * g.output[o];
      bias[at] = p.bias[n];
    }
    offset += h;
  });
  return { ...parents[0], hiddenCount: hidden, inputWeights, recurrentWeights, outputWeights, bias };
}
