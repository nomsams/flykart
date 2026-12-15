// How good must the accelerometer be as a knock detector for "back off after a knock" (car-wrappers2.ts) to keep paying? The simulator's
// default catches 85 % of real collisions and raises a false alarm 0.002 x roughness a tick; here the catch rate falls and the false alarms rise.
// Papers on bump detection with accelerometers name motor vibration as the main source of false alarms.
//
//
//   npx vite-node scripts/car-knock.ts [--usual=160] [--hard=100] [--workers=4] [--quick]
//
// Fresh drives (seeds 12 000 000 and up). Results: runs/car/knock.txt, knock.json.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import type { CaseSpec } from "../src/evolve/cases";
import { mixed } from "./body-trials";
import type { Driver } from "./car-brains";
import { BASELINE, driverOf, specsOf, type Config } from "./car-ideas";
import { columns, score, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const quick = args.includes("--quick"), usual = Number(flag("usual") ?? 160), hard = Number(flag("hard") ?? 100), workers = Number(flag("workers") ?? 4);
const FILE = quick ? "knock-quick" : "knock";
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { spec: Config["spec"]; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const stack: Config = { ...BASELINE, ensemble: "mirror", memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };
const withMemory = (c: Config, memory: Config["memory"]): Config => ({ ...c, memory: { ...c.memory, ...memory } });

type Line = { name: string; config: Config; noMap?: boolean };
const knock = (hit?: number, falseRate?: number, back = true): Config => ({ ...(back ? withMemory(stack, { knock: "back" }) : stack), spec: { ...stack.spec, knockModel: { ...(hit !== undefined ? { hit } : {}), ...(falseRate !== undefined ? { falseRate } : {}) } } });
const lines: Line[] = [
  { name: "the room brain on its own", config: BASELINE },
  { name: "the stack, no reaction to knocks", config: stack },
  { name: "  back off after a knock, detector as modelled (85 % caught, rough-ground false alarms)", config: knock() },
  { name: "  detector catches 50 %", config: knock(0.5) },
  { name: "  detector catches 25 %", config: knock(0.25) },
  { name: "  detector catches 85 %, one false alarm every 3 s", config: knock(undefined, 0.011) },
  { name: "  detector catches 85 %, one false alarm a second (a vibrating chassis)", config: knock(undefined, 0.033) },
  { name: "  detector catches 50 %, one false alarm every 3 s", config: knock(0.5, 0.011) },
];

const sets: [string, CaseSpec[]][] = [
  ["usual days", mixed(12_000_000, quick ? 8 : usual)],
  ["bad days (noisy senses, weak lopsided motors changing mid-drive)", mixed(12_100_000, quick ? 6 : hard).map((s) => ({ ...s, severity: 1.9, body: 1.6, change: true }) as CaseSpec)],
];
const pct = (v: number): string => `${(100 * v).toFixed(0)}%`;
const firstBy = (s: Score, t: number): number => s.rows.filter((d) => d.times.length > 0 && Math.min(...d.times) <= t).length / s.rows.length;
const paired = (a: number[], b: number[]): { m: number; ci: number } => {
  const d = a.map((v, i) => v - b[i]), m = d.reduce((x, v) => x + v, 0) / d.length;
  return { m, ci: d.length > 1 ? 196 * Math.sqrt(d.reduce((x, v) => x + (v - m) ** 2, 0) / (d.length - 1) / d.length) / 100 : 0 };
};
const sign = (v: number): string => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-knock", workers);
const out: unknown[] = [];
for (const [label, set] of sets) {
  log(`${clock()} ${label}: ${set.length} fresh drives per line`);
  const rows: Score[] = [];
  for (const [i, l] of lines.entries()) {
    const specs = specsOf(l.config, set).map((s) => (l.noMap ? ({ ...s, senseMemory: { ...(s.senseMemory as object), mapCaptain: null } } as CaseSpec) : s));
    const s = await score(pool, driverOf(l.config) as Driver, specs);
    rows.push(s);
    const fr = paired(s.rows.map((r) => r.flags), rows[0].rows.map((r) => r.flags)), kr = paired(s.rows.map((r) => r.knocks), rows[0].rows.map((r) => r.knocks));
    const stackRows = rows[1] ?? s, fs = paired(s.rows.map((r) => r.flags), stackRows.rows.map((r) => r.flags)), ks = paired(s.rows.map((r) => r.knocks), stackRows.rows.map((r) => r.knocks));
    log(`  ${l.name.padEnd(68)} flags ${pct(s.flags)} (room ${sign(100 * fr.m)} ±${(100 * fr.ci).toFixed(1)}${i > 1 ? `, stack ${sign(100 * fs.m)} ±${(100 * fs.ci).toFixed(1)}` : ""})  first flag by 20 s ${pct(firstBy(s, 20))}, 50 s ${pct(firstBy(s, 50))}  knocks ${s.knocks.toFixed(1)} (room ${sign(kr.m)} ±${kr.ci.toFixed(1)}${i > 1 ? `, stack ${sign(ks.m)} ±${ks.ci.toFixed(1)}` : ""})  trapped ${pct(s.trapped)}  stuck ${s.stuck.toFixed(1)} s`);
    log(`      ${columns(s)}`);
    out.push({ set: label, name: l.name, flags: 100 * s.flags, vsRoom: 100 * fr.m, vsStack: 100 * fs.m, vsStackCi: 100 * fs.ci, knocks: s.knocks, knocksVsStack: ks.m, knocksVsStackCi: ks.ci, trapped: 100 * s.trapped, stuck: s.stuck });
    writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(out, null, 1));
  }
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
