// Yardsticks for the evolved brains: simple scripted drivers that use exactly the 19 inputs a brain gets.
//
// A score means little without something to compare it with. On stages 2-6 of the first runs, an evolved winner found
// about as many flags as a five-line "turn until you see the flag" driver, and a 60-line scripted explorer found
// two to three times as many on stages 2-4. These drivers are what a brain has to beat before its training counts as
// learning, and, being engineered, they show what the stage allows. None of them is a brain: they keep a little state
// (a remembered bearing, a reverse manoeuvre in progress, a map of ground already covered), which a reactive brain cannot.
import type { Action } from "../core";
import type { SpikingNetwork } from "../core";
import { SECTOR_ANGLES } from "../vision/world/world";
import { worldExpert } from "../vision/world/worldDomain";
import { caseFor, runCaseWith, STAGES } from "./cases";
import type { SenseMemoryOptions } from "./sense-memory";

export type BaselineDriver = { inputCount: number; reset(): void; step(sensors: number[]): Action };
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Turns until the flag shows, then drives at it. Nothing else. */
export function spinner(): BaselineDriver {
  return {
    inputCount: 19, reset() { /* no state */ },
    step: (s) => ({ steer: s[0] !== 0 ? clamp(s[0] * 3, -1, 1) : 0.6, throttle: s[1] > 0.5 ? 0.3 : 0.55, brake: 0, reverse: 0 }),
  };
}

/** The Vision lab's hand-written driver (open heading, speed from clearance, reverse when pinned). */
export function expert(): BaselineDriver {
  return { inputCount: 19, reset() { /* no state */ }, step: (s) => worldExpert(s) };
}

/**
 * Flag in sight: drive at it, and keep going for a second after it drops out of the picture (it does when the robot is
 * close). Otherwise head for the most open direction, preferring ground not covered yet: a map of visited cells is
 * kept by dead reckoning from the robot's own commands (no compass, no true position). When pinned, back out for a
 * fixed 25 ticks instead of dithering. With `memory` off, every direction counts as equally new.
 */
export function explorer(memory = true): BaselineDriver {
  let x = 0, y = 0, heading = 0, steering = 0, lost = 0, lastBearing = 0, ticks = 0, backing = 0, backSteer = 1;
  const visits = new Map<string, number>(), CELL = 28;
  const key = (px: number, py: number): string => `${Math.floor(px / CELL)},${Math.floor(py / CELL)}`;
  return {
    inputCount: 19,
    reset() { x = 0; y = 0; heading = 0; steering = 0; lost = 0; lastBearing = 0; ticks = 0; backing = 0; backSteer = 1; visits.clear(); },
    step(s) {
      ticks += 1;
      const speed = s[11] * 90, dt = 1 / 30;
      steering += (s[12] - steering) * 0.24;
      heading += steering * (0.65 + Math.abs(speed) / 150) * clamp(Math.abs(speed) / 18, 0.18, 1) * dt * (speed < -0.5 ? -1 : 1);
      x += Math.cos(heading) * speed * dt; y += Math.sin(heading) * speed * dt;
      for (let dx = -2; dx <= 2; dx += 1) for (let dy = -2; dy <= 2; dy += 1) { const k = key(x + dx * CELL, y + dy * CELL); visits.set(k, (visits.get(k) ?? 0) + (dx === 0 && dy === 0 ? 1 : 0.25)); }
      if (backing > 0) { backing -= 1; return { steer: backSteer, throttle: 0, brake: 0, reverse: 0.7 }; }
      const front = Math.max(s[5], s[6], s[7]);
      if (speed < 4 && front > 0.92 && ticks > 20) { backing = 25; backSteer = -Math.sign(s[15] || 1); return { steer: backSteer, throttle: 0, brake: 0, reverse: 0.7 }; }
      let steer: number, target: number;
      if (s[1] > 0) { lost = 40; lastBearing = s[0]; }
      if (lost > 0) {
        lost -= 1; steer = clamp(lastBearing * 4, -1, 1); target = s[1] > 0.6 ? 35 : 55;
      } else {
        let best = 4, bestScore = -Infinity;
        for (let k = 0; k < 9; k += 1) {
          const angle = SECTOR_ANGLES[k], open = 1 - clamp(s[2 + k], 0, 1);
          const novelty = memory ? 1 / (1 + (visits.get(key(x + Math.cos(heading + angle) * 75, y + Math.sin(heading + angle) * 75)) ?? 0)) : 0.5;
          const score = open * (0.4 + 1.2 * novelty) - 0.12 * Math.abs(angle) - (s[2 + k] > 0.85 ? 1 : 0);
          if (score > bestScore) { bestScore = score; best = k; }
        }
        steer = clamp(SECTOR_ANGLES[best] / 0.5, -1, 1); target = s[16] * 90;
      }
      const throttle = speed < target - 3 ? clamp(0.45 + (target - speed) / 55, 0.3, 1) : 0;
      const brake = speed > target + 7 ? clamp((speed - target) / 40, 0, 1) : 0;
      return { steer, throttle, brake, reverse: 0 };
    },
  };
}

export type BaselineName = "spinner" | "expert" | "explorerNoMemory" | "explorer";
/** Reference controllers that are brains: the repository's own visual brain, on its own and led by the captain. */
export type BrainReference = "visual" | "visualCaptain";
export const BASELINES: Record<BaselineName, () => BaselineDriver> = { spinner, expert, explorerNoMemory: () => explorer(false), explorer: () => explorer(true) };

export type BaselineTable = {
  format: "flykart-evolve-baselines"; version: 1; savedAt: string; trialsPerStage: number;
  stages: string[];
  /** Share of flags found (0..1) on fresh trials of each stage, per driver. */
  reach: Record<BaselineName, number[]> & Partial<Record<BrainReference, number[]>>;
  /** How the trials were run: every driver stands behind the platform's short-term memory (remembered flag, back-out reflex, stuck check, dead-zone compensation). */
  frontEnd?: boolean;
};

/** Share of flags (0..1) a scripted driver finds on that many fresh trials of one stage. */
export function reachOf(name: BaselineName, stage: number, trials = 24, seedBase = 9100, memory: boolean | SenseMemoryOptions = true, make: () => unknown = BASELINES[name]): number {
  const driver = make();
  let found = 0;
  for (let k = 0; k < trials; k += 1) {
    // Through the same case runner as the brains, so driver school and lives are run as such.
    const spec = caseFor(stage, seedBase + k);
    found += runCaseWith(driver as unknown as SpikingNetwork, { ...spec, senseMemory: memory }).reachFrac;
  }
  return found / trials;
}

/** Run every scripted driver on the same fresh trials of every stage, as the evolved brains are examined. */
/** Every stage up to the lives (a life is several five-minute trials: slow), or every stage with `withLife`. */
export function measureBaselines(trials = 24, seedBase = 9100, brains: { name: BrainReference; make: () => unknown; memory: boolean | SenseMemoryOptions }[] = [], withLife = false): BaselineTable {
  const reach = {} as BaselineTable["reach"], firstLife = STAGES.findIndex((s) => s.kind === "life");
  const stages = STAGES.slice(0, withLife || firstLife < 0 ? STAGES.length : firstLife);
  for (const name of Object.keys(BASELINES) as BaselineName[]) reach[name] = stages.map((_, stage) => reachOf(name, stage, trials, seedBase));
  for (const b of brains) reach[b.name] = stages.map((_, stage) => reachOf("explorer", stage, trials, seedBase, b.memory, b.make));
  return { format: "flykart-evolve-baselines", version: 1, frontEnd: true, savedAt: new Date().toISOString(), trialsPerStage: trials, stages: STAGES.map((s) => s.title), reach };
}
