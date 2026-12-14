// What is each sensor worth to the car? The room brain on the same drives with one thing taken away at a time, on ordinary
// trials and on a bad day (noisier camera and sonar, worse motors), and the best case for a camera that knew the position.
//
//   npx vite-node scripts/car-sensors.ts [--workers=4]      appends to runs/car/sensors.txt
import { appendFileSync, mkdirSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import type { RobotKit } from "../src/evolve/reality";
import type { SenseMemoryOptions } from "../src/evolve/sense-memory";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES, type Driver } from "./car-brains";
import { score, worth, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
mkdirSync("runs/car", { recursive: true });
const log = (text: string): void => { console.log(text); appendFileSync("runs/car/sensors.txt", `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const room = loadDriver(SOURCES.room9) as BrainSnapshot;
/** The brain with every connection from these inputs cut. */
const deaf = (...inputs: number[]): BrainSnapshot => ({ ...room, inputWeights: room.inputWeights.map((w, i) => (inputs.includes(i % room.inputCount) ? 0 : w)) });
const SONAR = [17, 18];
const front: SenseMemoryOptions = { ...CAR_FRONT, captain: null, mapCaptain: DEFAULT_MAP_CAPTAIN };
// The same trials as car-tricks.ts: 320 with usual bodies, 160 with odd and changing ones.
const base = [...mixed(940_000, 320), ...mixed(950_000, 160).map((s) => ({ ...s, body: 1.6, change: true }) as CaseSpec)].map((s) => ({ ...s, senseMemory: front }) as CaseSpec);
const badDay = base.map((s) => ({ ...s, severity: 1.9 }) as CaseSpec);
const kit = (specs: CaseSpec[], change: Partial<RobotKit>): CaseSpec[] => specs.map((s) => ({ ...s, kit: { ...s.kit!, ...change } }));

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-sensors", Number(flag("workers") ?? 4));
const measure = (brain: BrainSnapshot, specs: CaseSpec[]): Promise<Score> => score(pool, brain as Driver, specs);
const against = (s: Score, b: Score, f: (d: Score["rows"][number]) => number): string => {
  const d = s.rows.map((r, i) => f(r) - f(b.rows[i])), mean = d.reduce((a, v) => a + v, 0) / d.length;
  const se = Math.sqrt(d.reduce((a, v) => a + (v - mean) ** 2, 0) / (d.length - 1) / d.length);
  return `${mean >= 0 ? "+" : ""}${(100 * mean).toFixed(1)} ±${(196 * se).toFixed(1)}`;
};
const report = (name: string, s: Score, b: Score): void => log(`  ${name.padEnd(46)} flags ${(100 * s.flags).toFixed(0)}%  trapped ${(100 * s.trapped).toFixed(1)}%  crashed ${(100 * s.crashed).toFixed(1)}%  stuck ${s.stuck.toFixed(1)}s  knocks ${s.knocks.toFixed(1)}  | against all sensors: flags ${against(s, b, (r) => r.flags)}  fit ${against(s, b, worth)}`);

for (const [title, specs] of [["ordinary trials", base], ["a bad day", badDay]] as const) {
  log(`${clock()} ${title} (${specs.length} drives each)`);
  const all = await measure(room, specs);
  report("all sensors", all, all);
  report("brain deaf to the sonar", await measure(deaf(...SONAR), specs), all);
  report("laser not shown to the brain (still checks speed)", await measure(room, specs.map((s) => ({ ...s, senseMemory: { ...front, body: { adapt: true, car: true, fuse: false } } }) as CaseSpec)), all);
  report("no laser", await measure(room, kit(specs, { laser: false })), all);
  report("no laser, no gyro (camera and sonar)", await measure(room, kit(specs, { laser: false, imu: false })), all);
  report("camera only", await measure(deaf(...SONAR), kit(specs, { laser: false, imu: false })), all);
  if (title === "ordinary trials") report("all sensors, and always knows where it is", await measure(room, specs.map((s) => ({ ...s, truePose: true }) as CaseSpec)), all);
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
