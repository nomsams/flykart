// Ways to improve the car, tried one at a time and then together.
//
//   S. screening: every idea alone on the same 480 drives as car-more.ts (a baseline, then each change, paired)
//   C. confirming: the ideas that looked good, plus the earlier "just noise" ones worth a second look, on 720 new drives
//   T. stacks: the winners together, on 720 drives none of them was picked on
//
//   npx vite-node scripts/car-improve.ts [--workers=4] [--only=S,C,T]       appends to runs/car/improve.txt and improve.json
//
// Every idea has a reason, written next to it. The reason decides what is worth testing; only the numbers decide what is kept.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { DEFAULT_MAP_CAPTAIN, type MapCaptainParams } from "../src/evolve/map-captain";
import type { SenseMemoryOptions } from "../src/evolve/sense-memory";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES, type Driver } from "./car-brains";
import { knobbed, scaleNeuron, type Extras, type Trick } from "./car-controllers";
import { score, worth, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const only = (flag("only") ?? "S,C,T").split(","), quick = args.includes("--quick"), FILE = quick ? "improve-quick" : "improve";
mkdirSync("runs/car", { recursive: true });
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);
type Row = { group: string; name: string; trials: number; flags: number; ci: number; fit: number; fitCi: number; diff: number; diffCi: number; trapped: number; stuck: number; knocks: number };
const rows: Row[] = existsSync(`runs/car/${FILE}.json`) ? JSON.parse(readFileSync(`runs/car/${FILE}.json`, "utf8")) : [];
const known = (group: string, name: string): Row | undefined => rows.find((r) => r.group === group && r.name === name);

const room = loadDriver(SOURCES.room9) as BrainSnapshot, racer = loadDriver(SOURCES.racer) as BrainSnapshot;
const tuned = loadDriver("runs/car/tricks/knobs.json") as BrainSnapshot;
const front: SenseMemoryOptions = { ...CAR_FRONT, captain: null, mapCaptain: DEFAULT_MAP_CAPTAIN };
const sets = (usualSeed: number, oddSeed: number, n: number): CaseSpec[] => [...mixed(usualSeed, n), ...mixed(oddSeed, n / 2).map((s) => ({ ...s, body: 1.6, change: true }) as CaseSpec)].map((s) => ({ ...s, senseMemory: front }) as CaseSpec);
/** Screening drives are the ones car-more.ts used; confirming and stacking drives have never been used for anything. */
const SCREEN = sets(940_000, 950_000, quick ? 8 : 320), CONFIRM = sets(1_200_000, 1_250_000, quick ? 8 : 480), STACK = sets(1_300_000, 1_350_000, quick ? 8 : 480);

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-improve", Number(flag("workers") ?? 4));

/** One way of running the car: which brain, which wrapper, which front end, what changes in the trial. */
type Config = { brain: BrainSnapshot; ensemble: "plain" | "mirror" | "zoom" | "centre"; k?: number; extras: Extras; memory: Partial<SenseMemoryOptions>; map: Partial<MapCaptainParams>; spec: Partial<CaseSpec>; kit: Record<string, unknown> };
const BASELINE: Config = { brain: room, ensemble: "plain", extras: {}, memory: {}, map: {}, spec: {}, kit: {} };
const driverOf = (c: Config): BrainSnapshot | Trick => c.ensemble === "plain" && !Object.keys(c.extras).length ? c.brain : { trick: c.ensemble, brains: [c.brain], k: c.k, extras: c.extras };
const specsOf = (c: Config, base: CaseSpec[]): CaseSpec[] => base.map((s) => ({
  ...s, ...c.spec, kit: { ...s.kit!, ...c.kit },
  senseMemory: { ...front, ...c.memory, mapCaptain: { ...DEFAULT_MAP_CAPTAIN, ...c.map } },
}) as CaseSpec);
const measure = (c: Config, base: CaseSpec[]): Promise<Score> => score(pool, driverOf(c) as Driver, specsOf(c, base));

function record(group: string, name: string, s: Score, b: Score): Row {
  const diff = (f: (d: Score["rows"][number]) => number): [number, number] => {
    const d = s.rows.map((r, i) => f(r) - f(b.rows[i])), mean = d.reduce((a, v) => a + v, 0) / d.length;
    return [100 * mean, 196 * Math.sqrt(d.reduce((a, v) => a + (v - mean) ** 2, 0) / (d.length - 1) / d.length)];
  };
  const [f, fc] = diff((r) => r.flags), [w, wc] = diff(worth);
  const row: Row = { group, name, trials: s.rows.length, flags: 100 * s.flags, ci: fc, fit: w, fitCi: wc, diff: f, diffCi: fc, trapped: 100 * s.trapped, stuck: s.stuck, knocks: s.knocks };
  log(`  ${name.padEnd(52)} flags ${(100 * s.flags).toFixed(0)}%  trapped ${(100 * s.trapped).toFixed(1)}%  stuck ${s.stuck.toFixed(1)}s  knocks ${s.knocks.toFixed(1)}  | against plain: flags ${f >= 0 ? "+" : ""}${f.toFixed(1)} ±${fc.toFixed(1)}  fit ${w >= 0 ? "+" : ""}${w.toFixed(1)} ±${wc.toFixed(1)}`);
  rows.push(row); writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(rows, null, 1));
  return row;
}

type Idea = { id: string; name: string; why: string; recheck?: boolean; apply: (c: Config) => Config };
const idea = (id: string, name: string, why: string, apply: (c: Config) => Config, recheck = false): Idea => ({ id, name, why, apply, recheck });
const IDEAS: Idea[] = [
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
function keepLoud(brain: BrainSnapshot, keep: number): BrainSnapshot {
  const h = brain.hiddenCount, order = Array.from({ length: h }, (_, n) => ({ n, v: Array.from({ length: 4 }, (_, o) => Math.abs(brain.outputWeights[o * h + n])).reduce((a, b) => a + b, 0) })).sort((a, b) => a.v - b.v);
  return order.slice(0, h - keep).reduce((b, e) => scaleNeuron(b, e.n, 0), brain);
}

const baseOn = new Map<string, Score>();
const plain = async (name: string, set: CaseSpec[]): Promise<Score> => { if (!baseOn.has(name)) baseOn.set(name, await measure(BASELINE, set)); return baseOn.get(name)!; };

if (only.includes("S")) {
  log(`${clock()} S. screening: each idea alone on ${SCREEN.length} drives`);
  const b = await plain("screen", SCREEN);
  if (!known("screen", "the car as it is")) record("screen", "the car as it is", b, b);
  for (const i of IDEAS) {
    if (known("screen", i.name)) continue;
    log(`  [${i.id}] ${i.why}`);
    record("screen", i.name, await measure(i.apply(BASELINE), SCREEN), b);
  }
}

/** The ideas that go on to be confirmed: looked at least a little good, or an earlier small result with a reason to be believed. */
const toConfirm = (): Idea[] => IDEAS.filter((i) => i.recheck || (known("screen", i.name)?.diff ?? -9) >= 1.5).slice(0, 12);

if (only.includes("C")) {
  log(`${clock()} C. confirming on ${CONFIRM.length} new drives`);
  const b = await plain("confirm", CONFIRM);
  if (!known("confirm", "the car as it is")) record("confirm", "the car as it is", b, b);
  for (const i of toConfirm()) {
    if (known("confirm", i.name)) continue;
    record("confirm", i.name, await measure(i.apply(BASELINE), CONFIRM), b);
  }
}

if (only.includes("T")) {
  log(`${clock()} T. stacks on ${STACK.length} drives none of them was picked on`);
  const b = await plain("stack", STACK);
  if (!known("stack", "the car as it is")) record("stack", "the car as it is", b, b);
  const confirmed = toConfirm().map((i) => ({ i, r: known("confirm", i.name) })).filter((e) => e.r) as { i: Idea; r: Row }[];
  // Only one ensemble can be the wheel's voice: the best of them.
  const compose = (list: Idea[]): Config => {
    const ens = list.filter((i) => ["mirror", "zoom", "centre"].includes(i.id)).sort((a, c) => (known("confirm", c.name)?.diff ?? 0) - (known("confirm", a.name)?.diff ?? 0))[0];
    return list.filter((i) => !["mirror", "zoom", "centre"].includes(i.id) || i === ens).reduce((c, i) => i.apply(c), BASELINE);
  };
  const byGain = [...confirmed].sort((a, c) => c.r.diff - a.r.diff);
  const stacks: [string, Idea[]][] = [
    ["stack A: everything that did not lose on the confirming drives", byGain.filter((e) => e.r.diff >= 0.5).map((e) => e.i)],
    ["stack B: only the three best on the confirming drives", byGain.slice(0, 3).map((e) => e.i)],
    ["stack C: everything that looked good when first screened", IDEAS.filter((i) => (known("screen", i.name)?.diff ?? -9) >= 1)],
  ];
  for (const [name, list] of stacks) {
    if (known("stack", name) || !list.length) continue;
    log(`  ${name}: ${list.map((i) => i.id).join(", ")}`);
    record("stack", name, await measure(compose(list), STACK), b);
  }
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
