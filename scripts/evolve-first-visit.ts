// npm run evolve:first-visit -- [trials per stage] [minutes, 0 = the stage's own clock] [conditions] [stages, default 2,3,4,5,6]
//
// The first-visit stages (a place seen for the first time, two or three flags) with a long clock: how many flags are found when
// the robot has time? Every condition drives the same trials.
//   brain              the repository's visual brain, robot as built, no captain (today's Evolve robot)
//   brain+map          the visual brain behind the map captain, upgraded robot
//   schooled+map       the driver-school brain behind the map captain, upgraded robot
//   explorer           the scripted explorer, robot as built
//   explorer+upgrade   the scripted explorer, upgraded robot
//   schooled+lean      the driver-school brain behind the map captain, lean robot (camera and sonar; 16 px map cells; BUMPER=1 adds a bumper switch)
//   schooled+lean8     the same with 8 px map cells
//   brain+lean         the visual brain, lean robot, no captain
// Switches: SEARCH=frontier (default bayes), ESCAPE=0 (default on with the map captain), SCHOOLED=path.
import { readFileSync } from "node:fs";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import { BASELINES } from "../src/evolve/baselines";
import { caseFor } from "../src/evolve/cases";
import { runEpisode } from "../src/evolve/drive";
import { readFounder } from "../src/evolve/founders";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import { creditedGoals } from "../src/evolve/objective";
import { applyKit, BASE_KIT, LEAN_KIT, sampleReality, UPGRADED_KIT, type RobotKit } from "../src/evolve/reality";
import { buildScenario } from "../src/evolve/scenario";
import { DEFAULT_SENSE_MEMORY, type SenseMemoryOptions } from "../src/evolve/sense-memory";

const trials = Number(process.argv[2] ?? 16), minutes = Number(process.argv[3] ?? 5);
const which = (process.argv[4] ?? "brain,brain+map,schooled+map,explorer,explorer+upgrade").split(",");
const stages = (process.argv[5] ?? "2,3,4,5,6").split(",").map((v) => Number(v) - 1);
const load = (f: string): BrainSnapshot => readFounder(readFileSync(f, "utf8"), f).brain as BrainSnapshot;
const visual = load("assets/flykart-visual.json"), schooled = load(process.env.SCHOOLED ?? "brains/driver-school-1.json");
const search = process.env.SEARCH === "frontier" ? "frontier" : "bayes", escape = process.env.ESCAPE !== "0";

type Condition = { driver: () => unknown; kit: RobotKit; memory: SenseMemoryOptions };
// SMART=away|toward: the escape state machine (escape.ts) with the nose swinging away from / toward the side it was turning to.
const smart = process.env.SMART === "away" || process.env.SMART === "toward" ? { smartEscape: { back: Number(process.env.ESC_BACK ?? 24), swing: Number(process.env.ESC_VEER ?? 30), hold: Number(process.env.ESC_HOLD ?? 15), toward: process.env.SMART === "toward", escalate: process.env.ESC_ALT === "1" } } : {};
const captained = (kit: RobotKit, cell = kit.mapCell): SenseMemoryOptions => ({ ...DEFAULT_SENSE_MEMORY, escape, ...smart, mapCaptain: { ...DEFAULT_MAP_CAPTAIN, search, detector: kit.flagDetector, ...(cell ? { cell } : {}) } });
const conditions: Record<string, Condition> = {
  brain: { driver: () => SpikingNetwork.fromJSON(visual), kit: BASE_KIT, memory: DEFAULT_SENSE_MEMORY },
  "brain+map": { driver: () => SpikingNetwork.fromJSON(visual), kit: UPGRADED_KIT, memory: captained(UPGRADED_KIT) },
  "schooled+map": { driver: () => SpikingNetwork.fromJSON(schooled), kit: UPGRADED_KIT, memory: captained(UPGRADED_KIT) },
  "schooled+lean": { driver: () => SpikingNetwork.fromJSON(schooled), kit: { ...LEAN_KIT, bumper: process.env.BUMPER === "1" }, memory: captained(LEAN_KIT) },
  "schooled+lean8": { driver: () => SpikingNetwork.fromJSON(schooled), kit: LEAN_KIT, memory: captained(LEAN_KIT, 8) },
  "brain+lean": { driver: () => SpikingNetwork.fromJSON(visual), kit: LEAN_KIT, memory: { ...DEFAULT_SENSE_MEMORY, escape, ...smart } },
  explorer: { driver: () => BASELINES.explorer(), kit: BASE_KIT, memory: DEFAULT_SENSE_MEMORY },
  "explorer+upgrade": { driver: () => BASELINES.explorer(), kit: UPGRADED_KIT, memory: DEFAULT_SENSE_MEMORY },
};

console.log(`first visits, ${trials} trials per stage, ${minutes > 0 ? `${minutes} min per trial` : "each stage's own clock"}, ${search} search; share of flags found per stage`);
for (const name of which) {
  const c = conditions[name]; if (!c) throw new Error(`no condition ${name}`);
  const cells: string[] = []; let sum = 0; const ends: Record<string, number> = {};
  for (const st of stages) {
    let found = 0;
    for (let k = 0; k < trials; k += 1) {
      const spec = caseFor(st, 9100 + k), base = buildScenario(spec.scenario);
      const scenario = minutes > 0 ? { ...base, spec: { ...base.spec, maxTicks: Math.round(minutes * 1800) } } : base;
      const reality = applyKit(sampleReality(mulberry32(spec.seed + 4), spec.severity, spec.speedFeedback), c.kit);
      const r = runEpisode(c.driver() as SpikingNetwork, scenario, reality, { seed: spec.seed, memory: c.memory, stallCutoffSeconds: minutes > 0 ? 0 : 25 });
      found += creditedGoals(r) / Math.max(1, r.goalTarget); ends[r.endedBy ?? "?"] = (ends[r.endedBy ?? "?"] ?? 0) + 1;
    }
    cells.push(`${(100 * found / trials).toFixed(0).padStart(3)}%`); sum += found / trials;
  }
  console.log(`${name.padEnd(17)} stages ${stages.map((s) => s + 1).join("/")}: ${cells.join(" ")}  mean ${(100 * sum / stages.length).toFixed(1)}%  ended ${JSON.stringify(ends)}`);
}
process.exit(0);
