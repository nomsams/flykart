// Measures what simple scripted drivers, and the repository's own visual brain, find on every stage and writes
// public/evolve-baselines.json, which the Evolve page shows beside each stage and draws on the progress chart: the number an
// evolved brain has to beat to count as having learned something. All of them stand behind the platform's short-term memory
// (a remembered flag, a back-out reflex, a stuck check, motor dead-zone compensation); the last row adds the captain.
// Re-run it whenever the simulator changes (a few minutes).
//
//   npm run evolve:baselines            (24 fresh trials per stage and driver)
//   npm run evolve:baselines -- 48      (more trials: a tighter number)
//   npm run evolve:baselines -- 24 --life   (also stage 8, living in one place: lives of three five-minute trials, slow)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { SpikingNetwork } from "../src/core";
import { measureBaselines } from "../src/evolve/baselines";
import { DEFAULT_CAPTAIN } from "../src/evolve/captain";
import { readFounder } from "../src/evolve/founders";
import { DEFAULT_SENSE_MEMORY } from "../src/evolve/sense-memory";

const trials = Math.max(4, Number(process.argv[2]) || 24);
const visual = readFounder(readFileSync("assets/flykart-visual.json", "utf8"), "assets/flykart-visual.json").brain;
const table = measureBaselines(trials, 9100, [
  { name: "visual", make: () => SpikingNetwork.fromJSON(visual), memory: true },
  { name: "visualCaptain", make: () => SpikingNetwork.fromJSON(visual), memory: { ...DEFAULT_SENSE_MEMORY, captain: DEFAULT_CAPTAIN } },
], process.argv.includes("--life"));
mkdirSync("public", { recursive: true });
writeFileSync("public/evolve-baselines.json", JSON.stringify(table, null, 1));
const pct = (v: number | undefined): string => (v === undefined ? "   -" : `${Math.round(v * 100)}%`.padStart(4));
console.log(`Share of flags found on ${trials} fresh trials per stage:`);
console.log("stage  turn-and-go  expert  explorer(no memory)  explorer  visual brain  visual+captain");
table.reach.spinner.forEach((_, i) => { const title = table.stages[i]; console.log(`${String(i + 1).padStart(3)}   ${pct(table.reach.spinner[i])}        ${pct(table.reach.expert[i])}    ${pct(table.reach.explorerNoMemory[i])}                 ${pct(table.reach.explorer[i])}      ${pct(table.reach.visual?.[i])}        ${pct(table.reach.visualCaptain?.[i])}   ${title}`); });
process.exit(0);
