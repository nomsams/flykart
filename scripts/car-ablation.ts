// Which front end should the car have? Each variant, with each driver, on the same fresh forests and rooms.
//
//   npx vite-node scripts/car-ablation.ts [--trials=48] [--workers=3]
import { cpus } from "node:os";
import type { SenseMemoryOptions } from "../src/evolve/sense-memory";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadList, SOURCES } from "./car-brains";
import { columns, line, score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const trials = Number(flag("trials") ?? 48), workers = Number(flag("workers") ?? Math.max(1, cpus().length - 1)), seed = Number(flag("seed") ?? 91_000);

const variants: Record<string, SenseMemoryOptions> = {
  "reverse in a curve": CAR_FRONT,
  "retrace the path": { ...CAR_FRONT, unstick: "retrace" },
  "retrace, then spin": { ...CAR_FRONT, unstick: "pivot" },
  "retrace, then spin; speed in cm": { ...CAR_FRONT, unstick: "pivot", body: { adapt: true, relativeSpeed: false } },
};
const drivers = loadList(flag("brains") ?? `room9:${SOURCES.room9},racer:${SOURCES.racer},school:${SOURCES.school},explorer:baseline:explorer,expert:baseline:expert`);
const pool = await Pool.create("scripts/diagnose-worker.ts", "diagnose-worker-car", workers);
const base = mixed(seed, trials);
const began = Date.now();
for (const [variant, front] of Object.entries(variants)) {
  console.log(`\n${variant}`);
  for (const d of drivers) {
    const s = await score(pool, d.driver, base.map((spec) => ({ ...spec, senseMemory: front })));
    console.log(`  ${d.name.padEnd(9)} ${line(s)}\n            ${columns(s)}`);
  }
}
console.log(`\n${((Date.now() - began) / 60_000).toFixed(0)} min`);
await pool.close();
process.exit(0);
