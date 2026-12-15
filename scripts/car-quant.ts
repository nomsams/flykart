// Do the brains still drive with weights stored in 8 (or 6, or 4) bits, as an ESP32 would hold them? The memory figures in this
// document assume 8 bits; this checks the accuracy. Each weight array is rounded to a symmetric grid with its own scale (the output
// weights one scale per output); the neuron's threshold, leak and the arithmetic stay in floating point, so this tests the stored weights only.
//
//   npx vite-node scripts/car-quant.ts [--usual=160] [--hard=100] [--workers=4] [--quick]
//
// Fresh drives (seeds 14 000 000 and up). Results: runs/car/quant.txt, quant.json.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import type { BrainSnapshot } from "../src/core";
import type { CaseSpec } from "../src/evolve/cases";
import { mixed } from "./body-trials";
import { loadDriver, type Driver } from "./car-brains";
import { BASELINE, driverOf, room, specsOf, type Config } from "./car-ideas";
import { columns, score, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const quick = args.includes("--quick"), usual = Number(flag("usual") ?? 160), hard = Number(flag("hard") ?? 100), workers = Number(flag("workers") ?? 4);
const FILE = quick ? "quant-quick" : "quant";
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { spec: Config["spec"]; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const around: Config = { ...BASELINE, memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };

/** Round to 2^(bits-1)-1 levels each side of zero, one scale for the whole list (or for each of `rows` equal rows). */
function quantise(values: number[], bits: number, rows = 1): number[] {
  const levels = 2 ** (bits - 1) - 1, size = values.length / rows, out = new Array<number>(values.length);
  for (let r = 0; r < rows; r += 1) {
    let top = 0;
    for (let i = r * size; i < (r + 1) * size; i += 1) top = Math.max(top, Math.abs(values[i]));
    const step = top / levels || 1;
    for (let i = r * size; i < (r + 1) * size; i += 1) out[i] = Math.round(values[i] / step) * step;
  }
  return out;
}
const quantised = (b: BrainSnapshot, bits: number): BrainSnapshot => ({ ...b, inputWeights: quantise(b.inputWeights, bits), recurrentWeights: quantise(b.recurrentWeights, bits), outputWeights: quantise(b.outputWeights, bits, b.outputCount), bias: quantise(b.bias, bits) });

const copy48 = loadDriver("runs/car/scale/stackL2-48.json") as BrainSnapshot, copy384 = loadDriver("runs/car/scale/stackL2-384.json") as BrainSnapshot;
type Line = { name: string; brain: BrainSnapshot; config: Config };
const lines: Line[] = [{ name: "the room brain, 32-bit floats", brain: room, config: BASELINE }];
for (const bits of [8, 6, 4]) lines.push({ name: `  room brain, ${bits}-bit weights`, brain: quantised(room, bits), config: BASELINE });
for (const [n, b] of [["48", copy48], ["384", copy384]] as [string, BrainSnapshot][]) {
  lines.push({ name: `${n}-neuron copy of the stack, floats`, brain: b, config: around });
  for (const bits of [8, 6, 4]) lines.push({ name: `  ${n}-neuron copy, ${bits}-bit weights`, brain: quantised(b, bits), config: around });
}

const sets: [string, CaseSpec[]][] = [
  ["usual days", mixed(14_000_000, quick ? 8 : usual)],
  ["bad days (noisy senses, weak lopsided motors changing mid-drive)", mixed(14_100_000, quick ? 6 : hard).map((s) => ({ ...s, severity: 1.9, body: 1.6, change: true }) as CaseSpec)],
];
const pct = (v: number): string => `${(100 * v).toFixed(0)}%`;
const paired = (a: number[], b: number[]): { m: number; ci: number } => {
  const d = a.map((v, i) => v - b[i]), m = d.reduce((x, v) => x + v, 0) / d.length;
  return { m, ci: d.length > 1 ? 196 * Math.sqrt(d.reduce((x, v) => x + (v - m) ** 2, 0) / (d.length - 1) / d.length) / 100 : 0 };
};
const sign = (v: number): string => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-quant", workers);
const out: unknown[] = [];
for (const [label, set] of sets) {
  log(`${clock()} ${label}: ${set.length} fresh drives per line`);
  const done = new Map<string, Score>();
  let lastFloat: Score | null = null;
  for (const l of lines) {
    const s = await score(pool, driverOf({ ...l.config, brain: l.brain }) as Driver, specsOf(l.config, set));
    done.set(l.name, s);
    if (!l.name.startsWith("  ")) lastFloat = s;
    const f = paired(s.rows.map((r) => r.flags), lastFloat!.rows.map((r) => r.flags)), k = paired(s.rows.map((r) => r.knocks), lastFloat!.rows.map((r) => r.knocks));
    log(`  ${l.name.padEnd(46)} flags ${pct(s.flags)} (against the floats ${sign(100 * f.m)} ±${(100 * f.ci).toFixed(1)})  knocks ${s.knocks.toFixed(1)} (${sign(k.m)} ±${k.ci.toFixed(1)})  trapped ${pct(s.trapped)}  stuck ${s.stuck.toFixed(1)} s`);
    log(`      ${columns(s)}`);
    out.push({ set: label, name: l.name, flags: 100 * s.flags, diff: 100 * f.m, ci: 100 * f.ci, knocks: s.knocks, knocksDiff: k.m, trapped: 100 * s.trapped });
    writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(out, null, 1));
  }
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
