// A charging bay in the simulator, for trying dock.ts: two guides with flared mouths, a stop at the back and, opposite, a
// wall with a marker. The car is the one of world.ts with a body, camera aim and sensors that differ from trial to trial.
// Touching is judged with the car's true 26 x 17 cm rectangle.
import type { Action } from "../core";
import { gaussian, mulberry32, type Random } from "../vision/rng";
import { WorldSim, type WorldDef } from "../vision/world/world";
import { BodyAdapter, carModel } from "./body";
import { simulatedCalibration } from "./calibration-sim";
import { Dock, DOCK_GEOMETRY, teachDock, type DockPhase, type DockSenses, type DockTeach } from "./dock";
import { GyroModel, LASER, LaserRanger } from "./range-sensors";
import { applyKit, CAR_KIT, sampleReality, varyBody, type Reality } from "./reality";
import { SolidIndex } from "./solid-index";

const CM = 1 / 1.1;
const HALF_LENGTH = 13 * CM, HALF_WIDTH = 8.5 * CM;

export type BayOptions = {
  /** Distance from the docked car's centre to the marker wall, cm. */
  wall?: number;
  /** Room each side between the guides and the car, cm, and how much wider the mouth is on each side. */
  clearance?: number; flare?: number;
  /** The marker's offset to the right of the axis, cm, and the wall's angle to the bay, degrees. */
  offset?: number; skew?: number;
  /** Something left in the bay (a shoe), after it was taught. */
  blocked?: boolean;
};
export const DEFAULT_BAY: Required<BayOptions> = { wall: 90, clearance: 2.5, flare: 5, offset: 0, skew: 0, blocked: false };

type Box = { x: number; y: number; heading: number; halfLength: number; halfWidth: number };
const box = (xcm: number, ycm: number, heading: number, halfLengthCm: number, halfWidthCm: number): Box => ({ x: xcm * CM, y: ycm * CM, heading, halfLength: halfLengthCm * CM, halfWidth: halfWidthCm * CM });

/** The docked car sits at the origin facing +x. */
export function bayBoxes(options: BayOptions = {}): { guides: Box[]; wall: Box } {
  const o = { ...DEFAULT_BAY, ...options }, side = 8.5 + o.clearance + 0.4, guides: Box[] = [];
  guides.push(box(-14.2, 0, 0, 0.6, side + 0.4));
  for (const s of [-1, 1]) {
    guides.push(box(-2.8, s * side, 0, 10.8, 0.4));
    const length = Math.hypot(10, o.flare);
    guides.push(box(13, s * (side + o.flare / 2), s * Math.atan2(o.flare, 10), length / 2, 0.4));
  }
  const angle = (o.skew * Math.PI) / 180;
  if (o.blocked) guides.push(box(-7, 0, 0, 3, 6));
  return { guides, wall: box(o.wall + 2, 0, angle, 2, 90) };
}

function worldOf(boxes: Box[]): WorldDef {
  const obstacles: WorldDef["obstacles"] = boxes.map((b) => ({
    kind: "prop", x: b.x, y: b.y, radius: Math.hypot(b.halfLength, b.halfWidth) + 1, height: 20, tone: 1, label: "board",
    parts: [{ shape: "box", x: b.x, y: b.y, heading: b.heading, halfLength: b.halfLength, halfWidth: b.halfWidth, z0: 0, z1: 20, color: [0.82, 0.8, 0.76] }],
  }));
  return { seed: 1, half: 316, patches: [], zones: [], base: "pavement", boundary: "wall", obstacles };
}

/** Do the car's rectangle and a board overlap? (Separating axes.) */
export function overlaps(x: number, y: number, heading: number, b: Box): boolean {
  const corners = (cx: number, cy: number, h: number, a: number, c: number): [number, number][] =>
    [[a, c], [a, -c], [-a, -c], [-a, c]].map(([u, v]) => [cx + u * Math.cos(h) - v * Math.sin(h), cy + u * Math.sin(h) + v * Math.cos(h)]);
  const A = corners(x, y, heading, HALF_LENGTH, HALF_WIDTH), B = corners(b.x, b.y, b.heading, b.halfLength, b.halfWidth);
  for (const h of [heading, heading + Math.PI / 2, b.heading, b.heading + Math.PI / 2]) {
    const project = (p: [number, number][]): [number, number] => { const v = p.map(([u, w]) => u * Math.cos(h) + w * Math.sin(h)); return [Math.min(...v), Math.max(...v)]; };
    const [a0, a1] = project(A), [b0, b1] = project(B);
    if (a1 <= b0 || b1 <= a0) return false;
  }
  return true;
}

type Rig = {
  sim: WorldSim; adapter: BodyAdapter;
  /** One tick: the wanted action in, what the car senses out. */
  step(wanted: Action): DockSenses;
  /** True while the car's rectangle overlaps a guide or the wall. */
  touching(): boolean;
};

function rigAt(options: BayOptions, reality: Reality, seed: number, start: { x: number; y: number; heading: number }, bias: number, random: Random): Rig {
  const o = { ...DEFAULT_BAY, ...options }, { guides, wall } = bayBoxes(o);
  // The guides are lower than the laser and the camera: they are only for touching.
  const world = worldOf([...guides, wall]);
  const sim = new WorldSim(seed, { world, start, goals: [{ x: -290, y: -290 }], goalLimit: 1, maxTicks: 30 * 200, plant: reality.plant });
  const index = new SolidIndex(worldOf([wall]), mulberry32(1));
  const laser = new LaserRanger(mulberry32(seed * 101 + 9), 0), gyro = new GyroModel(mulberry32(seed * 103 + 3), 0);
  const calibration = simulatedCalibration(reality, seed);
  const adapter = new BodyAdapter(calibration, true, carModel(reality.plant.chassis!));
  const marker = { x: wall.x - wall.halfLength * Math.cos(wall.heading) - o.offset * CM * Math.sin(wall.heading), y: o.offset * CM };
  let heading = sim.kart.heading, tick = 0;
  const frames: (number | null)[] = [];
  const g = DOCK_GEOMETRY;
  return {
    sim, adapter,
    step(wanted) {
      const motor = adapter.compensate(wanted);
      adapter.commanded(motor);
      sim.step(motor); tick += 1;
      const rate = Math.atan2(Math.sin(sim.kart.heading - heading), Math.cos(sim.kart.heading - heading)) * 30;
      heading = sim.kart.heading;
      const zeroed = gyro.read(rate) - calibration.gyroBias;
      const sample = tick % LASER.cycleTicks === 0 ? laser.read(index, sim.kart.x, sim.kart.y, sim.kart.heading) : undefined;
      adapter.observe(zeroed, sample, false, false);
      let seen: number | null | undefined;
      // Ten frames a second, each seen a frame late; the marker's bearing is good to about a degree.
      if (tick % 3 === 0) {
        const cx = sim.kart.x + Math.cos(sim.kart.heading) * g.camera, cy = sim.kart.y + Math.sin(sim.kart.heading) * g.camera;
        const bearing = Math.atan2(Math.sin(Math.atan2(marker.y - cy, marker.x - cx) - sim.kart.heading), Math.cos(Math.atan2(marker.y - cy, marker.x - cx) - sim.kart.heading));
        frames.push(Math.abs(bearing) < 0.85 && random() > 0.03 ? bearing + bias + gaussian(random) * 0.012 : null);
        if (frames.length > 1) seen = frames.shift();
      }
      return { gyro: zeroed, speed: adapter.speed, ...(sample !== undefined ? { laser: sample } : {}), ...(seen !== undefined ? { marker: seen } : {}) };
    },
    // The back stop (the first board) is meant to be touched.
    touching: () => [...guides.slice(1), wall].some((b) => overlaps(sim.kart.x, sim.kart.y, sim.kart.heading, b)),
  };
}

export type DockTrial = {
  phase: DockPhase; seconds: number; retries: number;
  /** In the bay: within 3 cm along, the guides' room aside and 7 degrees. */
  docked: boolean;
  /** Times its rectangle touched a board, and whether it touched at all before the final stop. */
  touches: number;
  /** True errors at the end, cm and degrees, and what the car itself believed. */
  along: number; aside: number; crooked: number; believed: { along: number; aside: number; crooked: number };
  teach: DockTeach;
};

/** Bring the car to the bay by some other means (a brain, a planner): the pose it arrives in, or null if it never does. */
export type Arrive = (info: { reality: Reality; seed: number }) => { x: number; y: number; heading: number } | null;

export function dockTrial(seed: number, options: BayOptions = {}, spread = 1, arrive?: Arrive): DockTrial | { taught: false; why: string } {
  const random = mulberry32(seed * 6151 + 7);
  const reality = applyKit(sampleReality(mulberry32(seed * 31 + 1), 0.6, "command"), CAR_KIT);
  if (spread > 0) varyBody(reality, mulberry32(seed * 31 + 2), spread);
  const bias = gaussian(random) * 0.05;
  // Put in the bay by hand: half a centimetre and a degree out.
  const teacher = rigAt({ ...options, blocked: false }, reality, seed, { x: Math.abs(gaussian(random)) * 0.3 * CM, y: gaussian(random) * 0.5 * CM, heading: gaussian(random) * 0.017 }, bias, random);
  const teach = teachDock(teacher);
  if (!teach.ok) return { taught: false, why: teach.why };
  // The planner brings it to somewhere in front of the bay, facing any way, knowing roughly which way the bay is.
  const anywhere = { heading: (random() * 2 - 1) * Math.PI, x: (34 + random() * Math.max(4, Math.min(21, (options.wall ?? DEFAULT_BAY.wall) - 59))) * CM, y: (random() * 36 - 18) * CM };
  const start = arrive ? arrive({ reality, seed }) : anywhere;
  if (!start) return { taught: false, why: "did not arrive" };
  const heading = start.heading;
  const rig = rigAt(options, reality, seed + 1, start, bias, random);
  const guess = Math.atan2(Math.sin(-heading), Math.cos(-heading)) + gaussian(random) * 0.5;
  return approach(rig, teach, guess >= 0 ? 1 : -1, (options.clearance ?? DEFAULT_BAY.clearance) + 0.5);
}

function approach(rig: Rig, teach: DockTeach, hint: number, room: number): DockTrial {
  const dock = new Dock(teach, hint);
  let senses: DockSenses = { gyro: 0, speed: 0 }, ticks = 0, touches = 0, was = false;
  while (ticks < 30 * 95 && dock.phase !== "docked" && dock.phase !== "failed") {
    senses = rig.step(dock.step(senses)); ticks += 1;
    const now = rig.touching();
    if (now && !was) touches += 1;
    was = now;
  }
  for (let i = 0; i < 15; i += 1) rig.step({ steer: 0, throttle: 0, brake: 1, reverse: 0 });
  const k = rig.sim.kart, along = k.x / CM, aside = k.y / CM, crooked = (Math.atan2(Math.sin(k.heading), Math.cos(k.heading)) * 180) / Math.PI;
  return { phase: dock.phase, seconds: ticks / 30, retries: dock.retries, docked: dock.phase === "docked" && Math.abs(along) < 3 && Math.abs(aside) <= room && Math.abs(crooked) < 7, touches, along, aside, crooked, believed: { along: dock.x / CM, aside: dock.y / CM, crooked: (dock.psi * 180) / Math.PI }, teach };
}
