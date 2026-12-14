// Can a camera on the car, looking up at a nearly bare ceiling, tell it where it is? The room brain is sent to named places
// in simulated flats, steering by its own dead reckoning, the truth, or what it reads off the ceiling (ceiling-worker.ts).
//
//   npx vite-node scripts/car-ceiling.ts [--drives=48] [--workers=3] [--only=0,1] [--dry]   appends to runs/car/ceiling.txt and .json
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { CaseSpec } from "../src/evolve/cases";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES } from "./car-brains";
import type { Drive, Variant } from "./ceiling-worker";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const dry = args.includes("--dry"), N = Number(flag("drives") ?? 48);
mkdirSync("runs/car", { recursive: true });
const log = (text: string): void => { console.log(text); if (!dry) appendFileSync("runs/car/ceiling.txt", `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const brain = loadDriver(SOURCES.room9);
// Flats only: a forest has no ceiling.
const specs = mixed(1_300_000, 6 * N).filter((s) => /apartment/.test(JSON.stringify(s.scenario))).slice(0, N).map((s) => ({ ...s, senseMemory: CAR_FRONT }) as CaseSpec);
if (specs.length < N) throw new Error(`only ${specs.length} flats found`);
const pool = await Pool.create("scripts/ceiling-worker.ts", "car-ceiling", Number(flag("workers") ?? 3));

const SPACING = 109; // 120 cm, one concrete slab
const LIST: { name: string; change: Partial<Variant> }[] = [
  { name: "its own dead reckoning (as now)", change: { how: "none" } },
  { name: "told where it is (for comparison)", change: { how: "truth" } },
  { name: "seams only", change: { how: "stripes", landmarks: false } },
  { name: "seams, lamps and doorways, day", change: { how: "stripes" } },
  { name: "seams, lamps and doorways, evening", change: { how: "stripes", light: "evening" } },
  { name: "the same plus 8 stickers on the ceiling", change: { how: "stripes", stickers: 8 } },
  { name: "seams 240 cm apart, lamps and doorways", change: { how: "stripes", spacing: 2 * SPACING } },
  { name: "fly memory, measured map, day", change: { how: "fly" } },
  { name: "fly memory, measured by day, driven in the evening", change: { how: "fly", light: "evening" } },
  { name: "fly memory, map from one earlier drive", change: { how: "fly", map: "one earlier drive" } },
  { name: "fly memory, measured map, 8 stickers", change: { how: "fly", stickers: 8 } },
  { name: "picture matching, measured map, day", change: { how: "match" } },
  { name: "put down anywhere: fly memory", change: { how: "fly", lost: true } },
  { name: "put down anywhere: fly memory, 8 stickers", change: { how: "fly", lost: true, stickers: 8 } },
];

type Row = Record<string, number | string>;
const rows: Row[] = !dry && existsSync("runs/car/ceiling.json") ? JSON.parse(readFileSync("runs/car/ceiling.json", "utf8")) : [];
let plain: Drive[] | null = null;
const median = (v: number[]): number => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : NaN);
const only = flag("only")?.split(",").map(Number);
const run = (change: Partial<Variant>): Promise<Drive[]> => {
  const variant: Variant = { how: "stripes", map: "measured", light: "day", landmarks: true, spacing: SPACING, stickers: 0, ...change };
  return Promise.all(specs.map((spec) => pool.run<Drive>({ brain, spec, variant })));
};

log(`${clock()} a nearly bare concrete ceiling 230 cm above the camera; sent to named places in ${N} flats`);
for (const [i, { name, change }] of LIST.entries()) {
  if (only && !only.includes(i)) continue;
  const out = await run(change);
  if (i === 0) plain = out;
  const at = (s: number): number => median(out.flatMap((d) => (d.errors.length >= s ? [d.errors[s - 1]] : [])));
  const within = (cm: number, s: number): number => { const have = out.filter((d) => d.errors.length >= s); return have.length ? (100 * have.filter((d) => d.errors[s - 1] < cm).length) / have.length : NaN; };
  const row: Row = {
    name, drives: out.length, reached: (100 * out.reduce((a, d) => a + d.flags, 0)) / out.length,
    error: median(out.flatMap((d) => d.errors)), at10: at(10), at30: at(30), at60: at(60),
    across: median(out.flatMap((d) => d.across)), along: median(out.flatMap((d) => d.along)), heading: median(out.flatMap((d) => d.heading)),
    found10: within(30, 10), found30: within(30, 30), found60: within(30, 60), within20: (100 * out.flatMap((d) => d.errors).filter((e) => e < 20).length) / Math.max(1, out.flatMap((d) => d.errors).length),
  };
  let against = "";
  if (plain && !change.lost) {
    const d = out.map((r, k) => r.flags - plain![k].flags), mean = d.reduce((a, v) => a + v, 0) / d.length;
    row.gain = 100 * mean; row.ci = 196 * Math.sqrt(d.reduce((a, v) => a + (v - mean) ** 2, 0) / (d.length - 1) / d.length);
    against = ` (${mean >= 0 ? "+" : ""}${(row.gain as number).toFixed(0)} ±${(row.ci as number).toFixed(0)})`;
  }
  rows.push(row);
  if (!dry) writeFileSync("runs/car/ceiling.json", JSON.stringify(rows, null, 1));
  log(change.lost
    ? `  ${name.padEnd(50)} within 30 cm after 10/30/60 s: ${within(30, 10).toFixed(0)}% / ${within(30, 30).toFixed(0)}% / ${within(30, 60).toFixed(0)}%   error ${at(10).toFixed(0)} / ${at(30).toFixed(0)} / ${at(60).toFixed(0)} cm`
    : `  ${name.padEnd(50)} error ${(row.error as number).toFixed(0).padStart(3)} cm (10/30/60 s: ${at(10).toFixed(0)}/${at(30).toFixed(0)}/${at(60).toFixed(0)})  across ${(row.across as number).toFixed(0)}  along ${(row.along as number).toFixed(0)}  facing ${(row.heading as number).toFixed(1)}°  waypoints ${(row.reached as number).toFixed(0)}%${against}`);
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
