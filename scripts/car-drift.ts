// Why does the car lose track of where it is? The same drives, with the position estimate rebuilt from different mixes of
// what the car believes and what is true: its heading (gyro) and its distance travelled (motor model, laser).
//
//   npx vite-node scripts/car-drift.ts [--brain=file] [--trials=96] [--seed=95000] [--scale=0.89]
//   --scale: also try the car's own distance times this, a fixed correction (its heading unchanged).
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { runCaseWith } from "../src/evolve/cases";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES } from "./car-brains";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const trials = Number(flag("trials") ?? 96), seed = Number(flag("seed") ?? 95_000);
const brain = loadDriver(flag("brain") ?? SOURCES.room9) as BrainSnapshot;
const marks = [10, 30, 60], wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const NAMES = ["as the car has it", "with a perfect gyro", "with perfect distance", "with both perfect (side slip is left)", "own distance times --scale"];
const scale = Number(flag("scale") ?? 0.89);
const errors = NAMES.map(() => marks.map(() => [] as number[])), degrees = marks.map(() => [] as number[]), ratio: number[] = [];

for (const base of mixed(seed, trials)) {
  let prev: { x: number; y: number; h: number; ex: number; ey: number; eh: number } | null = null, start = { x: 0, y: 0, h: 0 }, tick = 0, said = 0, went = 0;
  const at = NAMES.map(() => ({ x: 0, y: 0 }));
  runCaseWith(SpikingNetwork.fromJSON(brain), { ...base, senseMemory: CAR_FRONT }, {
    after: ({ x, y, heading, memory }) => {
      if (!memory) return;
      const e = memory.pose;
      if (!prev) { start = { x, y, h: heading }; prev = { x, y, h: heading, ex: e.x, ey: e.y, eh: e.heading }; return; }
      tick += 1;
      const h = wrap(heading - start.h), estimated = (e.x - prev.ex) * Math.cos(e.heading) + (e.y - prev.ey) * Math.sin(e.heading);
      const forward = (x - prev.x) * Math.cos(heading) + (y - prev.y) * Math.sin(heading);
      said += Math.abs(estimated); went += Math.abs(forward);
      [[e.heading, estimated], [h, estimated], [e.heading, forward], [h, forward], [e.heading, estimated * scale]].forEach(([a, d], i) => { at[i].x += Math.cos(a) * d; at[i].y += Math.sin(a) * d; });
      prev = { x, y, h: heading, ex: e.x, ey: e.y, eh: e.heading };
      const m = marks.indexOf(tick / 30);
      if (m < 0) return;
      const c = Math.cos(start.h), s = Math.sin(start.h), tx = (x - start.x) * c + (y - start.y) * s, ty = -(x - start.x) * s + (y - start.y) * c;
      at.forEach((p, i) => errors[i][m].push(Math.hypot(tx - p.x, ty - p.y) * 1.1));
      degrees[m].push(Math.abs(wrap(e.heading - h)) * 57.3);
    },
  });
  if (went > 50) ratio.push(said / went);
}
const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1] ?? NaN;
console.log(`position error, median, after ${marks.join(" / ")} s (${marks.map((_, m) => degrees[m].length).join(" / ")} runs still going)`);
NAMES.forEach((name, i) => console.log(`  ${name.padEnd(40)} ${marks.map((_, m) => `${median(errors[i][m]).toFixed(0)} cm`).join(" / ")}`));
console.log(`heading error, median: ${marks.map((_, m) => `${median(degrees[m]).toFixed(1)} deg`).join(" / ")}`);
console.log(`distance the car thinks it went, as a share of what it went: median ${(100 * median(ratio)).toFixed(0)} %, one run in ten under ${(100 * [...ratio].sort((a, b) => a - b)[Math.floor(ratio.length / 10)]).toFixed(0)} %, one in ten over ${(100 * [...ratio].sort((a, b) => a - b)[Math.floor((9 * ratio.length) / 10)]).toFixed(0)} %`);
