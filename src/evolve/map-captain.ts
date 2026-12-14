// The map captain: a captain that maps, searches and plans (the modular navigation the README's "Where the flags are lost" calls for).
//
// It builds an occupancy grid from the robot's own nine clearance estimates, keeps track of the floor its flag detector has already
// looked at, and plans a shortest path (through known-free and unknown ground, around known obstacles) to the flag it knows about,
// or else to where the flag most probably is. It tells the driver the bearing of a point about 40 px along that path, through the
// two inputs the driver already has for a flag, so the driver only ever steers toward something directly reachable.
//
// Search is Bayesian (search: "bayes"): every cell holds a belief that the flag stands there; a camera frame that shows no flag
// lowers the belief of every cell it covered (a look is not proof, so never to zero), belief slowly returns as the memory of where
// the robot looked grows uncertain, and the next goal is the place with the most belief within a look per pixel of travel, the
// ratio rule of optimal search theory. "frontier" sends it to the nearest ground not yet looked at (Yamauchi's frontiers).
//
// Pose comes from the sense memory: dead reckoning, or much better a gyro heading and an optical-flow speed (see RobotKit).
// Measured (README "Reaching 90 % in one place"): behind it, the driver-school brain found 69 of 72 flags within 5 minutes in a
// place it lived in, with the upgraded robot; the scripted drivers 72-81 %.
import { SECTOR_ANGLES } from "../vision/world/world";

export type MapCaptainParams = {
  search: "frontier" | "bayes";
  /** The robot's flag detector relative to the 48 x 24 frame (1 or 3.33): how far a look reaches for the search. */
  detector: number;
  /** Apparent size reported for a waypoint (0..1). */
  size: number;
  /** Keep the occupancy map from one trial to the next (a robot that lives in one place and starts from its dock). */
  keepMap: boolean;
  /** Check the places where flags were found in earlier trials first ("sugar"). */
  sugar: boolean;
  /** Largest bearing reported, in units of pi (1 = anywhere; 0.27 = the edge of the camera's view, which is all a brain has seen). */
  edge: number;
  /** Map cell size in px (1 px = 1.1 cm). 8 is the reference; 16 needs a quarter of the memory (it fits the ESP32's own RAM). */
  cell?: number;
  /** Ticks a flag seen once is still believed to be there when out of sight (default 600, 20 s). */
  flagMemory?: number;
  /** How fast the belief in places already looked at comes back, per 3 ticks (default 0.0008: a look is half forgotten in about 2 minutes; 0 = never). */
  forget?: number;
};
export const DEFAULT_MAP_CAPTAIN: MapCaptainParams = { search: "bayes", detector: 1, size: 0.3, keepMap: false, sugar: false, edge: 1 };
export function validateMapCaptain(raw: unknown): MapCaptainParams {
  const p = (raw ?? {}) as Partial<MapCaptainParams>, num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
  return {
    search: p.search === "frontier" ? "frontier" : "bayes", detector: num(p.detector, 1, 6, 1), size: num(p.size, 0.05, 1, 0.3),
    keepMap: p.keepMap === true, sugar: p.sugar === true, edge: num(p.edge, 0.2, 1, 1), ...(p.cell !== undefined ? { cell: p.cell >= 12 ? 16 : 8 } : {}),
    ...(p.flagMemory !== undefined ? { flagMemory: num(p.flagMemory, 30, 20000, 600) } : {}), ...(p.forget !== undefined ? { forget: num(p.forget, 0, 0.05, 0.0008) } : {}),
  };
}

const HALF = 760, RANGE = 220, LOOK = 115;
const STEPS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const STEPS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export class MapCaptain {
  /** Cell size in px and cells per side. */
  readonly size: number; readonly n: number;
  /** Log-odds that a cell is occupied (above 1.2: blocked; above 2.2: sure). */
  private readonly occ: Float32Array;
  private readonly searched: Uint8Array;
  /** Unnormalised belief that the flag stands in each cell (Bayesian search). */
  private readonly bel: Float32Array;
  private readonly dist: Float32Array;
  private readonly field: Float32Array;
  private readonly queue: Int32Array;
  private readonly integral: Float64Array;
  private hasField = false; private planAt = -99; private t = 0;
  goal: number | null = null;
  flag: { x: number; y: number; age: number } | null = null;
  /** Where flags were found in earlier trials, in the dock's frame. */
  readonly spots: { x: number; y: number }[] = [];
  private pending = new Set<number>();
  /** A commander's order, "the flag lies that way": the average of the recent bearings (as a vector, so noise and a jammed compass cancel), and where the order was given. */
  private hintX = 0; private hintY = 0; private hintKey = -1; private hintOrigin = { x: 0, y: 0 }; private lastX = 0; private lastY = 0;
  /** Strength of the prior: cells straight along the bearing count this many times more (times the bearing's confidence). */
  hintWeight = 4;
  /** Times the whole floor had been looked at without a flag and the search began again. */
  passes = 0;
  /** The last waypoint handed to the driver, and the goal it leads to, in px (for drawing). */
  waypoint: { x: number; y: number } | null = null;
  get goalPoint(): { x: number; y: number } | null { if (this.goal === null) return null; const [x, y] = this.xy(this.goal); return { x, y }; }
  constructor(readonly params: MapCaptainParams = DEFAULT_MAP_CAPTAIN) {
    this.size = params.cell ?? 8; this.n = Math.floor((2 * HALF) / this.size) + 1;
    const cells = this.n * this.n;
    this.occ = new Float32Array(cells); this.searched = new Uint8Array(cells); this.bel = new Float32Array(cells).fill(1);
    this.dist = new Float32Array(cells); this.field = new Float32Array(cells); this.queue = new Int32Array(cells); this.integral = new Float64Array((this.n + 1) * (this.n + 1));
  }

  reset(): void {
    if (!this.params.keepMap) this.occ.fill(0);
    this.searched.fill(0); this.bel.fill(1); this.hasField = false; this.planAt = -99; this.t = 0;
    this.goal = null; this.flag = null; this.passes = 0; this.waypoint = null; this.hintX = 0; this.hintY = 0; this.hintKey = -1;
    this.pending = new Set(this.params.sugar ? this.spots.map((p) => this.cell(p.x, p.y)).filter((c) => c >= 0) : []);
  }

  /**
   * "The flag lies that way": a bearing in the map's frame (radians) as the car believes it this tick, or null. A new `key` is a new
   * order, counted from where the car stands. Searching favours cells along the bearing from there; the more the recent bearings
   * disagree, the less it counts (a jammed compass gives bearings that cancel out).
   */
  hint(bearing: number | null, key: number): void {
    if (key !== this.hintKey) { this.hintKey = key; this.hintX = 0; this.hintY = 0; this.hintOrigin = { x: this.lastX, y: this.lastY }; }
    if (bearing === null) return;
    const keep = 0.97;
    this.hintX = keep * this.hintX + (1 - keep) * Math.cos(bearing); this.hintY = keep * this.hintY + (1 - keep) * Math.sin(bearing);
  }
  /** How much more a cell is worth for lying along the hinted bearing from the order's origin (1 = no opinion). */
  private prior(c: number): number {
    const conf = Math.min(1, Math.hypot(this.hintX, this.hintY));
    if (conf < 0.05) return 1;
    const [x, y] = this.xy(c), dx = x - this.hintOrigin.x, dy = y - this.hintOrigin.y, length = Math.hypot(dx, dy);
    if (length < 20) return 1;
    const along = (dx * this.hintX + dy * this.hintY) / (length * Math.max(1e-6, Math.hypot(this.hintX, this.hintY)));
    return 1 + this.hintWeight * conf * Math.max(0, along) ** 2;
  }

  /** The flag has been reached at (x, y). */
  flagReached(x: number, y: number): void {
    this.flag = null; this.goal = null;
    if (this.params.sugar && !this.spots.some((p) => Math.hypot(p.x - x, p.y - y) < 30)) this.spots.push({ x, y });
  }

  /** The robot had to back out here: the ground just ahead is blocked. */
  deadEnd(x: number, y: number, heading: number): void {
    const c = this.cell(x + Math.cos(heading) * 14, y + Math.sin(heading) * 14);
    if (c >= 0) this.occ[c] = 3;
    this.planAt = -99;
  }

  cell(x: number, y: number): number { const N = this.n, cx = Math.round((x + HALF) / this.size), cy = Math.round((y + HALF) / this.size); return cx < 0 || cy < 0 || cx >= N || cy >= N ? -1 : cy * N + cx; }
  private xy(c: number): [number, number] { return [-HALF + (c % this.n) * this.size, -HALF + Math.floor(c / this.n) * this.size]; }
  blocked(c: number): boolean { return this.occ[c] > 1.2; }
  private sure(c: number): boolean { return this.occ[c] > 2.2; }
  /** Belief in a cell (for tests and the inspector). */
  belief(c: number): number { return this.bel[c]; }

  /** Breadth-first walking distances from `from` into `out`; `relaxed` lets it through cells that are blocked but not sure. Returns the cells reached, in order. */
  private walk(from: number, out: Float32Array, relaxed: boolean, stop?: (c: number, d: number) => boolean): { count: number; hit: number } {
    out.fill(-1); const q = this.queue, N = this.n; let head = 0, tail = 0;
    const ok = (c: number): boolean => {
      if (this.blocked(c)) return relaxed && !this.sure(c);
      if (relaxed) return true;
      const cx = c % N, cy = Math.floor(c / N);
      for (const [dx, dy] of STEPS4) { const nx = cx + dx, ny = cy + dy; if (nx >= 0 && ny >= 0 && nx < N && ny < N && this.sure(ny * N + nx)) return false; }
      return true;
    };
    out[from] = 0; q[tail++] = from;
    while (head < tail) {
      const c = q[head++];
      if (stop && stop(c, out[c])) return { count: tail, hit: c };
      const cx = c % N, cy = Math.floor(c / N);
      for (const [dx, dy] of STEPS4) {
        const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        const k = ny * N + nx; if (out[k] >= 0 || !ok(k)) continue;
        out[k] = out[c] + 1; q[tail++] = k;
      }
    }
    return { count: tail, hit: -1 };
  }

  /**
   * One tick. (x, y, heading) is the robot's pose in the dock's frame; `estimates` the nine clearance sectors and the surface;
   * `mission` what the camera shows of the flag this tick (bearing in units of pi, size; 0, 0 for nothing). Writes the bearing and
   * size the driver should see into `out` and returns true when the captain is speaking.
   */
  advise(x: number, y: number, heading: number, estimates: ArrayLike<number>, mission: ArrayLike<number>, stuck: boolean, out: number[]): boolean {
    const p = this.params, h = heading, N = this.n, step = Math.min(8, this.size);
    this.t += 1; this.lastX = x; this.lastY = y;
    // What the camera shows: free space along each sector up to the estimate, an obstacle at its end; and what has been looked at.
    if (this.t % 3 === 0) {
      const reach0 = LOOK * p.detector;
      for (let k = 0; k < 9; k += 1) {
        const a = h + SECTOR_ANGLES[k], d = (1 - clamp(estimates[k], 0, 1)) * RANGE;
        for (let r = 12; r < d - 6; r += step) { const c = this.cell(x + Math.cos(a) * r, y + Math.sin(a) * r); if (c >= 0) this.occ[c] = Math.max(-2, this.occ[c] - 0.35); }
        // An obstacle at the end of the sector; never inside the robot's own body (an estimate that close is the bumper's business).
        if (d < RANGE - 10 && d > 16) { const c = this.cell(x + Math.cos(a) * d, y + Math.sin(a) * d); if (c >= 0) this.occ[c] = Math.min(3, this.occ[c] + 0.7); }
        const reach = Math.min(d, reach0);
        for (const off of [-0.09, 0, 0.09]) for (let r = 12; r < reach; r += step) {
          const c = this.cell(x + Math.cos(a + off) * r, y + Math.sin(a + off) * r); if (c < 0) continue;
          this.searched[c] = 1;
          if (p.search === "bayes") this.bel[c] *= 1 - (r < 0.7 * reach0 ? 0.25 : 0.1);
        }
      }
      if (p.search === "bayes") for (let c = 0; c < N * N; c += 1) this.bel[c] += (1 - this.bel[c]) * (p.forget ?? 0.0008);
    }
    if (stuck) { const c = this.cell(x + Math.cos(h) * 14, y + Math.sin(h) * 14); if (c >= 0) this.occ[c] = 3; }
    // Water just ahead is as good as a wall.
    if (estimates[9] < -0.85) for (const d of [24, 32, 40]) { const c = this.cell(x + Math.cos(h) * d, y + Math.sin(h) * d); if (c >= 0) this.occ[c] = 3; }
    // A flag in the picture: remember where (bearing and size give the direction and roughly the distance).
    if (mission[1] > 0) {
      const distance = 21 / Math.max(0.05, mission[1]), a = h + mission[0] * Math.PI;
      this.flag = { x: x + Math.cos(a) * distance, y: y + Math.sin(a) * distance, age: 0 };
      if (mission[1] > 0.35) { this.goal = null; return false; } // close: the driver sees it, let it drive straight in
    } else if (this.flag) { this.flag.age += 1; if (this.flag.age > (p.flagMemory ?? 600) || Math.hypot(this.flag.x - x, this.flag.y - y) < 20) this.flag = null; }
    const here = this.cell(x, y);
    if (here < 0) return false;
    if (!this.hasField || this.t - this.planAt > 9 || (this.goal !== null && this.searched[this.goal] && !this.flag && p.search === "frontier")) this.plan(here);
    if (this.goal === null || !this.hasField) return false;
    // A point about 40 px down the path (from the nearest cell on the path if this one is off it).
    let c = here;
    if (this.field[c] < 0) {
      let bd = Infinity; const cx0 = c % N, cy0 = Math.floor(c / N);
      for (let dy = -3; dy <= 3; dy += 1) for (let dx = -3; dx <= 3; dx += 1) { const nx = cx0 + dx, ny = cy0 + dy; if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue; const k = ny * N + nx; if (this.field[k] >= 0 && dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; c = k; } }
      if (this.field[c] < 0) return false;
    }
    for (let s = 0; s < 5; s += 1) {
      const cx = c % N, cy = Math.floor(c / N); let best = c;
      for (const [dx, dy] of STEPS8) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue; const k = ny * N + nx; if (this.field[k] >= 0 && this.field[k] < this.field[best]) best = k; }
      if (best === c) break; c = best;
    }
    const [px, py] = this.xy(c);
    this.waypoint = { x: px, y: py };
    out[0] = clamp(wrap(Math.atan2(py - y, px - x) - h) / Math.PI, -p.edge, p.edge);
    out[1] = mission[1] > 0 ? mission[1] : p.size;
    return true;
  }

  private plan(here: number): void {
    const p = this.params;
    this.planAt = this.t;
    const flagCell = this.flag ? this.cell(this.flag.x, this.flag.y) : -1;
    for (const c of [...this.pending]) if (this.searched[c]) this.pending.delete(c);
    let target = -1, relaxed = false;
    const near = Math.round(32 / this.size); // 4 cells of 8 px, as the measured version
    const want = (c: number, d: number): boolean => (flagCell >= 0 ? c === flagCell : this.pending.size ? this.pending.has(c) : p.search === "frontier" && !this.searched[c] && d > near);
    if (flagCell >= 0 || this.pending.size || p.search === "frontier") {
      for (let pass = 0; pass < 2 && target < 0; pass += 1) { relaxed = pass === 1; target = this.walk(here, this.dist, relaxed, want).hit; }
    }
    if (target < 0 && this.pending.size && flagCell < 0) this.pending.clear();
    if (target < 0 && flagCell < 0 && p.search === "bayes") target = this.mostLikely(here);
    // Nowhere to go at all: the robot is standing in cells the map calls blocked, which it cannot be. Clear around it and plan again next tick.
    if (target < 0 && flagCell < 0) { const cx = here % this.n, cy = Math.floor(here / this.n), r = Math.ceil(24 / this.size); for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) { const nx = cx + dx, ny = cy + dy; if (nx >= 0 && ny >= 0 && nx < this.n && ny < this.n) this.occ[ny * this.n + nx] = Math.min(this.occ[ny * this.n + nx], 0); } this.planAt = -99; }
    // Frontier search with everything looked at and no flag: a look is not proof, so search it all again.
    if (target < 0 && flagCell < 0 && p.search === "frontier") { this.searched.fill(0); this.passes += 1; this.planAt = -99; }
    this.goal = target >= 0 ? target : null;
    this.hasField = false;
    if (this.goal === null) return;
    this.walk(this.goal, this.field, false);
    if (this.field[here] < 0) this.walk(this.goal, this.field, true);
    this.hasField = true;
  }

  /** The reachable cell with the most belief within a look (8 cells) per pixel of travel; the old goal unless clearly beaten. */
  private mostLikely(here: number): number {
    const { count } = this.walk(here, this.dist, false), I = this.integral, N = this.n, W = N + 1, R = Math.round(64 / this.size), near = Math.ceil(40 / this.size);
    for (let yy = 0; yy < N; yy += 1) { let row = 0; for (let xx = 0; xx < N; xx += 1) { const c = yy * N + xx; row += this.blocked(c) ? 0 : this.bel[c]; I[(yy + 1) * W + xx + 1] = I[yy * W + xx + 1] + row; } }
    const box = (c: number): number => { const cx = c % N, cy = Math.floor(c / N), x0 = Math.max(0, cx - R), y0 = Math.max(0, cy - R), x1 = Math.min(N, cx + R + 1), y1 = Math.min(N, cy + R + 1); return I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0]; };
    const score = (c: number): number => (box(c) * this.prior(c)) / (this.dist[c] * this.size + 80);
    let best = -1, bestScore = 0;
    for (let i = 0; i < count; i += 1) { const c = this.queue[i]; if (this.dist[c] < near) continue; const s = score(c); if (s > bestScore) { bestScore = s; best = c; } }
    if (this.goal !== null && this.dist[this.goal] >= near && score(this.goal) * 1.3 >= bestScore) return this.goal;
    if (best < 0) this.passes += 1;
    return best;
  }
}
