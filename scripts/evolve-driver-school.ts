// Driver school: breed the brain for the one job a captain gives it, following nearby waypoints through clutter.
//
//   npm run evolve:driver-school -- [generations] [courses per generation] [--from=brain.json] [--out=file.json]
//
// A course is a shortest path through a habitat of stages 2-5, cut into waypoints 48 px apart. The brain is handed the bearing
// and size of the next waypoint every tick, exactly as the map captain hands them over, behind the usual front end. The fitness is
// dense (every waypoint counts, and so does the time it took), so evolution gets a clear signal from a few short trials: the
// opposite of the search task, where most trials end with nothing to show.
//
// --method=es (default): an OpenAI-style evolution strategy (Salimans et al. 2017). Mirrored pairs of weight perturbations drive
// the same courses, fitnesses are replaced by their ranks, and the weights move along the rank-weighted average of all the
// perturbations, so the noise of a few trials averages out instead of being selected for. --method=keep: keep the best of
// lambda mutants each generation (the older way; measured to wander: 0.464 -> 0.459 -> 0.420 -> 0.476 over 75 generations).
import { readFileSync, writeFileSync } from "node:fs";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import { caseFor } from "../src/evolve/cases";
import { runEpisode } from "../src/evolve/drive";
import { readFounder } from "../src/evolve/founders";
import { brainFile } from "../src/evolve/persist";
import { applyKit, sampleReality, UPGRADED_KIT } from "../src/evolve/reality";
import { waypointCourse } from "../src/evolve/courses";
import { buildScenario, type Scenario } from "../src/evolve/scenario";
import { DEFAULT_SENSE_MEMORY } from "../src/evolve/sense-memory";

const args = process.argv.slice(2), flag = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
const positional = args.filter((a) => !a.startsWith("--")).map(Number);
const generations = positional[0] || 150, perGen = positional[1] || 8, lambda = Number(flag("lambda") ?? 10), method = flag("method") ?? "es", pairs = Number(flag("pairs") ?? 8), lr = Number(flag("lr") ?? 0.5);
const from = flag("from") ?? "assets/flykart-visual.json", out = flag("out") ?? "brains/driver-school.json";
// --kit=upgraded: school the driver on the upgraded robot (optical-flow speed with its noise, a gyro, the sharp flag detector).
const kit = flag("kit") === "upgraded" ? UPGRADED_KIT : undefined;

type Course = { scenario: Scenario; seed: number; stage: number };
/** A course: waypoints every 48 px along a shortest path from the start to a far, reachable point (courses.ts). */
function course(stage: number, seed: number): Course | null {
  const spec = caseFor(stage, seed), scenario = waypointCourse(buildScenario(spec.scenario), seed);
  return scenario ? { scenario, seed: spec.seed, stage } : null;
}

/** Score on a set of courses: share of waypoints reached, a bonus for finishing early, a charge for pain and pins. */
function fitness(brain: SpikingNetwork, courses: Course[]): number {
  let sum = 0;
  for (const c of courses) {
    const spec = caseFor(c.stage, c.seed), reality = applyKit(sampleReality(mulberry32(c.seed + 4), spec.severity, spec.speedFeedback), kit);
    const r = runEpisode(brain, c.scenario, reality, { seed: c.seed, memory: DEFAULT_SENSE_MEMORY, guided: true, stallCutoffSeconds: 0 });
    const share = r.goals / Math.max(1, r.goalTarget), early = r.goals >= r.goalTarget ? 1 - r.ticks / r.maxTicks : 0;
    sum += share + 0.5 * early - 0.1 * Math.min(3, r.pain) - 0.2 * r.pinPain;
  }
  return sum / courses.length;
}

let champion = SpikingNetwork.fromJSON(readFounder(readFileSync(from, "utf8"), from).brain as BrainSnapshot);
let cursor = 1;
const draw = (k: number): Course[] => { const list: Course[] = []; while (list.length < k) { const c = course(1 + (cursor % 4), 20_000 + cursor); cursor += 1; if (c) list.push(c); } return list; };
const held = draw(24);
const heldScore = (b: SpikingNetwork): number => fitness(b, held);
console.log(`start: held-out course score ${heldScore(champion).toFixed(3)}`);
if (args.includes("--baselines")) {
  const { BASELINES } = await import("../src/evolve/baselines");
  for (const name of ["spinner", "explorer"] as const) console.log(`${name}: held-out course score ${fitness(BASELINES[name]() as unknown as SpikingNetwork, held).toFixed(3)}`);
  const schooled = flag("compare");
  if (schooled) console.log(`${schooled}: held-out course score ${heldScore(SpikingNetwork.fromJSON(readFounder(readFileSync(schooled, "utf8"), schooled).brain as BrainSnapshot)).toFixed(3)}`);
  process.exit(0);
}
// Flat weight vector of a brain, the perturbation size of each group (about a twentieth of its typical size), and the limits.
const GROUPS = [["inputWeights", 0.05, 3], ["recurrentWeights", 0.012, 1.5], ["outputWeights", 0.035, 3], ["bias", 0.006, 0.8]] as const;
const flat = (b: SpikingNetwork): Float64Array => { const j = b.toJSON() as unknown as Record<string, number[]>; return Float64Array.from(GROUPS.flatMap(([k]) => j[k])); };
const sigmas = (b: SpikingNetwork): Float64Array => { const j = b.toJSON() as unknown as Record<string, number[]>; return Float64Array.from(GROUPS.flatMap(([k, s]) => j[k].map(() => s))); };
const limits = (b: SpikingNetwork): Float64Array => { const j = b.toJSON() as unknown as Record<string, number[]>; return Float64Array.from(GROUPS.flatMap(([k, , l]) => j[k].map(() => l))); };
const build = (template: SpikingNetwork, v: Float64Array): SpikingNetwork => { const j = template.toJSON() as unknown as Record<string, unknown>; let o = 0; for (const [k] of GROUPS) { const len = (j[k] as number[]).length; j[k] = Array.from(v.subarray(o, o + len)); o += len; } return SpikingNetwork.fromJSON(j as unknown as BrainSnapshot); };
const gauss = (r: () => number): number => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());
let bestHeld = heldScore(champion), bestBrain = champion;
for (let g = 1; g <= generations && method === "es"; g += 1) {
  const courses = draw(perGen), theta = flat(champion), sig = sigmas(champion), lim = limits(champion), r = mulberry32(g * 7919 + 3);
  const eps: Float64Array[] = [], scores: number[] = [];
  for (let i = 0; i < pairs; i += 1) {
    const e = Float64Array.from(theta, () => gauss(r)); eps.push(e);
    for (const sign of [1, -1]) scores.push(fitness(build(champion, Float64Array.from(theta, (t, k) => t + sign * sig[k] * e[k])), courses));
  }
  // Rank shaping: utilities evenly spread from -0.5 to 0.5.
  const order = scores.map((s, i) => [s, i] as const).sort((a, b) => a[0] - b[0]), u = new Array(scores.length).fill(0);
  order.forEach(([, i], rank) => { u[i] = rank / (scores.length - 1) - 0.5; });
  const next = Float64Array.from(theta);
  for (let i = 0; i < pairs; i += 1) { const w = u[2 * i] - u[2 * i + 1]; for (let k = 0; k < next.length; k += 1) next[k] += (lr * sig[k] * w * eps[i][k]) / pairs; }
  for (let k = 0; k < next.length; k += 1) next[k] = Math.max(-lim[k], Math.min(lim[k], next[k]));
  champion = build(champion, next);
  if (g % 10 === 0 || g === generations) {
    const h = heldScore(champion); if (h > bestHeld) { bestHeld = h; bestBrain = champion; }
    console.log(`generation ${g}: held-out course score ${h.toFixed(3)} (best ${bestHeld.toFixed(3)})`); writeFileSync(out, brainFile(bestBrain.toJSON(), { fitness: bestHeld, generation: g, label: `driver school: generation ${g}, held-out course score ${bestHeld.toFixed(3)}`, run: "driver-school" }));
  }
}
for (let g = 1; g <= generations && method === "keep"; g += 1) {
  const courses = draw(perGen);
  let best = champion, bestScore = fitness(champion, courses);
  for (let i = 0; i < lambda; i += 1) {
    const m = champion.mutate(0.1, 0.16, g * 1000 + i), s = fitness(m, courses);
    if (s > bestScore) { best = m; bestScore = s; }
  }
  champion = best;
  if (g % 25 === 0 || g === generations) { console.log(`generation ${g}: held-out course score ${heldScore(champion).toFixed(3)}`); writeFileSync(out, brainFile(champion.toJSON(), { fitness: 0, generation: g, label: `driver school (keep the best): generation ${g}`, run: "driver-school" })); }
}
process.exit(0);
