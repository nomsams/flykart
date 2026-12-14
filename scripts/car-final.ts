// The last round: the best small car and the best big brains, on drives none of them has met, on the usual task and on a harder one.
//
//   npx vite-node scripts/car-final.ts [--workers=4] [--room-size=N] [--stack-size=N]
//
// Reads runs/car/improve.json (which stack won), runs/car/scale/room.json and stack.json (which size did best).
// Writes runs/car/stack-config.json (the winning stack, ready for car-scale.ts --teacher=) and runs/car/final.txt, final.json.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { mixed } from "./body-trials";
import { loadDriver, type Driver } from "./car-brains";
import { BASELINE, compose, driverOf, setupOf, specsOf, stackLists, type Config } from "./car-ideas";
import { score, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const quick = args.includes("--quick"), FILE = quick ? "final-quick" : "final";
mkdirSync("runs/car/scale", { recursive: true });
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

type Row = { task: string; name: string; trials: number; flags: number; diff: number; diffCi: number; trapped: number; stuck: number; knocks: number };
const rows: Row[] = existsSync(`runs/car/${FILE}.json`) ? JSON.parse(readFileSync(`runs/car/${FILE}.json`, "utf8")) : [];
const improve = JSON.parse(readFileSync("runs/car/improve.json", "utf8")) as { group: string; name: string; diff: number; diffCi: number; flags: number }[];
const known = (group: string, name: string) => improve.find((r) => r.group === group && r.name === name);

// ---- the winning stack
const stacks = stackLists(known).map(([name, list]) => ({ name, list, row: known("stack", name) })).filter((s) => s.row && s.list.length);
if (!stacks.length) throw new Error("no stack results yet");
const winner = [...stacks].sort((a, b) => b.row!.diff - a.row!.diff)[0];
const stack: Config = compose(winner.list, (i) => known("confirm", i.name)?.diff ?? 0);
log(`${clock()} winning stack: ${winner.name} (${winner.row!.diff >= 0 ? "+" : ""}${winner.row!.diff.toFixed(1)} ±${winner.row!.diffCi.toFixed(1)}): ${winner.list.map((i) => i.id).join(", ")}`);
writeFileSync("runs/car/stack-config.json", JSON.stringify(setupOf(stack)));
if (args.includes("--config-only")) process.exit(0);
/** The stack's surroundings (front end, map, camera rate) but the plain room brain: what the stack's brain-side tricks add on top. */
const surroundings: Config = { ...BASELINE, memory: stack.memory, map: stack.map, spec: stack.spec, kit: stack.kit };

// ---- the big brains
const best = (tag: string, wanted?: string): { size: number; file: string } | null => {
  const path = `runs/car/scale/${tag}.json`;
  if (!existsSync(path)) return null;
  const list = JSON.parse(readFileSync(path, "utf8")) as { size: number; flags: number }[];
  const pick = wanted ? list.find((r) => r.size === Number(wanted)) : [...list].sort((a, b) => b.flags - a.flags || a.size - b.size)[0];
  return pick ? { size: pick.size, file: `runs/car/scale/${tag}-${pick.size}.json` } : null;
};
const bigRoom = best("room", flag("room-size")), bigStack = best("stack", flag("stack-size"));
const bigOf = (b: { file: string } | null): BrainSnapshot | null => (b ? (loadDriver(b.file) as BrainSnapshot) : null);

const TASKS: [string, CaseSpec[]][] = [
  ["usual", [...mixed(1_400_000, quick ? 8 : 480), ...mixed(1_450_000, quick ? 4 : 240).map((s) => ({ ...s, body: 1.6, change: true }) as CaseSpec)]],
  // A bad day for everything at once: noisier camera and sonar, weaker and lopsided motors that change mid-drive.
  ["hard", mixed(1_500_000, quick ? 8 : 360).map((s) => ({ ...s, severity: 1.9, body: 1.6, change: true }) as CaseSpec)],
];

const contestants: { name: string; config: Config; driver?: BrainSnapshot }[] = [
  { name: "the room brain as it is", config: BASELINE },
  { name: "room brain, with the stack's front end and camera", config: surroundings },
  { name: `the small stack (${winner.list.map((i) => i.id).join(" + ")})`, config: stack },
];
const bR = bigOf(bigRoom), bS = bigOf(bigStack);
if (bR) {
  contestants.push({ name: `${bigRoom!.size} random neurons that copied the room brain`, config: { ...BASELINE, brain: bR } });
  contestants.push({ name: `${bigRoom!.size} neurons (room teacher) with the stack's wrappers`, config: { ...stack, brain: bR } });
}
if (bS) contestants.push({ name: `${bigStack!.size} random neurons that copied the stack`, config: { ...surroundings, brain: bS } });

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-final", Number(flag("workers") ?? 4));
for (const [task, set] of TASKS) {
  log(`${clock()} task: ${task} (${set.length} drives)`);
  // The room brain is always run again: every other line is compared with it drive by drive.
  const base = await score(pool, driverOf(contestants[0].config) as Driver, specsOf(contestants[0].config, set));
  for (const c of contestants) {
    if (c !== contestants[0] && rows.some((r) => r.task === task && r.name === c.name)) continue;
    const s = c === contestants[0] ? base : await score(pool, driverOf(c.config) as Driver, specsOf(c.config, set));
    const ref = base;
    const d = s.rows.map((r, i) => r.flags - ref.rows[i].flags), m = d.reduce((a, v) => a + v, 0) / d.length;
    const ci = d.length > 1 ? 196 * Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / (d.length - 1) / d.length) : 0;
    const row: Row = { task, name: c.name, trials: set.length, flags: 100 * s.flags, diff: 100 * m, diffCi: ci, trapped: 100 * s.trapped, stuck: s.stuck, knocks: s.knocks };
    rows.push(row); writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(rows, null, 1));
    log(`  ${c.name.padEnd(66)} flags ${row.flags.toFixed(0)}%  trapped ${row.trapped.toFixed(1)}%  stuck ${s.stuck.toFixed(1)}s  knocks ${s.knocks.toFixed(1)}  | against the room brain: ${m >= 0 ? "+" : ""}${row.diff.toFixed(1)} ±${ci.toFixed(1)}`);
  }
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
