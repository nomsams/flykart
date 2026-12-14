// Which brain drives best, and how do they fail? Every brain gets the same trials, in the forest and in a flat, with the flag
// only found by camera ("search") or its direction given ("compass": the driving alone, an upper bound).
//
//   npx vite-node scripts/evolve-diagnose.ts [trials] [--brains=label:file,...] [--seed=40000] [--workers=3] [--long]
import { existsSync, readFileSync } from "node:fs";
import { cpus, setPriority, constants as osConstants } from "node:os";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { DEFAULT_CAPTAIN } from "../src/evolve/captain";
import type { CaseSpec } from "../src/evolve/cases";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import { DEFAULT_SENSE_MEMORY } from "../src/evolve/sense-memory";
import { readFounder } from "../src/evolve/founders";
import type { Diagnosis } from "./diagnose-worker";
import { trial } from "./body-trials";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const n = Number(args.find((a) => /^\d+$/.test(a)) ?? 32), seed = Number(flag("seed") ?? 40000), long = args.includes("--long");
const workers = Number(flag("workers") ?? Math.max(1, cpus().length - 1));
try { setPriority(0, osConstants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not permitted */ }
const brains = (flag("brains") ?? "open-world:assets/flykart-visual.json,driver-school:brains/driver-school-1.json,racer:brains/racer-forest-start.json,trained:brains/forest-body.json")
  .split(",").map((b) => b.split(":")).filter(([, file]) => existsSync(file))
  .map(([label, file]) => ({ label, brain: SpikingNetwork.fromJSON(readFounder(readFileSync(file, "utf8"), file).brain as BrainSnapshot).toJSON() as BrainSnapshot }));

// --captains: the same brain with each way of choosing where to go while no flag is in view.
const variants: { name: string; captain?: "none" | "heuristic" | "map" }[] = args.includes("--captains")
  ? [{ name: "no captain", captain: "none" }, { name: "heuristic", captain: "heuristic" }, { name: "map captain", captain: "map" }]
  : [{ name: "" }];
const pool = await Pool.create("scripts/diagnose-worker.ts", "diagnose-worker", workers);
const rows: { place: "forest" | "apartment"; compass: boolean; seconds: number }[] = [];
if (args.includes("--captains")) for (const place of ["forest", "apartment"] as const) for (const seconds of [70, 300]) rows.push({ place, compass: false, seconds });
else for (const place of ["forest", "apartment"] as const) for (const compass of [false, true]) rows.push({ place, compass, seconds: 70 });
const only = flag("places");
if (only) rows.splice(0, rows.length, ...rows.filter((r) => r.place === only));
if (long) for (const place of ["forest", "apartment"] as const) rows.push({ place, compass: false, seconds: 300 });

console.log(`${n} trials per line, seed ${seed}, two flags each. Seconds are per trial.`);
for (const row of rows) {
  console.log(`\n${row.place === "forest" ? "FOREST" : "ROOM"} · ${row.compass ? "compass to the flag" : "no compass (camera only)"} · ${row.seconds} s limit`);
  for (const { label: brainName, brain } of brains) for (const variant of variants) {
    const label = variant.name || brainName;
    const specs: CaseSpec[] = Array.from({ length: n }, (_, i) => {
      const spec = trial(seed + i, false);
      const memory = typeof spec.senseMemory === "object" ? spec.senseMemory : undefined;
      const { captain: _captain, mapCaptain: _map, ...plain } = memory ?? DEFAULT_SENSE_MEMORY;
      const chosen = variant.captain === "heuristic" ? { ...plain, captain: DEFAULT_CAPTAIN } : variant.captain === "map" ? { ...plain, mapCaptain: DEFAULT_MAP_CAPTAIN } : plain;
      return { ...spec, ...(variant.captain ? { senseMemory: chosen } : {}), change: false, body: 1, guided: row.compass, scenario: { ...spec.scenario, habitat: row.place, maxTicks: row.seconds * 30 } };
    });
    const out = await Promise.all(specs.map((spec) => pool.run<Diagnosis>({ brain, spec }).catch((e: Error) => { console.error(`TRIAL FAILED: seed ${spec.seed}, ${row.place}, ${label}: ${e.stack ?? e.message}`); process.exit(1); })));
    const mean = (f: (d: Diagnosis) => number): number => out.reduce((a, d) => a + f(d), 0) / out.length;
    console.log(`  ${label.padEnd(14)} flags ${(100 * mean((d) => d.flags)).toFixed(0).padStart(3)}% · all flags ${(100 * mean((d) => (d.flags >= 1 ? 1 : 0))).toFixed(0).padStart(3)}% · crashed ${(100 * mean((d) => (d.crashed ? 1 : 0))).toFixed(0)}% · stuck ${mean((d) => d.stuck).toFixed(1)} s (unnoticed ${mean((d) => d.unaware).toFixed(1)}) · circling ${mean((d) => d.circling).toFixed(1)} s · reversing ${mean((d) => d.reversing).toFixed(1)} s (brain's own ${mean((d) => d.ownReverse).toFixed(1)}) · lasted ${mean((d) => d.seconds).toFixed(0)} s`);
    const ends = ["goals", "timeout", "pinned", "stall", "idle", "crash"].map((e) => `${e} ${out.filter((d) => d.endedBy === e).length}`).join(", ");
    console.log(`  ${"".padEnd(14)} ended: ${ends}`);
    const why: Record<string, number> = {};
    for (const d of out) for (const [k, v] of Object.entries(d.triggers)) why[k] = (why[k] ?? 0) + v;
    console.log(`  ${"".padEnd(14)} back-outs per trial: ${Object.entries(why).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(", ")}`);
  }
}
await pool.close();
process.exit(0);
