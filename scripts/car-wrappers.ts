// Which part of the stack's wrappers finds the flags and which part knocks into things, and does a safety shield or a reaction to knocks cut
// the knocks without losing the flags? (Hybrids, car-hybrid.ts, showed that the wrappers carry both the flag gain and the extra knocks.)
// Shielded-RL papers find that a strict shield cuts collisions but freezes the robot; a relaxed shield with a risk cost keeps success.
//
//   npx vite-node scripts/car-wrappers.ts [--usual=160] [--hard=100] [--workers=4] [--quick]
//
// Fresh drives (seeds 10 000 000 and up). Results: runs/car/wrappers.txt, wrappers.json.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import type { CaseSpec } from "../src/evolve/cases";
import { mixed } from "./body-trials";
import type { Driver } from "./car-brains";
import { BASELINE, driverOf, specsOf, type Config } from "./car-ideas";
import { columns, score, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const quick = args.includes("--quick"), usual = Number(flag("usual") ?? 160), hard = Number(flag("hard") ?? 100), workers = Number(flag("workers") ?? 4);
const FILE = quick ? "wrappers-quick" : "wrappers";
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { spec: Config["spec"]; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const stack: Config = { ...BASELINE, ensemble: "mirror", memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };
const withMemory = (c: Config, memory: Config["memory"]): Config => ({ ...c, memory: { ...c.memory, ...memory } });

type Line = { name: string; config: Config; noMap?: boolean };
const lines: Line[] = [
  { name: "the room brain on its own", config: BASELINE },
  { name: "the stack", config: stack },
  { name: "  stack without the map captain", config: stack, noMap: true },
  { name: "  stack without the stuck check", config: withMemory(stack, { stuckTicks: 0 }) },
  { name: "  stack, a knock makes it stand still 0.3 s", config: withMemory(stack, { knock: "stop" }) },
  { name: "  stack, a knock makes it back off 0.4 s", config: withMemory(stack, { knock: "back" }) },
  { name: "  stack, a knock marks the map ahead", config: withMemory(stack, { knock: "map" }) },
  { name: "  stack with a relaxed shield (speed cut 0.3 x closeness squared)", config: { ...stack, extras: { governor: 0.3 } } },
  { name: "  stack with a strict shield (speed cut 0.7 x closeness squared)", config: { ...stack, extras: { governor: 0.7 } } },
  { name: "  stack with the escape state machine (sonar as bumper)", config: withMemory(stack, { smartEscape: true }) },
];

const sets: [string, CaseSpec[]][] = [
  ["usual days", mixed(10_000_000, quick ? 8 : usual)],
  ["bad days (noisy senses, weak lopsided motors changing mid-drive)", mixed(10_100_000, quick ? 6 : hard).map((s) => ({ ...s, severity: 1.9, body: 1.6, change: true }) as CaseSpec)],
];
const pct = (v: number): string => `${(100 * v).toFixed(0)}%`;
const firstBy = (s: Score, t: number): number => s.rows.filter((d) => d.times.length > 0 && Math.min(...d.times) <= t).length / s.rows.length;
const paired = (a: number[], b: number[]): { m: number; ci: number } => {
  const d = a.map((v, i) => v - b[i]), m = d.reduce((x, v) => x + v, 0) / d.length;
  return { m, ci: d.length > 1 ? 196 * Math.sqrt(d.reduce((x, v) => x + (v - m) ** 2, 0) / (d.length - 1) / d.length) / 100 : 0 };
};
const sign = (v: number): string => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-wrappers", workers);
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
