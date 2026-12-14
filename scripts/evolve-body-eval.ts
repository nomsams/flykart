// Does the robot with a laser, a gyro and a model of its own body cope with bodies it was not bred in?
//
//   npm run evolve:body-eval -- [trials] [--brains=a.json,b.json] [--set=sensors|bodies|captains|change|moving] [--seed=40000] [--workers=3]
//
// Every condition drives the same forest, lawn and pavement trials with the same bodies, so the differences are paired.
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { Worker } from "node:worker_threads";
import type { BrainSnapshot } from "../src/core";
import { PoolBackend, type WorkerHandle, type WorkerJob, type WorkerReply } from "../src/evolve/backend";
import { DEFAULT_CAPTAIN } from "../src/evolve/captain";
import { caseFor, STAGES, type CaseOutcome, type CaseSpec } from "../src/evolve/cases";
import { readFounder } from "../src/evolve/founders";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import { LEAN_KIT, SENSOR_KIT } from "../src/evolve/reality";
import { DEFAULT_SENSE_MEMORY, type SenseMemoryOptions } from "../src/evolve/sense-memory";
import { bundleWorker } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const trials = Number(args.find((a) => !a.startsWith("--")) ?? 60), seed = Number(flag("seed") ?? 40000), set = flag("set") ?? "sensors";
const workers = Number(flag("workers") ?? Math.max(1, cpus().length - 1));
const brains = (flag("brains") ?? "brains/driver-school-1.json").split(",").map((path) => ({ name: path.split(/[\\/]/).pop()!.replace(".json", ""), brain: readFounder(readFileSync(path, "utf8"), path).brain as BrainSnapshot }));
const forest = STAGES.findIndex((s) => s.id === "forest");

type Setup = { kit: typeof SENSOR_KIT; memory?: Partial<SenseMemoryOptions>; body?: number; calibrate?: boolean; change?: boolean; habitat?: "forest" | "lawn" | "street" };
/** Half the trials in the forest, a quarter each on the lawn and the pavement. */
const cases = (setup: Setup): CaseSpec[] => Array.from({ length: trials }, (_, i) => {
  const spec = caseFor(forest, seed + i);
  const habitat = setup.habitat ?? (i % 2 === 0 ? "forest" : i % 4 === 1 ? "lawn" : "street");
  return {
    ...spec, scenario: { ...spec.scenario, habitat }, kit: setup.kit, ...(setup.body !== undefined ? { body: setup.body } : {}), ...(setup.calibrate !== undefined ? { calibrate: setup.calibrate } : {}), ...(setup.change ? { change: true } : {}),
    senseMemory: { ...DEFAULT_SENSE_MEMORY, captain: DEFAULT_CAPTAIN, ...setup.memory },
  };
});

const lean: Setup = { kit: LEAN_KIT }, full: Setup = { kit: SENSOR_KIT };
const SETS: Record<string, [string, Setup][]> = {
  captains: [["no captain", { ...full, memory: { captain: null } }], ["heuristic captain", full], ["map captain", { ...full, memory: { captain: null, mapCaptain: DEFAULT_MAP_CAPTAIN } }]],
  sensors: [
    ["camera + sonar only (before)", lean],
    ["+ laser, gyro; factory values", { kit: SENSOR_KIT, calibrate: false, memory: { body: { adapt: false } } }],
    ["+ calibrated, no learning", { kit: SENSOR_KIT, memory: { body: { adapt: false } } }],
    ["+ learning, not calibrated", { kit: SENSOR_KIT, calibrate: false, memory: { body: { adapt: true } } }],
    ["+ calibrated and learning", full],
    ["  ... without the laser in the view", { kit: SENSOR_KIT, memory: { body: { adapt: true, fuse: false } } }],
  ],
  bodies: [
    ["nominal body: camera + sonar", { ...lean, body: 0 }], ["nominal body: all sensors", { ...full, body: 0 }],
    ["trained range: camera + sonar", { ...lean, body: 1 }], ["trained range: all sensors", { ...full, body: 1 }],
    ["unfamiliar bodies: camera + sonar", { ...lean, body: 1.8 }], ["unfamiliar bodies: all sensors", { ...full, body: 1.8 }],
  ],
  change: [
    ["body changes mid-run: camera + sonar", { ...lean, change: true }],
    ["body changes mid-run: no learning", { kit: SENSOR_KIT, change: true, memory: { body: { adapt: false } } }],
    ["body changes mid-run: learning", { ...full, change: true }],
  ],
  moving: [
    ["forest: raw laser, no waiting", { kit: SENSOR_KIT, habitat: "forest", memory: { body: { adapt: true, filter: false, wait: false } } }],
    ["forest: filtered, no waiting", { kit: SENSOR_KIT, habitat: "forest", memory: { body: { adapt: true, wait: false } } }],
    ["forest: filtered and waiting", { kit: SENSOR_KIT, habitat: "forest", memory: { body: { adapt: true } } }],
  ],
};

const file = await bundleWorker("scripts/evolve-worker.ts", "evolve-worker-eval");
const handles: WorkerHandle[] = Array.from({ length: workers }, () => {
  const worker = new Worker(file);
  return { post: (job: WorkerJob) => worker.postMessage(job), onReply: (listener: (r: WorkerReply) => void) => { worker.on("message", listener); worker.on("error", (e) => listener({ id: -1, error: String(e) })); }, terminate: () => { void worker.terminate(); } };
});
const backend = new PoolBackend(handles);
const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
console.log(`${trials} trials per row, seed ${seed}, two flags each; "flags" is the share reached, ± one standard error.`);
for (const { name, brain } of brains) {
  let first: CaseOutcome[] | null = null;
  for (const [label, setup] of SETS[set]) {
    // In small pieces, so that all the workers stay busy.
    const list = cases(setup), parts = Array.from({ length: Math.ceil(list.length / 4) }, (_, k) => list.slice(4 * k, 4 * k + 4));
    const out = (await Promise.all(parts.map((part) => backend.evaluate([brain], part)))).flatMap((r) => r[0]);
    first ??= out;
    const share = out.map((o) => o.goals / Math.max(1, o.goalTarget)), diff = share.map((s, i) => s - first![i].goals / Math.max(1, first![i].goalTarget));
    const se = (v: number[]): number => Math.sqrt(mean(v.map((x) => (x - mean(v)) ** 2)) / Math.max(1, v.length - 1));
    console.log(`${name.padEnd(22)} ${label.padEnd(38)} flags ${(100 * mean(share)).toFixed(0).padStart(3)}% ± ${(100 * se(share)).toFixed(0)}${out === first ? "      " : ` (${mean(diff) >= 0 ? "+" : ""}${(100 * mean(diff)).toFixed(0)} ± ${(100 * se(diff)).toFixed(0)})`} · pain ${mean(out.map((o) => o.pain)).toFixed(1)} · stuck ${mean(out.map((o) => o.watch?.pinSeconds ?? 0)).toFixed(1)} s · crashed ${(100 * mean(out.map((o) => +o.crashed))).toFixed(0)}%`);
  }
}
backend.close();
process.exit(0);
