// Driver school courses: a shortest path through a habitat, cut into waypoints 48 px apart. The driver is handed the bearing of the
// next waypoint every tick (guided mode in drive.ts), exactly as the map captain hands its waypoints over, so what it learns here is
// the job it has behind the captain. The signal is dense: every waypoint counts, and the time.
import { mulberry32 } from "../vision/rng";
import { KART_RADIUS, surfaceAt } from "../vision/world/world";
import type { Scenario } from "./scenario";
import { SolidIndex } from "./solid-index";

/** Ticks allowed per waypoint (3 s). */
export const TICKS_PER_WAYPOINT = 90;

/** The course of a habitat for `seed`: its scenario with the waypoints as goals and a clock of 3 s per waypoint; null if there is no room. */
export function waypointCourse(base: Scenario, seed: number): Scenario | null {
  const index = new SolidIndex(base.world, mulberry32(1)), half = base.world.half ?? 316, step = 8, n = Math.floor((2 * half) / step) + 1;
  const free = (c: number): boolean => { const x = -half + (c % n) * step, y = -half + Math.floor(c / n) * step; return index.free(x, y, KART_RADIUS + 3) && surfaceAt(base.world, x, y) !== "water"; };
  const parent = new Int32Array(n * n).fill(-2), dist = new Float32Array(n * n), q = new Int32Array(n * n); let head = 0, tail = 0;
  const s = Math.round((base.start.y + half) / step) * n + Math.round((base.start.x + half) / step);
  if (s < 0 || s >= n * n) return null;
  parent[s] = -1; q[tail++] = s;
  while (head < tail) {
    const c = q[head++], cx = c % n, cy = Math.floor(c / n);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue; const k = ny * n + nx; if (parent[k] !== -2 || !free(k)) continue; parent[k] = c; dist[k] = dist[c] + step; q[tail++] = k; }
  }
  const far: number[] = [];
  for (let i = 0; i < tail; i += 1) if (dist[q[i]] > 220 && dist[q[i]] < 650) far.push(q[i]);
  if (!far.length) return null;
  let c = far[Math.floor(mulberry32(seed * 31 + 7)() * far.length)];
  const path: number[] = [];
  while (c >= 0) { path.push(c); c = parent[c]; }
  path.reverse();
  const goals = path.filter((_, i) => i > 0 && i % 6 === 0).map((p) => ({ x: -half + (p % n) * step, y: -half + Math.floor(p / n) * step }));
  if (!goals.length) return null;
  return { ...base, goals, spec: { ...base.spec, goals: goals.length, maxTicks: goals.length * TICKS_PER_WAYPOINT } };
}
