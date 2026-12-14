// The trials the sensor robot is fitted and trained on, shared by the transplant and training scripts: forests, rooms, lawns and
// pavements, a different body every time, some bodies changing mid-run.
import { Worker } from "node:worker_threads";
import { mulberry32 } from "../src/vision/rng";
import { PoolBackend, type WorkerHandle, type WorkerJob, type WorkerReply } from "../src/evolve/backend";
import { DEFAULT_CAPTAIN } from "../src/evolve/captain";
import { caseFor, STAGES, type CaseOutcome, type CaseSpec } from "../src/evolve/cases";
import { CAR_KIT } from "../src/evolve/reality";
import { DEFAULT_SENSE_MEMORY, type SenseMemoryOptions } from "../src/evolve/sense-memory";
import { bundleWorker } from "./pool";

const forest = STAGES.findIndex((s) => s.id === "forest");
/** 100 s per trial: the car is slow. */
export const TRIAL_TICKS = 3000;
/** The front end the car's trials run with (chosen by car-ablation.ts). */
export const CAR_FRONT: SenseMemoryOptions = { ...DEFAULT_SENSE_MEMORY, captain: DEFAULT_CAPTAIN, unstick: "pivot" };

/** Trial `n`: the place, the body's spread and whether the body changes all follow from n. */
export function trial(n: number, course: boolean): CaseSpec {
  const r = mulberry32(n * 2654435761 + 5), spec = caseFor(forest, n);
  const place = r(), habitat = place < 0.45 ? "forest" : place < 0.75 ? "apartment" : place < 0.88 ? "lawn" : "street";
  return {
    ...spec, scenario: { ...spec.scenario, habitat, maxTicks: TRIAL_TICKS }, kit: CAR_KIT, body: 0.7 + 0.9 * r(), course, change: r() < 0.2,
    senseMemory: CAR_FRONT,
  };
}

/** Flags or waypoints reached, a little for being quick, a charge for knocks and for sitting wedged. */
export const value = (o: CaseOutcome): number => {
  const share = o.goals / Math.max(1, o.goalTarget);
  return share + (share >= 1 ? 0.4 * (1 - o.ticks / TRIAL_TICKS) : 0) - 0.08 * Math.min(3, o.pain) - 0.015 * Math.min(10, o.watch?.pinSeconds ?? 0) - (o.crashed ? 0.2 : 0);
};

/** `n` trials to compare brains on: alternately forest and room, every other pair with a compass to the flag. */
export const mixed = (seed: number, n: number): CaseSpec[] => Array.from({ length: n }, (_, i) => {
  const spec = trial(seed + i, false);
  return { ...spec, change: false, body: 1, guided: i % 4 >= 2, scenario: { ...spec.scenario, habitat: i % 2 ? "apartment" : "forest", maxTicks: TRIAL_TICKS } };
});

export async function startBackend(workers: number, name: string): Promise<PoolBackend> {
  const file = await bundleWorker("scripts/evolve-worker.ts", name);
  const handles: WorkerHandle[] = Array.from({ length: workers }, () => {
    const worker = new Worker(file);
    return { post: (job: WorkerJob) => worker.postMessage(job), onReply: (listener: (r: WorkerReply) => void) => { worker.on("message", listener); worker.on("error", (e) => listener({ id: -1, error: String(e) })); }, terminate: () => { void worker.terminate(); } };
  });
  return new PoolBackend(handles);
}
