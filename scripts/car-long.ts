// Is the benchmark itself holding the car back? The usual trial is 100 seconds, and ends early after 25 s without new ground
// (the judge calls it a stall). A car that is built to search patiently is cut off exactly when it would begin. Here the same
// drives run for 300 s with no stall call-off, with the time of every flag recorded, and with more memory in two senses:
// believing a flag it has seen is still there for longer, and not forgetting places it has already looked at.
//
//   npx vite-node scripts/car-long.ts [--drives=240] [--workers=4] [--quick]
//
// Results: runs/car/long.txt, long.json (it carries on where it stopped).
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { CaseSpec } from "../src/evolve/cases";
import { mixed } from "./body-trials";
import { type Driver } from "./car-brains";
import { BASELINE, driverOf, specsOf, type Config } from "./car-ideas";
import { columns, score, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const quick = args.includes("--quick"), n = quick ? 6 : Number(flag("drives") ?? 240), workers = Number(flag("workers") ?? 4);
const FILE = quick ? "long-quick" : "long";
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { spec: Config["spec"]; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const stack: Config = { ...BASELINE, ensemble: "mirror", memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };
const more = (c: Config, change: { memory?: Config["memory"]; map?: Config["map"] }): Config => ({ ...c, memory: { ...c.memory, ...change.memory }, map: { ...c.map, ...change.map } });

const drives = mixed(6_000_000, n);
const LONG = 9000;
const long = (): CaseSpec[] => drives.map((s) => ({ ...s, stall: 0, scenario: { ...s.scenario, maxTicks: LONG } }) as CaseSpec);
const lines: { name: string; config: Config; set: CaseSpec[] }[] = [
  { name: "room brain, 300 s, no stall call-off", config: BASELINE, set: long() },
  { name: "small stack, 100 s, called off after 25 s of nothing (the old rules)", config: stack, set: drives },
  { name: "small stack, 300 s, no stall call-off", config: stack, set: long() },
  { name: "  + flags believed in for 60 s instead of 20 s, short-term memory 10 s instead of 2 s", config: more(stack, { memory: { persistTicks: 300 }, map: { flagMemory: 1800 } }), set: long() },
  { name: "  + places already looked at are never forgotten", config: more(stack, { map: { forget: 0 } }), set: long() },
  { name: "  + both memories", config: more(stack, { memory: { persistTicks: 300 }, map: { flagMemory: 1800, forget: 0 } }), set: long() },
  { name: "  + search by frontiers instead of beliefs", config: more(stack, { map: { search: "frontier" } }), set: long() },
];

const WHEN = [20, 50, 100, 200, 300];
/** Share of the flags found by each time, over the drives. */
const found = (s: Score): number[] => WHEN.map((t) => s.rows.reduce((a, d) => { const target = d.flags > 0 ? Math.round(d.times.length / d.flags) : 3; return a + d.times.filter((x) => x <= t).length / Math.max(1, target); }, 0) / s.rows.length);
const ends = (s: Score): string => { const c: Record<string, number> = {}; for (const d of s.rows) c[d.endedBy] = (c[d.endedBy] ?? 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round((100 * v) / s.rows.length)}%`).join(", "); };

type Row = { name: string; flags: number; found: number[]; ends: string; columns: string; diff: number; ci: number };
const done: Row[] = existsSync(`runs/car/${FILE}.json`) ? JSON.parse(readFileSync(`runs/car/${FILE}.json`, "utf8")) : [];
const pool = await Pool.create("scripts/diagnose-worker.ts", "car-long", workers);
log(`${clock()} the same ${n} drives under other rules (forests and flats, half of them with the flag's bearing given)`);
const reference = lines[2];
const run = async (l: (typeof lines)[number]): Promise<Score> => score(pool, driverOf(l.config) as Driver, specsOf(l.config, l.set));
const ref: Score = await run(reference);
for (const l of lines) {
  if (done.some((r) => r.name === l.name) && l !== reference) continue;
  const s = l === reference ? ref : await run(l);
  if (done.some((r) => r.name === l.name)) continue;
  const d = s.rows.map((r, i) => r.flags - ref.rows[i].flags), m = d.length ? d.reduce((a, v) => a + v, 0) / d.length : 0;
  const ci = d.length > 1 ? 196 * Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / (d.length - 1) / d.length) : 0;
  const row: Row = { name: l.name, flags: 100 * s.flags, found: found(s).map((v) => 100 * v), ends: ends(s), columns: columns(s), diff: 100 * m, ci };
  done.push(row); writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(done, null, 1));
  log(`  ${l.name}\n      final ${row.flags.toFixed(0)}%   found by ${WHEN.map((t, i) => `${t} s: ${row.found[i].toFixed(0)}%`).join(", ")}   ended: ${row.ends}\n      ${row.columns}${l !== reference ? `   | against the small stack at 300 s: ${m >= 0 ? "+" : ""}${row.diff.toFixed(1)} ±${ci.toFixed(1)}` : ""}`);
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
