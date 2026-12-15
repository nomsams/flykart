// Hybrids of the stack and the other drivers. The audit (car-audit.ts) showed that the stack finds a few points more flags than the room
// brain on its own but knocks into things about two more times a drive. Two questions:
//   1. Where do the extra knocks come from: the wrappers (sense memory, map captain, stuck check) or the mirror twin?
//   2. Can a mix keep the stack's flags and the room brain's care? Mixed in three ways: a plain average of the stack and its 384-neuron
//      copy, a constant share of the room brain, and a gate (room brain alone when something is close ahead, the stack when the way is clear).
//
//   npx vite-node scripts/car-hybrid.ts [--usual=160] [--hard=100] [--workers=2] [--quick]
//
// Fresh drives (seeds 9 000 000 and up). Results: runs/car/hybrid.txt, hybrid.json.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { mixed } from "./body-trials";
import { loadDriver, type Driver } from "./car-brains";
import { type Part, type Trick } from "./car-controllers";
import { BASELINE, driverOf, room, specsOf, type Config } from "./car-ideas";
import { columns, score, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const quick = args.includes("--quick"), usual = Number(flag("usual") ?? 160), hard = Number(flag("hard") ?? 100), workers = Number(flag("workers") ?? 2);
const FILE = quick ? "hybrid-quick" : "hybrid";
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { spec: Config["spec"]; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const around: Config = { ...BASELINE, memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };
const COPY = "runs/car/scale/stackL2-384.json";
const copy = existsSync(COPY) ? (loadDriver(COPY) as BrainSnapshot) : null;

/** A mix of voices as a config: always in the stack's wrappers unless `bare`. */
const mix = (brains: BrainSnapshot[], plan: Part[], bare = false): { driver: Driver; config: Config } => {
  const config = bare ? BASELINE : around;
  return { driver: { trick: "mix", brains, plan } as Trick as unknown as Driver, config };
};
const R: Part = { brain: 0 }, M: Part = { brain: 0, mirror: true };

const contestants: { name: string; driver: Driver; config: Config }[] = [
  { name: "the room brain on its own", driver: driverOf(BASELINE) as Driver, config: BASELINE },
  { name: "the stack (room brain, mirror twin, wrappers)", driver: driverOf({ ...around, ensemble: "mirror" }) as Driver, config: { ...around, ensemble: "mirror" } },
  // where do the knocks come from?
  { name: "  room brain + wrappers, no twin", driver: driverOf(around) as Driver, config: around },
  { name: "  room brain + mirror twin, no wrappers", ...mix([room], [R, M], true) },
  // hybrids
  { name: "hybrid: 2/3 room brain, 1/3 twin (wrappers)", ...mix([room], [{ ...R, weight: 2 }, M]) },
  { name: "hybrid: stack when the way is clear, room brain alone near things", ...mix([room], [R, { ...M, when: "clear" }]) },
  { name: "hybrid: stack when the way is clear, room brain alone near things, bare", ...mix([room], [R, { ...M, when: "clear" }], true) },
  ...(copy ? [
    { name: "hybrid: stack and its 384-neuron copy, equal say", ...mix([room, copy], [R, M, { brain: 1, weight: 2 }]) },
    { name: "hybrid: copy when the way is clear, room brain alone near things", ...mix([room, copy], [{ brain: 1, when: "clear" as const }, { ...R, when: "close" as const }]) },
  ] : []),
];

const sets: [string, CaseSpec[]][] = [
  ["usual days", mixed(9_000_000, quick ? 8 : usual)],
  ["bad days (noisy senses, weak lopsided motors changing mid-drive)", mixed(9_100_000, quick ? 6 : hard).map((s) => ({ ...s, severity: 1.9, body: 1.6, change: true }) as CaseSpec)],
];
const pct = (v: number): string => `${(100 * v).toFixed(0)}%`;
const firstBy = (s: Score, t: number): number => s.rows.filter((d) => d.times.length > 0 && Math.min(...d.times) <= t).length / s.rows.length;
const paired = (a: number[], b: number[]): { m: number; ci: number } => {
  const d = a.map((v, i) => v - b[i]), m = d.reduce((x, v) => x + v, 0) / d.length;
  return { m, ci: d.length > 1 ? 196 * Math.sqrt(d.reduce((x, v) => x + (v - m) ** 2, 0) / (d.length - 1) / d.length) / 100 : 0 };
};
const sign = (v: number, digits = 1): string => `${v >= 0 ? "+" : ""}${v.toFixed(digits)}`;

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-hybrid", workers);
const out: unknown[] = [];
for (const [label, set] of sets) {
  log(`${clock()} ${label}: ${set.length} fresh drives per line`);
  const rows: Score[] = [];
  for (const [i, c] of contestants.entries()) {
    const s = await score(pool, c.driver, specsOf(c.config, set));
    rows.push(s);
    const room0 = rows[0], stack = rows[1] ?? s;
    const fr = paired(s.rows.map((r) => r.flags), room0.rows.map((r) => r.flags)), fs = paired(s.rows.map((r) => r.flags), stack.rows.map((r) => r.flags));
    const kr = paired(s.rows.map((r) => r.knocks), room0.rows.map((r) => r.knocks)), ks = paired(s.rows.map((r) => r.knocks), stack.rows.map((r) => r.knocks));
    log(`  ${c.name.padEnd(70)} flags ${pct(s.flags)} (room ${sign(100 * fr.m)} ±${(100 * fr.ci).toFixed(1)}${i > 1 ? `, stack ${sign(100 * fs.m)} ±${(100 * fs.ci).toFixed(1)}` : ""})  first flag by 20 s ${pct(firstBy(s, 20))}, 50 s ${pct(firstBy(s, 50))}  knocks ${s.knocks.toFixed(1)} (room ${sign(kr.m)} ±${kr.ci.toFixed(1)}${i > 1 ? `, stack ${sign(ks.m)} ±${ks.ci.toFixed(1)}` : ""})  trapped ${pct(s.trapped)}`);
    log(`      ${columns(s)}`);
    out.push({ set: label, name: c.name, flags: 100 * s.flags, vsRoom: 100 * fr.m, vsRoomCi: 100 * fr.ci, vsStack: 100 * fs.m, vsStackCi: 100 * fs.ci, knocks: s.knocks, knocksVsRoom: kr.m, knocksVsStack: ks.m, knocksVsStackCi: ks.ci, trapped: 100 * s.trapped, first20: 100 * firstBy(s, 20), first50: 100 * firstBy(s, 50) });
    writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(out, null, 1));
  }
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
