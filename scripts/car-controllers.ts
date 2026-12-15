// Ways of making more of brains without training them: several "flies" at one wheel, and edits to a brain's weights.
import { SpikingNetwork, type Action, type BrainSnapshot } from "../src/core";
import { Swarm } from "../src/evolve/swarm";

/**
 * Small software layers around any brain (car-improve.ts). All are off when absent.
 *  - lead: the clearance senses are pushed ahead by this many ticks along their recent slope (a rate term, as in a PD controller;
 *    it makes up for the delay between a picture and the wheels moving).
 *  - inSmooth: share of the last clearance reading kept each tick (frame averaging inside the brain's input).
 *  - steerSmooth: share of the last steering kept (less weaving).
 *  - governor: throttle is cut by this much times the square of how close the nearest thing ahead is.
 */
export type Extras = { lead?: number; inSmooth?: number; steerSmooth?: number; governor?: number };
/**
 * One voice in a "mix": brain number `brain` of the trick's list, optionally seen in the mirror, counting `weight` (default 1).
 * `when`: always; only when something is close ahead ("close"); only when the way is clear ("clear"). The change between the two
 * is smooth: how close is read from the clearance ahead, 0 below `lo` and 1 above `hi`.
 */
export type Part = { brain: number; mirror?: boolean; weight?: number; when?: "always" | "close" | "clear" };
export type Trick = { trick: "mirror" | "swarm" | "thirds" | "zoom" | "centre" | "plain" | "mix"; brains: BrainSnapshot[]; k?: number; extras?: Extras; plan?: Part[]; lo?: number; hi?: number };

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
type Driver = { inputCount: number; step(s: number[]): Action; reset(): void };

/** The 19 inputs as in a mirror: sectors left for right, bearings and the last steering with the other sign. */
export const mirrored = (s: ArrayLike<number>): number[] => {
  const m = Array.from(s);
  for (let k = 0; k < 9; k += 1) m[2 + k] = s[10 - k];
  m[0] = -s[0]; m[12] = -s[12]; m[15] = -s[15];
  return m;
};

/** Averages of what several flies want; `weights` say how much each counts this tick. */
const blend = (actions: Action[], weights: number[]): Action => {
  const total = weights.reduce((a, w) => a + w, 0), mean = (f: (a: Action) => number): number => actions.reduce((sum, a, i) => sum + weights[i] * f(a), 0) / total;
  return { steer: mean((a) => a.steer), throttle: mean((a) => a.throttle), brake: mean((a) => a.brake), reverse: mean((a) => a.reverse ?? 0) };
};

/** The clearance senses: nine sectors and the sonar. */
const CLEARANCE = [2, 3, 4, 5, 6, 7, 8, 9, 10, 17];
function withExtras(inner: Driver, extras: Extras | undefined): Driver {
  if (!extras || !Object.values(extras).some((v) => v)) return inner;
  const { lead = 0, inSmooth = 0, steerSmooth = 0, governor = 0 } = extras;
  let kept: number[] | null = null, previous: number[] | null = null, slope: number[] = [], steer = 0;
  return {
    inputCount: inner.inputCount,
    reset: () => { inner.reset(); kept = null; previous = null; slope = []; steer = 0; },
    step: (input) => {
      const s = input.slice();
      if (inSmooth > 0) { kept ??= s.slice(); for (const i of CLEARANCE) { kept[i] = inSmooth * kept[i] + (1 - inSmooth) * s[i]; s[i] = kept[i]; } }
      if (lead > 0) {
        previous ??= s.slice();
        for (const i of CLEARANCE) { slope[i] = 0.85 * (slope[i] ?? 0) + 0.15 * (s[i] - previous[i]); previous[i] = s[i]; s[i] = clamp(s[i] + lead * slope[i], 0, 1); }
      }
      const a = inner.step(s);
      const ahead = Math.max(s[5], s[6], s[7], s[17]);
      steer = steerSmooth > 0 ? steerSmooth * steer + (1 - steerSmooth) * a.steer : a.steer;
      return { ...a, steer, throttle: governor > 0 ? a.throttle * (1 - governor * ahead * ahead) : a.throttle };
    },
  };
}

export function trickDriver(trick: Trick): Driver { return withExtras(rawTrickDriver(trick), trick.extras); }

function rawTrickDriver({ trick, brains, k = 0.5, plan, lo = 0.3, hi = 0.7 }: Trick): Driver {
  if (trick === "swarm") return new Swarm(brains) as unknown as Driver;
  if (trick === "mix") {
    // Hybrids: voices that may be different brains, the mirror image of a brain, or the same brain twice; every voice is stepped every tick
    // (so that its inner state keeps up) and the weights say whose answer counts.
    const parts = plan ?? [], voices = parts.map((p) => SpikingNetwork.fromJSON(brains[p.brain]));
    return {
      inputCount: brains[0].inputCount,
      reset: () => voices.forEach((n) => n.reset()),
      step: (s) => {
        const close = clamp((Math.max(s[5], s[6], s[7], s[17]) - lo) / Math.max(1e-6, hi - lo), 0, 1);
        const actions = parts.map((p, i) => {
          const a = voices[i].step(p.mirror ? mirrored(s) : s);
          return p.mirror ? { ...a, steer: -a.steer } : a;
        });
        const weights = parts.map((p) => (p.weight ?? 1) * (p.when === "close" ? close : p.when === "clear" ? 1 - close : 1));
        return blend(actions, weights.some((w) => w > 1e-9) ? weights : weights.map(() => 1));
      },
    };
  }
  const copies = trick === "mirror" ? 2 : trick === "centre" || trick === "plain" ? 1 : 3;
  const nets = Array.from({ length: copies }, () => SpikingNetwork.fromJSON(brains[0]));
  const step = (s: number[]): Action => {
    if (trick === "mirror") {
      // A fly and its mirror image: what one does with the mirrored world, steered back, must agree with the other.
      const a = nets[0].step(s), b = nets[1].step(mirrored(s));
      return blend([a, { ...b, steer: -b.steer }], [1, 1]);
    }
    if (trick === "plain") return nets[0].step(s);
    if (trick === "centre") {
      // The brain, plus the insect's centring reflex: drift away from whichever side looms closer.
      const a = nets[0].step(s), left = (s[2] + s[3] + s[4] + s[5]) / 4, right = (s[7] + s[8] + s[9] + s[10]) / 4;
      return { ...a, steer: clamp(a.steer + k * (left - right), -1, 1) };
    }
    // Three flies, each with its own part of the view: left, middle, right.
    const views = [0, 1, 2].map((fly) => {
      const view = s.slice();
      for (let sector = 0; sector < 9; sector += 1) {
        // "thirds": it sees its own three sectors, the rest reads as clear. "zoom": its five sectors stretched over all nine.
        if (trick === "thirds") view[2 + sector] = sector >= 3 * fly && sector < 3 * fly + 3 ? s[2 + sector] : 0;
        else { const at = 2 * fly + sector / 2, low = Math.floor(at), high = Math.min(8, low + 1); view[2 + sector] = s[2 + low] + (at - low) * (s[2 + high] - s[2 + low]); }
      }
      return view;
    });
    const actions = views.map((view, fly) => nets[fly].step(view));
    // The fly that sees something close has the louder voice.
    return blend(actions, views.map((view) => 1 + 4 * Math.max(...view.slice(2, 11)) ** 2));
  };
  return { inputCount: brains[0].inputCount, step, reset: () => nets.forEach((n) => n.reset()) };
}

// ---------------------------------------------------------------- edits to the weights

/** Turn one neuron's say up or down (0 = removed): what it sends to the outputs and to the other neurons. */
export function scaleNeuron(brain: BrainSnapshot, neuron: number, scale: number): BrainSnapshot {
  const h = brain.hiddenCount, outputWeights = [...brain.outputWeights], recurrentWeights = [...brain.recurrentWeights];
  for (let o = 0; o < outputWeights.length / h; o += 1) outputWeights[o * h + neuron] *= scale;
  for (let n = 0; n < h; n += 1) recurrentWeights[n * h + neuron] *= scale;
  return { ...brain, outputWeights, recurrentWeights };
}

/** "Abliteration": take a direction of neural activity out of what the outputs can hear. */
export function removeDirection(brain: BrainSnapshot, direction: number[]): BrainSnapshot {
  const h = brain.hiddenCount, length = Math.hypot(...direction), d = direction.map((v) => v / length), outputWeights = [...brain.outputWeights];
  for (let o = 0; o < outputWeights.length / h; o += 1) {
    let along = 0;
    for (let n = 0; n < h; n += 1) along += outputWeights[o * h + n] * d[n];
    for (let n = 0; n < h; n += 1) outputWeights[o * h + n] -= along * d[n];
  }
  return { ...brain, outputWeights };
}

/** A volume knob for each of the 19 senses and each of the 4 outputs; `knobs` are logarithms, all 0 = the brain as it is. */
export function knobbed(brain: BrainSnapshot, knobs: ArrayLike<number>): BrainSnapshot {
  const h = brain.hiddenCount, inputs = brain.inputCount;
  return {
    ...brain,
    inputWeights: brain.inputWeights.map((w, i) => w * Math.exp(knobs[i % inputs])),
    outputWeights: brain.outputWeights.map((w, i) => w * Math.exp(knobs[inputs + Math.floor(i / h)])),
  };
}
