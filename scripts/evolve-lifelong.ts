// npm run evolve:lifelong -- [habitats per stage] [trials per habitat] [minutes per trial] [conditions] [favourite|anywhere]
//
// A robot that lives in one place. Every trial in a habitat starts from the same dock (the same pose), as a forager starts from
// its nest, and a single flag is put down: at one of three favourite spots of that habitat, or anywhere reachable. The robot is
// the upgraded one (KIT=base for the robot as built, KIT=lean for camera, sonar and collision sensor only): a 160 x 120 flag detector, a gyro and an optical-flow sensor.
//
// Conditions (comma separated):
//   brain, explorer             the repository's visual brain / the scripted explorer, no captain
//   fresh, map, sugar           the visual brain behind the map captain: a new map every trial / the map kept between trials /
//                               kept, and the places flags were found before checked first
//   captain+explorer, captain+spinner, captain+schooled
//                               the map captain with a scripted driver, or with the driver-school brain (SCHOOLED=path,
//                               default brains/driver-school-1.json)
// Switches: SEARCH=frontier (default bayes), ESCAPE=0 (default on), EDGE=1, SEEDBASE=7300, STAGES=3,4,5, TRACE=1 (how idle trials ended).
import { readFileSync } from "node:fs";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import { BASELINES } from "../src/evolve/baselines";
import { caseFor } from "../src/evolve/cases";
import { readFounder } from "../src/evolve/founders";
import { lifeFlags } from "../src/evolve/life";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import { applyKit, BASE_KIT, LEAN_KIT, sampleReality, UPGRADED_KIT } from "../src/evolve/reality";
import { runEpisode } from "../src/evolve/drive";
import { buildScenario, type Scenario } from "../src/evolve/scenario";
import { SenseMemory, DEFAULT_SENSE_MEMORY } from "../src/evolve/sense-memory";

const [perStage, trials, minutes] = [Number(process.argv[2] ?? 3), Number(process.argv[3] ?? 6), Number(process.argv[4] ?? 5)];
const which = (process.argv[5] ?? "fresh,map,sugar,brain,explorer").split(",");
const placement = (process.argv[6] ?? "favourite") as "favourite" | "anywhere";
const stages = (process.env.STAGES ?? "3,4,5").split(",").map((v) => Number(v) - 1);
const kit = process.env.KIT === "base" ? BASE_KIT : process.env.KIT === "lean" ? LEAN_KIT : UPGRADED_KIT, escape = process.env.ESCAPE !== "0", search = process.env.SEARCH === "frontier" ? "frontier" : "bayes";
const visual = readFounder(readFileSync("assets/flykart-visual.json", "utf8"), "v").brain as BrainSnapshot;
const schooledPath = process.env.SCHOOLED ?? "brains/driver-school-1.json";
const schooled = readFounder(readFileSync(schooledPath, "utf8"), schooledPath).brain as BrainSnapshot;
const maxTicks = Math.round(minutes * 60 * 30);

const times: Record<string, number[][]> = {}, endings: Record<string, Record<string, number>> = {};
for (const st of stages) for (let h = 0; h < perStage; h += 1) {
  const spec = caseFor(st, Number(process.env.SEEDBASE ?? 7300) + h), base = buildScenario(spec.scenario);
  const flags = lifeFlags(base, { trials, maxTicks, placement }, 991 + h * 17 + st);
  for (const cond of which) {
    const captained = !(cond === "brain" || cond === "explorer");
    const mem = new SenseMemory({
      ...DEFAULT_SENSE_MEMORY, escape,
      ...(process.env.SMART === "away" ? { smartEscape: true } : process.env.SMART === "toward" ? { smartEscape: { back: 20, swing: 24, hold: 15, toward: true } } : {}),
      ...(captained ? { mapCaptain: { ...DEFAULT_MAP_CAPTAIN, search, detector: kit.flagDetector, keepMap: cond === "map" || cond === "sugar", sugar: cond === "sugar", edge: process.env.EDGE === "1" ? 0.27 : 1, ...(kit.mapCell ? { cell: kit.mapCell } : {}) } } : {}),
    });
    (times[cond] ??= Array.from({ length: trials }, () => []));
    for (let t = 0; t < trials; t += 1) {
      const sc: Scenario = { ...base, goals: [flags[t]], spec: { ...base.spec, maxTicks, goals: 1 } };
      const reality = applyKit(sampleReality(mulberry32(spec.seed + 4 + t), spec.severity, spec.speedFeedback), kit);
      const driver = cond.endsWith("explorer") ? BASELINES.explorer() : cond === "captain+spinner" ? BASELINES.spinner() : SpikingNetwork.fromJSON(cond === "captain+schooled" ? schooled : visual);
      const last: string[] = [];
      const res = runEpisode(driver as unknown as SpikingNetwork, sc, reality, { seed: spec.seed + t * 101, memory: mem, stallCutoffSeconds: 0,
        onTick: process.env.TRACE ? (s, v) => { last.push(`v${v.toFixed(1)} mission ${s[0].toFixed(2)}/${s[1].toFixed(2)} speedIn ${(s[11] * 90).toFixed(0)} pedals ${s[12].toFixed(2)}/${s[13].toFixed(2)} front ${Math.max(s[5], s[6], s[7]).toFixed(2)} stuck ${mem.stuck}`); if (last.length > 330) last.shift(); } : undefined });
      if (process.env.TRACE && res.endedBy === "idle") console.log(`${cond} stage ${st + 1} habitat ${h + 1} trial ${t + 1} idle at ${res.ticks}\n${last.filter((_, i) => i % 33 === 0).join("\n")}`);
      times[cond][t].push(res.goals > 0 ? res.goalTicks[0] / 30 : Infinity);
      const e = (endings[cond] ??= {}); e[res.endedBy ?? "?"] = (e[res.endedBy ?? "?"] ?? 0) + 1;
    }
  }
  process.stderr.write(`habitat ${st + 1}/${h + 1} done\n`);
}
const pct = (v: number[], s: number): string => `${Math.round((100 * v.filter((x) => x <= s).length) / v.length)}%`.padStart(4);
const median = (v: number[]): string => { const a = v.slice().sort((x, y) => x - y), m = a[Math.floor(a.length / 2)]; return Number.isFinite(m) ? `${m.toFixed(0)} s` : "never"; };
console.log(`${perStage * stages.length} habitats (stages ${stages.map((s) => s + 1).join(",")}), ${trials} trials each from the same dock, flags ${placement}, ${minutes} min per trial, robot ${kit === UPGRADED_KIT ? "upgraded" : kit === LEAN_KIT ? "lean" : "as built"}, ${search} search`);
for (const cond of which) {
  const all = times[cond].flat();
  console.log(`${cond.padEnd(16)} found within 30 s ${pct(all, 30)}, 60 s ${pct(all, 60)}, 2 min ${pct(all, 120)}, ${minutes} min ${pct(all, minutes * 60)} | median time by trial: ${times[cond].map(median).join(", ")} | ended ${JSON.stringify(endings[cond])}`);
}
process.exit(0);
