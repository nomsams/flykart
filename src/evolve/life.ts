// A life in one place: several trials in the same habitat, each starting from the same dock, one flag each, with the robot's
// short-term memory (and its map captain's map, if it keeps it) carried from trial to trial. See the README, "Living in one place".
import type { SpikingNetwork } from "../core";
import { mulberry32 } from "../vision/rng";
import { KART_RADIUS, surfaceAt } from "../vision/world/world";
import { runEpisode, type EpisodeOptions, type EpisodeResult } from "./drive";
import type { Reality } from "./reality";
import type { Scenario } from "./scenario";
import type { SenseMemory } from "./sense-memory";
import { SolidIndex } from "./solid-index";

export type LifeSpec = {
  /** Trials in the life. */
  trials: number;
  /** Clock per trial, in ticks (30 a second). */
  maxTicks: number;
  /** "favourite": each flag stands at one of three spots of the habitat (as food turns up at the same places); "anywhere": anywhere reachable. */
  placement: "favourite" | "anywhere";
};

const spotCache = new WeakMap<Scenario, { x: number; y: number }[]>();
/** Floor reachable from the dock with room for a flag (28 px clear, not water, more than 100 px away), in 8 px steps. */
export function flagSpots(sc: Scenario): { x: number; y: number }[] {
  const cached = spotCache.get(sc);
  if (cached) return cached;
  const index = new SolidIndex(sc.world, mulberry32(1)), half = sc.world.half ?? 316, step = 8, n = Math.floor((2 * half) / step) + 1;
  const free = (c: number): boolean => index.free(-half + (c % n) * step, -half + Math.floor(c / n) * step, KART_RADIUS + 1.5);
  const seen = new Uint8Array(n * n), q = new Int32Array(n * n); let head = 0, tail = 0;
  const s = Math.round((sc.start.y + half) / step) * n + Math.round((sc.start.x + half) / step);
  seen[s] = 1; q[tail++] = s;
  const out: { x: number; y: number }[] = [];
  while (head < tail) {
    const c = q[head++], cx = c % n, cy = Math.floor(c / n), x = -half + cx * step, y = -half + cy * step;
    if (Math.hypot(x - sc.start.x, y - sc.start.y) > 100 && index.free(x, y, 28) && surfaceAt(sc.world, x, y) !== "water") out.push({ x, y });
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue; const k = ny * n + nx; if (seen[k] || !free(k)) continue; seen[k] = 1; q[tail++] = k; }
  }
  spotCache.set(sc, out);
  return out;
}

/** The flag of each trial of a life, drawn from `seed`. */
export function lifeFlags(sc: Scenario, life: LifeSpec, seed: number): { x: number; y: number }[] {
  const spots = flagSpots(sc), rand = mulberry32(seed * 7 + 991);
  if (!spots.length) return Array.from({ length: life.trials }, () => sc.goals[0]);
  const favourites = [0, 1, 2].map(() => spots[Math.floor(rand() * spots.length)]);
  return Array.from({ length: life.trials }, () => (life.placement === "favourite" ? favourites[Math.floor(rand() * 3)] : spots[Math.floor(rand() * spots.length)]));
}

/**
 * Live a life: `life.trials` trials in the habitat of `base`, from its start, one flag each, the same `memory` throughout (so a
 * map captain that keeps its map remembers the place). `realityOf(t)` draws the robot's flaws for trial t.
 */
export function runLife(driver: SpikingNetwork, base: Scenario, life: LifeSpec, seed: number, memory: SenseMemory, realityOf: (trial: number) => Reality, options: Partial<EpisodeOptions> = {}): EpisodeResult[] {
  const flags = lifeFlags(base, life, seed);
  return flags.map((flag, t) => {
    const sc: Scenario = { ...base, goals: [flag], spec: { ...base.spec, maxTicks: life.maxTicks, goals: 1 } };
    return runEpisode(driver, sc, realityOf(t), { stallCutoffSeconds: 0, ...options, seed: seed + t * 101, memory });
  });
}
