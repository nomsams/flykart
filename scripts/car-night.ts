// A night's work for the car, in one process that can be stopped and started again:
//   1. which captain (the helper that names a place to go when nothing is in sight),
//   2. graft the three chosen brains and search how they share the wheel,
//   3. train several branches with an evolution strategy, halving the field twice (successive halving),
//   4. compare the survivors and the originals on trials none of them has seen.
//
//   npx vite-node scripts/car-night.ts [--run=night1] [--until=07:00 | --hours=6] [--workers=3]
//
// Everything goes to runs/car/<run>/ (log.txt, state.json, brains). Running the same command again carries on.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import type { CaseSpec } from "../src/evolve/cases";
import { DEFAULT_CAPTAIN } from "../src/evolve/captain";
import { flatten, graft, ONE, unflatten } from "../src/evolve/graft";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import { brainFile } from "../src/evolve/persist";
import type { SenseMemoryOptions } from "../src/evolve/sense-memory";
import { CAR_FRONT, mixed, trial } from "./body-trials";
import { loadDriver, SOURCES } from "./car-brains";
import { columns, line, pct, score, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const run = flag("run") ?? "night1", dir = `runs/car/${run}`, workers = Number(flag("workers") ?? Math.max(1, cpus().length - 1));
/** For a rehearsal of the whole script: everything tiny. */
const quick = args.includes("--quick");
mkdirSync(dir, { recursive: true });

type Branch = { name: string; generation: number; best: number; alive: boolean; mask: boolean };
type State = { deadline: number; captain?: string; graft?: boolean; branches?: Branch[]; round: number; roundEnds?: number; done?: boolean };
const statePath = `${dir}/state.json`;
const deadlineFrom = (): number => {
  const until = flag("until");
  if (!until) return Date.now() + Number(flag("hours") ?? 6) * 3_600_000;
  const [h, m] = until.split(":").map(Number), d = new Date(); d.setHours(h, m, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
};
const state: State = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { deadline: deadlineFrom(), round: 0 };
const remember = (): void => writeFileSync(statePath, JSON.stringify(state, null, 2));
const log = (text: string): void => { console.log(text); appendFileSync(`${dir}/log.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);
const save = (name: string, brain: BrainSnapshot, label: string, fitness: number, generation = 0): void =>
  writeFileSync(`${dir}/${name}.json`, brainFile(brain, { fitness, generation, label, run: `car-${run}` }));
const load = (name: string): BrainSnapshot => loadDriver(`${dir}/${name}.json`) as BrainSnapshot;

const pool = await Pool.create("scripts/diagnose-worker.ts", `car-night-${run}`, workers);
// A worker that dies or hangs would leave the whole night waiting: give up instead, and let the caller start us again.
let alive = Date.now();
setInterval(() => { if (Date.now() - alive > 12 * 60_000) { log(`${clock()} nothing has finished for 12 minutes: giving up (run the same command to carry on)`); process.exit(3); } }, 60_000);
let front: SenseMemoryOptions = CAR_FRONT;
const withFront = (specs: CaseSpec[]): CaseSpec[] => specs.map((spec) => ({ ...spec, senseMemory: front }));
const measure = async (brain: BrainSnapshot, specs: CaseSpec[]): Promise<Score> => { const s = await score(pool, brain, withFront(specs)); alive = Date.now(); return s; };
const SIZE = quick ? 8 : 0, n = (full: number): number => SIZE || full;

const parents = [
  { name: "room9", brain: loadDriver(SOURCES.room9) as BrainSnapshot },
  { name: "racer", brain: loadDriver(SOURCES.racer) as BrainSnapshot },
  { name: "school", brain: loadDriver(SOURCES.school) as BrainSnapshot },
];

// ---------------------------------------------------------------- 1. the captain
const CAPTAINS: Record<string, SenseMemoryOptions> = {
  none: { ...CAR_FRONT, captain: null },
  heuristic: { ...CAR_FRONT, captain: DEFAULT_CAPTAIN },
  map: { ...CAR_FRONT, captain: null, mapCaptain: DEFAULT_MAP_CAPTAIN },
};
if (!state.captain) {
  log(`${clock()} 1. which captain (${n(48)} trials, two brains)`);
  const results: [string, number][] = [];
  for (const [name, options] of Object.entries(CAPTAINS)) {
    front = options;
    let fit = 0;
    for (const p of parents.slice(0, 2)) { const s = await measure(p.brain, mixed(92_000, n(48))); fit += s.fit / 2; log(`   ${name.padEnd(9)} ${p.name.padEnd(6)} ${line(s)}`); }
    results.push([name, fit]);
  }
  // The heuristic captain unless another is clearly better: it needs the least memory on the chip.
  results.sort((a, b) => b[1] - a[1]);
  const heuristic = results.find((r) => r[0] === "heuristic")![1];
  state.captain = results[0][1] > heuristic + 0.02 ? results[0][0] : "heuristic";
  remember();
  log(`   chosen: ${state.captain}`);
}
front = CAPTAINS[state.captain];

// ---------------------------------------------------------------- 2. the graft
if (!state.graft) {
  log(`${clock()} 2. grafting ${parents.map((p) => p.name).join(" + ")}`);
  const children = (v: number[]): BrainSnapshot => graft(parents.map((p) => p.brain), unflatten(v));
  const subsets = Array.from({ length: 7 }, (_, m) => m + 1).map((m) => {
    const members = parents.filter((_, i) => m & (1 << i)).length;
    return { name: parents.filter((_, i) => m & (1 << i)).map((p) => p.name).join(" + "), v: flatten(parents.map((_, i) => ONE(m & (1 << i) ? (members === 1 ? 1 : 1.3 / members) : 0))) };
  });
  const first: { v: number[]; fit: number }[] = [];
  for (const c of subsets) { const s = await measure(children(c.v), mixed(71_000, n(24))); first.push({ v: c.v, fit: s.fit }); log(`   ${c.name.padEnd(24)} flags ${pct(s.flags)}  trapped ${pct(s.trapped)}  (${columns(s)})`); }
  const top = [...first].sort((a, b) => b.fit - a.fit).slice(0, 3);
  let mean = top[0].v.map((_, i) => top.reduce((a, c) => a + c.v[i], 0) / top.length), winner = top[0].v;
  let spread = mean.map((_, i) => [0.35, 0.35, 0.35, 0.35, 0.15, 0.2][i % 6]);
  const floor = [0.08, 0.08, 0.08, 0.08, 0.04, 0.04];
  const r = mulberry32(23), gauss = (): number => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());
  for (let g = 1; g <= (quick ? 1 : 7); g += 1) {
    const sample = Array.from({ length: quick ? 3 : 12 }, () => mean.map((m, i) => (i % 6 === 4 ? Math.max(0.5, Math.min(1.5, m + spread[i] * gauss())) : i % 6 === 5 ? m + spread[i] * gauss() : Math.max(0, m + spread[i] * gauss()))));
    const candidates = [...sample, mean, winner], specs = mixed(72_000 + g * 100, n(16)), fits: number[] = [];
    for (const v of candidates) fits.push((await measure(children(v), specs)).fit);
    const order = fits.map((f, i) => [f, i] as const).sort((a, b) => b[0] - a[0]), elite = order.slice(0, Math.min(4, candidates.length)).map(([, i]) => candidates[i]);
    mean = mean.map((_, i) => elite.reduce((a, c) => a + c[i], 0) / elite.length);
    spread = spread.map((s, i) => Math.max(floor[i % 6], 0.6 * Math.sqrt(elite.reduce((a, c) => a + (c[i] - mean[i]) ** 2, 0) / elite.length) + 0.4 * s));
    winner = candidates[order[0][1]];
    log(`   ${clock()} generation ${g}: best child's fit ${order[0][0].toFixed(3)}`);
  }
  const fresh = mixed(81_000, n(64)), finals: { name: string; v: number[]; s: Score }[] = [];
  const entries = [{ name: "child: centre of the search", v: mean }, { name: "child: last winner", v: winner }, ...subsets.filter((c) => !c.name.includes(" + ")).map((c) => ({ name: `parent: ${c.name}`, v: c.v }))];
  for (const e of entries) { const s = await measure(children(e.v), fresh); finals.push({ ...e, s }); log(`   ${e.name.padEnd(28)} ${line(s)}\n${" ".repeat(32)}${columns(s)}`); }
  const child = finals.filter((f) => f.name.startsWith("child")).sort((a, b) => b.s.fit - a.s.fit)[0];
  log(`   genes of ${child.name}: ${unflatten(child.v).map((g, i) => `${parents[i].name} [steer ${g.output[0].toFixed(2)} go ${g.output[1].toFixed(2)} brake ${g.output[2].toFixed(2)} reverse ${g.output[3].toFixed(2)} drive ${g.drive.toFixed(2)} gate ${g.gate.toFixed(2)}]`).join(" ")}`);
  save("graft-child", children(child.v), `graft of room9 + racer + school: ${pct(child.s.flags)} on fresh trials`, child.s.flags);
  state.graft = true; remember();
}

// ---------------------------------------------------------------- 3. branches
const GROUPS = [["inputWeights", 0.05, 3], ["recurrentWeights", 0.012, 1.5], ["outputWeights", 0.035, 3], ["bias", 0.006, 0.8]] as const;
const EXAM = mixed(700_000, n(64));
const PAIRS = quick ? 2 : 8;

if (!state.branches) {
  log(`${clock()} 3. branches`);
  // More neurons without changing what it does yet: 48 silent ones beside the best parent, free to be recruited.
  const spare = new SpikingNetwork(41, 19, 48).toJSON() as BrainSnapshot;
  const starts: { name: string; brain: BrainSnapshot; mask: boolean }[] = [
    { name: "room9", brain: parents[0].brain, mask: false },
    { name: "racer", brain: parents[1].brain, mask: false },
    // The graft keeps its parents apart at first: only the connections they already have are trained.
    { name: "graft", brain: load("graft-child"), mask: true },
    { name: "room9-wide", brain: graft([parents[0].brain, spare], [ONE(1), ONE(0)]), mask: false },
  ];
  state.branches = [];
  for (const s of starts) {
    const exam = await measure(s.brain, EXAM);
    save(`${s.name}.best`, s.brain, `${s.name}: start, ${pct(exam.flags)} of exam flags`, exam.fit);
    save(`${s.name}.latest`, s.brain, `${s.name}: start`, exam.fit);
    state.branches.push({ name: s.name, generation: 0, best: exam.fit, alive: true, mask: s.mask });
    log(`   ${s.name.padEnd(11)} ${s.brain.hiddenCount} neurons  ${line(exam)}`);
  }
  remember();
}

/** Train one branch until `until`: mirrored weight perturbations on shared trials, rank-weighted step (Salimans et al. 2017). */
async function train(branch: Branch, until: number): Promise<void> {
  const start = load(`${branch.name}.latest`) as unknown as Record<string, number[]>;
  const sigma = Float64Array.from(GROUPS.flatMap(([k, s]) => start[k].map((w) => (branch.mask && (k === "recurrentWeights" || k === "inputWeights") && w === 0 ? 0 : s))));
  const limit = Float64Array.from(GROUPS.flatMap(([k, , l]) => start[k].map(() => l)));
  const build = (v: Float64Array): BrainSnapshot => { const j = structuredClone(start) as Record<string, unknown>; let o = 0; for (const [k] of GROUPS) { const m = start[k].length; j[k] = Array.from(v.subarray(o, o + m)); o += m; } return j as unknown as BrainSnapshot; };
  let theta = Float64Array.from(GROUPS.flatMap(([k]) => start[k]));
  let examAt = Date.now() + (quick ? 0 : 9 * 60_000);
  while (Date.now() < until) {
    branch.generation += 1;
    // Every branch meets the same trials in the same generation, and no trial twice.
    const base = 1_000_000 + branch.generation * 16;
    const trials = [trial(base, true), trial(base + 1, true), trial(base + 2, true), ...[3, 4, 5, 6, 7].map((k) => ({ ...trial(base + k, false), guided: k <= 4 }))].slice(0, quick ? 3 : 8);
    const r = mulberry32(branch.generation * 7919 + 3), gauss = (): number => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());
    const noise = Array.from({ length: PAIRS }, () => Float64Array.from(theta, gauss));
    const candidates = noise.flatMap((e) => [1, -1].map((sign) => build(Float64Array.from(theta, (t, k) => t + sign * sigma[k] * e[k]))));
    const fits = await Promise.all(candidates.map(async (c) => (await measure(c, trials)).fit));
    const order = fits.map((f, i) => [f, i] as const).sort((a, b) => a[0] - b[0]), utility = new Array(fits.length).fill(0);
    order.forEach(([, i], rank) => { utility[i] = rank / (fits.length - 1) - 0.5; });
    const next = Float64Array.from(theta);
    for (let i = 0; i < PAIRS; i += 1) { const w = utility[2 * i] - utility[2 * i + 1]; for (let k = 0; k < next.length; k += 1) next[k] += (0.5 * sigma[k] * w * noise[i][k]) / PAIRS; }
    for (let k = 0; k < next.length; k += 1) next[k] = Math.max(-limit[k], Math.min(limit[k], next[k]));
    theta = next;
    if (Date.now() >= examAt || Date.now() >= until) {
      const brain = build(theta), exam = await measure(brain, EXAM);
      save(`${branch.name}.latest`, brain, `${branch.name}: generation ${branch.generation}`, exam.fit, branch.generation);
      if (exam.fit > branch.best) { branch.best = exam.fit; save(`${branch.name}.best`, brain, `${branch.name}: generation ${branch.generation}, ${pct(exam.flags)} of exam flags`, exam.fit, branch.generation); }
      log(`   ${clock()} ${branch.name.padEnd(11)} generation ${String(branch.generation).padStart(3)}  flags ${pct(exam.flags)}  trapped ${pct(exam.trapped)}  knocks ${exam.knocks.toFixed(1)}  fit ${exam.fit.toFixed(3)} (best ${branch.best.toFixed(3)})`);
      remember();
      examAt = Date.now() + (quick ? 0 : 9 * 60_000);
    }
  }
}

// Three rounds: all branches, then the better half, then the best one. Time left (less half an hour for the finals) is shared out.
const ROUNDS = [0.34, 0.45, 1];
const finalsTime = quick ? 0 : 30 * 60_000;
while (state.round < ROUNDS.length) {
  const field = state.branches!.filter((b) => b.alive);
  const left = state.deadline - finalsTime - Date.now();
  state.roundEnds ??= Date.now() + Math.max(0, left) * ROUNDS[state.round];
  remember();
  log(`${clock()} round ${state.round + 1}: ${field.map((b) => b.name).join(", ")} until ${new Date(state.roundEnds).toTimeString().slice(0, 5)}`);
  // The branches take turns in slices, so a stop in the night leaves them all equally far.
  const share = Math.max(0, state.roundEnds - Date.now()) / field.length;
  const ends = state.roundEnds;
  for (let i = 0; i < field.length; i += 1) await train(field[i], quick ? Date.now() + 1000 : ends - share * (field.length - 1 - i));
  const ranked = [...field].sort((a, b) => b.best - a.best);
  const keep = state.round === 0 ? 2 : 1;
  ranked.slice(keep).forEach((b) => { b.alive = false; });
  state.round += 1; delete state.roundEnds; remember();
  log(`   kept ${ranked.slice(0, keep).map((b) => `${b.name} (${b.best.toFixed(3)})`).join(", ")}`);
}

// ---------------------------------------------------------------- 4. the finals
log(`${clock()} 4. finals, on trials none of them has seen`);
const fresh = mixed(900_000, n(128));
const hard = mixed(910_000, n(64)).map((spec) => ({ ...spec, body: 1.6, change: true }));
const field: { name: string; brain: BrainSnapshot }[] = [
  ...state.branches!.map((b) => ({ name: `${b.name} (trained ${b.generation} generations)`, brain: load(`${b.name}.best`) })),
  { name: "graft child, untrained", brain: load("graft-child") },
  ...parents.map((p) => ({ name: `${p.name}, as it was`, brain: p.brain })),
];
const table: { name: string; brain: BrainSnapshot; fit: number; flags: number }[] = [];
for (const f of field) {
  const s = await measure(f.brain, fresh), h = await measure(f.brain, hard);
  table.push({ ...f, fit: s.fit + 0.5 * h.fit, flags: s.flags });
  log(`   ${f.name}\n      usual bodies  ${line(s)}\n                    ${columns(s)}\n      odd, changing ${line(h)}`);
}
for (const baseline of ["explorer", "expert"] as const) { const s = await score(pool, { baseline }, withFront(fresh)); log(`   hand-written ${baseline}\n      usual bodies  ${line(s)}`); }
const best = table.sort((a, b) => b.fit - a.fit)[0];
save("best", best.brain, `best for the car: ${best.name}, ${pct(best.flags)} on 128 fresh trials`, best.flags);
log(`${clock()} best: ${best.name} -> ${dir}/best.json`);
state.done = true; remember();
await pool.close();
process.exit(0);
