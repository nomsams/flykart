// Move the trained visual racer into the forest: fit the ten gains of the road translator (src/evolve/racer-transplant.ts) by the
// cross-entropy method. No weight of the racer is trained here.
//
//   npx vite-node scripts/evolve-racer-transplant.ts [--from=assets/flykart-visual.json] [--out=brains/racer-forest-start.json] [--generations=7] [--workers=3]
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, setPriority, constants as osConstants } from "node:os";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import { readFounder } from "../src/evolve/founders";
import { brainFile } from "../src/evolve/persist";
import { ROAD_GAINS, transplantRacer, type RoadGains } from "../src/evolve/racer-transplant";
import { startBackend, trial, value } from "./body-trials";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const from = flag("from") ?? "assets/flykart-visual.json", out = flag("out") ?? "brains/racer-forest-start.json";
const generations = Number(flag("generations") ?? 7), workers = Number(flag("workers") ?? Math.max(1, cpus().length - 1));
try { setPriority(0, osConstants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not permitted */ }

// The racer, never the open-world brain that the same save file also carries.
const raw = JSON.parse(readFileSync(from, "utf8")) as { racer?: { controller: { network: BrainSnapshot } }; network?: BrainSnapshot };
const found = raw.racer?.controller.network ?? raw.network;
if (!found) throw new Error(`${from}: no racer controller in this file`);
const racer = SpikingNetwork.fromJSON(found).toJSON() as BrainSnapshot;

const names = Object.keys(ROAD_GAINS) as (keyof RoadGains)[];
const gainsOf = (v: number[]): RoadGains => Object.fromEntries(names.map((n, i) => [n, v[i]])) as RoadGains;
const backend = await startBackend(workers, "evolve-worker-transplant");
const held = Array.from({ length: 48 }, (_, i) => trial(700_000 + i, false));
const exam = async (brain: BrainSnapshot): Promise<string> => {
  const parts = Array.from({ length: 12 }, (_, k) => held.slice(4 * k, 4 * k + 4));
  const result = (await Promise.all(parts.map((p) => backend.evaluate([brain], p)))).flatMap((r) => r[0]);
  return `${(100 * result.reduce((a, o) => a + o.goals / Math.max(1, o.goalTarget), 0) / result.length).toFixed(0)}% of held-out flags, score ${(result.reduce((a, o) => a + value(o), 0) / result.length).toFixed(3)}`;
};
// The open-world brains on the same 48 trials, for comparison.
for (const other of [from, "brains/driver-school-1.json"]) console.log(`open-world brain (${other === from ? "as saved" : "after driver school"}): ${await exam(SpikingNetwork.fromJSON(readFounder(readFileSync(other, "utf8"), other).brain as BrainSnapshot).toJSON() as BrainSnapshot)}`);
console.log(`racer from ${from}, plain translator: ${await exam(transplantRacer(racer))}`);

// Gains may be negative or zero: the search starts at the plain translator and narrows round the best quarter.
let mean = names.map((n) => ROAD_GAINS[n]), spread = names.map((n) => 0.7 * Math.abs(ROAD_GAINS[n]) + 0.3);
const r = mulberry32(41), gauss = (): number => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());
for (let g = 1; g <= generations; g += 1) {
  const candidates = [mean, ...Array.from({ length: 23 }, () => mean.map((m, i) => m + spread[i] * gauss()))];
  const trials = [...Array.from({ length: 5 }, (_, i) => trial(900_000 + g * 100 + i, true)), ...Array.from({ length: 5 }, (_, i) => trial(900_050 + g * 100 + i, false))];
  const outcomes = await backend.evaluate(candidates.map((c) => transplantRacer(racer, gainsOf(c))), trials);
  const scores = outcomes.map((o) => o.reduce((a, x) => a + value(x), 0) / o.length);
  const elite = scores.map((s, i) => [s, i] as const).sort((a, b) => b[0] - a[0]).slice(0, 6).map(([, i]) => candidates[i]);
  mean = mean.map((_, i) => elite.reduce((a, c) => a + c[i], 0) / elite.length);
  spread = spread.map((s, i) => Math.max(0.1, Math.sqrt(elite.reduce((a, c) => a + (c[i] - mean[i]) ** 2, 0) / elite.length) * 0.8 + s * 0.2));
  console.log(`generation ${g}: best ${Math.max(...scores).toFixed(3)}, mean of all ${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(3)}`);
}
const gains = gainsOf(mean), brain = transplantRacer(racer, gains);
const result = await exam(brain);
console.log(`fitted gains ${names.map((n) => `${n} ${gains[n].toFixed(2)}`).join(", ")}\nfitted translator: ${result}`);
writeFileSync(out, brainFile(brain, { fitness: 0, generation: 0, label: `visual racer in the forest (translator fitted, weights untrained): ${result}`, run: "racer-forest" }));
backend.close();
process.exit(0);
