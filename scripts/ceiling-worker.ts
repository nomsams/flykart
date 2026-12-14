// A camera on the car looking straight up, and three ways of working out where the car is from a nearly bare ceiling.
// One drive per message, for scripts/car-ceiling.ts.
//
// The ceiling is modelled on the owner's: painted concrete slabs with thin seams far apart, all running one way, a lamp or
// two, doorway tops at the walls, and light that differs between day and evening. The camera looks up at it from a fixed
// distance below, so each picture is a turned and shifted patch of ceiling.
//   "stripes": the seams give the car's facing and how far it is sideways from a seam; lamps, doorways and stickers, when in
//              view, give the rest. Where they are is measured once.
//   "fly":     the maze fly's memory turned upside down: Kenyon cells code the view (turned north-up), and a cloud of
//              guesses about the position collects where the code is most familiar.
//   "match":   slide and turn the picture over a remembered ceiling until it fits best.
// Simplifications: one flat ceiling over the whole flat (inner walls do not block it), a drawn camera, no motion blur.
import { parentPort } from "node:worker_threads";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { runCaseWith, type CaseSpec } from "../src/evolve/cases";
import { buildScenario } from "../src/evolve/scenario";
import { PLANNER_FACE } from "../src/evolve/sense-memory";
import { gaussian, mulberry32 } from "../src/vision/rng";

export type Light = "day" | "evening";
export type Variant = {
  /** "none": the car's own dead reckoning. "truth": told where it is. */
  how: "none" | "truth" | "stripes" | "fly" | "match";
  /** For "fly" and "match": a ceiling map measured exactly, or stitched from one earlier drive. */
  map: "measured" | "one earlier drive";
  /** The light during the drive; the map is always made by day. */
  light: Light;
  /** For "stripes": use lamps, doorways and stickers as fixes. */
  landmarks: boolean;
  /** Seam spacing, px. */
  spacing: number;
  stickers: number;
  /** Put down somewhere without being told where: search mode, the estimate is not used for driving. */
  lost?: boolean;
};
export type Drive = {
  flags: number;
  /** Position error in cm, once a second: in all, across the seams, along them; and the heading error in degrees. */
  errors: number[]; across: number[]; along: number[]; heading: number[];
};

const CM = 1.1, UP = 230 / CM, FRAME_EVERY = 6, HFOV = 65;
type Pose = { x: number; y: number; h: number };
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------- the ceiling
type Landmark = { x: number; y: number; hx: number; hy: number; round: boolean; kind: "lamp" | "door" | "sticker" };
type Ceiling = { half: number; spacing: number; phase: number; marks: Landmark[]; light: Light; lx: number; ly: number; seed: number };

function makeCeiling(half: number, seed: number, v: Variant, light: Light): Ceiling {
  const random = mulberry32(seed * 31 + 5), turn = random() * 2 * Math.PI;
  const marks: Landmark[] = [], phase = random() * v.spacing;
  const spot = (): number => (random() * 2 - 1) * (half - 60);
  // Two lamps and two doorways for a flat about 7 m across.
  for (let i = 0; i < 2; i += 1) marks.push({ x: spot(), y: spot(), hx: 18, hy: 18, round: true, kind: "lamp" });
  for (let i = 0; i < 2; i += 1) {
    const side = Math.floor(random() * 4), along = spot(), out = half + 9, flat = side < 2;
    marks.push({ x: flat ? along : side === 2 ? out : -out, y: flat ? (side === 0 ? out : -out) : along, hx: flat ? 41 : 7, hy: flat ? 7 : 41, round: false, kind: "door" });
  }
  const where = mulberry32(seed * 57 + 9);
  for (let i = 0; i < v.stickers; i += 1) marks.push({ x: (where() * 2 - 1) * (half - 40), y: (where() * 2 - 1) * (half - 40), hx: 7, hy: 7, round: false, kind: "sticker" });
  return { half, spacing: v.spacing, phase, marks, light, lx: Math.cos(turn), ly: Math.sin(turn), seed };
}
/** The brightness a pixel of width `size` sees at a point of the ceiling. */
function brightness(c: Ceiling, x: number, y: number, size: number): number {
  const wall = Math.abs(x) > c.half || Math.abs(y) > c.half, day = c.light === "day";
  // Daylight falls off from a window; in the evening the lamps light the ceiling around themselves.
  let v = (wall ? 0.57 : 0.72) + (day ? (0.12 * (x * c.lx + y * c.ly)) / c.half : -0.08);
  // Uneven paint, too faint to be much use.
  v += 0.008 * Math.sin(x * 0.071 + c.seed) * Math.sin(y * 0.047 + 2 * c.seed);
  if (!wall) {
    // The seams run along x. A seam about 2 cm wide covers only part of a pixel.
    const width = 1.9, d = ((((y - c.phase) % c.spacing) + c.spacing) % c.spacing), gap = Math.min(d, c.spacing - d);
    const covered = Math.max(0, Math.min(size / 2, gap + width / 2) - Math.max(-size / 2, gap - width / 2)) / size;
    v -= 0.16 * Math.min(1, covered);
  }
  for (const m of c.marks) {
    const dx = x - m.x, dy = y - m.y;
    if (!day && m.kind === "lamp") v += 0.16 * Math.max(0, 1 - Math.hypot(dx, dy) / 90);
    if (m.round ? dx * dx + dy * dy < m.hx * m.hx : Math.abs(dx) < m.hx && Math.abs(dy) < m.hy) {
      v = m.kind === "lamp" ? (day ? 0.6 : 1) : m.kind === "door" ? 0.34 : 0.22;
    }
  }
  return v;
}

// ---------------------------------------------------------------- the camera
type Lens = { w: number; h: number; f: Float32Array; r: Float32Array; pitch: number; noise: number };
/** Where on the ceiling each pixel looks, relative to the car: forward and right, px. */
function lens(w: number, h: number, noise: number): Lens {
  const f = new Float32Array(w * h), r = new Float32Array(w * h), t = Math.tan((HFOV * Math.PI) / 360);
  for (let v = 0; v < h; v += 1) for (let u = 0; u < w; u += 1) { f[v * w + u] = -((t * (v + 0.5 - h / 2)) / (w / 2)) * UP; r[v * w + u] = ((t * (u + 0.5 - w / 2)) / (w / 2)) * UP; }
  return { w, h, f, r, pitch: (t * UP) / (w / 2), noise };
}
const SMALL = lens(32, 24, 0.006), SHARP = lens(80, 60, 0.012);
function photograph(c: Ceiling, pose: Pose, l: Lens, mount: [number, number], random: () => number): Float32Array {
  const out = new Float32Array(l.w * l.h), cos = Math.cos(pose.h), sin = Math.sin(pose.h);
  // One degree of shake, on top of the camera never sitting quite level.
  const df = mount[0] + UP * 0.017 * gaussian(random), dr = mount[1] + UP * 0.017 * gaussian(random), gain = 0.85 + 0.3 * random();
  for (let p = 0; p < out.length; p += 1) {
    const f = l.f[p] + df, r = l.r[p] + dr;
    out[p] = gain * brightness(c, pose.x + f * cos - r * sin, pose.y + f * sin + r * cos, l.pitch) + l.noise * gaussian(random);
  }
  return out;
}
/** Each pixel less the average around it: what is left of a picture once the light's slow changes are taken away. */
function sharpen(v: Float32Array, w: number, h: number, radius: number): Float32Array {
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) sum[(y + 1) * (w + 1) + x + 1] = v[y * w + x] + sum[y * (w + 1) + x + 1] + sum[(y + 1) * (w + 1) + x] - sum[y * (w + 1) + x];
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = Math.max(0, x - radius), x1 = Math.min(w, x + radius + 1), y0 = Math.max(0, y - radius), y1 = Math.min(h, y + radius + 1);
    out[y * w + x] = v[y * w + x] - (sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
  }
  return out;
}

// ---------------------------------------------------------------- "stripes"
const BIN = 2.5, SPAN = 220;
/** Correct heading and sideways position from the seams. */
function seams(c: Ceiling, frame: Float32Array, pose: Pose): Pose {
  const hp = sharpen(frame, SHARP.w, SHARP.h, 4), n = Math.ceil((2 * SPAN) / BIN);
  for (let p = 0; p < hp.length; p += 1) hp[p] = Math.max(-0.12, Math.min(0.02, hp[p]));
  let best = { score: 0.018, turn: 0, shift: 0 };
  const sum = new Float32Array(n), count = new Float32Array(n);
  for (let degrees = -6; degrees <= 6; degrees += 1) {
    const turn = (degrees * Math.PI) / 180, cos = Math.cos(pose.h + turn), sin = Math.sin(pose.h + turn);
    sum.fill(0); count.fill(0);
    for (let p = 0; p < hp.length; p += 1) { const k = Math.floor((SHARP.f[p] * sin + SHARP.r[p] * cos + SPAN) / BIN); if (k >= 0 && k < n) { sum[k] += hp[p]; count[k] += 1; } }
    for (let shift = -c.spacing / 2; shift < c.spacing / 2; shift += BIN) {
      let total = 0, pixels = 0;
      const first = c.phase + c.spacing * Math.ceil((pose.y + shift - SPAN - c.phase) / c.spacing);
      for (let line = first; line - pose.y - shift < SPAN; line += c.spacing) {
        const at = (line - pose.y - shift + SPAN) / BIN - 0.5, k = Math.floor(at), t = at - k;
        for (const [j, w] of [[k, 1 - t], [k + 1, t]]) if (j >= 0 && j < n && count[j] >= 6) { total += w * sum[j]; pixels += w * count[j]; }
      }
      if (pixels < 20) continue;
      const score = -total / pixels - 0.012 * (shift / c.spacing) ** 2 - 0.3 * turn * turn;
      if (score > best.score) best = { score, turn, shift };
    }
  }
  return { x: pose.x, y: pose.y + 0.5 * best.shift, h: pose.h + 0.5 * best.turn };
}
/** Correct the position from a lamp, doorway or sticker that should be in view. */
function landmarks(c: Ceiling, frame: Float32Array, pose: Pose): Pose {
  const l = SHARP, smooth = new Float32Array(l.w * l.h);
  for (let y = 1; y < l.h - 1; y += 1) for (let x = 1; x < l.w - 1; x += 1) { let s = 0; for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) s += frame[(y + j) * l.w + x + i]; smooth[y * l.w + x] = s / 9; }
  let out = pose;
  for (const m of c.marks) {
    const cos = Math.cos(out.h), sin = Math.sin(out.h), dx = m.x - out.x, dy = m.y - out.y, f = dx * cos + dy * sin, r = -dx * sin + dy * cos;
    const u = r / l.pitch + l.w / 2 - 0.5, v = -f / l.pitch + l.h / 2 - 0.5;
    if (u < 6 || v < 6 || u > l.w - 7 || v > l.h - 7) continue;
    const reach = Math.ceil((Math.max(m.hx, m.hy) + 40) / l.pitch);
    const around: number[] = [];
    const x0 = Math.max(1, Math.round(u) - reach), x1 = Math.min(l.w - 2, Math.round(u) + reach), y0 = Math.max(1, Math.round(v) - reach), y1 = Math.min(l.h - 2, Math.round(v) + reach);
    for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) around.push(smooth[y * l.w + x]);
    around.sort((a, b) => a - b);
    const middle = around[around.length >> 1];
    const bright = m.kind === "lamp" && c.light === "evening", threshold = m.kind === "lamp" ? (bright ? 0.14 : 0.07) : 0.19;
    let n = 0, su = 0, sv = 0, edge = false;
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      const d = smooth[y * l.w + x] - middle;
      if (bright ? d > threshold : d < -threshold) { n += 1; su += x; sv += y; if (x <= 1 || y <= 1 || x >= l.w - 2 || y >= l.h - 2) edge = true; }
    }
    const expected = (m.round ? Math.PI * m.hx * m.hx : 4 * m.hx * m.hy) / (l.pitch * l.pitch);
    // Cut off by the edge of the picture, or the wrong size: not the thing, or not all of it.
    if (edge || n < 0.5 * expected || n > 1.7 * expected) continue;
    const sf = -(sv / n - l.h / 2 + 0.5) * l.pitch, sr = (su / n - l.w / 2 + 0.5) * l.pitch;
    const x = m.x - (sf * cos - sr * sin), y = m.y - (sf * sin + sr * cos);
    if (Math.hypot(x - out.x, y - out.y) < 90) out = { x: out.x + 0.6 * (x - out.x), y: out.y + 0.6 * (y - out.y), h: out.h };
  }
  return out;
}

// ---------------------------------------------------------------- a remembered ceiling, for "fly" and "match"
class Grid {
  readonly n: number; readonly sum: Float32Array; readonly weight: Float32Array;
  constructor(readonly extent: number, readonly res: number) { this.n = Math.ceil((2 * extent) / res) + 2; this.sum = new Float32Array(this.n * this.n); this.weight = new Float32Array(this.n * this.n); }
  add(x: number, y: number, v: number): void {
    const gx = (x + this.extent) / this.res, gy = (y + this.extent) / this.res, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
    if (i < 0 || j < 0 || i >= this.n - 1 || j >= this.n - 1) return;
    const n = this.n;
    for (const [k, w] of [[j * n + i, (1 - fx) * (1 - fy)], [j * n + i + 1, fx * (1 - fy)], [(j + 1) * n + i, (1 - fx) * fy], [(j + 1) * n + i + 1, fx * fy]]) {
      if (this.weight[k] > 25) { this.sum[k] *= 25 / this.weight[k]; this.weight[k] = 25; }
      this.sum[k] += v * w; this.weight[k] += w;
    }
  }
  /** NaN where nothing has been seen. */
  at(x: number, y: number): number {
    const gx = (x + this.extent) / this.res, gy = (y + this.extent) / this.res, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
    if (i < 0 || j < 0 || i >= this.n - 1 || j >= this.n - 1) return NaN;
    const n = this.n, a = j * n + i;
    let v = 0, w = 0;
    for (const [k, p] of [[a, (1 - fx) * (1 - fy)], [a + 1, fx * (1 - fy)], [a + n, (1 - fx) * fy], [a + n + 1, fx * fy]]) if (this.weight[k] > 0.05) { v += (p * this.sum[k]) / this.weight[k]; w += p; }
    return w > 0.5 ? v / w : NaN;
  }
}
const spreadOf = (v: Float32Array): number => { let m = 0, q = 0; for (const x of v) { m += x; q += x * x; } m /= v.length; return Math.sqrt(Math.max(0, q / v.length - m * m)); };
/** The remembered ceiling is kept sharpened, like the pictures matched against it. */
function measuredMap(c: Ceiling): Grid {
  const day = { ...c, light: "day" as Light }, map = new Grid(c.half + 200, 8), step = 8, e = c.half + 190, n = Math.floor((2 * e) / step) + 1;
  const raw = new Float32Array(n * n);
  for (let j = 0; j < n; j += 1) for (let i = 0; i < n; i += 1) raw[j * n + i] = brightness(day, i * step - e, j * step - e, SMALL.pitch);
  const sharp = sharpen(raw, n, n, 3);
  for (let j = 0; j < n; j += 1) for (let i = 0; i < n; i += 1) map.add(i * step - e, j * step - e, sharp[j * n + i]);
  return map;
}
function fit(map: Grid, frame: Float32Array, pose: Pose): number {
  const c = Math.cos(pose.h), s = Math.sin(pose.h);
  let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
  for (let p = 0; p < frame.length; p += 1) {
    const v = map.at(pose.x + SMALL.f[p] * c - SMALL.r[p] * s, pose.y + SMALL.f[p] * s + SMALL.r[p] * c);
    if (Number.isNaN(v)) continue;
    const w = frame[p]; n += 1; a += v; b += w; aa += v * v; bb += w * w; ab += v * w;
  }
  if (n < 200) return -1;
  const va = aa - (a * a) / n, vb = bb - (b * b) / n;
  return va < 0.00004 * n || vb < 0.00004 * n ? -1 : (ab - (a * b) / n) / Math.sqrt(va * vb);
}
function match(map: Grid, frame: Float32Array, guess: Pose): { pose: Pose; score: number } {
  const cost = (p: Pose): number => fit(map, frame, p) - 0.00015 * ((p.x - guess.x) ** 2 + (p.y - guess.y) ** 2) - 0.4 * wrap(p.h - guess.h) ** 2;
  let best = guess, value = cost(guess);
  for (const [step, turn] of [[10, 0.06], [5, 0.03], [2.5, 0.012]]) {
    for (let round = 0; round < 3; round += 1) {
      let moved = false;
      for (const [dx, dy, dh] of [[step, 0, 0], [-step, 0, 0], [0, step, 0], [0, -step, 0], [0, 0, turn], [0, 0, -turn]]) {
        const p = { x: best.x + dx, y: best.y + dy, h: best.h + dh }, v = cost(p);
        if (v > value) { value = v; best = p; moved = true; }
      }
      if (!moved) break;
    }
  }
  return { pose: best, score: fit(map, frame, best) };
}
/** Add a sharpened picture to a map being stitched. */
function remember(map: Grid, frame: Float32Array, pose: Pose): void {
  const c = Math.cos(pose.h), s = Math.sin(pose.h);
  for (let p = 0; p < frame.length; p += 1) map.add(pose.x + SMALL.f[p] * c - SMALL.r[p] * s, pose.y + SMALL.f[p] * s + SMALL.r[p] * c, frame[p]);
}

// ---------------------------------------------------------------- "fly": Kenyon cells and a cloud of guesses
const CELLS = 4000, FIRE = 80, CLAWS = 6, SIDE = 16, REACH = 96;
/** The points of a north-up view: a disc on the ceiling around the car. */
const DISC: [number, number][] = [];
for (let j = 0; j < SIDE; j += 1) for (let i = 0; i < SIDE; i += 1) { const x = ((i + 0.5) / SIDE) * 2 * REACH - REACH, y = ((j + 0.5) / SIDE) * 2 * REACH - REACH; if (x * x + y * y <= REACH * REACH) DISC.push([x, y]); }
const wiring = mulberry32(4711), CLAW = Array.from({ length: CELLS * CLAWS }, () => Math.floor(wiring() * DISC.length));
const excitement = new Float32Array(CELLS);
function code(view: Float32Array): Int32Array {
  let m = 0; for (const v of view) m += v; m /= view.length; const k = 1 / (spreadOf(view) + 0.004);
  for (let c = 0; c < CELLS; c += 1) { let v = 0; for (let j = 0; j < CLAWS; j += 1) v += (j < CLAWS / 2 ? 1 : -1) * (view[CLAW[c * CLAWS + j]] - m) * k; excitement[c] = v; }
  const cut = Float32Array.from(excitement).sort()[CELLS - FIRE], out = new Int32Array(FIRE);
  for (let c = 0, n = 0; c < CELLS && n < FIRE; c += 1) if (excitement[c] >= cut) out[n++] = c;
  return out;
}
const shared = (a: Int32Array, b: Int32Array): number => { let i = 0, j = 0, n = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { n += 1; i += 1; j += 1; } else if (a[i] < b[j]) i += 1; else j += 1; } return n / FIRE; };
/** The view as it would look with the car's nose pointing along x, cut from a picture taken at heading `h`. */
function northUp(frame: Float32Array, h: number): Float32Array {
  const out = new Float32Array(DISC.length), c = Math.cos(h), s = Math.sin(h), { w, pitch } = SMALL;
  for (let k = 0; k < DISC.length; k += 1) {
    const [x, y] = DISC[k], f = x * c + y * s, r = -x * s + y * c;
    const u = r / pitch + w / 2 - 0.5, v = -f / pitch + SMALL.h / 2 - 0.5;
    const i = Math.max(0, Math.min(w - 2, Math.floor(u))), j = Math.max(0, Math.min(SMALL.h - 2, Math.floor(v))), fu = Math.max(0, Math.min(1, u - i)), fv = Math.max(0, Math.min(1, v - j));
    out[k] = (1 - fv) * ((1 - fu) * frame[j * w + i] + fu * frame[j * w + i + 1]) + fv * ((1 - fu) * frame[(j + 1) * w + i] + fu * frame[(j + 1) * w + i + 1]);
  }
  return out;
}
const NODE = 20;
class FlyMemory {
  private readonly codes = new Map<number, Int32Array>();
  private readonly n: number;
  constructor(map: Grid, private readonly half: number) {
    this.n = Math.floor((2 * half) / NODE) + 1;
    const view = new Float32Array(DISC.length);
    for (let j = 0; j < this.n; j += 1) for (let i = 0; i < this.n; i += 1) {
      const x = i * NODE - half, y = j * NODE - half;
      let known = 0;
      for (let k = 0; k < DISC.length; k += 1) { const v = map.at(x + DISC[k][0], y + DISC[k][1]); view[k] = Number.isNaN(v) ? 0 : v; if (!Number.isNaN(v)) known += 1; }
      if (known >= 0.7 * DISC.length) this.codes.set(j * this.n + i, code(view));
    }
  }
  /** How familiar a view's code is at a position: shared cells with the remembered views around it. */
  familiar(c: Int32Array, x: number, y: number, cache: Map<number, number>): number {
    const gx = (x + this.half) / NODE, gy = (y + this.half) / NODE, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
    let total = 0;
    for (const [di, dj, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
      const a = i + di, b = j + dj, key = b * this.n + a;
      let s = cache.get(key);
      if (s === undefined) { const known = a >= 0 && b >= 0 && a < this.n && b < this.n ? this.codes.get(key) : undefined; s = known ? shared(c, known) : 0.02; cache.set(key, s); }
      total += w * s;
    }
    return total;
  }
}
const PARTICLES = 300, TURN_BIN = (4 * Math.PI) / 180;
class Cloud {
  readonly p: Pose[] = []; private w: number[] = [];
  constructor(start: Pose | null, half: number, private readonly random: () => number) {
    const n = start ? PARTICLES : 4 * PARTICLES;
    for (let i = 0; i < n; i += 1) {
      this.p.push(start ? { x: start.x + 5 * gaussian(random), y: start.y + 5 * gaussian(random), h: start.h + 0.03 * gaussian(random) } : { x: (random() * 2 - 1) * (half - 20), y: (random() * 2 - 1) * (half - 20), h: random() * 2 * Math.PI });
      this.w.push(1 / n);
    }
  }
  move(distance: number, turn: number): void {
    for (const p of this.p) { const d = distance * (1 + 0.12 * gaussian(this.random)) + 0.15 * gaussian(this.random); p.h += turn + 0.004 * gaussian(this.random); p.x += Math.cos(p.h) * d; p.y += Math.sin(p.h) * d; }
  }
  look(memory: FlyMemory, frame: Float32Array): void {
    const views = new Map<number, { code: Int32Array; cache: Map<number, number> }>();
    let total = 0;
    this.p.forEach((p, i) => {
      const bin = Math.round(wrap(p.h) / TURN_BIN);
      let view = views.get(bin);
      if (!view) { view = { code: code(northUp(frame, bin * TURN_BIN)), cache: new Map() }; views.set(bin, view); }
      this.w[i] *= Math.exp(7 * memory.familiar(view.code, p.x, p.y, view.cache));
      total += this.w[i];
    });
    let square = 0; for (let i = 0; i < this.w.length; i += 1) { this.w[i] /= total; square += this.w[i] ** 2; }
    if (1 / square < this.w.length / 2) this.resample();
  }
  private resample(): void {
    const n = this.p.length, next: Pose[] = [];
    let at = this.random() / n, sum = this.w[0], i = 0;
    for (let k = 0; k < n; k += 1) {
      while (sum < at && i < n - 1) sum += this.w[++i];
      next.push({ x: this.p[i].x + 2 * gaussian(this.random), y: this.p[i].y + 2 * gaussian(this.random), h: this.p[i].h + 0.01 * gaussian(this.random) });
      at += 1 / n;
    }
    next.forEach((p, k) => { this.p[k] = p; this.w[k] = 1 / n; });
  }
  get best(): Pose {
    let x = 0, y = 0, c = 0, s = 0;
    this.p.forEach((p, i) => { x += this.w[i] * p.x; y += this.w[i] * p.y; c += this.w[i] * Math.cos(p.h); s += this.w[i] * Math.sin(p.h); });
    return { x, y, h: Math.atan2(s, c) };
  }
}

// ---------------------------------------------------------------- one drive
type Memory = { odometry(x: number, y: number, h: number): void; pose: { x: number; y: number; heading: number }; stuck: boolean; adapter?: { speed: number } | null; yawRate: number };

/** One drive. With `build`, it is the lesson: the car stitches the ceiling into that map as it goes. */
function drive(brain: BrainSnapshot, spec: CaseSpec, v: Variant, ceiling: Ceiling, map: Grid | null, build: Grid | null): Drive {
  const scenario = buildScenario(spec.scenario), start = { x: scenario.start.x, y: scenario.start.y, h: scenario.start.heading };
  const random = mulberry32(spec.seed * 7 + 11);
  // The camera is never mounted quite level; the same camera takes the lesson and the test.
  const mounted = mulberry32(ceiling.seed * 13 + 1), mount: [number, number] = [UP * 0.02 * gaussian(mounted), UP * 0.02 * gaussian(mounted)];
  const fly = v.how === "fly" ? new FlyMemory(map!, ceiling.half) : null;
  const cloud = fly ? new Cloud(v.lost ? null : start, ceiling.half, mulberry32(spec.seed + 99)) : null;
  let est: Pose = { ...start }, tick = 0;
  const out: Drive = { flags: 0, errors: [], across: [], along: [], heading: [] }, c0 = Math.cos(start.h), s0 = Math.sin(start.h);
  const outcome = runCaseWith(SpikingNetwork.fromJSON(brain), spec, {
    after: (state) => {
      const memory = state.memory as unknown as Memory | null, truth = { x: state.x, y: state.y, h: state.heading };
      if (!memory) return;
      tick += 1;
      const distance = (memory.stuck ? 0 : memory.adapter?.speed ?? 0) / 30, turn = memory.yawRate / 30;
      if (v.how === "stripes" || v.how === "match") { est.h += turn; est.x += Math.cos(est.h) * distance; est.y += Math.sin(est.h) * distance; }
      cloud?.move(distance, turn);
      if (tick % FRAME_EVERY === 0 && v.how === "stripes") {
        const frame = photograph(ceiling, truth, SHARP, mount, random);
        est = seams(ceiling, frame, est);
        if (v.landmarks) est = landmarks(ceiling, frame, est);
      }
      if (tick % FRAME_EVERY === 0 && (v.how === "fly" || v.how === "match")) {
        const frame = sharpen(photograph(ceiling, truth, SMALL, mount, random), SMALL.w, SMALL.h, 3);
        if (spreadOf(frame) > 0.008) {
          if (cloud) cloud.look(fly!, frame);
          else {
            const m = match((build ?? map)!, frame, est);
            if (m.score > 0.5) est = { x: est.x + 0.6 * (m.pose.x - est.x), y: est.y + 0.6 * (m.pose.y - est.y), h: est.h + 0.6 * wrap(m.pose.h - est.h) };
          }
        }
        if (build) remember(build, frame, est);
      }
      if (cloud) est = cloud.best;
      // Where the car believes it is: its own dead reckoning (in the start's frame), the truth, or the ceiling's answer.
      const own = memory.pose;
      const believed = v.how === "none" ? { x: start.x + own.x * c0 - own.y * s0, y: start.y + own.x * s0 + own.y * c0, h: start.h + own.heading } : v.how === "truth" ? truth : est;
      if (tick % 30 === 0) {
        out.errors.push(Math.hypot(believed.x - truth.x, believed.y - truth.y) * CM);
        out.across.push(Math.abs(believed.y - truth.y) * CM); out.along.push(Math.abs(believed.x - truth.x) * CM);
        out.heading.push((Math.abs(wrap(believed.h - truth.h)) * 180) / Math.PI);
      }
      if (v.how !== "none" && !v.lost && !build) {
        const p = believed, dx = p.x - start.x, dy = p.y - start.y;
        memory.odometry(dx * c0 + dy * s0, -dx * s0 + dy * c0, wrap(p.h - start.h));
      }
    },
  });
  out.flags = outcome.goals / Math.max(1, outcome.goalTarget);
  return out;
}

parentPort!.on("message", ({ brain, spec, variant }: { brain: BrainSnapshot; spec: CaseSpec; variant: Variant }) => {
  const scenario = buildScenario(spec.scenario), half = (scenario.world as { half?: number }).half ?? 316, seed = spec.scenario.seed;
  const ceiling = makeCeiling(half, seed, variant, variant.light);
  let map: Grid | null = null;
  if (variant.how === "fly" || variant.how === "match") {
    if (variant.map === "measured") map = measuredMap(ceiling);
    else {
      // The lesson: one search drive by day from the same dock.
      map = new Grid(half + 200, 8);
      drive(brain, { ...spec, seed: spec.seed + 50_000, guided: false }, { ...variant, how: "match", lost: false }, makeCeiling(half, seed, variant, "day"), null, map);
    }
  }
  const test = variant.lost ? { ...spec, guided: false } : { ...spec, guided: "own" as const, senseMemory: { ...spec.senseMemory!, face: PLANNER_FACE } };
  parentPort!.postMessage(drive(brain, test as CaseSpec, variant, ceiling, map, null));
});
