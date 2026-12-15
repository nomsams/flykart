// Short-term memory in the sensing pipeline, in front of the brain.
//
// A reactive brain sees only the present picture, and the present picture often has nothing in it: the flag is small at 48 x 24
// pixels (a few pixels beyond a metre), and it drops out of the picture again when the robot gets close. A scripted explorer
// found two to three times as many flags as the evolved brains on stages 2-4 by having three small memories. (Seeing the flag
// from further away helps only together with a way to get there round obstacles: see the README, "Where the flags are lost".) The memories are given to every brain here, as
// conditioning of what it senses, in the way the fly lab's contrast filter and frame averaging condition what its flies see.
// The brain keeps its 19 inputs, so every brain file and page still works:
//
//   1. Object permanence. A flag that has just left the picture is still reported, at the bearing it has now (turned by
//      the robot's own rotation since) and with the size it last had, for `persistTicks` ticks.
//   2. Inhibition of return. Ground the robot has already covered is made to look partly blocked, so that when nothing
//      is in sight the open direction it prefers is one it has not been down. The map is kept by dead reckoning from the
//      robot's own commands (speed estimate and steering): no compass and no true position.
//   3. A back-out reflex. When the robot is pinned (stopped against something ahead) it reverses for a fixed 25 ticks,
//      steering away from the side it was turning to, instead of dithering. A spinal reflex under the brain: simple enough
//      to be written into the ESP32 firmware as it is.
//   4. A stuck check. A robot without encoders is told its speed by its own motor command, so a robot jammed against
//      something still "knows" it is doing 40 px/s and the reflex never fires. On the later stages 20 to 24 of 24 trials of
//      every driver ended with the robot sitting still. Driving at a blocked front for `stuckTicks` ticks is taken as being
//      wedged, and the speed reported from then on is 0 (measured on the scripted explorer, stage 5: 17 % -> 35 % of flags).
//   5. Dead-zone compensation, as motor firmware does. A gentle pedal below the dead zone moves nothing; lifted out of it,
//      it does (the visual brain on stage 6: 7 % -> 21 % together with the stuck check).
//   6. Optionally a captain (captain.ts), which names a place to go when nothing is in sight.
import type { Action } from "../core";
import { SECTOR_ANGLES, SECTOR_RANGE } from "../vision/world/world";
import { Captain, type CaptainParams } from "./captain";
import { MapCaptain, type MapCaptainParams } from "./map-captain";
import { EscapeMachine, type EscapeOptions } from "./escape";
import { BodyAdapter, carModel, FACTORY_CALIBRATION, KART_MODEL, LaserFilter, type BodyCalibration } from "./body";
import { Unstick, type UnstickStyle } from "./unstick";
import { CAR_CHASSIS } from "../vision/world/world";

export type SenseMemoryOptions = {
  /** Ticks a vanished flag keeps being reported (30 ticks = 1 s). */
  persistTicks: number;
  /** How blocked ground already covered looks, 0 (not at all) to 1; 0 turns the map off. */
  inhibition: number;
  /** Back out when pinned. */
  reflex: boolean;
  /** Frame averaging of the clearance estimates, 0 (none) to 0.9: each tick keeps this share of the last smoothed value. Cuts camera noise at the price of lag. */
  smoothing?: number;
  /**
   * Stuck check for robots whose speed input only echoes the command (no encoders): the front has looked blocked for this many
   * ticks while the robot was driving forward, so it is taken to be wedged, and its speed is reported as 0 from then on (to the
   * brain, the reflex and the dead reckoning). 0 turns it off; it is never used when the speed is measured.
   */
  stuckTicks?: number;
  /**
   * Dead-zone compensation, as motor firmware does after measuring the lowest duty that turns the wheels: any pedal above a
   * hair is lifted out of the dead zone and rescaled, so a gentle request still moves the robot. Off if false or absent.
   */
  deadZoneComp?: boolean;
  /** When backing out has failed (a second back-out within 5 s), turn round on the spot in a multi-point turn: reverse with the wheel one way, forward with it the other, three times. For a robot with time to spare: with a 5-minute clock it helped the brain-driven robots (0 to +11 points) though not the scripted explorer, and on the short training stages it cost 7 points (each turn takes 4 s), so it is off by default. */
  escape?: boolean;
  /**
   * The escape state machine (escape.ts): a back-out that remembers which way the robot was turning, with the sonar as the bumper
   * (a close echo, or none just after one, for half a second while driving forward). Replaces the plain back-out and the escape turn.
   */
  smartEscape?: boolean | EscapeOptions;
  /** Treat water seen just ahead (the camera's surface estimate) like a wall: back out instead of driving in. Measured neutral on the training stages (38.3 % against 38.5 %); with a long clock it removes the pond crashes. */
  avoidWater?: boolean;
  /** A captain deciding where to go when no flag is in sight (see captain.ts); absent or null = the brain decides alone. */
  captain?: CaptainParams | null;
  /** A captain that maps, searches and plans (see map-captain.ts); takes over from `captain` when both are set. */
  mapCaptain?: MapCaptainParams | null;
  /** For a robot with a laser and a gyro (body.ts); give their readings with `sense` every tick. */
  body?: BodyOptions | null;
  /** What to do when the accelerometer feels a knock: mark the map ahead, stand 0.3 s, or back off 0.4 s. Absent: nothing. */
  knock?: "map" | "stop" | "back";
  /** Believe a knock only if the front looks at least this blocked (0..1, nine-sector clearance: closer is higher) while the robot is driving: a shake from the motors or the ground is not a collision. Absent: every knock counts. */
  knockGate?: number;
  /** How to get out of a jam (unstick.ts) instead of reversing in a curve; "pivot" needs a robot that can spin on the spot. */
  unstick?: UnstickStyle;
  /**
   * With a planner's waypoint (target()) and a robot that can spin: spin to face it when it is more than `from` radians off,
   * but only when the waypoint is new, or after `patience` ticks without getting nearer. The rest of the time the brain steers:
   * it turns away from a waypoint on purpose, to get round things, and spinning it back every time halved what it reached.
   */
  face?: { from: number; patience: number; /** Spin only while no clearance input (2..10) is above this: nothing to get round. */ open?: number };
};

export type BodyOptions = {
  /** Learn this body while driving and correct the motor commands (false: only the calibrated values, never updated). */
  adapt: boolean;
  /** The values measured by the calibration routine; absent means the factory guesses. */
  calibration?: BodyCalibration;
  /** Fuse the laser into the view, and filter it for moving things (both on unless false). */
  fuse?: boolean; filter?: boolean;
  /** Stand still while something walks across the nose (on unless false). */
  wait?: boolean;
  /** Stand now and then to zero the gyro again (on unless false). */
  rezero?: boolean;
  /** False: the turn is taken from the body model, not the gyro (the accelerometer still reports knocks). Experiments. */
  gyro?: boolean;
  /** The robot is the car with a motor on each side, not the original kart: its own body model, and it can spin on the spot. */
  car?: boolean;
  /** Tell the brain its speed as a share of this robot's top speed (default for the car), so a slow car reads as a fast one does. */
  relativeSpeed?: boolean;
};
/** What the extra sensors said this tick: the gyro's yaw rate (rad/s), a new laser distance (px; null = no answer; absent = no new reading) and a knock felt by the accelerometer. */
export type ExtraSenses = { gyro: number; laser?: number | null; impact?: boolean };
/**
 * Measured on the first run's stage winners (24 fresh trials each, stages 2-5, mean share of flags found): raw senses 23 %,
 * remembered flag + back-out reflex 35 % (anywhere from 25 to 150 ticks of memory gave 34-37 %), the map of covered
 * ground on its own 21 %, and everything together 27 %. The map is what the scripted explorer uses to cover open ground,
 * but it made these brains worse (they were not trained with it, and dead reckoning drifts in clutter), so it is off by default.
 */
/** The memory setting a run uses: off, the defaults, or the defaults with a captain. */
export function memoryFor(on: boolean, captain?: CaptainParams | null, mapCaptain?: MapCaptainParams | null, smartEscape?: boolean): boolean | SenseMemoryOptions {
  if (!on) return false;
  const extras: Partial<SenseMemoryOptions> = { ...(mapCaptain ? { mapCaptain } : captain ? { captain } : {}), ...(smartEscape ? { smartEscape: true } : {}) };
  return Object.keys(extras).length ? { ...DEFAULT_SENSE_MEMORY, ...extras } : true;
}
export const DEFAULT_SENSE_MEMORY: SenseMemoryOptions = { persistTicks: 60, inhibition: 0, reflex: true, stuckTicks: 10, deadZoneComp: true, avoidWater: true };
/**
 * `face` for a planner's waypoints: more than 40 degrees off, at once for a new one and again after 6 s without getting nearer,
 * and only with nothing close. Measured with the room brain: places reached in an empty room 39 to 53 of 60, among obstacles
 * unchanged (without the `open` condition they fell from 78 % to 71 %).
 */
export const PLANNER_FACE: NonNullable<SenseMemoryOptions["face"]> = { from: 0.7, patience: 180, open: 0.8 };

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const CELL = 28, LOOK_AHEAD = 75, SECTORS = 9;
/** Ticks the front bumper must stay pressed before the robot counts as pushing against something (half a second). */
const BUMPER_HOLD = 15;

export class SenseMemory {
  private x = 0; private y = 0; private heading = 0; private steering = 0;
  private flagAngle = 0; private flagSize = 0; private flagAge = Infinity;
  private ticks = 0; private backing = 0; private backSteer = 1; private blockedRun = 0; private wedged = false;
  private lastBack = -999; private repeats = 0; private turning = 0; private turnSide = 1;
  private pressedNow = false; private pressedTicks = 0;
  private readonly visits = new Map<string, number>();
  private smoothed: number[] | null = null;
  private readonly captain: Captain | null;
  /** The escape state machine, when the option is on. */
  readonly escapeMachine: EscapeMachine | null;
  /** The map captain, when there is one (it keeps its map across trials if told to, so the same instance can live several trials). */
  readonly mapCaptain: MapCaptain | null;
  private gyroHeading: number | null = null;
  private externalPose: { x: number; y: number; heading: number } | null = null;
  /** The laser's filter and the model of the body, for a robot that has them. */
  readonly laser: LaserFilter | null;
  readonly adapter: BodyAdapter | null;
  private extra: ExtraSenses | null = null; private yawHeading = 0; private waited = 0; private jamBacked = false;
  private readonly unstick: Unstick | null; private yawRate = 0;
  private aim: number | null = null; private facing = 0; private faceDue = false; private aimKey = NaN; private nearest = Infinity; private nearer = 0;
  /** The speed that reads as 1 x 90 px/s on the brain's speed input. */
  readonly fullSpeed: number;
  /** Why the last back-out started (for diagnostics). */
  backReason = "";
  /** The gyro's zero as last measured, ticks stood so far, and ticks of a deliberate stand still to go. */
  private zero: number | null = null; private standing = 0; private standFor = 0;
  private lastKnock = -999; private knockStop = 0;
  /** What the driver last asked for (the motors may have been given something else). */
  wanted: Action = { steer: 0, throttle: 0, brake: 0, reverse: 0 };
  constructor(readonly options: SenseMemoryOptions = DEFAULT_SENSE_MEMORY) {
    this.mapCaptain = options.mapCaptain ? new MapCaptain(options.mapCaptain) : null;
    this.escapeMachine = options.smartEscape ? new EscapeMachine(options.smartEscape === true ? undefined : options.smartEscape) : null;
    this.captain = options.captain && !this.mapCaptain ? new Captain(options.captain) : null;
    this.laser = options.body ? new LaserFilter(options.body.filter !== false) : null;
    const model = options.body?.car ? carModel(CAR_CHASSIS) : KART_MODEL;
    this.adapter = options.body ? new BodyAdapter(options.body.calibration ?? FACTORY_CALIBRATION, options.body.adapt, model) : null;
    this.fullSpeed = options.body?.car && options.body.relativeSpeed !== false ? CAR_CHASSIS.vmax : 90;
    this.unstick = options.unstick ? new Unstick(options.unstick) : null;
  }

  /** The extra senses of this tick; call before `condition`. */
  sense(extra: ExtraSenses): void { this.extra = extra; }

  reset(): void {
    this.x = 0; this.y = 0; this.heading = 0; this.steering = 0;
    this.flagAngle = 0; this.flagSize = 0; this.flagAge = Infinity;
    this.ticks = 0; this.backing = 0; this.backSteer = 1; this.visits.clear(); this.smoothed = null;
    this.blockedRun = 0; this.wedged = false; this.captain?.reset(); this.lastBack = -999; this.repeats = 0; this.turning = 0;
    this.gyroHeading = null; this.externalPose = null; this.mapCaptain?.reset(); this.pressedNow = false; this.pressedTicks = 0; this.escapeMachine?.reset();
    this.lastKnock = -999; this.knockStop = 0; this.laser?.reset(); this.adapter?.reset(); this.extra = null; this.yawHeading = 0; this.waited = 0; this.jamBacked = false; this.zero = null; this.standing = 0; this.standFor = 0; this.backReason = ""; this.unstick?.reset(); this.yawRate = 0; this.aim = null; this.facing = 0; this.faceDue = false; this.aimKey = NaN; this.nearest = Infinity; this.nearer = 0; this.wanted = { steer: 0, throttle: 0, brake: 0, reverse: 0 };
  }

  /**
   * The front bumper switch is pressed this tick (call it every tick it is pressed while the robot drives forward). Pressed for half
   * a second, the robot is pushing against something, seen or not: it is not moving (its speed reads 0) and it backs out. A graze
   * does nothing. Measured: backing out at every contact was a cascade (a graze, a back-out into the next thing, another contact)
   * that ended pinned in 13-16 of 24 trials on stages 5-6.
   */
  bump(): void { this.pressedNow = true; }
  /** Ticks the bumper has been held down. */
  get pressed(): number { return this.pressedTicks; }

  /** A gyro's reading: the heading change since the start, in radians. From then on it replaces the steering model for the heading. */
  gyro(heading: number): void { this.gyroHeading = heading; }
  /** A pose from the robot's own odometry (px and radians), for a robot whose motion law is not the kart's (the 3D robot's skid steer). Used for the next tick. */
  odometry(x: number, y: number, heading: number): void { this.externalPose = { x, y, heading }; }

  /** True while the stuck check believes the robot is wedged: the speed the brain is told should then be 0. */
  get stuck(): boolean { return this.wedged; }
  /** Where the robot believes it is, by dead reckoning from where it started (x forward at the start, radians). */
  get pose(): { x: number; y: number; heading: number } { return { x: this.x, y: this.y, heading: this.heading }; }

  /** The flag has been reached: forget it, the next one is somewhere else. */
  flagReached(): void { if (this.adapter) this.standFor = 30; this.flagAge = Infinity; this.captain?.flagReached(); this.mapCaptain?.flagReached(this.x, this.y); }

  private key(px: number, py: number): string { return `${Math.floor(px / CELL)},${Math.floor(py / CELL)}`; }

  /**
   * Called once per tick before the inputs are assembled. `estimates` are the nine clearance sectors and the surface,
   * `mission` the flag's bearing (units of pi, 0 = ahead) and apparent size as the camera reports them; both are
   * copied into `outEstimates` / `outMission` with the memories applied. `speed` is the robot's own speed estimate in
   * px/s and `lastSteer` its last steering command.
   */
  condition(estimates: ArrayLike<number>, mission: ArrayLike<number>, speed: number, lastSteer: number, outEstimates: number[], outMission: number[], speedMeasured = false): void {
    const o = this.options, dt = 1 / 30;
    this.ticks += 1;
    this.pressedTicks = this.pressedNow ? this.pressedTicks + 1 : 0; this.pressedNow = false;
    const extra = this.extra; this.extra = null;
    if (extra && this.adapter && this.laser) {
      // The gyro gives the turn; the model of the body gives the speed, checked against the laser.
      // The gyro's zero drifts with temperature. Whenever the robot has stood for two thirds of a second, what the gyro
      // reads is that zero (unless the reading is large: then something is turning the robot).
      this.zero ??= this.options.body!.calibration?.gyroBias ?? 0;
      if (this.options.body!.rezero !== false && this.standing >= 20 && !extra.impact && Math.abs(extra.gyro - this.zero) < 0.08) this.zero += 0.1 * (extra.gyro - this.zero);
      const rate = this.options.body!.gyro === false ? this.adapter.expectedTurn : extra.gyro - this.zero;
      this.yawRate = rate;
      this.yawHeading += rate * dt; this.gyroHeading = Math.atan2(Math.sin(this.yawHeading), Math.cos(this.yawHeading));
      this.laser.update(extra.laser, this.adapter.speed, rate);
      this.adapter.observe(rate, this.laser.forModel(extra.laser), this.laser.moving, extra.impact === true);
      if (!speedMeasured) speed = this.adapter.speed;
    }
    // A knock, at most once a second: reacting to every contact was a cascade with the bumper switch.
    if (o.knock && extra?.impact && this.ticks - this.lastKnock > 30 && (o.knockGate === undefined || (Math.max(estimates[2], estimates[3], estimates[4], estimates[5], estimates[6]) >= o.knockGate && speed > 8))) {
      this.lastKnock = this.ticks;
      if (o.knock === "map") this.mapCaptain?.deadEnd(this.x, this.y, this.heading);
      else if (o.knock === "stop") this.knockStop = 9;
      else if (this.backing === 0 && !this.unstick?.busy) { this.backing = 12; this.backSteer = 0; }
    }
    // Is the robot really going anywhere? Without a speed measurement, the only evidence is what the senses show.
    if ((o.stuckTicks ?? 0) > 0 && !speedMeasured) {
      const front = Math.max(estimates[3], estimates[4], estimates[5]);
      this.blockedRun = front > 0.92 && speed > 8 ? this.blockedRun + 1 : (this.wedged && front > 0.92 ? this.blockedRun : 0);
      this.wedged = this.blockedRun >= (o.stuckTicks ?? 0) || this.pressedTicks >= BUMPER_HOLD || (this.escapeMachine?.pressedFor ?? 0) >= (this.escapeMachine?.options.hold ?? 99);
      if (this.wedged) speed = 0;
    } else { this.wedged = false; this.blockedRun = 0; }
    if (this.adapter?.stuck) { this.wedged = true; speed = 0; }
    // Dead reckoning: the heading from the gyro when there is one, otherwise from the robot's own commands with the same
    // turning law the robot obeys; the distance from the speed input (measured, or the command).
    this.steering += (lastSteer - this.steering) * 0.24;
    const ext = this.externalPose; this.externalPose = null;
    const turn = ext ? Math.atan2(Math.sin(ext.heading - this.heading), Math.cos(ext.heading - this.heading))
      : this.gyroHeading !== null ? Math.atan2(Math.sin(this.gyroHeading - this.heading), Math.cos(this.gyroHeading - this.heading))
      : this.steering * (0.65 + Math.abs(speed) / 150) * clamp(Math.abs(speed) / 18, 0.18, 1) * dt * (speed < -0.5 ? -1 : 1);
    this.heading += turn;
    if (ext) { this.x = ext.x; this.y = ext.y; }
    else { this.x += Math.cos(this.heading) * speed * dt; this.y += Math.sin(this.heading) * speed * dt; }
    if (o.inhibition > 0) {
      for (let dx = -2; dx <= 2; dx += 1) for (let dy = -2; dy <= 2; dy += 1) {
        const k = this.key(this.x + dx * CELL, this.y + dy * CELL);
        this.visits.set(k, (this.visits.get(k) ?? 0) + (dx === 0 && dy === 0 ? 1 : 0.25));
      }
    }
    for (let k = 0; k < estimates.length; k += 1) outEstimates[k] = estimates[k];
    // The laser sees straight ahead better than the camera: where it finds something nearer, believe it. (It looks over low
    // things and past thin ones, so "nothing there" never overrules the camera.) The sensor sits 11 px ahead of the centre and
    // the camera's clearance is measured to the body's edge, 8 px out, hence the 3 px.
    const ahead = this.options.body?.fuse !== false ? this.laser?.range ?? null : null;
    if (ahead !== null) {
      const near = clamp(1 - (ahead + 3) / SECTOR_RANGE, 0, 1);
      outEstimates[4] = Math.max(outEstimates[4], near);
      for (const k of [3, 5]) outEstimates[k] = Math.max(outEstimates[k], 0.8 * near);
    }
    // Frame averaging of the nine clearance sectors (the surface estimate is left as it is).
    const keep = o.smoothing ?? 0;
    if (keep > 0) {
      if (!this.smoothed) this.smoothed = Array.from({ length: SECTORS }, (_, k) => estimates[k]);
      for (let k = 0; k < SECTORS; k += 1) { this.smoothed[k] = keep * this.smoothed[k] + (1 - keep) * outEstimates[k]; outEstimates[k] = this.smoothed[k]; }
    }
    outMission[0] = mission[0]; outMission[1] = mission[1];
    // 1. Object permanence.
    if (mission[1] > 0) { this.flagAngle = mission[0] * Math.PI; this.flagSize = mission[1]; this.flagAge = 0; }
    else if (this.flagAge < o.persistTicks) {
      this.flagAge += 1; this.flagAngle -= turn;
      outMission[0] = clamp(this.flagAngle / Math.PI, -1, 1);
      outMission[1] = Math.max(0.05, this.flagSize * Math.pow(0.985, this.flagAge));
    }
    // The captain names a place to go when nothing is in sight.
    if (this.captain) {
      const said = [0, 0];
      if (this.captain.advise(this.x, this.y, this.heading, outEstimates, outMission, mission[1] > 0, said)) { outMission[0] = said[0]; outMission[1] = said[1]; }
    }
    // 2. Inhibition of return, only while searching (no flag in sight or remembered).
    if (o.inhibition > 0 && outMission[1] === 0) {
      for (let k = 0; k < SECTORS; k += 1) {
        const a = this.heading + SECTOR_ANGLES[k], seen = this.visits.get(this.key(this.x + Math.cos(a) * LOOK_AHEAD, this.y + Math.sin(a) * LOOK_AHEAD)) ?? 0;
        outEstimates[k] = Math.max(outEstimates[k], o.inhibition * Math.min(1, seen / 2));
      }
    }
    // The map captain: a waypoint on the way to the flag it knows of, or to where the flag most probably is.
    if (this.mapCaptain) {
      const said = [0, 0];
      if (this.mapCaptain.advise(this.x, this.y, this.heading, outEstimates, mission, this.wedged, said)) { outMission[0] = said[0]; outMission[1] = said[1]; }
    }
    // The escape machine's veer after a back-out wins over any captain: with no flag in sight, the waypoint the brain reads is at the
    // edge of its view on the side it decided to escape to, and the brain does the steering and the avoiding.
    const veer = this.escapeMachine?.veer ?? 0;
    if (veer !== 0 && mission[1] === 0) { outMission[0] = veer * 0.3; outMission[1] = 0.3; }
  }

  /** A commander's "that way": the bearing from the nose in radians (+ right) as the car believes it, or null; a new `key` is a new order. Only the map captain uses it. */
  hint(offNose: number | null, key: number): void {
    this.mapCaptain?.hint(offNose === null ? null : this.heading + offNose, key);
  }

  /** The planner's waypoint: bearing from the nose (radians, + right), distance (px) and a number that changes with the waypoint. */
  target(bearing: number | null, distance = 0, key = 0): void {
    this.aim = bearing;
    if (bearing === null || !this.options.face) return;
    if (key !== this.aimKey || (this.ticks - this.nearer > this.options.face.patience && distance > this.nearest - 10)) { this.aimKey = key; this.nearest = distance; this.nearer = this.ticks; this.faceDue = true; }
    else if (distance < this.nearest - 10) { this.nearest = distance; this.nearer = this.ticks; }
  }

  /** The action to take: the brain's, unless the back-out reflex has the wheel. `sensors` are the conditioned inputs the brain saw. */
  reflex(action: Action, sensors: ArrayLike<number>, deadZone = 0): Action {
    this.wanted = action;
    let out = this.backOut(action, sensors);
    if (this.knockStop > 0) { this.knockStop -= 1; out = { steer: out.steer, throttle: 0, brake: 1, reverse: 0 }; }
    if (this.adapter) {
      // Something walking up to the nose: stand and let it pass, for three seconds at most.
      const near = this.laser?.range ?? Infinity;
      if (this.options.body?.wait !== false && this.laser?.approaching && near < 40 && out.throttle > 0.02 && this.waited < 90) { this.waited += 1; out = { steer: out.steer, throttle: 0, brake: 1, reverse: 0 }; }
      else if (!this.laser?.approaching) this.waited = 0;
      // Stand a second to zero the gyro: at the dock, after each flag, and once a minute.
      if (this.options.body?.rezero !== false) {
        if (this.ticks % 1800 === 1) this.standFor = 30;
        if (this.standFor > 0) { this.standFor -= 1; out = { steer: 0, throttle: 0, brake: 1, reverse: 0 }; }
      }
      this.standing = out.throttle <= 0.02 && (out.reverse ?? 0) <= 0.02 && !out.pivot ? this.standing + 1 : 0;
      const motor = this.adapter.compensate(out);
      this.adapter.commanded(motor);
      return motor;
    }
    if (!this.options.deadZoneComp || deadZone <= 0) return out;
    const lift = (v: number): number => (v > 0.02 ? Math.min(1, deadZone + (1 - deadZone) * v) : v);
    return { ...out, throttle: lift(out.throttle), reverse: out.reverse === undefined ? out.reverse : lift(out.reverse) };
  }

  private backOut(action: Action, sensors: ArrayLike<number>): Action {
    if (!this.options.reflex) return action;
    if (this.escapeMachine) {
      const speed = sensors[11] * this.fullSpeed, front = Math.max(sensors[5], sensors[6], sensors[7]);
      const water = this.options.avoidWater === true && sensors[14] < -0.85 && (action.throttle > 0.05 || speed > 4);
      const trigger = water ? "water" : (speed < 4 && front > 0.92) ? "front blocked" : null;
      const before = this.escapeMachine.state, out = this.escapeMachine.step(action, sensors, trigger);
      if (before === "drive" && out) { this.captain?.deadEnd(this.x, this.y, this.heading); this.mapCaptain?.deadEnd(this.x, this.y, this.heading); }
      return out ?? action;
    }
    if (this.turning > 0) {
      const phase = Math.floor((120 - this.turning) / 20) % 2; this.turning -= 1;
      return phase === 0 ? { steer: this.turnSide, throttle: 0, brake: 0, reverse: 0.8 } : { steer: -this.turnSide, throttle: 0.7, brake: 0, reverse: 0 };
    }
    if (this.backing > 0) { this.backing -= 1; return { steer: this.backSteer, throttle: 0, brake: 0, reverse: 0.7 }; }
    if (this.unstick?.busy) { const out = this.unstick.step(Math.max(sensors[5], sensors[6], sensors[7]), this.yawRate); if (out) return out; }
    const speed = sensors[11] * this.fullSpeed, front = Math.max(sensors[5], sensors[6], sensors[7]);
    const water = this.options.avoidWater === true && sensors[14] < -0.85 && (action.throttle > 0.05 || speed > 4);
    const pushing = this.pressedTicks >= BUMPER_HOLD && action.throttle > 0.05;
    // The body model says it is going nowhere: back out, whatever the camera shows (a root, a branch across one wheel).
    const jammed = this.adapter?.stuck === true && !this.jamBacked && this.ticks > 30;
    this.jamBacked = this.adapter?.stuck === true;
    // Do not make this wait for more evidence: tried (hold 0.4 s, rest after backing, laser or sonar must agree), and it
    // lost a third of the flags in a room, with more crashes.
    if ((speed < 4 && front > 0.92 && this.ticks > 20) || water || pushing || jammed) {
      this.pressedTicks = 0;
      this.backReason = water ? "water" : pushing ? "bumper" : jammed ? this.adapter!.why : "view blocked";
      this.captain?.deadEnd(this.x, this.y, this.heading); this.mapCaptain?.deadEnd(this.x, this.y, this.heading);
      this.repeats = this.ticks - this.lastBack < 150 ? this.repeats + 1 : 0; this.lastBack = this.ticks;
      if (this.unstick) { this.unstick.start(this.ticks, sensors[15]); return this.unstick.step(front, this.yawRate) ?? action; }
      if (this.options.escape && this.repeats >= 1) { this.turning = 120; this.turnSide = (this.repeats % 2 ? 1 : -1) * -Math.sign(sensors[15] || 1); return { steer: this.turnSide, throttle: 0, brake: 0, reverse: 0.8 }; }
      this.backing = 24; this.backSteer = -Math.sign(sensors[15] || 1);
      return { steer: this.backSteer, throttle: 0, brake: 0, reverse: 0.7 };
    }
    const face = this.options.face;
    if (face && this.aim !== null) {
      if (this.faceDue) {
        this.faceDue = false;
        let closest = 0;
        for (let i = 2; i <= 10; i += 1) closest = Math.max(closest, sensors[i]);
        if (Math.abs(this.aim) > face.from && closest <= (face.open ?? 1)) this.facing = 1;
      }
      if (this.facing > 0) {
        this.facing += 1;
        // Facing it, or it will not come round (something in the way, motors not turning it): drive again.
        if (Math.abs(this.aim) < 0.35 || this.facing > 120) this.facing = 0;
        else return { steer: 0, throttle: 0, brake: 0, reverse: 0, pivot: Math.sign(this.aim) * 0.75 };
      }
    }
    this.unstick?.remember(action);
    return action;
  }
}
