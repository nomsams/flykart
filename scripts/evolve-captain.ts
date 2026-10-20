// Tunes the captain's four numbers on a driver that is held still (src/evolve/captain-tune.ts), and checks the result on fresh
// trials. The driver is any brain file the Evolve page can load (a run's stage winner, the repository's visual brain, ...).
//
//   npm run evolve:captain -- brains/night1-stage4-L17.json --stages=2,3,4,5 [--trials=12] [--rounds=3]
//   npm run evolve:captain -- brains/night1-stage4-L17.json --stages=3,4 --state=runs/night1/state.json   (also stores the result as that run's captain)
//
// Stages are numbered from 1. The captain it prints can be pasted into a run's settings (config.captain) or kept as the default
// in src/evolve/captain.ts.
import { readFileSync, writeFileSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import { tuneCaptain } from "../src/evolve/captain-tune";
import { readFounder } from "../src/evolve/founders";

const argv = process.argv.slice(2), file = argv.find((a) => !a.startsWith("--"));
if (!file) { console.error("usage: npm run evolve:captain -- <brain.json> [--stages=2,3,4] [--trials=12] [--rounds=3] [--state=run.json]"); process.exit(1); }
const flag = (name: string): string | undefined => argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const stages = (flag("stages") ?? "2,3,4,5").split(",").map((s) => Number(s) - 1).filter((s) => s >= 0 && s <= 5);
const brain = readFounder(readFileSync(file, "utf8"), file).brain as BrainSnapshot;
const result = tuneCaptain(brain, stages, { trials: Number(flag("trials")) || 12, rounds: Number(flag("rounds")) || 3, onProgress: (t) => console.log(t) });
const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;
console.log(`\nstages ${stages.map((s) => s + 1).join(",")}: on the trials it was tuned on ${pct(result.startReach)} -> ${pct(result.searchReach)}`);
console.log(`on fresh trials: no captain ${pct(result.heldOutNone)}, default captain ${pct(result.heldOutStart)}, tuned ${pct(result.heldOut)} (${result.kept ? "kept" : "not kept: the default did as well or better"})`);
console.log(JSON.stringify(result.params));
const statePath = flag("state");
if (statePath) {
  const state = JSON.parse(readFileSync(statePath, "utf8")) as { config: { captain: unknown } };
  state.config.captain = result.params;
  writeFileSync(statePath, JSON.stringify(state));
  console.log(`stored in ${statePath}`);
}
process.exit(0);
