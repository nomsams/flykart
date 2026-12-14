// The ideas of car-improve.ts as plain data, so that other scripts can build the same cars. (car-improve.ts has its own copy
// of this block: it was running when this file was made.)
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { DEFAULT_MAP_CAPTAIN, type MapCaptainParams } from "../src/evolve/map-captain";
import type { SenseMemoryOptions } from "../src/evolve/sense-memory";
import { CAR_FRONT } from "./body-trials";
import { loadDriver, SOURCES } from "./car-brains";
import { scaleNeuron, type Extras, type Trick } from "./car-controllers";

export const room = loadDriver(SOURCES.room9) as BrainSnapshot;
export const tuned = loadDriver("runs/car/tricks/knobs.json") as BrainSnapshot;
export const front: SenseMemoryOptions = { ...CAR_FRONT, captain: null, mapCaptain: DEFAULT_MAP_CAPTAIN };

/** One way of running the car: which brain, which wrapper, which front end, what changes in the trial. */
export type Config = { brain: BrainSnapshot; ensemble: "plain" | "mirror" | "zoom" | "centre"; k?: number; extras: Extras; memory: Partial<SenseMemoryOptions>; map: Partial<MapCaptainParams>; spec: Partial<CaseSpec>; kit: Record<string, unknown> };
export const BASELINE: Config = { brain: room, ensemble: "plain", extras: {}, memory: {}, map: {}, spec: {}, kit: {} };
export const driverOf = (c: Config): BrainSnapshot | Trick => c.ensemble === "plain" && !Object.keys(c.extras).length ? c.brain : { trick: c.ensemble, brains: [c.brain], k: c.k, extras: c.extras };
export const specsOf = (c: Config, base: CaseSpec[]): CaseSpec[] => base.map((s) => ({
  ...s, ...c.spec, kit: { ...s.kit!, ...c.kit },
  senseMemory: { ...front, ...c.memory, mapCaptain: { ...DEFAULT_MAP_CAPTAIN, ...c.map } },
}) as CaseSpec);

export type Idea = { id: string; name: string; why: string; recheck?: boolean; apply: (c: Config) => Config };
const idea = (id: string, name: string, why: string, apply: (c: Config) => Config, recheck = false): Idea => ({ id, name, why, apply, recheck });
export const IDEAS: Idea[] = [
  // ---- earlier results that were small and called noise: is there a reason to believe them?
  idea("knobs", "23 volume knobs tuned", "Calibration: the brain was fitted to one simulator; the gains re-centre its senses and outputs on the car's.", (c) => ({ ...c, brain: tuned }), true),
  idea("mirror", "mirror-image twin", "Symmetry: a left-right swapped copy cancels the brain's own sideways habit, like averaging two noisy measurements.", (c) => ({ ...c, ensemble: "mirror" }), true),
  idea("zoom", "three zoomed flies", "Several scales of the same view, averaged: an ensemble of different looks lowers variance.", (c) => ({ ...c, ensemble: "zoom" }), true),
  idea("map8", "finer 8 px map", "A finer map of where it has been wastes less ground; the price is four times the memory.", (c) => ({ ...c, kit: { ...c.kit, mapCell: 8 } }), true),
  idea("cam3", "camera at 10 frames a second", "Latency: the simulator's camera varies from 5 to 10 frames a second, and lag costs about 3 points a tenth of a second (chapter 13).", (c) => ({ ...c, spec: { ...c.spec, camEvery: 3 } }), true),
  idea("keep24", "24 of 48 neurons kept", "Dropout in reverse: the 24 quietest neurons may be adding noise to the 24 that matter.", (c) => ({ ...c, brain: keepLoud(c.brain, 24) }), true),
  // ---- theory-driven new ones
  idea("lead3", "senses pushed ahead 3 ticks", "A rate term (PD control): act on where things will be by the time the wheels respond.", (c) => ({ ...c, extras: { ...c.extras, lead: 3 } })),
  idea("lead6", "senses pushed ahead 6 ticks", "As above, further ahead; too far over-reacts to noise.", (c) => ({ ...c, extras: { ...c.extras, lead: 6 } })),
  idea("steer", "steering smoothed (40 %)", "Weaving costs time and knocks; a low-pass on the wheel removes the fast wobble.", (c) => ({ ...c, extras: { ...c.extras, steerSmooth: 0.4 } })),
  idea("govern", "speed governor", "Stopping distance grows with speed squared, so slow down for what is close ahead.", (c) => ({ ...c, extras: { ...c.extras, governor: 0.5 } })),
  idea("smooth3", "frame averaging 30 %", "Averaging noisy pictures raises the signal; it costs a little lag.", (c) => ({ ...c, memory: { ...c.memory, smoothing: 0.3 } })),
  idea("smooth6", "frame averaging 60 %", "More averaging; more lag.", (c) => ({ ...c, memory: { ...c.memory, smoothing: 0.6 } })),
  idea("centre", "bee centring reflex", "Bees balance what slides past each eye to keep to the middle of a corridor.", (c) => ({ ...c, ensemble: "centre", k: 0.3 })),
  idea("stuck6", "stuck check after 0.2 s", "Detect a jam sooner and back out sooner.", (c) => ({ ...c, memory: { ...c.memory, stuckTicks: 6 } })),
  idea("stuck16", "stuck check after 0.5 s", "Fewer false alarms from a gentle touch.", (c) => ({ ...c, memory: { ...c.memory, stuckTicks: 16 } })),
  idea("escape", "escape state machine", "A back-out that remembers which way it was turning, with the sonar as a bumper.", (c) => ({ ...c, memory: { ...c.memory, smartEscape: true } })),
  idea("frontier", "map search by frontiers", "Going to the nearest unexplored edge is the classic way to cover a room.", (c) => ({ ...c, map: { ...c.map, search: "frontier" } })),
  idea("inhib", "covered ground looks blocked (40 %)", "Inhibition of return: push the car toward places it has not been.", (c) => ({ ...c, memory: { ...c.memory, inhibition: 0.4 } })),
];

/** Keep the `keep` neurons that fire most and are heard most (the same rule as car-more.ts, from the weights alone). */
export function keepLoud(brain: BrainSnapshot, keep: number): BrainSnapshot {
  const h = brain.hiddenCount, order = Array.from({ length: h }, (_, n) => ({ n, v: Array.from({ length: 4 }, (_, o) => Math.abs(brain.outputWeights[o * h + n])).reduce((a, b) => a + b, 0) })).sort((a, b) => a.v - b.v);
  return order.slice(0, h - keep).reduce((b, e) => scaleNeuron(b, e.n, 0), brain);
}


export const ENSEMBLES = ["mirror", "zoom", "centre"];
/** Only one ensemble can be the wheel's voice: the one with the biggest gain according to `gain`. */
export function compose(list: Idea[], gain: (i: Idea) => number): Config {
  const ens = list.filter((i) => ENSEMBLES.includes(i.id)).sort((a, c) => gain(c) - gain(a))[0];
  return list.filter((i) => !ENSEMBLES.includes(i.id) || i === ens).reduce((c, i) => i.apply(c), BASELINE);
}
/** The three stacks of car-improve.ts, rebuilt from its recorded numbers. */
export function stackLists(known: (group: string, name: string) => { diff: number } | undefined): [string, Idea[]][] {
  const toConfirm = IDEAS.filter((i) => i.recheck || (known("screen", i.name)?.diff ?? -9) >= 1.5).slice(0, 12);
  const byGain = toConfirm.map((i) => ({ i, r: known("confirm", i.name) })).filter((e) => e.r).map((e) => ({ i: e.i, g: e.r!.diff })).sort((a, c) => c.g - a.g);
  return [
    ["stack A: everything that did not lose on the confirming drives", byGain.filter((e) => e.g >= 0.5).map((e) => e.i)],
    ["stack B: only the three best on the confirming drives", byGain.slice(0, 3).map((e) => e.i)],
    ["stack C: everything that looked good when first screened", IDEAS.filter((i) => (known("screen", i.name)?.diff ?? -9) >= 1)],
  ];
}
/** What car-scale.ts and car-final.ts need: the teacher (a brain, or a brain in a wrapper) and how its trials differ. */
export const setupOf = (c: Config): { teacher: BrainSnapshot | Trick; spec: Partial<CaseSpec>; memory: Partial<SenseMemoryOptions>; map: Record<string, unknown>; kit: Record<string, unknown> } =>
  ({ teacher: driverOf(c), spec: c.spec, memory: c.memory, map: c.map, kit: c.kit });
