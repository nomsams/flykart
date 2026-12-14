// One drive for car-scale.ts: a teacher and a student see the same senses; one of them steers, and the student's neurons are
// summed up as they go, so the readout can be fitted afterwards without sending every tick over.
import { parentPort } from "node:worker_threads";
import { SpikingNetwork, type Action, type BrainSnapshot } from "../src/core";
import { runCaseWith, type CaseSpec } from "../src/evolve/cases";
import { trickDriver, type Trick } from "./car-controllers";

export type StudentJob = { teacher: BrainSnapshot | Trick; student: BrainSnapshot; spec: CaseSpec; drive: "teacher" | "student"; stride: number; mode: "stats" | "inputs" };
export type StudentReply =
  | { mode: "inputs"; inputs: number[][]; flags: number }
  | { mode: "stats"; n: number; A: Float64Array; B: Float64Array; Srr: number[]; urr: number[]; uu: number[]; flags: number; rate: number };

/** What the four output readouts would be for an action: steer, throttle, brake, and the gated reverse request. */
export const readoutsOf = (a: Action): number[] => [a.steer, a.throttle, a.brake, (a.reverse ?? 0) > 0 ? 0.25 + 0.75 * (a.reverse ?? 0) : 0];

parentPort!.on("message", (job: StudentJob) => {
  const teacher = "trick" in job.teacher ? trickDriver(job.teacher) : SpikingNetwork.fromJSON(job.teacher);
  const student = SpikingNetwork.fromJSON(job.student), N = job.student.hiddenCount;
  const inputs: number[][] = [], F = new Float64Array(N), A = new Float64Array(N * N), B = new Float64Array(N * 4);
  const Srr = [0, 0, 0, 0], urr = [0, 0, 0, 0], uu = [0, 0, 0, 0];
  let tick = 0, n = 0, fired = 0, ticks = 0;
  const driver = {
    inputCount: 19,
    reset: () => { teacher.reset(); student.reset(); F.fill(0); },
    step: (s: number[]): Action => {
      const a = teacher.step(s), b = student.step(s);
      tick += 1; ticks += 1;
      if (job.mode === "inputs") { if (tick % job.stride === 0) inputs.push(Array.from(s)); return a; }
      const spikes = student.activity().spikes;
      for (let k = 0; k < N; k += 1) { F[k] = 0.72 * F[k] + 0.28 * spikes[k]; fired += spikes[k]; }
      if (tick % job.stride === 0 && tick > 60) {
        const r = readoutsOf(a), u = student.activity().outputs;
        n += 1;
        for (let o = 0; o < 4; o += 1) { Srr[o] += r[o] * r[o]; urr[o] += u[o] * r[o]; uu[o] += u[o] * u[o]; }
        for (let i = 0; i < N; i += 1) {
          const fi = F[i];
          if (fi === 0) continue;
          const row = i * N;
          for (let j = i; j < N; j += 1) A[row + j] += fi * F[j];
          for (let o = 0; o < 4; o += 1) B[o * N + i] += fi * r[o];
        }
      }
      return job.drive === "teacher" ? a : b;
    },
  };
  const outcome = runCaseWith(driver as unknown as SpikingNetwork, job.spec, {});
  const flags = outcome.goals / Math.max(1, outcome.goalTarget);
  if (job.mode === "inputs") { parentPort!.postMessage({ mode: "inputs", inputs, flags } satisfies StudentReply); return; }
  // The lower triangle is the mirror of the upper.
  for (let i = 0; i < N; i += 1) for (let j = 0; j < i; j += 1) A[i * N + j] = A[j * N + i];
  parentPort!.postMessage({ mode: "stats", n, A, B, Srr, urr, uu, flags, rate: fired / Math.max(1, ticks * N) } satisfies StudentReply, [A.buffer, B.buffer]);
});
