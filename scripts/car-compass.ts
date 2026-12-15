// Told only "that way", with a compass that can be noisy, wrong and jammed, and a gyro that drifts: how far does a hint of
// direction get the car, and does a car that keeps its own sense of direction (the gyro) and checks the compass against it do better?
//
//   npx vite-node scripts/car-compass.ts [--drives=240] [--workers=4] [--brain=room|<file>] [--quick] [--strong]
// --strong: the harsh worlds (bias 1 rad, jam 70 %, a nearly backwards compass), results in runs/car/compass-strong.txt.
//
// Every line is drive-for-drive against the same car exploring without any hint. Results: runs/car/compass.txt, compass.json.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import type { CompassOptions } from "../src/evolve/drive";
import { mixed } from "./body-trials";
import { loadDriver, type Driver } from "./car-brains";
import { BASELINE, driverOf, specsOf, type Config } from "./car-ideas";
import { score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const STRONG = args.includes("--strong"), quick = args.includes("--quick"), n = quick ? 6 : Number(flag("drives") ?? 240), workers = Number(flag("workers") ?? 4);
const brainArg = flag("brain") ?? "room", FILE = quick ? "compass-quick" : STRONG ? "compass-strong" : brainArg === "room" ? "compass" : `compass-${brainArg.replace(/\W+/g, "-")}`;
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { spec: Config["spec"]; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const around: Config = { ...BASELINE, memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };
const car: Config = brainArg === "room" ? { ...around, ensemble: "mirror" } : { ...around, brain: loadDriver(brainArg) as BrainSnapshot };

const base = mixed(5_000_000, n).map((s) => ({ ...s, guided: false }) as CaseSpec);
const NOISY = { noise: 0.08, bias: 0.35, gyroBias: 0.0005, gyroNoise: 0.01 };
const HARSH = { noise: 0.25, bias: 1.0, gyroBias: 0.002, gyroNoise: 0.03 };
const WORLDS: [string, Omit<CompassOptions, "use">][] = STRONG ? [
  ["a harsh compass (about 57 degrees off, noise 0.25 a tick, gyro 0.002 rad a tick of drift)", { ...HARSH, jam: 0 }],
  ["the same, jammed 70 % of the time", { ...HARSH, jam: 0.7 }],
  ["a compass that points almost backwards (bias 3 rad), jammed 40 %", { ...HARSH, bias: 3, jam: 0.4 }],
] : [
  ["a perfect compass", { noise: 0, bias: 0, jam: 0, gyroBias: 0, gyroNoise: 0 }],
  ["a noisy, off-true compass, drifting gyro", { ...NOISY, jam: 0 }],
  ["the same, jammed 40 % of the time", { ...NOISY, jam: 0.4 }],
];
const lines: { name: string; set: CaseSpec[] }[] = [
  { name: "exploring, no hint (the reference)", set: base },
  { name: "told the true bearing and distance of the flag (upper bound)", set: base.map((s) => ({ ...s, guided: true }) as CaseSpec) },
];
for (const [world, rest] of WORLDS) {
  for (const use of ["raw", "gyro", "fused"] as const) {
    const label = use === "raw" ? "trusts the compass" : use === "gyro" ? "gyro only after the first reading" : "gyro, compass only while it agrees";
    lines.push({ name: `${world}: ${label}`, set: base.map((s) => ({ ...s, guided: "heading", compass: { use, ...rest } }) as CaseSpec) });
  }
}

type Row = { name: string; flags: number; diff: number; ci: number; trapped: number; knocks: number };
const done: Row[] = existsSync(`runs/car/${FILE}.json`) ? JSON.parse(readFileSync(`runs/car/${FILE}.json`, "utf8")) : [];
const pool = await Pool.create("scripts/diagnose-worker.ts", "car-compass", workers);
log(`${clock()} "that way" with a bad compass: ${n} drives per line, forests and flats`);
const ref = await score(pool, driverOf(car) as Driver, specsOf(car, lines[0].set));
for (const l of lines) {
  const first = l === lines[0];
  if (!first && done.some((r) => r.name === l.name)) continue;
  const s = first ? ref : await score(pool, driverOf(car) as Driver, specsOf(car, l.set));
  const d = s.rows.map((r, i) => r.flags - ref.rows[i].flags), m = d.reduce((a, v) => a + v, 0) / d.length;
  const ci = d.length > 1 ? 196 * Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / (d.length - 1) / d.length) : 0;
  const row: Row = { name: l.name, flags: 100 * s.flags, diff: 100 * m, ci, trapped: 100 * s.trapped, knocks: s.knocks };
  if (!first) { done.push(row); writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(done, null, 1)); }
  log(`  ${l.name.padEnd(76)} flags ${row.flags.toFixed(0)}%  trapped ${row.trapped.toFixed(1)}%  | against exploring: ${m >= 0 ? "+" : ""}${row.diff.toFixed(1)} ±${ci.toFixed(1)}`);
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
