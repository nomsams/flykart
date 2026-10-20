// Tuning the captain on a driver that is held still.
//
// The captain has four numbers (captain.ts). The right ones depend on the driver (a driver that follows a bearing closely wants a
// small pull; a sloppy one wants a bigger one) and on the stage (a lawn wants long commitments, an apartment short ones). With the
// driver frozen the search is cheap and clean: change one number, run the same trials, keep the change if more flags were found.
// The trials are the same for every candidate (common random numbers), so differences between candidates are the captain's, not
// the luck of the draw; the result is then checked on trials the search never saw, and kept only if it holds up there.
import { SpikingNetwork, type BrainSnapshot } from "../core";
import { mulberry32 } from "../vision/rng";
import { CAPTAIN_BOUNDS, DEFAULT_CAPTAIN, validateCaptain, type CaptainParams } from "./captain";
import { caseFor } from "./cases";
import { runEpisode } from "./drive";
import { creditedGoals } from "./objective";
import { sampleReality } from "./reality";
import { buildScenario } from "./scenario";
import { DEFAULT_SENSE_MEMORY } from "./sense-memory";

/** Mean share of flags found over `trials` trials of each of `stages`, with the given captain (null = none). */
export function captainReach(brain: BrainSnapshot, captain: CaptainParams | null, stages: number[], trials: number, seedBase: number): number {
  const memory = { ...DEFAULT_SENSE_MEMORY, captain };
  let sum = 0, n = 0;
  for (const stage of stages) for (let k = 0; k < trials; k += 1) {
    const spec = caseFor(stage, seedBase + k), scenario = buildScenario(spec.scenario);
    const r = runEpisode(SpikingNetwork.fromJSON(brain), scenario, sampleReality(mulberry32(spec.seed + 4), spec.severity, spec.speedFeedback), { seed: spec.seed, memory, stallCutoffSeconds: 25 });
    sum += creditedGoals(r) / Math.max(1, r.goalTarget); n += 1;
  }
  return sum / Math.max(1, n);
}

export type TuneOptions = {
  /** Rounds of coordinate search, each with smaller steps. */
  rounds?: number;
  /** Trials per stage in the search and in the check on fresh trials. */
  trials?: number;
  seedBase?: number;
  start?: CaptainParams;
  onProgress?: (text: string) => void;
};
export type TuneResult = { params: CaptainParams; searchReach: number; startReach: number; heldOut: number; heldOutStart: number; heldOutNone: number; kept: boolean };

const STEPS: Record<keyof CaptainParams, (v: number, scale: number) => number[]> = {
  size: (v, s) => [v - 0.1 * s, v + 0.1 * s],
  commit: (v, s) => [v / (1 + 0.6 * s), v * (1 + 0.6 * s)],
  novelty: (v, s) => [v / (1 + 0.8 * s), v * (1 + 0.8 * s)],
  flagMemory: (v, s) => [v - 120 * s, v + 120 * s],
  detour: (v, s) => [v - 30 * s, v + 30 * s],
};

export function tuneCaptain(brain: BrainSnapshot, stages: number[], options: TuneOptions = {}): TuneResult {
  const rounds = options.rounds ?? 3, trials = options.trials ?? 12, seedBase = options.seedBase ?? 7700, say = options.onProgress ?? (() => undefined);
  const start = validateCaptain(options.start ?? DEFAULT_CAPTAIN);
  const startReach = captainReach(brain, start, stages, trials, seedBase);
  let best = start, bestReach = startReach;
  for (let round = 0; round < rounds; round += 1) {
    const scale = 1 / (1 + round);
    for (const key of Object.keys(CAPTAIN_BOUNDS) as (keyof CaptainParams)[]) {
      for (const value of STEPS[key](best[key], scale)) {
        const candidate = validateCaptain({ ...best, [key]: Math.round(value * 100) / 100 });
        if (candidate[key] === best[key]) continue;
        const reach = captainReach(brain, candidate, stages, trials, seedBase);
        say(`round ${round + 1} ${key} ${best[key]} -> ${candidate[key]}: ${(reach * 100).toFixed(1)}% (best ${(bestReach * 100).toFixed(1)}%)`);
        if (reach > bestReach + 1e-9) { best = candidate; bestReach = reach; }
      }
    }
  }
  // Fresh trials: the search may have fitted the luck of its own. Keep the tuned captain only if it is not worse than the start there.
  const fresh = seedBase + 50_000;
  const heldOut = captainReach(brain, best, stages, trials * 2, fresh), heldOutStart = captainReach(brain, start, stages, trials * 2, fresh), heldOutNone = captainReach(brain, null, stages, trials * 2, fresh);
  const kept = heldOut >= heldOutStart;
  return { params: kept ? best : start, searchReach: bestReach, startReach, heldOut, heldOutStart, heldOutNone, kept };
}
