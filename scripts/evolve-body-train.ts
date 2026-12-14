// Headless training for the robot with a laser and a gyro: breed the transplanted visual racer (evolve-racer-transplant.ts) across forests, lawns and pavements, in a different
// body every trial, so that the next real body is one more of the same.
//
//   npm run evolve:body-train -- [--minutes=150] [--from=brains/racer-forest-start.json] [--out=brains/forest-body.json] [--workers=3]
//
// An evolution strategy (Salimans et al. 2017), as in driver school: mirrored pairs of weight perturbations drive the same
// trials and the weights move along the rank-weighted average of the perturbations. Each generation mixes waypoint courses
// (a dense score) with real searches for the flag. Every eight generations the current brain takes the same 48 searches, and the
// best so far on those is written to --out. The same command with --from=<out>.latest.json carries on.
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, setPriority, constants as osConstants } from "node:os";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import type { CaseSpec } from "../src/evolve/cases";
import { readFounder } from "../src/evolve/founders";
import { brainFile } from "../src/evolve/persist";
import { startBackend, trial, value } from "./body-trials";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const minutes = Number(flag("minutes") ?? 150), from = flag("from") ?? "brains/racer-forest-start.json", out = flag("out") ?? "brains/forest-body.json";
const workers = Number(flag("workers") ?? Math.max(1, cpus().length - 1)), pairs = Number(flag("pairs") ?? 9), lr = Number(flag("lr") ?? 0.5);
try { setPriority(0, osConstants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not permitted */ }

const backend = await startBackend(workers, "evolve-worker-body");

// The weights as one vector, with the size of a perturbation and the limit for each group.
const GROUPS = [["inputWeights", 0.05, 3], ["recurrentWeights", 0.012, 1.5], ["outputWeights", 0.035, 3], ["bias", 0.006, 0.8]] as const;
const start = SpikingNetwork.fromJSON(readFounder(readFileSync(from, "utf8"), from).brain as BrainSnapshot).toJSON() as unknown as Record<string, number[]>;
const sigma = Float64Array.from(GROUPS.flatMap(([k, s]) => start[k].map(() => s))), limit = Float64Array.from(GROUPS.flatMap(([k, , l]) => start[k].map(() => l)));
const build = (v: Float64Array): BrainSnapshot => { const j = structuredClone(start) as Record<string, unknown>; let o = 0; for (const [k] of GROUPS) { const n = start[k].length; j[k] = Array.from(v.subarray(o, o + n)); o += n; } return j as unknown as BrainSnapshot; };
let theta = Float64Array.from(GROUPS.flatMap(([k]) => start[k]));

const held = Array.from({ length: 48 }, (_, i) => trial(700_000 + i, false));
const exam = async (brain: BrainSnapshot): Promise<{ score: number; flags: number }> => {
  const parts = Array.from({ length: 12 }, (_, k) => held.slice(4 * k, 4 * k + 4));
  const result = (await Promise.all(parts.map((p) => backend.evaluate([brain], p)))).flatMap((r) => r[0]);
  return { score: result.reduce((a, o) => a + value(o), 0) / result.length, flags: result.reduce((a, o) => a + o.goals / Math.max(1, o.goalTarget), 0) / result.length };
};
const save = (path: string, brain: BrainSnapshot, generation: number, fitness: number, label: string): void => writeFileSync(path, brainFile(brain, { fitness, generation, label, run: "forest-body" }));

const began = Date.now();
let best = await exam(build(theta)), generation = 0;
console.log(`start (${from}): held-out searches ${(100 * best.flags).toFixed(0)}% of flags, score ${best.score.toFixed(3)}`);
save(out, build(theta), 0, best.score, `forest-body: start, ${(100 * best.flags).toFixed(0)}% of held-out flags`);
// Trials never repeat across generations, nor between runs started at different times.
let cursor = (Number(flag("seed") ?? 1) % 100) * 100_000 + 1;
while (Date.now() - began < minutes * 60_000) {
  generation += 1;
  const trials = [...Array.from({ length: 5 }, () => trial(cursor++, true)), ...Array.from({ length: 5 }, () => trial(cursor++, false))];
  const r = mulberry32(generation * 7919 + 3 + cursor);
  const gauss = (): number => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());
  const noise = Array.from({ length: pairs }, () => Float64Array.from(theta, gauss));
  const candidates = noise.flatMap((e) => [1, -1].map((sign) => build(Float64Array.from(theta, (t, k) => t + sign * sigma[k] * e[k]))));
  const outcomes = await backend.evaluate(candidates, trials);
  const scores = outcomes.map((o) => o.reduce((a, x) => a + value(x), 0) / o.length);
  const order = scores.map((s, i) => [s, i] as const).sort((a, b) => a[0] - b[0]), utility = new Array(scores.length).fill(0);
  order.forEach(([, i], rank) => { utility[i] = rank / (scores.length - 1) - 0.5; });
  const next = Float64Array.from(theta);
  for (let i = 0; i < pairs; i += 1) { const w = utility[2 * i] - utility[2 * i + 1]; for (let k = 0; k < next.length; k += 1) next[k] += (lr * sigma[k] * w * noise[i][k]) / pairs; }
  for (let k = 0; k < next.length; k += 1) next[k] = Math.max(-limit[k], Math.min(limit[k], next[k]));
  theta = next;
  if (generation % 8 === 0 || Date.now() - began >= minutes * 60_000) {
    const now = await exam(build(theta));
    save(`${out}.latest.json`, build(theta), generation, now.score, `forest-body: generation ${generation}`);
    if (now.score > best.score) { best = now; save(out, build(theta), generation, now.score, `forest-body: generation ${generation}, ${(100 * now.flags).toFixed(0)}% of held-out flags`); }
    console.log(`generation ${generation} · ${((Date.now() - began) / 60_000).toFixed(0)} min · held-out ${(100 * now.flags).toFixed(0)}% of flags, score ${now.score.toFixed(3)} (best ${(100 * best.flags).toFixed(0)}%, ${best.score.toFixed(3)})`);
  }
}
console.log(`done: ${generation} generations, best held-out ${(100 * best.flags).toFixed(0)}% of flags, written to ${out}`);
backend.close();
process.exit(0);
