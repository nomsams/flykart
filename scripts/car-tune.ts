// Can a big brain be improved by driving, not only by copying? Evolution strategies on the readout of the 384-neuron brain
// that copied the stack: each generation tries 8 pairs of random nudges (one up, one down) on the same fresh drives, and the
// brain moves a little toward the nudges that did better. The neurons themselves stay as they are; only what the outputs
// hear changes (1536 numbers). At the end the start and the tuned brain run the same drives that car-final.ts used.
//
//   npx vite-node scripts/car-tune.ts [--from=runs/car/scale/stack-384.json] [--gens=12] [--pairs=8] [--drives=20] [--sigma=0.1] [--rate=1.5] [--workers=4] [--tag=tune]
//
// --long: the rules of car-long.ts (200 s, no stall call-off), and a third of the exam drives. --seed=N moves the drive seeds.
// It carries on where it stopped. Results: runs/car/tune/<tag>.txt, state.json, brain-<generation>.json.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { mulberry32 } from "../src/vision/rng";
import { mixed } from "./body-trials";
import { loadDriver, type Driver } from "./car-brains";
import { BASELINE, driverOf, specsOf, type Config } from "./car-ideas";
import { score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const tag = flag("tag") ?? "tune", from = flag("from") ?? "runs/car/scale/stack-384.json";
const gens = Number(flag("gens") ?? 12), pairs = Number(flag("pairs") ?? 8), perCandidate = Number(flag("drives") ?? 20);
const sigma = Number(flag("sigma") ?? 0.1), rate = Number(flag("rate") ?? 1.5), workers = Number(flag("workers") ?? 4);
const evalOnly = args.includes("--eval-only"), quick = args.includes("--quick");
// --long: no stall call-off and 200 s per drive (the rules of car-long.ts), so a brain is paid for finding flags sooner, not only for finding them.
const long = args.includes("--long"), seedBase = Number(flag("seed") ?? 3_000_000), examShare = long ? 1 / 3 : 1;
const longer = (set: CaseSpec[]): CaseSpec[] => (long ? set.map((s) => ({ ...s, stall: 0, scenario: { ...s.scenario, maxTicks: 6000 } }) as CaseSpec) : set);
mkdirSync("runs/car/tune", { recursive: true });
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/tune/${tag}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

// The stack's surroundings, with the student in place of the 48-neuron brain.
const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { spec: Partial<CaseSpec>; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const around: Config = { ...BASELINE, memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };
const withBrain = (brain: BrainSnapshot): Config => ({ ...around, brain });

// A file of ours (wrapped) or a bare snapshot, as the tuner writes them.
const rawJson = JSON.parse(readFileSync(from, "utf8"));
const start = (rawJson.inputWeights ? rawJson : loadDriver(from)) as BrainSnapshot, H = start.hiddenCount;
const statePath = `runs/car/tune/${tag}-state.json`;
type State = { gen: number; outputWeights: number[]; history: { gen: number; centre: number; best: number; mean: number; step: number }[] };
const state: State = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { gen: 0, outputWeights: start.outputWeights.slice(), history: [] };
const brainAt = (outputWeights: number[]): BrainSnapshot => ({ ...start, outputWeights });
const rows = Array.from({ length: 4 }, (_, o) => start.outputWeights.slice(o * H, (o + 1) * H)).map((r) => Math.sqrt(r.reduce((a, v) => a + v * v, 0) / H));

/** Half drives as on a usual day, half on a bad day (noisier senses, weak lopsided motors changing mid-drive). */
const driveSet = (seed: number, n: number): CaseSpec[] => [
  ...mixed(seed, Math.ceil(n / 2)),
  ...mixed(seed + 50_000, Math.floor(n / 2)).map((s) => ({ ...s, severity: 1.9, body: 1.6, change: true }) as CaseSpec),
];

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-tune", workers);
const fitOf = async (outputWeights: number[], set: CaseSpec[]): Promise<number> => (await score(pool, driverOf(withBrain(brainAt(outputWeights))) as Driver, specsOf(around, set))).fit;

if (!evalOnly) {
  log(`${clock()} tuning ${from}: ${H} neurons, ${gens} generations of ${pairs} pairs x ${perCandidate} drives, nudges ${sigma} of each output's size, rate ${rate}${state.gen ? `, resuming at generation ${state.gen}` : ""}`);
  for (let g = state.gen; g < gens; g += 1) {
    const set = longer(driveSet(seedBase + 1000 * g, quick ? 4 : perCandidate)), rand = mulberry32(777 + g * 31);
    const gauss = (): number => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
    const eps = Array.from({ length: pairs }, () => state.outputWeights.map((_, i) => sigma * rows[Math.floor(i / H)] * gauss()));
    const centre = await fitOf(state.outputWeights, set);
    const plus: number[] = [], minus: number[] = [];
    for (let p = 0; p < pairs; p += 1) {
      plus.push(await fitOf(state.outputWeights.map((w, i) => w + eps[p][i]), set));
      minus.push(await fitOf(state.outputWeights.map((w, i) => w - eps[p][i]), set));
    }
    const all = [...plus, ...minus], mean = all.reduce((a, v) => a + v, 0) / all.length, sd = Math.sqrt(all.reduce((a, v) => a + (v - mean) ** 2, 0) / all.length);
    let step = 0;
    if (sd > 1e-9) {
      const next = state.outputWeights.slice();
      for (let p = 0; p < pairs; p += 1) {
        const w = (rate * (plus[p] - minus[p])) / (2 * sd * pairs);
        for (let i = 0; i < next.length; i += 1) next[i] += w * eps[p][i];
      }
      step = Math.sqrt(next.reduce((a, v, i) => a + (v - state.outputWeights[i]) ** 2, 0) / next.length) / (sigma * (rows.reduce((a, v) => a + v, 0) / 4));
      state.outputWeights = next;
    }
    state.gen = g + 1;
    state.history.push({ gen: g + 1, centre, best: Math.max(...all), mean, step });
    writeFileSync(statePath, JSON.stringify(state));
    writeFileSync(`runs/car/tune/${tag}-brain-${g + 1}.json`, JSON.stringify(brainAt(state.outputWeights)));
    log(`${clock()} generation ${g + 1}: the brain before the step scored ${centre.toFixed(3)} on these drives; the nudged ones ${mean.toFixed(3)} on average, best ${Math.max(...all).toFixed(3)}; moved ${step.toFixed(2)} nudge-sizes`);
  }
}

// ---- the exam: the drives car-final.ts used, start against tuned
const TASKS: [string, CaseSpec[]][] = [
  ["usual", [...mixed(1_400_000, quick ? 8 : Math.round(480 * examShare)), ...mixed(1_450_000, quick ? 4 : Math.round(240 * examShare)).map((s) => ({ ...s, body: 1.6, change: true }) as CaseSpec)]],
  ["hard", mixed(1_500_000, quick ? 8 : Math.round(360 * examShare)).map((s) => ({ ...s, severity: 1.9, body: 1.6, change: true }) as CaseSpec)],
];
const exams: { task: string; name: string; flags: number; diff: number; ci: number; trapped: number; knocks: number }[] = [];
for (const [task, set0] of TASKS) {
  let set = set0;
  log(`${clock()} exam: ${task} (${set.length} drives)`);
  set = longer(set);
  const base = await score(pool, driverOf(withBrain(start)) as Driver, specsOf(around, set));
  const tuned = await score(pool, driverOf(withBrain(brainAt(state.outputWeights))) as Driver, specsOf(around, set));
  const d = tuned.rows.map((r, i) => r.flags - base.rows[i].flags), m = d.reduce((a, v) => a + v, 0) / d.length;
  const ci = 196 * Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / (d.length - 1) / d.length);
  log(`  the 384 brain as it copied it    flags ${(100 * base.flags).toFixed(0)}%  trapped ${(100 * base.trapped).toFixed(1)}%  knocks ${base.knocks.toFixed(1)}`);
  log(`  after ${state.gen} generations driving  flags ${(100 * tuned.flags).toFixed(0)}%  trapped ${(100 * tuned.trapped).toFixed(1)}%  knocks ${tuned.knocks.toFixed(1)}  | against the start: ${m >= 0 ? "+" : ""}${(100 * m).toFixed(1)} ±${ci.toFixed(1)}`);
  exams.push({ task, name: "tuned", flags: 100 * tuned.flags, diff: 100 * m, ci, trapped: 100 * tuned.trapped, knocks: tuned.knocks });
}
writeFileSync(`runs/car/tune/${tag}-exam.json`, JSON.stringify(exams, null, 1));
log(`${clock()} done`);
await pool.close();
process.exit(0);
