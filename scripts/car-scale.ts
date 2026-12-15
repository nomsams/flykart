// How big does a brain have to be? A teacher (the 48-neuron room brain, or the best stack of tricks) drives; brains of many
// sizes, whose neurons are random and fixed, learn only what to read out of them, by watching the teacher and then by being
// corrected as they drive themselves (DAgger). Every size gets the same drives to learn from and the same 480 drives for its exam.
//
//   npx vite-node scripts/car-scale.ts [--teacher=room | --teacher=<file>] [--sizes=48,96,192,384,768,1536] [--workers=4]
//                                      [--drives=36] [--rounds=3] [--tag=room]
//
// It carries on where it stopped. Results: runs/car/scale/<tag>.txt, <tag>.json, and each student's brain in runs/car/scale/.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { brainCost } from "../src/evolve/brain-size";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import { brainFile } from "../src/evolve/persist";
import type { SenseMemoryOptions } from "../src/evolve/sense-memory";
import { mulberry32 } from "../src/vision/rng";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES, type Driver } from "./car-brains";
import type { Trick } from "./car-controllers";
import { score, worth, type Score } from "./car-score";
import { Pool } from "./pool";
import type { StudentJob, StudentReply } from "./student-worker";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const workers = Number(flag("workers") ?? 4), perRound = Number(flag("drives") ?? 36), rounds = Number(flag("rounds") ?? 3), quick = args.includes("--quick"), validate = args.includes("--validate");
// --lambdas=1e-2 forces the readout regularisation (relative to the trace); by default the best of five on held-out moments of the teacher's wheel is used.
const LAMBDAS = (flag("lambdas") ?? "1e-5,1e-4,1e-3,1e-2,1e-1").split(",").map(Number);
// --recur=2 doubles the strength of the few connections among the random neurons, --links=12 gives each neuron twelve of them (the default is 0.12 x 6): more of the recent past carried inside the net.
const RECUR = Number(flag("recur") ?? 1), LINKS = Number(flag("links") ?? 6), LEAK = Number(flag("leak") ?? 0.86);
// --success=0.2: drives that found no flag count only 0.2 as much when the readout is fitted, drives that found them all count fully (filtered cloning: learn from the good drives; 1 = no weighting, the default).
const SUCCESS = Number(flag("success") ?? 1);
const teacherArg = flag("teacher") ?? "room", tag = flag("tag") ?? (teacherArg === "room" ? "room" : "stack");
const sizes = (flag("sizes") ?? "48,96,192,384,768,1536").split(",").map(Number);
mkdirSync("runs/car/scale", { recursive: true });
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/scale/${tag}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

type Setup = { teacher: BrainSnapshot | Trick; spec: Partial<CaseSpec>; memory: Partial<SenseMemoryOptions>; map: Record<string, unknown>; kit: Record<string, unknown> };
const load = (): Setup => {
  if (teacherArg === "room") return { teacher: loadDriver(SOURCES.room9) as BrainSnapshot, spec: {}, memory: {}, map: {}, kit: {} };
  const j = JSON.parse(readFileSync(teacherArg, "utf8")) as Setup;
  return { spec: {}, memory: {}, map: {}, kit: {}, ...j };
};
const setup = load();
const front: SenseMemoryOptions = { ...CAR_FRONT, captain: null, mapCaptain: DEFAULT_MAP_CAPTAIN };
const dressed = (specs: CaseSpec[]): CaseSpec[] => specs.map((s) => ({ ...s, ...setup.spec, kit: { ...s.kit!, ...setup.kit }, senseMemory: { ...front, ...setup.memory, mapCaptain: { ...DEFAULT_MAP_CAPTAIN, ...setup.map } } }) as CaseSpec);
const sets = (usualSeed: number, oddSeed: number, n: number): CaseSpec[] => [...mixed(usualSeed, n), ...mixed(oddSeed, n / 2).map((s) => ({ ...s, body: 1.6, change: true }) as CaseSpec)];
const EXAM = dressed(sets(940_000, 950_000, quick ? 8 : 320));
const learn = (round: number, count: number): CaseSpec[] => dressed(mixed(2_000_000 + round * 1000, count));

const students = await Pool.create("scripts/student-worker.ts", "car-scale-students", workers);
const exams = await Pool.create("scripts/diagnose-worker.ts", "car-scale-exams", workers);

// ---------------------------------------------------------------- the random neurons
const SENSES = 19;
/**
 * N spiking neurons that nobody trained. Two fire all the time (a constant for the readout to lean on); the rest each listen to
 * four senses with random weights and sit just at threshold for one real moment of driving, so each is a random "is the world
 * on this side of a line" detector, with a few connections among themselves to carry a little of the recent past.
 */
function reservoir(N: number, seed: number, samples: number[][]): BrainSnapshot {
  const random = mulberry32(seed), gauss = (): number => (random() + random() + random() + random() - 2) * 1.7;
  const template = new SpikingNetwork(1, SENSES, N).toJSON();
  const inputWeights = new Array<number>(N * SENSES).fill(0), recurrentWeights = new Array<number>(N * N).fill(0), bias = new Array<number>(N).fill(0);
  bias[0] = 1; bias[1] = 0.6;
  for (let n = 2; n < N; n += 1) {
    const claws = new Set<number>(); while (claws.size < 4) claws.add(Math.floor(random() * SENSES));
    const at = samples[Math.floor(random() * samples.length)];
    let dot = 0;
    for (const i of claws) { const w = gauss(); inputWeights[n * SENSES + i] = w; dot += w * at[i]; }
    bias[n] = 0.27 + 0.25 * gauss() - dot;
    for (let k = 0; k < Math.min(LINKS, N - 3); k += 1) { const j = 2 + Math.floor(random() * (N - 2)); if (j !== n) recurrentWeights[n * N + j] = 0.12 * RECUR * gauss(); }
  }
  return { ...template, ...(LEAK !== 0.86 ? { leak: LEAK } : {}), hiddenCount: N, inputWeights, recurrentWeights, outputWeights: new Array(4 * N).fill(0), bias } as BrainSnapshot;
}

// ---------------------------------------------------------------- fitting the readout
type Sums = { n: number; A: Float64Array; B: Float64Array; Srr: number[]; flags: number; drives: number; rate: number };
const empty = (N: number): Sums => ({ n: 0, A: new Float64Array(N * N), B: new Float64Array(4 * N), Srr: [0, 0, 0, 0], flags: 0, drives: 0, rate: 0 });
function add(into: Sums, r: Extract<StudentReply, { mode: "stats" }>): void {
  const f = SUCCESS < 1 ? SUCCESS + (1 - SUCCESS) * Math.min(1, r.flags) : 1;
  into.n += r.n * f; for (let i = 0; i < into.A.length; i += 1) into.A[i] += f * r.A[i];
  for (let i = 0; i < into.B.length; i += 1) into.B[i] += f * r.B[i];
  for (let o = 0; o < 4; o += 1) into.Srr[o] += f * r.Srr[o];
  into.flags += r.flags; into.drives += 1; into.rate += r.rate;
}
/** Solves (A + lambda I) w = b for each right-hand side (rows of bs, length N each) by one Cholesky factorisation, done in place on L (a copy of A unless it is already one). */
function solveAll(L: Float64Array, N: number, lambda: number, bs: Float64Array[]): Float64Array[] | null {
  for (let i = 0; i < N; i += 1) L[i * N + i] += lambda;
  for (let j = 0; j < N; j += 1) {
    let d = L[j * N + j];
    for (let k = 0; k < j; k += 1) d -= L[j * N + k] ** 2;
    if (!(d > 1e-12)) return null;
    const diag = Math.sqrt(d); L[j * N + j] = diag;
    for (let i = j + 1; i < N; i += 1) {
      let s = L[i * N + j];
      for (let k = 0; k < j; k += 1) s -= L[i * N + k] * L[j * N + k];
      L[i * N + j] = s / diag;
    }
  }
  return bs.map((b) => {
    const y = new Float64Array(N);
    for (let i = 0; i < N; i += 1) { let s = b[i]; for (let k = 0; k < i; k += 1) s -= L[i * N + k] * y[k]; y[i] = s / L[i * N + i]; }
    const w = new Float64Array(N);
    for (let i = N - 1; i >= 0; i -= 1) { let s = y[i]; for (let k = i + 1; k < N; k += 1) s -= L[k * N + i] * w[k]; w[i] = s / L[i * N + i]; }
    return w;
  });
}
const trace = (A: Float64Array, N: number): number => { let t = 0; for (let i = 0; i < N; i += 1) t += A[i * N + i]; return t / N; };
/** Mean squared error of readout weights on some sums, over the four outputs. */
function error(w: Float64Array[], s: Sums, N: number): number {
  let total = 0;
  for (let o = 0; o < 4; o += 1) {
    let bw = 0, wAw = 0;
    for (let i = 0; i < N; i += 1) { bw += w[o][i] * s.B[o * N + i]; let row = 0; for (let j = 0; j < N; j += 1) row += s.A[i * N + j] * w[o][j]; wAw += w[o][i] * row; }
    total += (s.Srr[o] - 2 * bw + wAw) / Math.max(1, s.n);
  }
  return total / 4;
}
function fit(train: Sums, valid: Sums, N: number): { w: Float64Array[]; lambda: number; mse: number; r2: number } {
  const scale = trace(train.A, N), rhs = (sums: Sums): Float64Array[] => [0, 1, 2, 3].map((o) => sums.B.subarray(o * N, (o + 1) * N));
  let best: { lambda: number; mse: number } | null = null;
  for (const rel of LAMBDAS) {
    const w = solveAll(Float64Array.from(train.A), N, rel * scale, rhs(train));
    if (!w) continue;
    const mse = error(w, valid, N);
    if (!best || mse < best.mse) best = { lambda: rel, mse };
  }
  if (!best) throw new Error("could not fit a readout");
  // The chosen amount of regularisation, now on everything (one big copy: train + valid, factorised in place).
  const L = new Float64Array(train.A.length);
  for (let i = 0; i < L.length; i += 1) L[i] = train.A[i] + valid.A[i];
  const B = new Float64Array(train.B.length); for (let i = 0; i < B.length; i += 1) B[i] = train.B[i] + valid.B[i];
  const Srr = train.Srr.map((v, o) => v + valid.Srr[o]), n = train.n + valid.n;
  const w = solveAll(L, N, best.lambda * trace(L, N), [0, 1, 2, 3].map((o) => B.subarray(o * N, (o + 1) * N)));
  if (!w) throw new Error("could not fit a readout on all the moments");
  const variance = Srr.reduce((a, v) => a + v, 0) / 4 / Math.max(1, n);
  return { w, lambda: best.lambda, mse: best.mse, r2: 1 - best.mse / Math.max(1e-9, variance) };
}
const withReadout = (base: BrainSnapshot, w: Float64Array[], gain: number[] = [1, 1, 1, 1]): BrainSnapshot =>
  ({ ...base, outputWeights: w.flatMap((row, o) => Array.from(row, (x) => x * gain[o])) });

// ---------------------------------------------------------------- the exam
type Row = { tag: string; size: number; flags: number; ci: number; diff: number; diffCi: number; trapped: number; knocks: number; fit: number; r2: number; rate: number; macs: number; kilobytes8bit: number; teacherFlags?: number };
const rowsPath = `runs/car/scale/${tag}.json`, rows: Row[] = existsSync(rowsPath) ? JSON.parse(readFileSync(rowsPath, "utf8")) : [];
const baselinePath = `runs/car/scale/${tag}-teacher-rows.json`;
let teacherScore: Score | null = null;
async function teacherExam(): Promise<Score> {
  if (teacherScore) return teacherScore;
  if (existsSync(baselinePath)) { const rowsOf = JSON.parse(readFileSync(baselinePath, "utf8")) as Score["rows"]; teacherScore = scoreOf(rowsOf); return teacherScore; }
  teacherScore = await score(exams, setup.teacher as unknown as Driver, EXAM);
  writeFileSync(baselinePath, JSON.stringify(teacherScore.rows));
  return teacherScore;
}
function scoreOf(rowsOf: Score["rows"]): Score {
  const mean = (f: (d: Score["rows"][number]) => number): number => rowsOf.reduce((a, d) => a + f(d), 0) / rowsOf.length;
  const trapped = (d: Score["rows"][number]): number => (d.endedBy === "pinned" || d.endedBy === "idle" ? 1 : 0);
  return { rows: rowsOf, flags: mean((d) => d.flags), stuck: mean((d) => d.stuck), unaware: mean((d) => d.unaware), circling: mean((d) => d.circling), reversing: mean((d) => d.reversing), crashed: mean((d) => (d.crashed ? 1 : 0)), trapped: mean(trapped), knocks: mean((d) => d.knocks), fit: mean(worth) };
}
const spread = (xs: number[]): number => { const m = xs.reduce((a, v) => a + v, 0) / xs.length; return 196 * Math.sqrt(xs.reduce((a, v) => a + (v - m) ** 2, 0) / (xs.length - 1) / xs.length); };

// ---------------------------------------------------------------- one size
async function study(N: number, attempt = 0): Promise<void> {
  log(`${clock()} ${N} neurons (${tag})${attempt ? `, attempt ${attempt + 1}` : ""}`);
  const t0 = Date.now();
  const gathered = await Promise.all(learn(0, quick ? 3 : 10).map((spec) => students.run<StudentReply>({ teacher: setup.teacher, student: new SpikingNetwork(1, SENSES, 8).toJSON() as BrainSnapshot, spec, drive: "teacher", stride: 15, mode: "inputs" } satisfies StudentJob)));
  const samples = gathered.flatMap((g) => (g as Extract<StudentReply, { mode: "inputs" }>).inputs);
  const base = reservoir(N, 100 + N + 1000 * attempt, samples);
  let train = empty(N), valid = empty(N), brain = base, lastFit: ReturnType<typeof fit> | null = null;
  for (let round = 0; round < rounds; round += 1) {
    const specs = learn(round + 1, quick ? 4 : perRound);
    // Added up as each drive comes in: at the big sizes every reply is megabytes.
    await Promise.all(specs.map(async (spec, i) => add(i % 6 === 5 ? valid : train, await students.run<StudentReply>({ teacher: setup.teacher, student: brain, spec, drive: round === 0 ? "teacher" : "student", stride: 4, mode: "stats" } satisfies StudentJob) as Extract<StudentReply, { mode: "stats" }>)));
    lastFit = fit(train, valid, N);
    brain = withReadout(base, lastFit.w);
    log(`   ${clock()} round ${round + 1} (${round === 0 ? "teacher" : "student"} steering, ${specs.length} drives, ${train.n + valid.n} moments): explains ${(100 * lastFit.r2).toFixed(0)}% of the teacher's wheel, firing ${(100 * (train.rate + valid.rate) / Math.max(1, train.drives + valid.drives)).toFixed(0)}% of ticks, regularisation ${lastFit.lambda}`);
  }
  // Amplitude check: tanh squeezes the readout a little, so rescale each output to match the teacher's size.
  const calib = await Promise.all(learn(99, quick ? 3 : 12).map((spec) => students.run<StudentReply>({ teacher: setup.teacher, student: brain, spec, drive: "student", stride: 4, mode: "stats" } satisfies StudentJob))) as Extract<StudentReply, { mode: "stats" }>[];
  const gain = [0, 1, 2, 3].map((o) => { const num = calib.reduce((a, c) => a + c.urr[o], 0), den = calib.reduce((a, c) => a + c.uu[o], 0); return o === 3 ? 1 : Math.max(0.5, Math.min(3, den > 1e-9 ? num / den : 1)); });
  brain = withReadout(base, lastFit!.w, gain);
  const rate = (train.rate + valid.rate) / Math.max(1, train.drives + valid.drives);
  train = empty(1); valid = empty(1); // the N x N sums are by far the biggest thing in memory; the exam does not need them
  writeFileSync(`runs/car/scale/${tag}-${N}.json`, brainFile(brain, { fitness: 0, generation: 0, label: `${N} random neurons reading out the ${tag} teacher`, run: `car-scale-${tag}` }));
  log(`   ${clock()} learned in ${((Date.now() - t0) / 60000).toFixed(1)} min; output gains ${gain.map((g) => g.toFixed(2)).join(" ")}`);
  if (validate) {
    // A check on 48 drives of its own (not the exam's): a readout that leaves the car standing still is a bad fit, not a verdict on the size.
    const check = await score(exams, brain as unknown as Driver, dressed(mixed(960_000, quick ? 4 : 48)));
    log(`   check on 48 other drives: flags ${(100 * check.flags).toFixed(0)}%  trapped ${(100 * check.trapped).toFixed(1)}%`);
    if (check.trapped > 0.08 && attempt < 3) { log("   too many trapped: starting again with other random neurons"); return study(N, attempt + 1); }
  }
  const exam = await score(exams, brain as unknown as Driver, EXAM), teacher = await teacherExam();
  const d = exam.rows.map((r, i) => r.flags - teacher.rows[i].flags), mean = d.reduce((a, v) => a + v, 0) / d.length;
  const cost = brainCost(N), row: Row = { tag, size: N, flags: 100 * exam.flags, ci: spread(exam.rows.map((r) => r.flags)), diff: 100 * mean, diffCi: spread(d), trapped: 100 * exam.trapped, knocks: exam.knocks, fit: exam.fit, r2: lastFit!.r2, rate, macs: cost.macsPerTick, kilobytes8bit: (cost.weights / 1000), teacherFlags: 100 * teacher.flags };
  rows.push(row); writeFileSync(rowsPath, JSON.stringify(rows, null, 1));
  log(`   ${N} neurons: flags ${row.flags.toFixed(0)}%  trapped ${row.trapped.toFixed(1)}%  knocks ${row.knocks.toFixed(1)}  | against the teacher (${row.teacherFlags!.toFixed(0)}%): ${row.diff >= 0 ? "+" : ""}${row.diff.toFixed(1)} ±${row.diffCi.toFixed(1)}  | ${cost.macsPerTick.toLocaleString()} multiply-adds a tick, ${(cost.weights / 1000).toFixed(0)} KB at 8 bits`);
}

log(`${clock()} scaling study, teacher: ${teacherArg}, sizes ${sizes.join(" ")}, ${rounds} rounds of ${perRound} drives`);
for (const N of sizes) { if (rows.some((r) => r.size === N)) continue; await study(N); }
log(`${clock()} done`);
await students.close(); await exams.close();
process.exit(0);
