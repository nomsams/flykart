// Places nobody trained for. Every brain here learned (or was fitted) on forests and flats; this drives them on lawns and
// pavements beside a road. If extra neurons buy anything beyond copying the teacher, this is where it should show.
//
//   npx vite-node scripts/car-ood.ts [--drives=240] [--workers=4] [--extra=name:file,name:file]
//
// Results: runs/car/ood.txt, ood.json (it carries on where it stopped).
import { appendFileSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { trial, TRIAL_TICKS } from "./body-trials";
import { loadDriver, type Driver } from "./car-brains";
import { BASELINE, driverOf, specsOf, type Config } from "./car-ideas";
import { score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const n = Number(flag("drives") ?? 240), workers = Number(flag("workers") ?? 4), quick = args.includes("--quick");
const FILE = quick ? "ood-quick" : "ood";
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { teacher: Config["brain"]; spec: Config["spec"]; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const around: Config = { ...BASELINE, memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };
// The small stack is the room brain in the stack's wrappers (mirror twin), as in car-final.ts.
const stack: Config = { ...around, ensemble: "mirror" };

const set: CaseSpec[] = Array.from({ length: quick ? 6 : n }, (_, i) => {
  const spec = trial(4_000_000 + i, false);
  return { ...spec, change: false, body: 1, guided: i % 4 >= 2, scenario: { ...spec.scenario, habitat: i % 2 ? "street" : "lawn", maxTicks: TRIAL_TICKS } } as CaseSpec;
});

/** A saved brain file, or a bare brain snapshot such as car-tune.ts writes. */
const rawOrFile = (file: string): BrainSnapshot => { const j = JSON.parse(readFileSync(file, "utf8")); return j.inputWeights ? (j as BrainSnapshot) : (loadDriver(file) as BrainSnapshot); };
const contestants: { name: string; config: Config }[] = [
  { name: "the room brain as it is", config: BASELINE },
  { name: "the small stack (mirror + cam3 + stuck16)", config: stack },
];
for (const size of [48, 192, 384, 768]) {
  const file = `runs/car/scale/stack-${size}.json`;
  if (existsSync(file)) contestants.push({ name: `${size} random neurons that copied the stack`, config: { ...around, brain: loadDriver(file) as BrainSnapshot } });
}
for (const entry of (flag("extra") ?? "").split(",").filter(Boolean)) {
  const at = entry.indexOf(":");
  contestants.push({ name: entry.slice(0, at), config: { ...around, brain: rawOrFile(entry.slice(at + 1)) } });
}

type Row = { name: string; flags: number; diff: number; ci: number; trapped: number; knocks: number };
const done: Row[] = existsSync(`runs/car/${FILE}.json`) ? JSON.parse(readFileSync(`runs/car/${FILE}.json`, "utf8")) : [];
const pool = await Pool.create("scripts/diagnose-worker.ts", "car-ood", workers);
log(`${clock()} lawns and pavements, ${set.length} drives each (nobody trained on these)`);
const base = await score(pool, driverOf(BASELINE) as Driver, specsOf(BASELINE, set));
for (const c of contestants) {
  if (c.config !== BASELINE && done.some((r) => r.name === c.name)) continue;
  const s = c.config === BASELINE ? base : await score(pool, driverOf(c.config) as Driver, specsOf(c.config, set));
  const d = s.rows.map((r, i) => r.flags - base.rows[i].flags), m = d.reduce((a, v) => a + v, 0) / d.length;
  const ci = d.length > 1 ? 196 * Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / (d.length - 1) / d.length) : 0;
  const row: Row = { name: c.name, flags: 100 * s.flags, diff: 100 * m, ci, trapped: 100 * s.trapped, knocks: s.knocks };
  if (c.config !== BASELINE) { done.push(row); writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(done, null, 1)); }
  log(`  ${c.name.padEnd(48)} flags ${row.flags.toFixed(0)}%  trapped ${row.trapped.toFixed(1)}%  knocks ${s.knocks.toFixed(1)}  | against the room brain: ${m >= 0 ? "+" : ""}${row.diff.toFixed(1)} ±${ci.toFixed(1)}`);
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
