// The Fly Lab maze fly's memory, on the car's own forward camera: can it find its way back along a route to the charger?
//
// The route is "driven" once in a rendered flat. Each camera picture is turned into a sparse code of Kenyon cells (random
// wiring from pixels, only the strongest fire). Three questions, in rooms nothing was tuned on:
//   1. visual compass: looking round, does the most familiar direction point along the route?
//   2. place: which stored picture does the current one match, and how far off is that?
//   3. following: drive the route by those answers alone (a point that moves, not the car's motors).
//
//   npx vite-node scripts/car-route-memory.ts [--rooms=40]      appends to runs/car/route-memory.txt and .json
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { buildScenario, type Scenario } from "../src/evolve/scenario";
import { SolidIndex } from "../src/evolve/solid-index";
import { DEFAULT_STYLE, renderFrame, type CameraConfig } from "../src/vision/camera";
import { gaussian, mulberry32 } from "../src/vision/rng";
import { ROBOT_WORLD_CAMERA } from "../src/vision/robot";
import type { WorldDef } from "../src/vision/world/world";
import { WorldScene } from "../src/vision/world/worldScene";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const ROOMS = Number(flag("rooms") ?? 40), CM = 1.1;
mkdirSync("runs/car", { recursive: true });
const log = (text: string): void => { console.log(text); appendFileSync("runs/car/route-memory.txt", `${text}\n`); };
// Rendered at the size the eye keeps: a full 48 x 24 frame took four times as long and was averaged down anyway.
const camera: CameraConfig = { ...ROBOT_WORLD_CAMERA, width: 24, height: 12 };
const W = camera.width, H = camera.height, frame = new Float32Array(3 * W * H);

// ---------------------------------------------------------------- the eye and the Kenyon cells
const EW = 24, EH = 12, PIXELS = EW * EH;
/** What the fly's eye keeps of a frame: 24 x 12 brightness and red-minus-green, each shifted and stretched to the same spread. */
function eye(world: WorldScene, x: number, y: number, heading: number, light: number, noise: number, random: () => number): Float32Array {
  renderFrame(world, { x, y, heading }, camera, frame);
  const out = new Float32Array(2 * PIXELS), plane = W * H, sx = W / EW, sy = H / EH;
  for (let row = 0; row < EH; row += 1) for (let col = 0; col < EW; col += 1) {
    let lum = 0, rg = 0;
    for (let a = 0; a < sy; a += 1) for (let b = 0; b < sx; b += 1) {
      const p = (row * sy + a) * W + col * sx + b, n = noise ? noise * gaussian(random) : 0;
      lum += light * (frame[p] + frame[p + plane] + frame[p + 2 * plane]) / 3 + n; rg += light * (frame[p] - frame[p + plane]) + n;
    }
    out[row * EW + col] = lum / (sx * sy); out[PIXELS + row * EW + col] = rg / (sx * sy);
  }
  for (const from of [0, PIXELS]) {
    let mean = 0; for (let i = from; i < from + PIXELS; i += 1) mean += out[i] / PIXELS;
    let spread = 0; for (let i = from; i < from + PIXELS; i += 1) spread += (out[i] - mean) ** 2 / PIXELS;
    const k = 1 / (Math.sqrt(spread) + 0.02);
    for (let i = from; i < from + PIXELS; i += 1) out[i] = (out[i] - mean) * k;
  }
  return out;
}
const CELLS = 10_000, FIRE = 100, CLAWS = 6;
const wire = mulberry32(20261211), claws = Array.from({ length: CELLS * CLAWS }, () => Math.floor(wire() * 2 * PIXELS));
const values = new Float32Array(CELLS);
/** The 1 % of cells most excited by a view; each cell adds the first half of its claws and takes away the rest. */
function code(view: Float32Array): Int32Array {
  for (let c = 0; c < CELLS; c += 1) { let v = 0; for (let k = 0; k < CLAWS; k += 1) v += (k < CLAWS / 2 ? 1 : -1) * view[claws[c * CLAWS + k]]; values[c] = v; }
  const cut = Float32Array.from(values).sort()[CELLS - FIRE], out = new Int32Array(FIRE);
  for (let c = 0, n = 0; c < CELLS && n < FIRE; c += 1) if (values[c] >= cut) out[n++] = c;
  return out;
}
const overlap = (a: Int32Array, b: Int32Array): number => { let i = 0, j = 0, n = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { n += 1; i += 1; j += 1; } else if (a[i] < b[j]) i += 1; else j += 1; } return n / FIRE; };

// ---------------------------------------------------------------- a route to learn
type Point = { x: number; y: number };
/** A way from the start to a spot far from it, over floor with room for the car (16 px grid), as points every 8 px. */
function route(sc: Scenario, index: SolidIndex, random: () => number): Point[] | null {
  const STEP = 16, half = sc.world.half ?? 316, n = Math.floor((2 * half) / STEP) + 1;
  const at = (c: number): Point => ({ x: -half + (c % n) * STEP, y: -half + Math.floor(c / n) * STEP });
  const start = Math.round((sc.start.y + half) / STEP) * n + Math.round((sc.start.x + half) / STEP);
  const from = new Int32Array(n * n).fill(-1), steps = new Int32Array(n * n), queue = [start];
  from[start] = start;
  for (let head = 0; head < queue.length; head += 1) {
    const c = queue[head];
    for (const d of [1, -1, n, -n]) {
      const k = c + d, p = k >= 0 && k < n * n ? at(k) : null;
      if (!p || from[k] >= 0 || Math.abs((k % n) - (c % n)) > 1 || !index.free(p.x, p.y, 13)) continue;
      from[k] = c; steps[k] = steps[c] + 1; queue.push(k);
    }
  }
  const far = queue.filter((c) => steps[c] >= 14 && steps[c] <= 24);
  if (!far.length) return null;
  const cells: Point[] = [];
  for (let c = far[Math.floor(random() * far.length)]; c !== start; c = from[c]) cells.unshift(at(c));
  cells.unshift({ x: sc.start.x, y: sc.start.y });
  // Corners rounded off, then even steps of 8 px.
  for (let pass = 0; pass < 3; pass += 1) for (let i = 1; i < cells.length - 1; i += 1) cells[i] = { x: (cells[i - 1].x + 2 * cells[i].x + cells[i + 1].x) / 4, y: (cells[i - 1].y + 2 * cells[i].y + cells[i + 1].y) / 4 };
  const out: Point[] = [cells[0]];
  for (let i = 1; i < cells.length; i += 1) {
    let last = out[out.length - 1], left = Math.hypot(cells[i].x - last.x, cells[i].y - last.y);
    while (left >= 8) { const k = 8 / left; last = { x: last.x + (cells[i].x - last.x) * k, y: last.y + (cells[i].y - last.y) * k }; out.push(last); left -= 8; }
  }
  return out;
}
const bearing = (path: Point[], i: number): number => { const a = path[Math.max(0, Math.min(i, path.length - 3))], b = path[Math.max(0, Math.min(i, path.length - 3)) + 2]; return Math.atan2(b.y - a.y, b.x - a.x); };
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------- the day of the test
type Day = { name: string; light: number; noise: number; moved: number };
const DAYS: Day[] = [
  { name: "same as when taught", light: 1, noise: 0, moved: 0 },
  { name: "camera noise", light: 1, noise: 0.08, moved: 0 },
  { name: "half the light, and noise", light: 0.5, noise: 0.05, moved: 0 },
  { name: "a quarter of the things moved", light: 1, noise: 0.02, moved: 0.25 },
];
/** The room with some things pushed 20-50 cm somewhere else. */
function shuffled(world: WorldDef, share: number, random: () => number): WorldDef {
  return { ...world, obstacles: world.obstacles.map((o) => {
    if (random() >= share || o.label === "wall" || o.walk) return o;
    const a = random() * 2 * Math.PI, d = 18 + random() * 28, dx = Math.cos(a) * d, dy = Math.sin(a) * d;
    return { ...o, x: o.x + dx, y: o.y + dy, ...(o.parts ? { parts: o.parts.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) } : {}) };
  }) };
}

const median = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const share = (v: number[], f: (x: number) => boolean): number => (100 * v.filter(f).length) / Math.max(1, v.length);
type Result = { heading: number[]; place: number[]; plain: number; tracked: number; blind: number; runs: number };
const results: Result[] = DAYS.map(() => ({ heading: [], place: [], plain: 0, tracked: 0, blind: 0, runs: 0 }));

/** Everything measured so far; written every few rooms, so a stopped run still leaves a result. */
function report(rooms: number): void {
  log(`the car's camera as a route memory (no camera at all, from memory of the turns: ${(100 * results[0].blind / results[0].runs).toFixed(0)}% reached the end)`);
  log(`the car's camera as a route memory, ${rooms} flats, ${CELLS} Kenyon cells of which ${FIRE} fire, a picture ${EW} x ${EH}`);
  const summary = DAYS.map((day, d) => {
    const r = results[d];
    const s = { day: day.name, looks: r.heading.length, headingMedian: median(r.heading), within15: share(r.heading, (v) => v <= 15), placeMedian: median(r.place), within20cm: share(r.place, (v) => v <= 20), runs: r.runs, followPlain: (100 * r.plain) / r.runs, followTracked: (100 * r.tracked) / r.runs };
    log(`  ${day.name.padEnd(32)} compass off ${s.headingMedian} deg (within 15 deg ${s.within15.toFixed(0)}%)  place off ${s.placeMedian.toFixed(0)} cm (within 20 cm ${s.within20cm.toFixed(0)}%)  reached the end: familiarity only ${s.followPlain.toFixed(0)}%, with tracking ${s.followTracked.toFixed(0)}%`);
    return s;
  });
  if (!args.includes("--dry")) writeFileSync("runs/car/route-memory.json", JSON.stringify({ rooms, cells: CELLS, fire: FIRE, eye: [EW, EH], summary }, null, 1));
}

let rooms = 0;
for (let seed = 1; rooms < ROOMS && seed < 10 * ROOMS; seed += 1) {
  const sc = buildScenario({ habitat: "apartment", seed: 5000 + seed, difficulty: 0.5, goals: 1, minPath: 100, maxPath: 420, maxTicks: 3000 });
  const index = new SolidIndex(sc.world, mulberry32(1)), pick = mulberry32(seed * 13 + 1), path = route(sc, index, pick);
  if (!path || path.length < 20) continue;
  rooms += 1;
  const quiet = mulberry32(7), taughtScene = new WorldScene(sc.world, DEFAULT_STYLE);
  // Taught once: one picture every 8 px (9 cm), facing the way it goes.
  const memory = path.map((p, i) => code(eye(taughtScene, p.x, p.y, bearing(path, i), 1, 0, quiet)));
  const familiar = new Uint8Array(CELLS); for (const m of memory) for (const c of m) familiar[c] = 1;
  const newness = (c: Int32Array): number => { let n = 0; for (const k of c) if (!familiar[k]) n += 1; return n / FIRE; };

  for (const [d, day] of DAYS.entries()) {
    const random = mulberry32(seed * 31 + d), scene = day.moved ? new WorldScene(shuffled(sc.world, day.moved, mulberry32(seed * 11)), DEFAULT_STYLE) : taughtScene;
    const look = (x: number, y: number, heading: number): Int32Array => code(eye(scene, x, y, heading, day.light, day.noise, random));
    const r = results[d];
    // 1 and 2: from up to 10 cm beside the route and 15 degrees off its line.
    for (let q = 0; q < 12; q += 1) {
      const i = 1 + Math.floor(random() * (path.length - 4)), true_ = bearing(path, i), aside = (random() * 2 - 1) * (10 / CM);
      const x = path[i].x - Math.sin(true_) * aside, y = path[i].y + Math.cos(true_) * aside;
      let best = Infinity, turned = 0;
      for (let deg = -90; deg <= 90; deg += 10) { const a = true_ + (deg * Math.PI) / 180, n = newness(look(x, y, a)) + 1e-6 * Math.abs(deg); if (n < best) { best = n; turned = deg; } }
      r.heading.push(Math.abs(turned));
      const here = look(x, y, true_ + gaussian(random) * 0.1);
      let match = 0, most = -1; memory.forEach((m, k) => { const o = overlap(here, m); if (o > most) { most = o; match = k; } });
      r.place.push(Math.hypot(path[match].x - path[i].x, path[match].y - path[i].y) * CM);
    }
    // 3: follow it. Each step turns to the most familiar of 11 directions and goes 8 px; the distance it believes is 12 % long.
    for (let run = 0; run < 1; run += 1) {
      const side = (random() * 2 - 1) * (8 / CM), off = gaussian(random) * 0.25, goal = path[path.length - 1];
      for (const mode of ["blind", "plain", "tracked"] as const) {
        let x = path[0].x - Math.sin(bearing(path, 0)) * side, y = path[0].y + Math.cos(bearing(path, 0)) * side, heading = bearing(path, 0) + off, believed = 0;
        let wrong = off;
        for (let step = 0; step < path.length * 2; step += 1) {
          if (mode === "blind") {
            // No camera: the route's turns replayed from memory. The starting aim is wrong by `off` without it knowing, the
            // gyro wanders about half a degree a step, and the step count runs 12 % long.
            wrong += gaussian(random) * 0.008;
            heading = bearing(path, Math.round(believed)) + wrong;
          } else {
            let best = Infinity, chosen = heading;
            const expect = mode === "tracked" ? memory.map((_, k) => k).filter((k) => k >= believed - 4 && k <= believed + 4) : null;
            for (let deg = -45; deg <= 45; deg += 15) {
              const a = heading + (deg * Math.PI) / 180, c = look(x, y, a);
              // Tracking: match only against the pictures stored near where it believes it is, and prefer the route's own direction there.
              const n = expect ? 1 - Math.max(...expect.map((k) => overlap(c, memory[k]))) + 0.1 * Math.abs(wrap(a - bearing(path, Math.round(believed)))) : newness(c) + 0.0005 * Math.abs(deg);
              if (n < best) { best = n; chosen = a; }
            }
            heading = chosen;
          }
          const nx = x + Math.cos(heading) * 8, ny = y + Math.sin(heading) * 8;
          if (!index.free(nx, ny, 6)) break;
          x = nx; y = ny;
          if (mode === "tracked") {
            // The belief moves on with the car's own (12 % long) distance, and the view pulls it back.
            const here = look(x, y, heading); let match = believed, most = -1;
            for (let k = Math.max(0, Math.floor(believed) - 3); k <= Math.min(path.length - 1, believed + 5); k += 1) { const o = overlap(here, memory[k]); if (o > most) { most = o; match = k; } }
            believed = Math.min(path.length - 1, 0.5 * (believed + 1.12) + 0.5 * match);
          } else believed = Math.min(path.length - 1, believed + 1.12);
          if (Math.hypot(x - goal.x, y - goal.y) < 22 / CM) { r[mode] += 1; break; }
        }
      }
      r.runs += 1;
    }
  }
  console.log(`  ${rooms} rooms done at ${new Date().toTimeString().slice(0, 5)}`);
  if (rooms % 3 === 0 && rooms < ROOMS) report(rooms);
}
report(rooms);
