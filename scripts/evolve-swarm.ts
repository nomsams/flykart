// Does a swarm of these brains beat the best of them? Drives each brain alone and all of them together (plain vote) on the
// same fresh trials of every stage, with the short-term memory on, and prints the share of flags found.
//
//   npm run evolve:swarm -- brains/night1-stage2-L7.json brains/night1-stage4-L17.json other-run/best.json
//   npm run evolve:swarm -- --trials=48 --vote=scaled --stages=2,3,4 file1.json file2.json
//
// A swarm helps only when its members make different mistakes: brains from the same lineage usually do not.
import { readFileSync } from "node:fs";
import type { SpikingNetwork } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import { STAGES, caseFor } from "../src/evolve/cases";
import { runEpisode } from "../src/evolve/drive";
import { readFounder } from "../src/evolve/founders";
import { creditedGoals } from "../src/evolve/objective";
import { sampleReality } from "../src/evolve/reality";
import { buildScenario } from "../src/evolve/scenario";
import { Swarm, type Vote } from "../src/evolve/swarm";

const flags = new Map<string, string>(), files: string[] = [];
for (const arg of process.argv.slice(2)) { if (arg.startsWith("--")) { const [k, v] = arg.slice(2).split("="); flags.set(k, v ?? "true"); } else files.push(arg); }
if (files.length < 2) { console.error("Give at least two brain files."); process.exit(1); }
const trials = Number(flags.get("trials") ?? 24), vote = (flags.get("vote") ?? "equal") as Vote;
const stages = (flags.get("stages") ?? "1,2,3,4,5,6").split(",").map((v) => Number(v) - 1).filter((v) => v >= 0 && v < STAGES.length);
const founders = files.map((f) => readFounder(readFileSync(f, "utf8"), f));
const reach = (driver: unknown, stage: number): number => {
  let found = 0;
  for (let k = 0; k < trials; k += 1) {
    const spec = caseFor(stage, 9500 + k), scenario = buildScenario(spec.scenario);
    const result = runEpisode(driver as SpikingNetwork, scenario, sampleReality(mulberry32(spec.seed + 4), spec.severity, spec.speedFeedback), { seed: spec.seed, memory: true });
    found += creditedGoals(result) / Math.max(1, result.goalTarget);
  }
  return found / trials;
};
const row = (label: string, make: () => unknown): void => {
  const v = stages.map((st) => reach(make(), st));
  console.log(label.padEnd(36), v.map((x) => `${Math.round(100 * x)}%`.padStart(5)).join(" "), " mean", `${(100 * v.reduce((a, b) => a + b, 0) / v.length).toFixed(1)}%`);
};
console.log(`share of flags found on ${trials} fresh trials per stage; vote: ${vote}`);
console.log("".padEnd(36), stages.map((s) => `${s + 1}`.padStart(5)).join(" "));
const names = founders.map((f) => f.name.split(/[\\/]/).pop()!);
founders.forEach((f, i) => row(`single: ${names[i].slice(0, 26)}`, () => new Swarm([f.brain], "equal")));
row(`swarm of all ${founders.length} (${vote} vote)`, () => new Swarm(founders.map((f) => f.brain), vote));
process.exit(0);
