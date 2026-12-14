// One "life" for scripts/car-longterm.ts: several trials from the same dock in the same place, with one sense memory.
// The built-in life stage forces its own map captain; that is switched off here so the spec decides what is remembered.
import { parentPort } from "node:worker_threads";
import type { BrainSnapshot } from "../src/core";
import { runCase, STAGES, type CaseSpec } from "../src/evolve/cases";

export const LIFE_STAGE = STAGES.findIndex((s) => s.id === "life");

parentPort!.on("message", ({ brain, spec, trials, placement }: { brain: BrainSnapshot; spec: CaseSpec; trials: number; placement: "favourite" | "random" }) => {
  const stage = STAGES[LIFE_STAGE];
  stage.memory = undefined; stage.maxTicks = 3000; stage.life = { trials, placement };
  const o = runCase(brain, { ...spec, stage: LIFE_STAGE });
  parentPort!.postMessage({ flags: o.goals / trials, seconds: o.ticks / 30 / trials, knocks: o.collisions / trials, crashed: o.crashed });
});
