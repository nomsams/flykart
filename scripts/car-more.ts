// A second round of questions, all on the room brain with the same unseen drives:
//   A. a computer in the loop: motor commands that arrive late, a camera that delivers fewer frames
//   B. what the gyro is for, and whether reacting to a felt knock helps
//   C. how small the brain can be: coarser weights, fewer connections, fewer neurons
//   D. the best finds stacked together, on drives none of them was picked on
//
//   npx vite-node scripts/car-more.ts [--workers=4] [--only=A,B,C,D]      appends to runs/car/more.txt and more.json
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { runCaseWith, type CaseSpec } from "../src/evolve/cases";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import type { SenseMemoryOptions } from "../src/evolve/sense-memory";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES, type Driver } from "./car-brains";
import { knobbed, scaleNeuron, type Trick } from "./car-controllers";
import { score, worth, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const only = (flag("only") ?? "A,B,C,D").split(",");
mkdirSync("runs/car", { recursive: true });
const log = (text: string): void => { console.log(text); appendFileSync("runs/car/more.txt", `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);
type Row = { group: string; name: string; trials: number; flags: number; ci: number; trapped: number; stuck: number; knocks: number };
const rows: Row[] = existsSync("runs/car/more.json") ? JSON.parse(readFileSync("runs/car/more.json", "utf8")) : [];

const room = loadDriver(SOURCES.room9) as BrainSnapshot;
const front: SenseMemoryOptions = { ...CAR_FRONT, captain: null, mapCaptain: DEFAULT_MAP_CAPTAIN };
const sets = (usualSeed: number, oddSeed: number, n: number): CaseSpec[] => [...mixed(usualSeed, n), ...mixed(oddSeed, n / 2).map((s) => ({ ...s, body: 1.6, change: true }) as CaseSpec)].map((s) => ({ ...s, senseMemory: front }) as CaseSpec);
/** The same drives as car-tricks.ts and car-sensors.ts; and a set nothing was ever chosen on. */
const BASE = sets(940_000, 950_000, 320), FRESH = sets(1_100_000, 1_150_000, 480);

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-more", Number(flag("workers") ?? 4));
const measure = (driver: BrainSnapshot | Trick, specs: CaseSpec[]): Promise<Score> => score(pool, driver as Driver, specs);
let plain: Score | null = null;
const base = async (): Promise<Score> => (plain ??= await measure(room, BASE));
const record = (group: string, name: string, s: Score, b: Score): void => {
  const diff = (f: (d: Score["rows"][number]) => number): [number, number] => {
    const d = s.rows.map((r, i) => f(r) - f(b.rows[i])), mean = d.reduce((a, v) => a + v, 0) / d.length;
    return [100 * mean, 196 * Math.sqrt(d.reduce((a, v) => a + (v - mean) ** 2, 0) / (d.length - 1) / d.length)];
  };
  const [f, fc] = diff((r) => r.flags), [w, wc] = diff(worth);
  log(`  ${name.padEnd(46)} flags ${(100 * s.flags).toFixed(0)}%  trapped ${(100 * s.trapped).toFixed(1)}%  stuck ${s.stuck.toFixed(1)}s  knocks ${s.knocks.toFixed(1)}  | against plain: flags ${f >= 0 ? "+" : ""}${f.toFixed(1)} ±${fc.toFixed(1)}  fit ${w >= 0 ? "+" : ""}${w.toFixed(1)} ±${wc.toFixed(1)}`);
  rows.push({ group, name, trials: s.rows.length, flags: 100 * s.flags, ci: fc, trapped: 100 * s.trapped, stuck: s.stuck, knocks: s.knocks });
  writeFileSync("runs/car/more.json", JSON.stringify(rows, null, 1));
};
const variant = async (group: string, name: string, driver: BrainSnapshot | Trick, change: Partial<CaseSpec> = {}, memory: Partial<SenseMemoryOptions> = {}): Promise<void> =>
  record(group, name, await measure(driver, BASE.map((s) => ({ ...s, ...change, senseMemory: { ...front, ...memory } }) as CaseSpec)), await base());

if (only.includes("A")) {
  log(`${clock()} A. a computer in the loop (${BASE.length} drives each)`);
  record("delay", "commands on time", await base(), await base());
  for (const ticks of [3, 6, 12]) await variant("delay", `commands ${(ticks / 30).toFixed(1)} s late`, room, { delayTicks: ticks });
  await variant("delay", "0.2 s late, driving at 60 % throttle", knobbed(room, Array.from({ length: 23 }, (_, i) => (i === 20 ? Math.log(0.6) : 0))), { delayTicks: 6 });
  for (const every of [3, 6]) await variant("camera", `a camera frame every ${(every / 30).toFixed(1)} s`, room, { camEvery: every });
}

if (only.includes("B")) {
  log(`${clock()} B. the gyro and knocks (${BASE.length} drives each)`);
  await variant("gyro", "gyro only feels knocks (turn from motor model)", room, {}, { body: { adapt: true, car: true, gyro: false } });
  await variant("knock", "felt knock: mark it on the map", room, {}, { knock: "map" });
  await variant("knock", "felt knock: stand 0.3 s", room, {}, { knock: "stop" });
  await variant("knock", "felt knock: back off 0.4 s", room, {}, { knock: "back" });
}

const MATRICES = ["inputWeights", "recurrentWeights", "outputWeights"] as const;
const mapWeights = (f: (matrix: number[]) => number[]): BrainSnapshot => ({ ...room, ...Object.fromEntries(MATRICES.map((k) => [k, f(room[k])])) });
if (only.includes("C")) {
  log(`${clock()} C. how small can the brain be? (${BASE.length} drives each)`);
  for (const bits of [8, 6, 4, 3]) await variant("bits", `weights stored in ${bits} bits`, mapWeights((m) => { const top = Math.max(...m.map(Math.abs)), levels = 2 ** (bits - 1) - 1; return m.map((w) => (Math.round((w / top) * levels) / levels) * top); }));
  for (const share of [0.5, 0.75, 0.9]) await variant("prune", `weakest ${100 * share} % of connections cut`, mapWeights((m) => { const cut = [...m.map(Math.abs)].sort((a, b) => a - b)[Math.floor(share * m.length)]; return m.map((w) => (Math.abs(w) < cut ? 0 : w)); }));
  // A neuron's weight in the decisions: how often it fires times how loudly the outputs hear it.
  const h = room.hiddenCount, fired = new Array(h).fill(0);
  for (const spec of mixed(1_200_000, 24).map((s) => ({ ...s, senseMemory: front }) as CaseSpec)) {
    const net = SpikingNetwork.fromJSON(room);
    runCaseWith(net, spec, { after: () => { net.activity().spikes.forEach((v, n) => { fired[n] += v; }); } });
  }
  const say = fired.map((f, n) => { let out = 0; for (let o = 0; o < room.outputWeights.length / h; o += 1) out += Math.abs(room.outputWeights[o * h + n]); return { n, v: f * out }; }).sort((a, b) => a.v - b.v);
  for (const keep of [32, 24, 16, 8]) await variant("neurons", `${keep} of ${h} neurons kept`, say.slice(0, h - keep).reduce((brain, s) => scaleNeuron(brain, s.n, 0), room));
}

if (only.includes("D")) {
  log(`${clock()} D. the best finds together (${FRESH.length} new drives each)`);
  const tuned = loadDriver("runs/car/tricks/knobs.json") as BrainSnapshot, racer = loadDriver(SOURCES.racer) as BrainSnapshot;
  const start = await measure(room, FRESH);
  record("stack", "room brain as it is", start, start);
  record("stack", "volume knobs tuned", await measure(tuned, FRESH), start);
  record("stack", "tuned + three zoomed flies", await measure({ trick: "zoom", brains: [tuned] }, FRESH), start);
  record("stack", "tuned + mirror-image twin", await measure({ trick: "mirror", brains: [tuned] }, FRESH), start);
  record("stack", "tuned + three-brain vote", await measure({ trick: "swarm", brains: [tuned, room, racer] }, FRESH), start);
  record("stack", "tuned + finer 8 px map", await measure(tuned, FRESH.map((s) => ({ ...s, kit: { ...s.kit!, mapCell: 8 } }))), start);
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
