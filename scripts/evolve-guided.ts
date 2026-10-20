// npm run evolve:guided -- <trials per stage>: every driver handed the true bearing of the nearest flag each tick (driver school).
// Pure driving skill: the flag's true bearing every tick (driver school). Can the driver get there round obstacles?
import { readFileSync } from "node:fs";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import { BASELINES } from "../src/evolve/baselines";
import { caseFor } from "../src/evolve/cases";
import { runEpisode } from "../src/evolve/drive";
import { readFounder } from "../src/evolve/founders";
import { sampleReality } from "../src/evolve/reality";
import { buildScenario } from "../src/evolve/scenario";
const load = (f: string): BrainSnapshot => readFounder(readFileSync(f, "utf8"), f).brain as BrainSnapshot;
const drivers: [string, () => unknown][] = [
  ["visual brain", () => SpikingNetwork.fromJSON(load("assets/flykart-visual.json"))],
  ["run-1 stage-4 winner", () => SpikingNetwork.fromJSON(load("brains/night1-stage4-L17.json"))],
  ["bundled", () => SpikingNetwork.fromJSON(load("public/vision/robot/world-controller.json"))],
  ["turn-and-go", () => BASELINES.spinner()],
  ["scripted explorer", () => BASELINES.explorer()],
];
const N = Number(process.argv[2] ?? 16);
for (const [name, make] of drivers) {
  const cells: string[] = []; const ends: Record<string, number> = {}; let sum = 0;
  for (const st of [1, 2, 3, 4, 5]) {
    let r = 0;
    for (let k = 0; k < N; k += 1) {
      const spec = caseFor(st, 9100 + k), sc = buildScenario(spec.scenario), reality = sampleReality(mulberry32(spec.seed + 4), spec.severity, spec.speedFeedback);
      const res = runEpisode(make() as SpikingNetwork, sc, reality, { seed: spec.seed, memory: true, guided: true, stallCutoffSeconds: 0 });
      r += res.goals / Math.max(1, res.goalTarget); ends[res.endedBy ?? "?"] = (ends[res.endedBy ?? "?"] ?? 0) + 1;
    }
    cells.push(`${(100 * r / N).toFixed(0).padStart(3)}%`); sum += r / N;
  }
  console.log(`${name.padEnd(22)} ${cells.join(" ")}  mean ${(100 * sum / 5).toFixed(1)}%  ended ${JSON.stringify(ends)}`);
}
process.exit(0);
