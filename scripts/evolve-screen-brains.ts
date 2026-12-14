// A tournament over a folder of saved brains: which one should the sensor robot start from? Every brain in every file is tried
// (track racers through the road translator, plain and fitted), first on a short screen, then the best on fresh trials.
//
//   npx vite-node scripts/evolve-screen-brains.ts "<folder>" [--only=file1.json,file2.json] [--screen=16] [--final=48] [--top=6] [--workers=3] [--out=brains/screen-best.json]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cpus, setPriority, constants as osConstants } from "node:os";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { widenBrain } from "../src/vision/inputs";
import type { CaseSpec } from "../src/evolve/cases";
import { brainFile } from "../src/evolve/persist";
import { FITTED_ROAD_GAINS as FITTED, ROAD_GAINS, transplantRacer } from "../src/evolve/racer-transplant";
import type { Diagnosis } from "./diagnose-worker";
import { mixed as trials } from "./body-trials";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const folder = args.find((a) => !a.startsWith("--"));
if (!folder) throw new Error("give the folder of brain files");
const screenN = Number(flag("screen") ?? 16), finalN = Number(flag("final") ?? 48), top = Number(flag("top") ?? 6);
const workers = Number(flag("workers") ?? Math.max(1, cpus().length - 1)), out = flag("out") ?? "brains/screen-best.json";
try { setPriority(0, osConstants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not permitted */ }

type Candidate = { name: string; brain: BrainSnapshot };
const candidates: Candidate[] = [], seen = new Set<string>(), skipped: string[] = [];
const fingerprint = (b: BrainSnapshot): string => [b.inputWeights, b.recurrentWeights, b.outputWeights].map((l) => l.reduce((a, v, i) => a + v * ((i % 97) + 1), 0).toFixed(6)).join(":") + b.hiddenCount;
function add(name: string, snapshot: BrainSnapshot, racer: boolean): void {
  let brain: BrainSnapshot;
  try { brain = SpikingNetwork.fromJSON(snapshot).toJSON() as BrainSnapshot; } catch { skipped.push(`${name} (${snapshot.inputCount} inputs: an older format)`); return; }
  const key = `${racer}:${fingerprint(brain)}`;
  if (seen.has(key)) return;
  seen.add(key);
  if (!racer) { candidates.push({ name, brain: brain.inputCount === 17 ? widenBrain(brain) : brain }); return; }
  candidates.push({ name: `${name} [racer, plain]`, brain: transplantRacer(brain, ROAD_GAINS) }, { name: `${name} [racer, fitted]`, brain: transplantRacer(brain, FITTED) });
}

type Node = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const only = flag("only")?.split(",");
for (const file of readdirSync(folder).filter((f) => f.endsWith(".json") && (!only || only.includes(f)))) {
  const j = JSON.parse(readFileSync(join(folder, file), "utf8")) as Node, short = file.replace(/^flykart-|\.json$/g, "");
  if (j.champion?.brain || j.hall) {
    // An overnight run: its champion, best exam, hall of fame and stage winners.
    for (const [label, entry] of [["champion", j.champion], ["best exam", j.bestExam], ...(j.hall ?? []).map((h: Node, i: number) => [`hall ${i}`, h]), ...(j.archive ?? []).map((h: Node, i: number) => [`stage winner ${i}`, h])] as [string, Node | undefined][]) if (entry?.brain) add(`${short} ${label}`, entry.brain, false);
    continue;
  }
  if (j.racer?.controller?.network) add(`${short} racer`, j.racer.controller.network, true);
  if (j.world?.controller?.network) add(`${short} world`, j.world.controller.network, false);
  const single = j.controller?.network ?? j.brain?.controller?.network ?? j.network;
  const domain = j.controller?.domain ?? j.brain?.controller?.domain ?? j.domain;
  if (single) add(short, single, domain === undefined ? true : domain === "track");
}
// The brains to beat.
const repo = JSON.parse(readFileSync("assets/flykart-visual.json", "utf8")) as Node;
add("repo visual racer", repo.racer.controller.network, true);
add("repo open-world (driver school)", (JSON.parse(readFileSync("brains/driver-school-1.json", "utf8")) as Node).network, false);
console.log(`${candidates.length} different drivers to try${skipped.length ? `; skipped ${skipped.join(", ")}` : ""}`);

const pool = await Pool.create("scripts/diagnose-worker.ts", "diagnose-worker-screen", workers);
type Score = { name: string; brain: BrainSnapshot; flags: number; rows: Diagnosis[] };
const score = async (c: Candidate, specs: CaseSpec[]): Promise<Score> => {
  const rows = await Promise.all(specs.map((spec) => pool.run<Diagnosis>({ brain: c.brain, spec })));
  return { ...c, rows, flags: rows.reduce((a, d) => a + d.flags, 0) / rows.length };
};
const first: Score[] = [];
const specs = trials(51_000, screenN);
for (let i = 0; i < candidates.length; i += workers) first.push(...(await Promise.all(candidates.slice(i, i + workers).map((c) => score(c, specs)))));
first.sort((a, b) => b.flags - a.flags);
console.log(`\nScreen (${screenN} trials each), the best 15:`);
for (const s of first.slice(0, 15)) console.log(`  ${(100 * s.flags).toFixed(0).padStart(3)}%  ${s.name}`);

const finalists = [...first.slice(0, top), ...first.slice(top).filter((s) => s.name.startsWith("repo "))];
const fresh = trials(61_000, finalN), final: Score[] = [];
for (const f of finalists) final.push(await score(f, fresh));
final.sort((a, b) => b.flags - a.flags);
console.log(`\nFinal (${finalN} fresh trials each):             all  | forest search, forest compass, room search, room compass`);
for (const s of final) {
  const row = (apartment: boolean, compass: boolean): string => { const r = s.rows.filter((_, i) => (i % 2 === 1) === apartment && (i % 4 >= 2) === compass); return `${(100 * r.reduce((a, d) => a + d.flags, 0) / r.length).toFixed(0)}%`; };
  console.log(`  ${s.name.padEnd(56)} ${(100 * s.flags).toFixed(0).padStart(3)}%  | ${row(false, false)}, ${row(false, true)}, ${row(true, false)}, ${row(true, true)}`);
}
writeFileSync(out, brainFile(final[0].brain, { fitness: final[0].flags, generation: 0, label: `best of ${folder.split(/[\/]/).pop()}: ${final[0].name}`, run: "screen" }));
console.log(`\nbest written to ${out}: ${final[0].name}`);
await pool.close();
process.exit(0);
