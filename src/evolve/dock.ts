// Charging mode: reversing into a bay with nothing that looks backwards.
//
// What the bay needs: a flat wall facing it (about 1.5 m wide, 75 to 90 cm away; docs/car-build.md) with a marker card on it,
// roughly opposite, at camera height. The car watches the marker while it backs in:
//   how far in    from the laser's distance to that wall,
//   how far aside from the marker's bearing in the picture,
//   how crooked   from the gyro, set against the wall's direction, which the car finds by swinging the laser across it.
// The bay is taught once (`teachDock`): put the car in it by hand and let it drive straight out. Where the marker and the wall
// appear from the two places gives the camera's aim, the marker's real offset and the angle of the bay to the wall, so
// nothing has to be mounted or measured precisely.
//
// This is a controller, not a brain: docking wants the same careful few steps every time. It asks for actions the way a brain
// does; the body model (body.ts) turns them into motor duty for the car at hand. Units: pixels (1.1 cm) and radians, heading
// positive to the right. Nothing here has run on hardware.
import type { Action } from "../core";

const DT = 1 / 30;
const CM = 1 / 1.1;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const stop = (): Action => ({ steer: 0, throttle: 0, brake: 1, reverse: 0 });
const spin = (side: number, strength = 0.3): Action => ({ steer: 0, throttle: 0, brake: 0, reverse: 0, pivot: side * strength });

export type DockGeometry = {
  /** The laser and the camera ahead of the car's centre, px, and half the laser's beam, rad. */
  laser: number; camera: number; halfBeam: number;
};
export const DOCK_GEOMETRY: DockGeometry = { laser: 11, camera: 11, halfBeam: (9.5 * Math.PI) / 180 };

export type DockTeach = {
  /** The laser's reading with the car docked. */
  laser: number;
  /** The camera's aim error, and the marker's offset to the right of the bay's axis. */
  bias: number; offset: number;
  /** The bay's axis against the direction straight into the wall. */
  axis: number;
};

export type DockSenses = {
  /** Yaw rate with the gyro's zero taken off, and the robot's own speed estimate (px/s, negative backwards). */
  gyro: number; speed: number;
  /** A new laser reading (null: no answer); absent: none this tick. */
  laser?: number | null;
  /** A new camera frame: the marker's bearing, or null when it is not seen; absent: no new frame. */
  marker?: number | null;
};

/** The wall's direction (in the gyro's headings) and distance from the car's centre, from readings taken while swinging in place. */
export function fitWall(samples: { heading: number; range: number }[], g: DockGeometry = DOCK_GEOMETRY): { direction: number; distance: number; spread: number } | null {
  if (samples.length < 8) return null;
  // Readings from (nearly) one direction fit any wall: the swing has to have covered an angle.
  const turns = samples.map((s) => wrap(s.heading - samples[0].heading));
  if (Math.max(...turns) - Math.min(...turns) < 0.7) return null;
  // The middle of the headings, taken as directions: a plain average breaks where they pass +-180 degrees.
  const mid = Math.atan2(samples.reduce((a, s) => a + Math.sin(s.heading), 0), samples.reduce((a, s) => a + Math.cos(s.heading), 0));
  let best: { direction: number; distance: number; spread: number } | null = null;
  for (let off = -0.7; off <= 0.7; off += 0.005) {
    const direction = mid + off;
    // Each reading says how far the wall is, if this were its direction: the beam answers from its nearest edge.
    const d = samples.map((s) => { const turn = wrap(s.heading - direction), edge = Math.max(0, Math.abs(turn) - g.halfBeam); return s.range * Math.cos(edge) + g.laser * Math.cos(turn); }).sort((a, b) => a - b);
    // The worst fifth is left out: an edge, a chair leg, a bad echo.
    const kept = d.slice(Math.floor(d.length * 0.1), Math.ceil(d.length * 0.9)), mean = kept.reduce((a, v) => a + v, 0) / kept.length;
    const spread = Math.sqrt(kept.reduce((a, v) => a + (v - mean) ** 2, 0) / kept.length);
    if (!best || spread < best.spread) best = { direction, distance: mean, spread };
  }
  return best;
}

/**
 * A gentle spin may not overcome the motors' dead zone or the scrubbing of the tyres: while it is asked to turn and the heading
 * stays put, push harder.
 */
class Nudge {
  private extra = 0; private last: number | null = null; private still = 0;
  apply(action: Action, heading: number): Action {
    const moved = this.last === null ? 1 : Math.abs(wrap(heading - this.last));
    this.last = heading;
    if (!action.pivot) { this.extra = 0; this.still = 0; return action; }
    this.still = moved < 0.003 ? this.still + 1 : 0;
    if (this.still > 8) this.extra = Math.min(0.6, this.extra + 0.012);
    return { ...action, pivot: Math.sign(action.pivot) * Math.min(0.85, Math.abs(action.pivot) + this.extra) };
  }
}

/** Swing left of where it points and across to the right, collecting laser readings against the heading. */
class Swing {
  readonly samples: { heading: number; range: number }[] = [];
  private leg = 0;
  constructor(private readonly centre: number, private readonly half = 0.6) {}
  /** The action for this tick, or null when the swing is complete. */
  step(heading: number, laser: number | null | undefined): Action | null {
    if (typeof laser === "number") this.samples.push({ heading, range: laser });
    const target = this.leg === 0 ? this.centre - this.half : this.centre + this.half, error = wrap(target - heading);
    if (Math.abs(error) < 0.06) { this.leg += 1; if (this.leg > 1) return null; }
    // Slowly: every reading counts.
    return spin(Math.sign(error), 0.12);
  }
}

export type DockPhase = "find" | "scan" | "face" | "measure" | "sidestep-turn" | "sidestep-drive" | "back" | "check" | "out" | "docked" | "failed";

export class Dock {
  phase: DockPhase = "find";
  /** Where the car believes it is: out along the bay's axis, to the right of it, and its heading against it. */
  x = 0; y = 0; psi = 0;
  /** Times it gave up on an approach and pulled out again. */
  retries = 0;
  private heading = 0; private zero: number | null = null;
  private ticks = 0; private inPhase = 0; private swing: Swing | null = null;
  private seen: number[] = []; private ranges: number[] = []; private sidesteps = 0; private driven = 0;
  private history: number[] = []; private readonly nudge = new Nudge();

  /** `hint`: which way to turn first to find the marker (+1 right), as a planner knows it. */
  constructor(private readonly teach: DockTeach, private readonly hint = 1, private readonly g: DockGeometry = DOCK_GEOMETRY) {}

  private enter(phase: DockPhase): void {
    this.phase = phase; this.inPhase = 0; this.seen = []; this.ranges = []; this.history = [];
    if (phase === "scan") this.swing = new Swing(this.heading);
    if (phase === "sidestep-drive") this.driven = 0;
  }
  private get wallX(): number { return this.teach.laser + this.g.laser; }
  private along(laser: number): number { return this.wallX - (laser + this.g.laser) * Math.cos(this.psi); }
  private aside(bearing: number): number {
    return this.teach.offset - this.g.camera * Math.sin(this.psi) - (this.wallX - this.x - this.g.camera * Math.cos(this.psi)) * Math.tan(bearing - this.teach.bias + this.psi);
  }
  /** Turn on the spot to a heading against the bay's axis; true when there. */
  private turnTo(target: number): Action | null {
    const error = wrap(target - this.psi);
    return Math.abs(error) < 0.035 ? null : spin(Math.sign(error), clamp(Math.abs(error) * 0.7, 0.08, 0.35));
  }
  private giveUp(): Action {
    this.retries += 1;
    this.enter(this.retries > 3 ? "failed" : "out");
    return stop();
  }

  step(senses: DockSenses): Action {
    return this.nudge.apply(this.decide(senses), this.heading);
  }

  private decide(senses: DockSenses): Action {
    this.ticks += 1; this.inPhase += 1;
    this.zero ??= 0;
    const rate = senses.gyro - this.zero, turned = rate * DT;
    this.heading = wrap(this.heading + turned); this.psi = wrap(this.psi + turned);
    // Dead reckoning between readings.
    this.x += senses.speed * Math.cos(this.psi) * DT; this.y += senses.speed * Math.sin(this.psi) * DT;
    if (this.ticks > 30 * 90 && this.phase !== "docked") this.enter("failed");

    switch (this.phase) {
      case "find": {
        if (typeof senses.marker === "number") {
          const off = senses.marker - this.teach.bias;
          if (Math.abs(off) < 0.12) { this.enter("scan"); return stop(); }
          return spin(Math.sign(off), clamp(Math.abs(off) * 0.5, 0.08, 0.3));
        }
        if (this.inPhase > 30 * 15) this.enter("failed");
        return spin(this.hint, 0.28);
      }
      case "scan": {
        const out = this.swing!.step(this.heading, senses.laser);
        if (out) { if (this.inPhase > 450) return this.giveUp(); return out; }
        const wall = fitWall(this.swing!.samples, this.g);
        if (!wall) return this.giveUp();
        this.psi = wrap(this.heading - wall.direction - this.teach.axis);
        this.enter("face");
        return stop();
      }
      case "face": {
        const out = this.turnTo(0);
        if (out && this.inPhase < 150) return out;
        this.enter("measure");
        return stop();
      }
      case "measure": {
        if (this.inPhase > 12) {
          if (typeof senses.laser === "number") this.ranges.push(senses.laser);
          if (typeof senses.marker === "number") this.seen.push(senses.marker);
        }
        if (this.ranges.length < 8 || this.seen.length < 5) {
          if (this.inPhase > 90) { if (this.seen.length === 0) this.enter("find"); else return this.giveUp(); }
          return stop();
        }
        const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1];
        this.x = this.along(median(this.ranges)); this.y = this.aside(median(this.seen));
        // Too far to the side to correct while reversing: turn across, drive over, and look again.
        if (Math.abs(this.y) > 4 * CM && this.sidesteps < 3) { this.sidesteps += 1; this.enter("sidestep-turn"); return stop(); }
        if (this.x < 22 * CM) return this.giveUp();
        this.enter("back");
        return stop();
      }
      case "sidestep-turn": {
        const out = this.turnTo(this.y > 0 ? -Math.PI / 2 : Math.PI / 2);
        if (out && this.inPhase < 150) return out;
        this.enter("sidestep-drive");
        return stop();
      }
      case "sidestep-drive": {
        // The distance left is what dead reckoning says is still to the side.
        this.driven += Math.abs(senses.speed) * DT;
        const near = typeof senses.laser === "number" && senses.laser < 10 * CM;
        const crossed = Math.abs(this.y) < 1 * CM || this.inPhase > 150;
        if (near || crossed) { this.enter("face"); return stop(); }
        return { steer: clamp(wrap((this.y > 0 ? -Math.PI / 2 : Math.PI / 2) - this.psi) * 3, -1, 1), throttle: Math.abs(this.y) > 5 * CM ? 0.35 : 0.22, brake: 0, reverse: 0 };
      }
      case "back": {
        if (typeof senses.laser === "number" && Math.abs(this.psi) < 0.5) {
          const x = this.along(senses.laser);
          if (Math.abs(x - this.x) < 12) this.x += 0.4 * (x - this.x);
        }
        if (typeof senses.marker === "number") this.y += 0.3 * (this.aside(senses.marker) - this.y);
        // Is it still moving back? Over a second and a half the wall should draw away.
        if (typeof senses.laser === "number") { this.history.push(senses.laser); if (this.history.length > 22) this.history.shift(); }
        const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1];
        const still = this.history.length === 22 && this.inPhase > 60 && median(this.history.slice(15)) - median(this.history.slice(0, 7)) < 2.5;
        // The back stop is the last word on how far in it is: the laser at a metre is only good to a couple of centimetres.
        if ((still && this.x < 6 * CM) || this.x <= -3 * CM) { this.enter("check"); return stop(); }
        // Something behind stops it short.
        if (still) return this.giveUp();
        // The last moment to turn back: the tail reaches the bay's mouth.
        if (this.x < 20 * CM && this.x > 17 * CM && (Math.abs(this.y) > 2.2 * CM || Math.abs(this.psi) > 0.13)) return this.giveUp();
        // Aim at the axis while there is room, then only hold straight.
        const aim = this.x > 18 * CM ? clamp(Math.atan(this.y / (11 * CM)), -0.45, 0.45) : clamp(Math.atan(this.y / (18 * CM)), -0.08, 0.08);
        const error = wrap(aim - this.psi);
        if (Math.abs(error) > 0.4) return spin(Math.sign(error), 0.2);
        return { steer: clamp(-4 * error, -1, 1), throttle: 0, brake: 0, reverse: this.x > 6 * CM ? 0.32 : 0.22 };
      }
      case "check": {
        // Stopped and believing it is in: the wall and the marker should look as they did when taught.
        if (this.inPhase > 9) {
          if (typeof senses.laser === "number") this.ranges.push(senses.laser);
          if (typeof senses.marker === "number") this.seen.push(senses.marker);
        }
        if (this.inPhase < 45) return stop();
        const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1];
        const taught = this.teach.bias + Math.atan(this.teach.offset / (this.wallX - this.g.camera));
        const good = this.ranges.length > 4 && this.seen.length > 4 && Math.abs(median(this.ranges) - this.teach.laser) < 6 * CM && Math.abs(median(this.seen) - taught) < 0.16;
        if (!good) return this.giveUp();
        this.enter("docked");
        return stop();
      }
      case "out": {
        if (typeof senses.laser === "number" && Math.abs(this.psi) < 0.5) this.x = this.along(senses.laser);
        // Straight out of the bay first (turning inside it would catch a corner), then look again from further away.
        if (this.x >= 42 * CM || this.inPhase > 150 || (typeof senses.laser === "number" && senses.laser < 18 * CM)) { this.sidesteps = 0; this.enter("scan"); return stop(); }
        const aim = this.x > 22 * CM ? clamp(-Math.atan(this.y / (15 * CM)), -0.4, 0.4) : 0;
        return { steer: clamp(4 * wrap(aim - this.psi), -1, 1), throttle: 0.35, brake: 0, reverse: 0 };
      }
      default: return stop();
    }
  }
}

/** The robot being taught: one tick of motor command in, one tick of senses out. */
export type DockRig = { step(action: Action): DockSenses };

/**
 * Teach the bay. Start with the car docked by hand, nose out. It reads the wall and the marker, drives straight out `reach`
 * (holding its heading with the gyro), reads them again, and swings the laser across the wall.
 */
export function teachDock(rig: DockRig, reach = 40 * CM, g: DockGeometry = DOCK_GEOMETRY): (DockTeach & { ok: true }) | { ok: false; why: string } {
  let heading = 0;
  const step = (action: Action): DockSenses => { const s = rig.step(action); heading = wrap(heading + s.gyro * DT); return s; };
  const look = (): { laser: number; marker: number } | null => {
    const ranges: number[] = [], seen: number[] = [];
    for (let i = 0; i < 90 && (ranges.length < 20 || seen.length < 12); i += 1) {
      const s = step(stop());
      if (i > 12 && typeof s.laser === "number") ranges.push(s.laser);
      if (i > 12 && typeof s.marker === "number") seen.push(s.marker);
    }
    const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1];
    return ranges.length >= 8 && seen.length >= 5 ? { laser: median(ranges), marker: seen.reduce((a, b) => a + b, 0) / seen.length } : null;
  };
  const home = look();
  if (!home) return { ok: false, why: "From the bay the car must see the marker and get a laser reading off the wall." };
  for (let i = 0, last = home.laser; i < 300 && last > home.laser - reach; i += 1) {
    const s = step({ steer: clamp(-4 * heading, -1, 1), throttle: 0.35, brake: 0, reverse: 0 });
    if (typeof s.laser === "number") last = s.laser;
    if (last < 15 * CM) break;
  }
  const out = look();
  if (!out || home.laser - out.laser < 20 * CM) return { ok: false, why: "The car could not drive far enough straight out of the bay." };
  const swing = new Swing(heading), nudge = new Nudge();
  let action: Action | null = stop();
  for (let i = 0; i < 600 && action; i += 1) { const s = step(nudge.apply(action, heading)); action = swing.step(heading, s.laser); }
  const wall = fitWall(swing.samples, g);
  if (!wall) return { ok: false, why: "The swing across the wall got too few readings." };
  // The bearing of a thing `offset` to the side at distance d is offset / d plus the camera's aim error: two distances, two unknowns.
  const d1 = home.laser + g.laser - g.camera, d2 = out.laser + g.laser - g.camera;
  const offset = (Math.tan(out.marker) - Math.tan(home.marker)) / (1 / d2 - 1 / d1);
  const bias = home.marker - Math.atan(offset / d1);
  // The car went out along the bay's axis at heading 0: the wall's direction against that is the bay's angle to the wall.
  return { ok: true, laser: home.laser, bias, offset, axis: wrap(0 - wall.direction) };
}
