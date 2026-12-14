// Can a planner send the car to a place with only the car's own sense of where it is? The same trials with the waypoint's
// direction from the true position (an outside tracker) and from the car's dead reckoning (gyro, motor model, laser), and
// how far that dead reckoning drifts.
//
//   npx vite-node scripts/car-planner.ts [--brain=file] [--trials=48] [--seed=95000]
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { runCaseWith } from "../src/evolve/cases";
import { PLANNER_FACE } from "../src/evolve/sense-memory";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES } from "./car-brains";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const trials = Number(flag("trials") ?? 48), seed = Number(flag("seed") ?? 95_000), file = flag("brain") ?? SOURCES.room9;
const brain = loadDriver(file) as BrainSnapshot;
const marks = [10, 30, 60, 90];

for (const mode of [true, "own"] as const) {
  let flags = 0, first = 0;
  const drift = marks.map(() => [] as number[]);
  for (const base of mixed(seed, trials)) {
    let start: { x: number; y: number; heading: number } | null = null, tick = 0;
    const outcome = runCaseWith(SpikingNetwork.fromJSON(brain), { ...base, guided: mode, senseMemory: { ...CAR_FRONT, face: PLANNER_FACE } }, {
      after: ({ x, y, heading, memory }) => {
        start ??= { x, y, heading };
        tick += 1;
        const at = marks.indexOf(tick / 30);
        if (at < 0 || !memory) return;
        const c = Math.cos(start.heading), s = Math.sin(start.heading), tx = (x - start.x) * c + (y - start.y) * s, ty = -(x - start.x) * s + (y - start.y) * c;
        drift[at].push(Math.hypot(tx - memory.pose.x, ty - memory.pose.y) * 1.1);
      },
    });
    flags += outcome.goals / outcome.goalTarget;
    if (outcome.goals > 0) first += 1;
  }
  const median = (v: number[]): string => (v.length ? `${[...v].sort((a, b) => a - b)[v.length >> 1].toFixed(0)} cm (${v.length} runs)` : "-");
  console.log(`waypoint direction from ${mode === true ? "the true position" : "the car's own estimate"}: reached ${((100 * flags) / trials).toFixed(0)}% of waypoints, the first one in ${((100 * first) / trials).toFixed(0)}% of runs`);
  console.log(`  position error, median: ${marks.map((m, i) => `after ${m} s ${median(drift[i])}`).join(", ")}`);
}
