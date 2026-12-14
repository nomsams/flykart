// Can the laser take the sonar's place? The room brain on the same drives as car-sensors.ts, with the sonar as now, with the
// laser's reading on the brain's sonar inputs, and with nothing there; and which side of the car things come up against.
//
//   npx vite-node scripts/car-swap.ts [--workers=4]      appends to runs/car/sensors.txt
import { appendFileSync, mkdirSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import type { SenseMemoryOptions } from "../src/evolve/sense-memory";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES } from "./car-brains";
import { Pool } from "./pool";
import type { Drive, Side } from "./swap-worker";

const SIDES: Side[] = ["front", "rear", "left", "right"];
const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
mkdirSync("runs/car", { recursive: true });
const log = (text: string): void => { console.log(text); if (!args.includes("--dry")) appendFileSync("runs/car/sensors.txt", `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const room = loadDriver(SOURCES.room9) as BrainSnapshot;
const deaf: BrainSnapshot = { ...room, inputWeights: room.inputWeights.map((w, i) => (i % room.inputCount >= 17 ? 0 : w)) };
const front: SenseMemoryOptions = { ...CAR_FRONT, captain: null, mapCaptain: DEFAULT_MAP_CAPTAIN };
const count = Number(flag("trials") ?? 480), usual = Math.round((count * 2) / 3);
const base = [...mixed(940_000, usual), ...mixed(950_000, count - usual).map((s) => ({ ...s, body: 1.6, change: true }) as CaseSpec)].map((s) => ({ ...s, senseMemory: front }) as CaseSpec);
const badDay = base.map((s) => ({ ...s, severity: 1.9 }) as CaseSpec);

const pool = await Pool.create("scripts/swap-worker.ts", "car-swap", Number(flag("workers") ?? 4));
const run = (brain: BrainSnapshot, specs: CaseSpec[], laserAsSonar: boolean): Promise<Drive[]> => Promise.all(specs.map((spec) => pool.run<Drive>({ brain, spec, laserAsSonar })));
const mean = (rows: Drive[], f: (d: Drive) => number): number => rows.reduce((a, d) => a + f(d), 0) / rows.length;
const against = (a: Drive[], b: Drive[], f: (d: Drive) => number, scale: number): string => {
  const d = a.map((r, i) => f(r) - f(b[i])), m = d.reduce((s, v) => s + v, 0) / d.length;
  const se = Math.sqrt(d.reduce((s, v) => s + (v - m) ** 2, 0) / (d.length - 1) / d.length);
  return `${m >= 0 ? "+" : ""}${(scale * m).toFixed(1)} ±${(scale * 1.96 * se).toFixed(1)}`;
};
const report = (name: string, r: Drive[], b: Drive[]): void => log(`  ${name.padEnd(36)} flags ${(100 * mean(r, (d) => d.flags)).toFixed(0)}%  trapped ${(100 * mean(r, (d) => (d.trapped ? 1 : 0))).toFixed(1)}%  crashed ${(100 * mean(r, (d) => (d.crashed ? 1 : 0))).toFixed(1)}%  stuck ${mean(r, (d) => d.stuck).toFixed(1)}s  knocks ${mean(r, (d) => d.knocks).toFixed(1)}  | against the sonar: flags ${against(r, b, (d) => d.flags, 100)}  knocks ${against(r, b, (d) => d.knocks, 1)}`);

for (const [title, specs] of [["ordinary trials", base], ["a bad day", badDay]] as const) {
  log(`${clock()} laser for sonar, ${title} (${specs.length} drives each)`);
  const now = await run(room, specs, false);
  report("sonar, as now", now, now);
  const swapped = await run(room, specs, true);
  report("laser on the sonar inputs", swapped, now);
  report("nothing on the sonar inputs", await run(deaf, specs, false), now);
  for (const [label, rows] of [["with the sonar", now], ["with the laser", swapped]] as const) {
    const all = SIDES.reduce((a, side) => a + mean(rows, (d) => d.touches[side]), 0);
    log(`  something comes up against the car ${label}, times a drive: ${SIDES.map((side) => `${side} ${mean(rows, (d) => d.touches[side]).toFixed(2)} (${(100 * mean(rows, (d) => d.touches[side]) / Math.max(1e-9, all)).toFixed(0)}%)`).join(", ")}; reversing ${mean(rows, (d) => d.reversing).toFixed(1)}s`);
  }
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
