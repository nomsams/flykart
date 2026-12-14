// Are we measuring and improving the right thing? Fresh drives that no earlier choice was made on (seeds 8 000 000 and up), and
// more than the share of flags: how soon the first flag comes, how often the car runs into things, how often it ends wedged.
// Contestants: a hand-written explorer inside the stack's wrappers (how much does the evolved brain add?), the room brain on its own,
// the small stack, and three copies of the stack with the proper readout penalty (48, 384 and 1536 neurons).
//
//   npx vite-node scripts/car-audit.ts [--usual=200] [--hard=120] [--workers=2]
//
// Results: runs/car/audit.txt, audit.json.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { mixed } from "./body-trials";
import { loadDriver, type Driver } from "./car-brains";
import { BASELINE, driverOf, specsOf, type Config } from "./car-ideas";
import { columns, score, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const usual = Number(flag("usual") ?? 200), hard = Number(flag("hard") ?? 120), workers = Number(flag("workers") ?? 2), quick = args.includes("--quick");
const FILE = quick ? "audit-quick" : "audit";
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { spec: Config["spec"]; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const around: Config = { ...BASELINE, memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };
const copy = (file: string): Config => ({ ...around, brain: loadDriver(file) as BrainSnapshot });
const S = "runs/car/scale";
const contestants: { name: string; driver: Driver; config: Config }[] = [
  { name: "the room brain on its own", driver: driverOf(BASELINE) as Driver, config: BASELINE },
  { name: "hand-written explorer in the stack's wrappers", driver: { baseline: "explorer" } as Driver, config: around },
  { name: "the small stack (room brain, mirror twin, wrappers)", driver: driverOf({ ...around, ensemble: "mirror" }) as Driver, config: { ...around, ensemble: "mirror" } },
  ...[["48", `${S}/stackL2-48.json`], ["384", `${S}/stackL2-384.json`], ["1536", `${S}/stack1536l1e-2-1536.json`]].filter(([, f]) => existsSync(f)).map(([n, f]) => ({ name: `${n} random neurons that copied the stack`, driver: driverOf(copy(f)) as Driver, config: copy(f) })),
];

const sets: [string, CaseSpec[]][] = [
  ["usual days", mixed(8_000_000, quick ? 8 : usual)],
  ["bad days (noisy senses, weak lopsided motors changing mid-drive)", mixed(8_100_000, quick ? 6 : hard).map((s) => ({ ...s, severity: 1.9, body: 1.6, change: true }) as CaseSpec)],
];
const pct = (v: number): string => `${(100 * v).toFixed(0)}%`;
/** Share of drives whose first flag came within t seconds. */
const firstBy = (s: Score, t: number): number => s.rows.filter((d) => d.times.length > 0 && Math.min(...d.times) <= t).length / s.rows.length;
const paired = (a: number[], b: number[]): { m: number; ci: number } => {
  const d = a.map((v, i) => v - b[i]), m = d.reduce((x, v) => x + v, 0) / d.length;
  return { m, ci: d.length > 1 ? 196 * Math.sqrt(d.reduce((x, v) => x + (v - m) ** 2, 0) / (d.length - 1) / d.length) / 100 : 0 };
};

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-audit", workers);
const out: unknown[] = [];
for (const [label, set] of sets) {
  log(`${clock()} ${label}: ${set.length} fresh drives per line`);
  let ref: Score | null = null;
  for (const c of contestants) {
    const s = await score(pool, c.driver, specsOf(c.config, set));
    if (!ref) ref = s;
    const df = paired(s.rows.map((r) => r.flags), ref.rows.map((r) => r.flags)), dk = paired(s.rows.map((r) => r.knocks), ref.rows.map((r) => r.knocks));
    log(`  ${c.name.padEnd(54)} flags ${pct(s.flags)} (${df.m >= 0 ? "+" : ""}${(100 * df.m).toFixed(1)} ±${(100 * df.ci).toFixed(1)})  first flag by 20 s ${pct(firstBy(s, 20))}, 50 s ${pct(firstBy(s, 50))}, 100 s ${pct(firstBy(s, 100))}  knocks ${s.knocks.toFixed(1)} (${dk.m >= 0 ? "+" : ""}${dk.m.toFixed(1)} ±${dk.ci.toFixed(1)}, against the room brain)  trapped ${pct(s.trapped)}  stuck ${s.stuck.toFixed(1)} s`);
    log(`      ${columns(s)}`);
    out.push({ set: label, name: c.name, flags: 100 * s.flags, flagsDiff: 100 * df.m, flagsCi: 100 * df.ci, knocks: s.knocks, knocksDiff: dk.m, knocksCi: dk.ci, trapped: 100 * s.trapped, first20: 100 * firstBy(s, 20), first50: 100 * firstBy(s, 50), first100: 100 * firstBy(s, 100) });
    writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(out, null, 1));
  }
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
