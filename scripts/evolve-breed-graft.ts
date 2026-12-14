// Breed unrelated brains by grafting them (src/evolve/graft.ts) and searching, with the cross-entropy method, how they share the
// wheel. Selection is on a mix of forest and room trials, with and without a compass. The first generation also holds each
// parent alone, every pair, and a few ordinary neuron crossovers for comparison.
//
//   npx vite-node scripts/evolve-breed-graft.ts --parents=name:file,name:file,... [--out=brains/bred.json] [--generations=8] [--workers=3]
// A parent file with a racer in it is translated to the forest (racer-transplant.ts) first.
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, setPriority, constants as osConstants } from "node:os";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { widenBrain } from "../src/vision/inputs";
import { mulberry32 } from "../src/vision/rng";
import type { CaseSpec } from "../src/evolve/cases";
import { flatten, graft, ONE, unflatten } from "../src/evolve/graft";
import { brainFile } from "../src/evolve/persist";
import { FITTED_ROAD_GAINS, transplantRacer } from "../src/evolve/racer-transplant";
import type { Diagnosis } from "./diagnose-worker";
import { mixed } from "./body-trials";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const out = flag("out") ?? "brains/bred.json", generations = Number(flag("generations") ?? 8), workers = Number(flag("workers") ?? Math.max(1, cpus().length - 1));
try { setPriority(0, osConstants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not permitted */ }

type Node = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const parents = (flag("parents") ?? "").split(",").filter(Boolean).map((entry) => {
  const at = entry.indexOf(":"), name = entry.slice(0, at), j = JSON.parse(readFileSync(entry.slice(at + 1), "utf8")) as Node;
  const racer = j.racer?.controller?.network as BrainSnapshot | undefined;
  const raw = SpikingNetwork.fromJSON(racer ?? j.network ?? j.controller?.network).toJSON() as BrainSnapshot;
  return { name, brain: racer ? transplantRacer(raw, FITTED_ROAD_GAINS) : raw.inputCount === 17 ? widenBrain(raw) : raw };
});
if (parents.length < 2) throw new Error("--parents=name:file,name:file");

const pool = await Pool.create("scripts/diagnose-worker.ts", "diagnose-worker-graft", workers);
type Score = { fit: number; flags: number; rows: Diagnosis[] };
const score = async (brain: BrainSnapshot, specs: CaseSpec[]): Promise<Score> => {
  const rows = await Promise.all(specs.map((spec) => pool.run<Diagnosis>({ brain, spec })));
  const mean = (f: (d: Diagnosis) => number): number => rows.reduce((a, d) => a + f(d), 0) / rows.length;
  // Flags first; between equals, less time stuck and fewer crashes.
  return { rows, flags: mean((d) => d.flags), fit: mean((d) => d.flags - 0.006 * Math.min(25, d.stuck) - (d.crashed ? 0.15 : 0) + (d.flags >= 1 ? 0.2 * (1 - d.seconds / 70) : 0)) };
};
const columns = (s: Score): string => ["forest search", "room search", "forest compass", "room compass"].map((label, c) => {
  const r = s.rows.filter((_, i) => i % 4 === c);
  return `${label} ${(100 * r.reduce((a, d) => a + d.flags, 0) / r.length).toFixed(0)}%`;
}).join(", ");

const children = (list: number[][]): BrainSnapshot[] => list.map((v) => graft(parents.map((p) => p.brain), unflatten(v)));
const k = parents.length, subsets = Array.from({ length: (1 << k) - 1 }, (_, m) => m + 1);
// Each parent alone and each blend of parents, all outputs shared equally.
const configurations = subsets.map((m) => {
  const members = parents.filter((_, i) => m & (1 << i)).length;
  return { name: parents.filter((_, i) => m & (1 << i)).map((p) => p.name).join(" + "), genes: flatten(parents.map((_, i) => ONE(m & (1 << i) ? (members === 1 ? 1 : 1.3 / members) : 0))) };
});

console.log(`parents: ${parents.map((p) => p.name).join(", ")}\n\nStarting configurations (24 trials each):`);
const specs0 = mixed(71_000, 24);
const start: { v: number[]; s: Score }[] = [];
for (const c of configurations) {
  const s = await score(children([c.genes])[0], specs0);
  start.push({ v: c.genes, s });
  console.log(`  ${c.name.padEnd(44)} flags ${(100 * s.flags).toFixed(0)}%  (${columns(s)})`);
}
if (parents.every((p) => p.brain.hiddenCount === parents[0].brain.hiddenCount)) {
  const naive: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    const a = SpikingNetwork.fromJSON(parents[i % k].brain), b = SpikingNetwork.fromJSON(parents[(i + 1) % k].brain);
    naive.push((await score(a.crossover(b, 100 + i, 0.5).toJSON() as BrainSnapshot, specs0)).flags);
  }
  console.log(`  ordinary neuron crossover, for comparison (6 children): ${naive.map((f) => `${(100 * f).toFixed(0)}%`).join(", ")}`);
}

// Search round the best starting configurations. Genes: 4 output shares, input drive and mission gate per parent.
const best3 = [...start].sort((a, b) => b.s.fit - a.s.fit).slice(0, 3);
let mean = best3[0].v.map((_, i) => best3.reduce((a, c) => a + c.v[i], 0) / best3.length);
const floor = [0.08, 0.08, 0.08, 0.08, 0.04, 0.04];
let spread = mean.map((_, i) => [0.4, 0.4, 0.4, 0.4, 0.15, 0.2][i % 6]);
const r = mulberry32(23), gauss = (): number => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());
const hall: number[][] = best3.map((c) => c.v);
for (let g = 1; g <= generations; g += 1) {
  const sample = Array.from({ length: 15 }, () => mean.map((m, i) => (i % 6 === 4 ? Math.max(0.5, Math.min(1.5, m + spread[i] * gauss())) : i % 6 === 5 ? m + spread[i] * gauss() : Math.max(0, m + spread[i] * gauss()))));
  const candidates = [...sample, mean, hall[0]];
  const specs = mixed(72_000 + g * 100, 20);
  const scores: Score[] = [];
  for (const brain of children(candidates)) scores.push(await score(brain, specs));
  const order = scores.map((s, i) => [s.fit, i] as const).sort((a, b) => b[0] - a[0]);
  const elite = order.slice(0, 5).map(([, i]) => candidates[i]);
  mean = mean.map((_, i) => elite.reduce((a, c) => a + c[i], 0) / elite.length);
  spread = spread.map((s, i) => Math.max(floor[i % 6], 0.6 * Math.sqrt(elite.reduce((a, c) => a + (c[i] - mean[i]) ** 2, 0) / elite.length) + 0.4 * s));
  hall.unshift(candidates[order[0][1]]);
  console.log(`generation ${g}: best child ${(100 * scores[order[0][1]].flags).toFixed(0)}% of flags, centre ${(100 * scores[candidates.indexOf(candidates[15])].flags).toFixed(0)}%`);
}

// The finals, on trials none of them has seen: the search's centre, its recent winners, and each parent alone.
console.log("\nFinals (64 fresh trials each):");
const fresh = mixed(81_000, 64);
const finalists = [{ name: "child: centre of the search", v: mean }, { name: "child: last generation's winner", v: hall[0] }, { name: "child: previous winner", v: hall[1] },
  ...configurations.filter((c) => !c.name.includes(" + ")).map((c) => ({ name: `parent: ${c.name}`, v: c.genes }))];
const results: { name: string; v: number[]; s: Score }[] = [];
for (const f of finalists) { const s = await score(children([f.v])[0], fresh); results.push({ ...f, s }); console.log(`  ${f.name.padEnd(44)} flags ${(100 * s.flags).toFixed(0)}%  (${columns(s)})`); }
const winner = results.filter((x) => x.name.startsWith("child")).sort((a, b) => b.s.fit - a.s.fit)[0];
console.log(`\ngenes of ${winner.name}: ${unflatten(winner.v).map((g, i) => `${parents[i].name}: steer ${g.output[0].toFixed(2)}, go ${g.output[1].toFixed(2)}, brake ${g.output[2].toFixed(2)}, reverse ${g.output[3].toFixed(2)}, drive ${g.drive.toFixed(2)}, gate ${g.gate.toFixed(2)}`).join(" | ")}`);
writeFileSync(out, brainFile(children([winner.v])[0], { fitness: winner.s.flags, generation: generations, label: `graft of ${parents.map((p) => p.name).join(" + ")}: ${(100 * winner.s.flags).toFixed(0)}% on 64 fresh trials`, run: "graft" }));
console.log(`written to ${out}`);
await pool.close();
process.exit(0);
