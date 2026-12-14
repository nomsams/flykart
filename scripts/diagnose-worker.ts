// One trial of scripts/evolve-diagnose.ts: drive it and count how it fails, from the true pose (which the brain never sees).
import { parentPort } from "node:worker_threads";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { BASELINES, type BaselineName } from "../src/evolve/baselines";
import { runCaseWith, type CaseSpec } from "../src/evolve/cases";
import { trickDriver, type Trick } from "./car-controllers";

export type Diagnosis = {
  flags: number; seconds: number; crashed: boolean;
  /** Seconds commanding the motors and going nowhere; of those, seconds in spells of 3 s or more that it never noticed or reacted to. */
  stuck: number; unaware: number;
  /** Seconds spent circling: more than one full turn in 10 s without leaving a 45 cm circle. Seconds reversing. */
  circling: number; reversing: number;
  /** Of the reversing, seconds the brain itself asked for (the rest is the back-out reflex). */
  ownReverse: number; endedBy: string;
  /** Times it ran into something. */
  knocks: number;
  /** Back-outs by their trigger. */
  triggers: Record<string, number>;
  /** Seconds at which each flag was reached. */
  times: number[];
};

parentPort!.on("message", ({ brain, spec }: { brain: BrainSnapshot | { baseline: BaselineName } | Trick; spec: CaseSpec }) => {
  const xs: number[] = [], ys: number[] = [], turns: number[] = [];
  let heading: number | null = null, stuck = 0, unaware = 0, run = 0, noticed = false, circling = 0, reversing = 0, ticks = 0, ownReverse = 0, wasReflex = false;
  const triggers: Record<string, number> = {};
  const endRun = (): void => { if (run >= 90 && !noticed) unaware += run; run = 0; noticed = false; };
  const driver = "baseline" in brain ? (BASELINES[brain.baseline]() as unknown as SpikingNetwork) : "trick" in brain ? (trickDriver(brain) as unknown as SpikingNetwork) : SpikingNetwork.fromJSON(brain);
  // `truePose`: the car's sense of where it is, replaced every tick by the truth in the start's frame (what a camera that
  // tracked the ceiling perfectly would give; used by car-sensors.ts).
  const truePose = (spec as { truePose?: boolean }).truePose === true;
  let origin: { x: number; y: number; heading: number } | null = null;
  const outcome = runCaseWith(driver, spec, {
    after: ({ x, y, heading: h, action, memory }) => {
      if (truePose && memory) {
        origin ??= { x, y, heading: h };
        const dx = x - origin.x, dy = y - origin.y, c = Math.cos(origin.heading), s = Math.sin(origin.heading);
        memory.odometry(dx * c + dy * s, -dx * s + dy * c, h - origin.heading);
      }
      const t = xs.length; ticks = t + 1;
      xs.push(x); ys.push(y); turns.push((turns[t - 1] ?? 0) + (heading === null ? 0 : Math.abs(Math.atan2(Math.sin(h - heading), Math.cos(h - heading))))); heading = h;
      const back = (action.reverse ?? 0) > action.throttle + 0.05;
      if (back) reversing += 1;
      const own = (memory?.wanted.reverse ?? 0) > (memory?.wanted.throttle ?? 0) + 0.05, reflex = back && !own;
      if (back && own) ownReverse += 1;
      if (reflex && !wasReflex) { const k = memory?.backReason || "other"; triggers[k] = (triggers[k] ?? 0) + 1; }
      wasReflex = reflex;
      const spinning = Math.abs(action.pivot ?? 0) > 0.15;
      const driving = action.throttle > 0.15 || (action.reverse ?? 0) > 0.15 || spinning;
      // Standing on one spot; a spin counts only if the robot is not turning either.
      const still = t >= 30 && Math.hypot(x - xs[t - 30], y - ys[t - 30]) < 4 && (!spinning || turns[t] - turns[t - 30] < 0.3);
      if (driving && still) {
        stuck += 1; run += 1;
        if (memory?.stuck || back) noticed = true;
      } else if (!still) endRun();
      if (t >= 300 && turns[t] - turns[t - 300] > 2 * Math.PI && Math.hypot(x - xs[t - 300], y - ys[t - 300]) < 40) circling += 1;
    },
  });
  endRun();
  const result: Diagnosis = { flags: outcome.goals / Math.max(1, outcome.goalTarget), seconds: ticks / 30, crashed: outcome.crashed, stuck: stuck / 30, unaware: unaware / 30, circling: circling / 30, reversing: reversing / 30, ownReverse: ownReverse / 30, knocks: outcome.collisions, endedBy: outcome.endedBy ?? "?", triggers, times: (outcome.goalTicks ?? []).map((k) => k / 30) };
  parentPort!.postMessage(result);
});
