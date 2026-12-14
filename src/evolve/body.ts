// A body the brain has never met, made to behave like the one it was bred in.
//
// Three small things, all cheap enough for an ESP32 (a few multiplications a tick):
//   LaserFilter   predicts the next laser reading from the robot's own motion, throws away single wild readings, and says when
//                 the thing ahead is moving by itself, so that it is not mistaken for the robot's own movement.
//   BodyAdapter   predicts how fast the robot should be turning and closing on what it sees, compares that with the gyro and the
//                 laser, and corrects: it learns this body's steering strength, pull to one side and speed (recursive least
//                 squares), pre-distorts the motor commands accordingly, notices when it is pushing at something and going
//                 nowhere, and slows down while the body suddenly stops behaving as learned.
//   calibrate     a fixed ten-second routine, facing a wall, that measures the starting values on the real robot.
// The idea is the one behind adaptive flight controllers: keep a model of what should happen next, and act on the difference.
import type { Action } from "../core";

const DT = 1 / 30;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
/** How much heading rate one unit of wheel gives at speed v (the nominal body's turning law, signed by the direction of travel). */
export const lever = (v: number): number => (0.65 + Math.abs(v) / 150) * clamp(Math.abs(v) / 18, 0.18, 1) * (v < -0.5 ? -1 : 1);
/** One tick of the nominal body's speed (px/s) for pedals that are past the motors' dead zone. */
export const nominalSpeed = (v: number, throttle: number, reverse: number, brake: number): number => {
  let a = throttle * 55 - reverse * 45 - v * 0.23;
  if (v > 0) a -= brake * 75; else if (v < 0) a += brake * 75;
  return clamp(v + a * DT, -48, 90);
};

/** What the front end believes about a robot before it learns: how it turns at a speed, how its speed follows the pedals, and its top speed. */
export type BodyModel = { lever(v: number): number; speed(v: number, throttle: number, reverse: number, brake: number): number; top: number };
export const KART_MODEL: BodyModel = { lever, speed: nominalSpeed, top: 90 };
/** The car with a motor on each side (world.ts, CAR_CHASSIS): speed follows the pedals within a fraction of a second, turning is in proportion to speed. */
export function carModel(c: { vmax: number; track: number; turnGain: number; turnGrip: number }): BodyModel {
  const perSpeed = (2 * c.turnGain * c.turnGrip) / c.track, keep = Math.exp(-DT / 0.16);
  return {
    top: c.vmax,
    lever: (v) => perSpeed * v,
    speed: (v, throttle, reverse, brake) => { const target = (throttle - reverse) * (1 - brake) * c.vmax; return target + (v - target) * (brake > 0.5 ? 0.6 : keep); },
  };
}

export type BodyCalibration = {
  /** The gyro's reading while standing still, rad/s. */
  gyroBias: number;
  /** Duty below which the motors do not turn. */
  deadband: number;
  /** This body's speed for a given duty, relative to the nominal body (1 = the same, 0.6 = weak or heavy). */
  speedGain: number;
  /** Turning for a given wheel command, relative to the nominal body, and the pull to one side in wheel units. */
  turnGain: number; turnBias: number;
};
export const FACTORY_CALIBRATION: BodyCalibration = { gyroBias: 0, deadband: 0.1, speedGain: 1, turnGain: 1, turnBias: 0 };

// ---------------------------------------------------------------- the laser

export class LaserFilter {
  /** Filtered distance to what is ahead, px; null when the laser has nothing. */
  range: number | null = null;
  /** The thing's own speed toward the robot, px/s (0 for anything standing still, if the robot knows its own speed). */
  objectSpeed = 0;
  private outliers: number[] = []; private misses = 0; private movingRun = 0; private recent: number[] = [];
  private steady = false;
  constructor(readonly enabled = true) {}
  reset(): void { this.range = null; this.objectSpeed = 0; this.outliers = []; this.misses = 0; this.movingRun = 0; this.recent = []; this.steady = false; }

  /** The reading as the body model may use it: only one that fits what was there before (null breaks off its measurement). */
  forModel(sample: number | null | undefined): number | null | undefined { return !this.enabled || sample === undefined ? sample : this.steady ? sample : null; }

  /** True while the thing ahead has been moving by itself for a few samples. */
  get moving(): boolean { return this.movingRun >= 4; }
  /** True while it is coming at the robot. */
  get approaching(): boolean { return this.moving && this.objectSpeed > 0; }

  /**
   * Once per tick. `sample` is a new reading in px, null for "nothing answered", or undefined when the sensor has no new
   * reading this tick; `ownSpeed` is the robot's speed estimate (px/s) and `yawRate` its turning (rad/s).
   */
  update(sample: number | null | undefined, ownSpeed: number, yawRate: number): void {
    if (!this.enabled) { if (sample !== undefined) this.range = sample; return; }
    // Predict: the robot's own motion closes the distance, and so does the thing's.
    if (this.range !== null) this.range = Math.max(0, this.range - (ownSpeed + this.objectSpeed) * DT);
    if (sample === undefined) return;
    this.steady = false;
    if (sample === null) {
      if ((this.misses += 1) >= 4) { this.range = null; this.objectSpeed = 0; this.movingRun = 0; this.recent = []; this.outliers = []; }
      return;
    }
    this.misses = 0;
    // While turning the beam sweeps across things: take the middle of the last three and make no claim about movement.
    if (Math.abs(yawRate) > 0.35) {
      this.recent.push(sample); if (this.recent.length > 3) this.recent.shift();
      this.range = [...this.recent].sort((a, b) => a - b)[this.recent.length >> 1];
      this.objectSpeed = 0; this.movingRun = 0; this.outliers = [];
      return;
    }
    this.recent = [sample];
    if (this.range === null) { this.range = sample; return; }
    const gate = 5 + 0.07 * this.range, innovation = sample - this.range;
    if (Math.abs(innovation) > gate) {
      // A jump. One or two are an edge or a bad echo; three that agree are something new standing (or walking) there.
      this.outliers.push(sample); if (this.outliers.length > 3) this.outliers.shift();
      if (this.outliers.length === 3 && Math.max(...this.outliers) - Math.min(...this.outliers) < 2 * gate) {
        this.range = sample; this.objectSpeed = 0; this.movingRun = 0; this.outliers = [];
      }
      return;
    }
    this.outliers = []; this.steady = true;
    this.range += 0.45 * innovation;
    this.objectSpeed = clamp(this.objectSpeed - (0.12 * innovation) / (2 * DT), -90, 90);
    // A distance that holds still while the robot should be closing it is more likely a stuck robot than a thing retreating
    // at just its speed: no claim of movement then.
    this.movingRun = Math.abs(this.objectSpeed) > 18 && Math.abs(this.objectSpeed + ownSpeed) > 12 ? this.movingRun + 1 : 0;
  }
}

// ---------------------------------------------------------------- the body

export class BodyAdapter {
  turnGain: number; turnBias: number; speedGain: number; deadband: number;
  /** Pushing and going nowhere. */
  stuck = false;
  /** What last made it think so: "no turn" or "not closing". */
  why = "";
  /** Ticks left of the cautious spell after the body stopped behaving as learned. */
  cautious = 0;
  /** Times that happened. */
  surprises = 0;
  private p = [0.3, 0, 0, 0.1];
  private wheel = 0; private modelSpeed = 0; private residual = 0; private noTurn = 0;
  private window: { range: number; speed: number }[] = []; private stuckHold = 0; private sinceImpact = 99;
  constructor(private readonly calibration: BodyCalibration = FACTORY_CALIBRATION, readonly learn = true, readonly model: BodyModel = KART_MODEL) {
    this.turnGain = calibration.turnGain; this.turnBias = calibration.turnBias; this.speedGain = calibration.speedGain; this.deadband = calibration.deadband;
  }
  reset(): void {
    this.turnGain = this.calibration.turnGain; this.turnBias = this.calibration.turnBias; this.speedGain = this.calibration.speedGain;
    this.p = [0.3, 0, 0, 0.1]; this.wheel = 0; this.modelSpeed = 0; this.residual = 0; this.noTurn = 0; this.window = []; this.stuck = false; this.stuckHold = 0; this.cautious = 0; this.surprises = 0; this.sinceImpact = 99;
  }

  /** The robot's speed as the model has it, px/s: 0 while it knows it is stuck. */
  get speed(): number { return this.stuck ? 0 : this.speedGain * this.modelSpeed; }

  /** The turn the body model expects from the last motor command (rad/s): what stands in for a gyro without one. */
  get expectedTurn(): number { return (this.turnGain * this.wheel + this.turnBias) * this.model.lever(this.speedGain * this.modelSpeed); }

  /**
   * Compare what happened with what the last motor command should have done. `yawRate` is the gyro less its bias, `sample`
   * the raw laser reading of this tick (undefined when none), `movingAhead` the filter's word that the thing ahead moves.
   */
  observe(yawRate: number, sample: number | null | undefined, movingAhead: boolean, impact: boolean): void {
    this.sinceImpact = impact ? 0 : this.sinceImpact + 1;
    this.cautious = Math.max(0, this.cautious - 1);
    const v = this.speedGain * this.modelSpeed, l = this.model.lever(v), predicted = (this.turnGain * this.wheel + this.turnBias) * l;
    // Wedged: it should be swinging round and is not. Judged by the calibrated values, which learning cannot wear away.
    const due = Math.abs((this.calibration.turnGain * this.wheel + this.calibration.turnBias) * l), flat = Math.abs(yawRate) < 0.08;
    this.noTurn = due > 0.35 && flat ? this.noTurn + 1 : Math.max(0, this.noTurn - 2);
    let jammed = this.noTurn > 21;

    // The laser, while driving straight at something that stands still: how fast does the distance really shrink?
    if (sample !== undefined) {
      if (sample === null || movingAhead || Math.abs(yawRate) > 0.2 || Math.abs(v) < Math.min(12, 0.3 * this.model.top) || sample > 110) this.window = [];
      else this.window.push({ range: sample, speed: this.modelSpeed });
      if (this.window.length >= 15) {
        // A line through the last second of readings, ignoring the two that fit it worst.
        const fit = (points: { t: number; r: number }[]): { slope: number; at: number; mean: number } => {
          const mt = points.reduce((a, q) => a + q.t, 0) / points.length, mr = points.reduce((a, q) => a + q.r, 0) / points.length;
          const slope = points.reduce((a, q) => a + (q.t - mt) * (q.r - mr), 0) / Math.max(1e-9, points.reduce((a, q) => a + (q.t - mt) ** 2, 0));
          return { slope, at: mt, mean: mr };
        };
        const all = this.window.map((w, i) => ({ t: i * 2 * DT, r: w.range })), first = fit(all);
        const kept = [...all].sort((a, b) => Math.abs(a.r - first.mean - first.slope * (a.t - first.at)) - Math.abs(b.r - first.mean - first.slope * (b.t - first.at))).slice(0, all.length - 2);
        const closing = -fit(kept).slope, model = this.window.reduce((a, w) => a + w.speed, 0) / this.window.length;
        if (Math.abs(closing) < 0.2 * Math.abs(this.speedGain * model)) jammed = true;
        else if (this.learn && closing * model > 0 && Math.abs(model) > Math.min(15, 0.4 * this.model.top)) {
          const ratio = closing / model;
          if (ratio > 0.3 && ratio < 2.5) this.speedGain = clamp(this.speedGain + 0.25 * (ratio - this.speedGain), 0.35, 2.2);
        }
        this.window = [];
      }
    }
    if (jammed) { this.why = this.noTurn > 21 ? "no turn" : "not closing"; this.stuck = true; this.stuckHold = 20; this.modelSpeed = 0; this.noTurn = 0; }
    else if (this.stuckHold > 0 && (this.stuckHold -= 1) === 0) this.stuck = false;

    // Not while it may be wedged: a robot held fast would "learn" that its body does not turn.
    if (!this.learn || this.stuck || (due > 0.12 && flat) || this.sinceImpact < 10 || Math.abs(this.modelSpeed) < 6) return;
    // Recursive least squares on yawRate = (turnGain * wheel + turnBias) * lever.
    const a = this.wheel * l, b = l, [p0, p1, p2, p3] = this.p, pa = p0 * a + p1 * b, pb = p2 * a + p3 * b, forget = 0.997;
    const denominator = forget * 0.04 + a * pa + b * pb, ka = pa / denominator, kb = pb / denominator, error = yawRate - predicted;
    // A wild residual is a bump or a root, not a new body: it moves the estimate only a little.
    const used = clamp(error, -0.5, 0.5);
    this.turnGain = clamp(this.turnGain + ka * used, 0.3, 2.5); this.turnBias = clamp(this.turnBias + kb * used, -0.5, 0.5);
    this.p = [Math.min(1, (p0 - ka * pa) / forget), (p1 - ka * pb) / forget, (p2 - kb * pa) / forget, Math.min(0.3, (p3 - kb * pb) / forget)];
    // Surprise: wrong for a second, not just for a tick. Slow down and learn fast.
    this.residual += 0.05 * (error - this.residual);
    if (Math.abs(this.residual) > 0.3 && this.cautious === 0) { this.surprises += 1; this.cautious = 45; this.p = [1, 0, 0, 0.3]; this.residual = 0; }
  }

  /** The motor command that makes this body do what the nominal body would do for `wanted`. */
  compensate(wanted: Action): Action {
    const gain = clamp(this.speedGain, 0.6, 1.6), ease = this.cautious > 0 ? 0.7 : 1;
    const pedal = (v: number): number => (v > 0.02 ? Math.min(1, this.deadband + (1 - this.deadband) * clamp((v * ease) / gain, 0, 1)) : 0);
    const reversing = (wanted.reverse ?? 0) > 0.02;
    // Spinning on the spot: only the dead zone to allow for.
    if (wanted.pivot) return { steer: 0, throttle: 0, brake: 0, reverse: 0, pivot: Math.sign(wanted.pivot) * pedal(Math.abs(wanted.pivot)) };
    // The pull to one side comes from unequal wheels, so it only acts while they turn.
    const bias = wanted.throttle > 0.02 || reversing ? this.turnBias : 0;
    return { steer: clamp((wanted.steer - bias) / this.turnGain, -1, 1), throttle: pedal(wanted.throttle), brake: wanted.brake, reverse: pedal(wanted.reverse ?? 0) };
  }

  /** Tell the model what the motors were given this tick. */
  commanded(motor: Action): void {
    this.wheel += (motor.steer - this.wheel) * 0.24;
    const duty = (v: number): number => (v <= this.deadband ? 0 : (v - this.deadband) / (1 - this.deadband));
    this.modelSpeed = this.model.speed(this.modelSpeed, duty(motor.throttle), duty(motor.reverse ?? 0), motor.brake);
  }
}

// ---------------------------------------------------------------- calibration

/** The robot being calibrated: give it motor commands for one tick (1/30 s), get the gyro and, on laser ticks, the distance. */
export type CalibrationRig = { step(motor: Action): { gyro: number; laser?: number | null } };
export type CalibrationResult = BodyCalibration & { ok: boolean; notes: string[] };

/**
 * Face a pale wall about a metre away with half a metre of room on both sides. The robot stands still (gyro zero), raises the
 * duty until it moves, drives toward the wall and back at two duties (dead zone and speed follow from the two distances),
 * then swings right and back, left and back (steering).
 */
export function calibrate(rig: CalibrationRig, model: BodyModel = KART_MODEL): CalibrationResult {
  const notes: string[] = [];
  const stop: Action = { steer: 0, throttle: 0, brake: 1, reverse: 0 };
  // The straight runs hold the heading with the gyro, or a body that pulls to one side curves away from the wall. `trim` ends up
  // as the wheel command that makes this body go straight.
  let zero = 0, heading = 0, trim = 0;
  const step = (motor: Action): { gyro: number; laser?: number | null } => {
    const direction = motor.throttle > 0 ? 1 : (motor.reverse ?? 0) > 0 ? -1 : 0, straight = motor.steer === 0 && direction !== 0;
    if (straight) trim = clamp(trim + 0.12 * heading * direction, -0.6, 0.6);
    const s = rig.step(straight ? { ...motor, steer: clamp(-trim - 4 * heading * direction, -1, 1) } : motor);
    heading += (s.gyro - zero) * DT;
    return s;
  };
  const run = (motor: Action, ticks: number): { gyro: number[]; laser: { i: number; r: number }[] } => {
    const out = { gyro: [] as number[], laser: [] as { i: number; r: number }[] };
    for (let i = 0; i < ticks; i += 1) {
      const s = step(motor); out.gyro.push(s.gyro);
      if (typeof s.laser === "number") { out.laser.push({ i, r: s.laser }); if (motor.throttle > 0 && motor.steer === 0 && s.laser < 22) break; }
    }
    return out;
  };
  const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
  const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;
  const still = run(stop, 60), gyroBias = mean(still.gyro);
  zero = gyroBias; heading = 0;
  if (still.laser.length < 10) return { ...FACTORY_CALIBRATION, gyroBias, ok: false, notes: ["The laser sees nothing: put the robot a metre from a pale wall, out of direct sun."] };
  const start = median(still.laser.map((q) => q.r));
  /** Drive back until the wall is as far as at the start. */
  const home = (duty: number): void => {
    run(stop, 45);
    const recent: number[] = [];
    for (let i = 0; i < 240; i += 1) {
      const s = step({ steer: 0, throttle: 0, brake: 0, reverse: duty });
      if (typeof s.laser === "number") { recent.push(s.laser); if (recent.length > 3) recent.shift(); if (recent.length === 3 && median(recent) >= start - 8) break; }
    }
    run(stop, 45);
  };
  // A rough dead zone: raise the duty slowly until the distance changes (this comes out high, because starting takes time).
  let rough = -1;
  const recent: number[] = [];
  for (let i = 0; i < 300 && rough < 0; i += 1) {
    const duty = (i / 300) * 0.7, s = step({ steer: 0, throttle: duty, brake: 0, reverse: 0 });
    if (typeof s.laser === "number") { recent.push(s.laser); if (recent.length > 5) recent.shift(); }
    if (recent.length === 5 && median(recent) < start - 3.5) rough = duty;
  }
  if (rough < 0) return { ...FACTORY_CALIBRATION, gyroBias, ok: false, notes: ["The robot did not move below 70 % duty: check the motor supply."] };
  home(Math.min(1, rough + 0.2));
  // The distance the nominal body covers by tick i at full effective duty; any other effective duty scales it.
  const travel: number[] = [];
  const fullSpeed: number[] = [];
  for (let i = 0, v = 0, x = 0; i < 90; i += 1) { v = model.speed(v, 1, 0, 0); x += v * DT; fullSpeed.push(v); travel.push(x); }
  /** How far this body goes for the nominal body's 1, at a duty (a late start of up to a third of a second is fitted too). */
  const reach = (duty: number): { gain: number; late: number } => {
    const { laser } = run({ steer: 0, throttle: duty, brake: 0, reverse: 0 }, 75);
    let best = { gain: 0, late: 0 }, bestError = Infinity;
    for (let late = 0; late <= 10 && laser.length >= 8; late += 1) {
      const x = laser.map((q) => (q.i >= late ? travel[q.i - late] : 0)), mx = mean(x), mr = mean(laser.map((q) => q.r));
      const k = laser.reduce((a, q, j) => a + (x[j] - mx) * (q.r - mr), 0) / Math.max(1e-9, x.reduce((a, v) => a + (v - mx) ** 2, 0));
      const error = laser.reduce((a, q, j) => a + (q.r - mr - k * (x[j] - mx)) ** 2, 0);
      if (error < bestError) { bestError = error; best = { gain: -k, late }; }
    }
    home(duty);
    return best;
  };
  const d1 = Math.min(0.8, rough + 0.06), d2 = Math.min(0.95, rough + 0.4), slow = reach(d1), fast = reach(d2), x1 = slow.gain, x2 = fast.gain;
  let deadband = x2 > x1 * 1.15 ? (d1 * x2 - d2 * x1) / (x2 - x1) : rough - 0.1;
  deadband = clamp(deadband, Math.max(0, rough - 0.22), Math.max(0, rough - 0.02));
  let speedGain = (x2 * (1 - deadband)) / (d2 - deadband);
  if (!(speedGain > 0.3 && speedGain < 2.5)) { notes.push("The speed could not be measured; 1 is assumed."); speedGain = 1; }
  // Steering: an arc each way, and back along it, at the faster duty, whose speed has just been measured.
  const duty = d2;
  const swing = (wheel: number): number => {
    const forward = run({ steer: wheel, throttle: duty, brake: 0, reverse: 0 }, 48);
    const levers = forward.gyro.map((_, i) => model.lever(i >= fast.late ? x2 * fullSpeed[i - fast.late] : 0));
    run(stop, 30); run({ steer: wheel, throttle: 0, brake: 0, reverse: duty }, 48); run(stop, 30);
    return (mean(forward.gyro.slice(24)) - gyroBias) / mean(levers.slice(24));
  };
  const right = swing(0.6), left = swing(-0.6);
  let turnGain = (right - left) / 1.2, turnBias = (right + left) / 2;
  if (!(turnGain > 0.25 && turnGain < 3)) { notes.push("The steering could not be measured (check the gyro's axis and sign); 1 is assumed."); turnGain = 1; turnBias = 0; }
  return { gyroBias, deadband, speedGain, turnGain, turnBias: clamp(turnBias / Math.max(0.3, turnGain), -0.5, 0.5) * turnGain, ok: notes.length === 0, notes };
}
