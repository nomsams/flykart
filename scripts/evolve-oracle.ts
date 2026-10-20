// npm run evolve:oracle -- <trials per stage> <stages, e.g. 2,3,4,5,6> [entry indices] [base|xray|lift40|range3|detect3]
// The oracle ladder: where is the share of flags lost? Each rung removes one difficulty with privileged knowledge.
//   plan     knows the floor and every flag: shortest path to the nearest flag. Ceiling set by time and the drivetrain.
//   cover    knows the floor and its true pose, NOT the flags: greedy coverage of ground not yet seen by the camera, then a
//            shortest path to a flag once the camera has shown it. Ceiling for any search with this camera.
//   approach scripted explorer's search, but a shortest path to a flag once the camera has shown it. Approach vs search.
// Plus a breakdown, per flag, of whether it was never seen, seen and not reached, or reached, for the real drivers.
import { readFileSync } from "node:fs";
import { SpikingNetwork, type Action, type BrainSnapshot } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import { KART_RADIUS, surfaceAt, type WorldDef } from "../src/vision/world/world";
import { BASELINES } from "../src/evolve/baselines";
import { caseFor } from "../src/evolve/cases";
import { runEpisode, type EpisodeOptions } from "../src/evolve/drive";
import { readFounder } from "../src/evolve/founders";
import { sampleReality } from "../src/evolve/reality";
import { buildScenario } from "../src/evolve/scenario";
import { DEFAULT_SENSE_MEMORY } from "../src/evolve/sense-memory";
import { DEFAULT_CAPTAIN } from "../src/evolve/captain";
import type { SolidIndex } from "../src/evolve/solid-index";

type Truth = Parameters<NonNullable<EpisodeOptions["observe"]>>[0];
const STEP = 8, R = 115, HALF_FOV = (52 * Math.PI) / 180;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

class Grid {
  n: number; half: number; free: Uint8Array; seen: Uint8Array;
  constructor(index: SolidIndex, half: number, world?: WorldDef) {
    this.half = half; this.n = Math.floor((half * 2) / STEP) + 1;
    this.free = new Uint8Array(this.n * this.n); this.seen = new Uint8Array(this.n * this.n);
    for (let cy = 0; cy < this.n; cy += 1) for (let cx = 0; cx < this.n; cx += 1) { const x = -half + cx * STEP, y = -half + cy * STEP; let ok = index.free(x, y, KART_RADIUS + 3); if (ok && world) for (const [ox, oy] of [[0, 0], [12, 0], [-12, 0], [0, 12], [0, -12]]) if (surfaceAt(world, x + ox, y + oy) === "water") ok = false; this.free[cy * this.n + cx] = ok ? 1 : 0; }
  }
  cell(x: number, y: number): number { const cx = clamp(Math.round((x + this.half) / STEP), 0, this.n - 1), cy = clamp(Math.round((y + this.half) / STEP), 0, this.n - 1); return cy * this.n + cx; }
  xy(c: number): [number, number] { return [-this.half + (c % this.n) * STEP, -this.half + Math.floor(c / this.n) * STEP]; }
  nearestFree(c: number): number {
    if (this.free[c]) return c;
    let best = c, bd = Infinity; const cx = c % this.n, cy = Math.floor(c / this.n);
    for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= this.n || y >= this.n) continue; const k = y * this.n + x; if (this.free[k] && dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; best = k; } }
    return best;
  }
  /** Walking distance field from a set of sources. */
  field(sources: number[]): Float32Array {
    const n = this.n, dist = new Float32Array(n * n).fill(-1), q = new Int32Array(n * n); let h = 0, t = 0;
    for (const s of sources) { const f = this.nearestFree(s); if (dist[f] < 0) { dist[f] = 0; q[t++] = f; } }
    while (h < t) {
      const c = q[h++], cx = c % n, cy = Math.floor(c / n);
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        if (!dx && !dy) continue; const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
        const k = ny * n + nx; if (!this.free[k] || dist[k] >= 0) continue;
        if (dx && dy && (!this.free[cy * n + nx] || !this.free[ny * n + cx])) continue;
        dist[k] = dist[c] + (dx && dy ? 1.414 : 1); q[t++] = k;
      }
    }
    return dist;
  }
  /** A point about `look` cells down the field from (x, y). */
  downhill(dist: Float32Array, x: number, y: number, look = 4): [number, number] | null {
    let c = this.nearestFree(this.cell(x, y)); if (dist[c] < 0) return null;
    for (let s = 0; s < look; s += 1) {
      const cx = c % this.n, cy = Math.floor(c / this.n); let best = c;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= this.n || ny >= this.n) continue; const k = ny * this.n + nx; if (dist[k] >= 0 && dist[k] < dist[best]) best = k; }
      if (best === c) break; c = best;
    }
    return this.xy(c);
  }
  /** Mark what the camera covers from this pose (cone, range R, stopped by solids). */
  look(index: SolidIndex, x: number, y: number, heading: number): void {
    for (let a = -HALF_FOV; a <= HALF_FOV; a += 0.06) {
      const dx = Math.cos(heading + a), dy = Math.sin(heading + a);
      for (let d = 10; d <= R; d += STEP) { const px = x + dx * d, py = y + dy * d; if (!index.free(px, py, 1)) break; this.seen[this.cell(px, py)] = 1; }
    }
  }
}

/** Steer toward a point at a modest speed, reversing out when truly stuck. */
function pursue(t: Truth, px: number, py: number, state: { stuck: number; back: number }): Action {
  if (state.back > 0) { state.back -= 1; return { steer: state.back % 40 < 20 ? 1 : -1, throttle: 0, brake: 0, reverse: 0.8 }; }
  state.stuck = Math.abs(t.speed) < 3 ? state.stuck + 1 : 0;
  if (state.stuck > 25) { state.stuck = 0; state.back = 18; }
  const err = wrap(Math.atan2(py - t.y, px - t.x) - t.heading);
  const target = Math.abs(err) > 1.2 ? 22 : 55;
  return { steer: clamp(err * 2.5, -1, 1), throttle: t.speed < target ? clamp(0.45 + (target - t.speed) / 40, 0.25, 1) : 0, brake: t.speed > target + 12 ? 0.4 : 0, reverse: 0 };
}

type Driver = { inputCount: number; reset(): void; step(s: number[]): Action; observe(t: Truth): void };

function oracle(kind: "plan" | "cover" | "approach"): Driver {
  let grid: Grid | null = null, truth: Truth | null = null, target: [number, number] | null = null, field: Float32Array | null = null;
  let known: { x: number; y: number }[] = [], lastPlan = -99; const st = { stuck: 0, back: 0 };
  const explorer = BASELINES.explorer();
  return {
    inputCount: 19,
    reset() { grid = null; known = []; target = null; field = null; lastPlan = -99; st.stuck = 0; st.back = 0; explorer.reset(); },
    observe(t) {
      truth = t;
      if (!grid) grid = new Grid(t.index, t.world.half ?? 316, t.world);
      if (kind !== "plan" && t.tick % 3 === 0) grid.look(t.index, t.x, t.y, t.heading);
      if (t.seen && !known.some((k) => k === t.seen)) known.push(t.seen);
      known = known.filter((k) => t.goals.includes(k as { x: number; y: number }));
    },
    step(s) {
      const t = truth!, g = grid!;
      const flags = kind === "plan" ? [...t.goals] : known;
      if (flags.length) {
        if (t.tick - lastPlan > 10 || !field) { field = g.field(flags.map((f) => g.cell(f.x, f.y))); lastPlan = t.tick; }
        const p = g.downhill(field, t.x, t.y);
        if (p) { explorer.step(s); return pursue(t, p[0], p[1], st); }
      }
      if (kind === "approach") return explorer.step(s);
      // Coverage: the nearest reachable cell the camera has not covered.
      if (!target || t.tick - lastPlan > 45 || g.seen[g.cell(target[0], target[1])] || Math.hypot(target[0] - t.x, target[1] - t.y) < 20) {
        const from = g.field([g.cell(t.x, t.y)]);
        let best = -1, bd = Infinity;
        for (let c = 0; c < from.length; c += 1) if (from[c] >= 0 && !g.seen[c] && from[c] > 3 && from[c] < bd) { bd = from[c]; best = c; }
        target = best >= 0 ? g.xy(best) : null; lastPlan = t.tick;
        field = target ? g.field([g.cell(target[0], target[1])]) : null;
      }
      if (!target || !field) return { steer: 0.8, throttle: 0.4, brake: 0, reverse: 0 };
      const p = g.downhill(field, t.x, t.y);
      return p ? pursue(t, p[0], p[1], st) : { steer: 0.8, throttle: 0.4, brake: 0, reverse: 0 };
    },
  };
}

const N = Number(process.argv[2] ?? 16), stages = (process.argv[3] ?? "1,2,3,4,5").split(",").map((v) => Number(v) - 1);
const visual = readFounder(readFileSync("assets/flykart-visual.json", "utf8"), "v").brain as BrainSnapshot;
const winner = readFounder(readFileSync("brains/night1-stage4-L17.json", "utf8"), "w").brain as BrainSnapshot;
type Entry = [string, () => { driver: unknown; observe?: (t: Truth) => void }, unknown];
const front = { persistTicks: 0, inhibition: 0, reflex: false, deadZoneComp: true };
const entries: Entry[] = [
  ["oracle: knows the flags", () => { const d = oracle("plan"); return { driver: d, observe: d.observe }; }, front],
  ["oracle: covers, sees", () => { const d = oracle("cover"); return { driver: d, observe: d.observe }; }, front],
  ["explorer + perfect approach", () => { const d = oracle("approach"); return { driver: d, observe: d.observe }; }, front],
  ["scripted explorer", () => ({ driver: BASELINES.explorer() }), true],
  ["visual brain", () => ({ driver: SpikingNetwork.fromJSON(visual) }), true],
  ["visual brain + captain", () => ({ driver: SpikingNetwork.fromJSON(visual) }), { ...DEFAULT_SENSE_MEMORY, captain: DEFAULT_CAPTAIN }],
  ["run-1 stage-4 winner", () => ({ driver: SpikingNetwork.fromJSON(winner) }), true],
  ["visual + captain, detour 45", () => ({ driver: SpikingNetwork.fromJSON(visual) }), { ...DEFAULT_SENSE_MEMORY, captain: { ...DEFAULT_CAPTAIN, flagMemory: 450, detour: 45 } }],
  ["visual + captain, detour 90", () => ({ driver: SpikingNetwork.fromJSON(visual) }), { ...DEFAULT_SENSE_MEMORY, captain: { ...DEFAULT_CAPTAIN, flagMemory: 450, detour: 90 } }],
  ["winner + captain, detour 45", () => ({ driver: SpikingNetwork.fromJSON(winner) }), { ...DEFAULT_SENSE_MEMORY, captain: { ...DEFAULT_CAPTAIN, flagMemory: 450, detour: 45 } }],
];
const pick = process.argv[4]?.split(",").map(Number);
for (const [ei, [name, make, memory]] of entries.entries()) {
  if (pick && !pick.includes(ei)) continue;
  const cells: string[] = []; const ends: Record<string, number> = {}; let tot = { reached: 0, seenNot: 0, never: 0, flags: 0 }; let sightToReach = 0, sightN = 0, firstSight = 0, fsN = 0;
  for (const st of stages) {
    let reach = 0;
    for (let k = 0; k < N; k += 1) {
      const spec = caseFor(st, 9100 + k), sc0 = buildScenario(spec.scenario), sc = process.env.MAXTICKS ? { ...sc0, spec: { ...sc0.spec, maxTicks: Number(process.env.MAXTICKS) } } : sc0, reality = sampleReality(mulberry32(spec.seed + 4), spec.severity, spec.speedFeedback);
      const variant = process.argv[5] ?? "base";
      if (variant === "xray") reality.flagSeeThrough = true;
      if (variant.startsWith("lift")) reality.flagLift = Number(variant.slice(4));
      if (variant === "range3") reality.flagGain *= 10.9;
      if (variant === "detect3") reality.flagDetectScale = 3.33;
      const { driver, observe } = make();
      const firstSeen = new Map<object, number>(); let left: readonly object[] | null = null; const reachedAt = new Map<object, number>();
      const r = runEpisode(driver as SpikingNetwork, sc, reality, { seed: spec.seed, memory: memory as boolean, stallCutoffSeconds: 0, observe: (t) => {
        if (t.seen && !firstSeen.has(t.seen)) firstSeen.set(t.seen, t.tick);
        if (left) for (const g of left) if (!t.goals.includes(g as { x: number; y: number })) reachedAt.set(g, t.tick);
        left = [...t.goals]; observe?.(t);
      } });
      reach += r.goals / Math.max(1, r.goalTarget);
      // Goal objects: the scenario's goals are cloned into the sim, so count by the sim's own objects seen in observe.
      const remaining = left ?? [];
      const all = new Set<object>([...firstSeen.keys(), ...reachedAt.keys(), ...remaining]);
      const target = r.goalTarget;
      let reached = 0, seenNot = 0;
      for (const g of all) { if (reachedAt.has(g) && firstSeen.has(g)) { sightToReach += reachedAt.get(g)! - firstSeen.get(g)!; sightN += 1; } else if (remaining.includes(g) && firstSeen.has(g)) seenNot += 1; }
      seenNot = Math.min(seenNot, target - r.goals); ends[r.endedBy ?? "?"] = (ends[r.endedBy ?? "?"] ?? 0) + 1;
      for (const v of firstSeen.values()) { firstSight += v; fsN += 1; }
      reached = Math.min(reached, r.goals);
      tot.reached += r.goals; tot.seenNot += seenNot; tot.flags += target; tot.never += Math.max(0, target - r.goals - seenNot);
    }
    cells.push(`${(100 * reach / N).toFixed(0).padStart(3)}%`);
  }
  console.log(`${(process.argv[5] ?? "base").padEnd(7)} ${name.padEnd(28)} ${cells.join(" ")} | of ${tot.flags} flags: reached ${tot.reached}, seen not reached ${tot.seenNot}, never seen ${tot.never} | sight->reach ${(sightToReach / Math.max(1, sightN) / 30).toFixed(1)} s | ended ${JSON.stringify(ends)}`);
}
process.exit(0);
