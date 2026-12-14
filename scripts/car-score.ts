// Scoring a driver for the car over a set of trials, with how it failed.
import type { CaseSpec } from "../src/evolve/cases";
import type { Diagnosis } from "./diagnose-worker";
import type { Driver } from "./car-brains";
import { TRIAL_TICKS } from "./body-trials";
import type { Pool } from "./pool";

export type Score = {
  fit: number; flags: number; stuck: number; unaware: number; circling: number; reversing: number; crashed: number;
  /** Share of trials that ended wedged (pinned for 8 s, or standing for 10 s). */
  trapped: number;
  /** Times it ran into something, per trial. */
  knocks: number;
  rows: Diagnosis[];
};

/** One trial's worth: flags first; then never getting trapped, which matters most on a real car; then fewer knocks and less time stuck. */
export const worth = (d: Diagnosis): number => d.flags - 0.006 * Math.min(25, d.stuck) - 0.008 * Math.min(25, d.knocks) - (d.crashed ? 0.15 : 0) - (d.endedBy === "pinned" || d.endedBy === "idle" ? 0.3 : 0) + (d.flags >= 1 ? 0.2 * (1 - d.seconds / (TRIAL_TICKS / 30)) : 0);

export async function score(pool: Pool, driver: Driver, specs: CaseSpec[]): Promise<Score> {
  const rows = await Promise.all(specs.map((spec) => pool.run<Diagnosis>({ brain: driver, spec })));
  const mean = (f: (d: Diagnosis) => number): number => rows.reduce((a, d) => a + f(d), 0) / rows.length;
  const trapped = (d: Diagnosis): boolean => d.endedBy === "pinned" || d.endedBy === "idle";
  return {
    rows, flags: mean((d) => d.flags), stuck: mean((d) => d.stuck), unaware: mean((d) => d.unaware), circling: mean((d) => d.circling), reversing: mean((d) => d.reversing),
    crashed: mean((d) => (d.crashed ? 1 : 0)), trapped: mean((d) => (trapped(d) ? 1 : 0)), knocks: mean((d) => d.knocks),
    fit: mean(worth),
  };
}
export const pct = (v: number): string => `${(100 * v).toFixed(0)}%`;
export const line = (s: Score): string => `flags ${pct(s.flags).padStart(4)}  trapped ${pct(s.trapped).padStart(4)}  crashed ${pct(s.crashed).padStart(4)}  stuck ${s.stuck.toFixed(1)}s  unnoticed ${s.unaware.toFixed(1)}s  circling ${s.circling.toFixed(1)}s  reversing ${s.reversing.toFixed(1)}s  knocks ${s.knocks.toFixed(1)}  fit ${s.fit.toFixed(3)}`;
/** The four columns of `mixed` trials. */
export const columns = (s: Score): string => ["forest search", "room search", "forest compass", "room compass"].map((label, c) => {
  const r = s.rows.filter((_, i) => i % 4 === c);
  return `${label} ${pct(r.reduce((a, d) => a + d.flags, 0) / r.length)}`;
}).join(", ");
