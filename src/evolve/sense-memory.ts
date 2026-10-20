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
import { SECTOR_ANGLES } from "../vision/world/world";
import { Captain, type CaptainParams } from "./captain";
import { MapCaptain, type MapCaptainParams } from "./map-captain";
import { EscapeMachine, type EscapeOptions } from "./escape";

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
};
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
  constructor(readonly options: SenseMemoryOptions = DEFAULT_SENSE_MEMORY) {
    this.mapCaptain = options.mapCaptain ? new MapCaptain(options.mapCaptain) : null;
    this.escapeMachine = options.smartEscape ? new EscapeMachine(options.smartEscape === true ? undefined : options.smartEscape) : null;
    this.captain = options.captain && !this.mapCaptain ? new Captain(options.captain) : null;
  }

  reset(): void {
    this.x = 0; this.y = 0; this.heading = 0; this.steering = 0;
    this.flagAngle = 0; this.flagSize = 0; this.flagAge = Infinity;
    this.ticks = 0; this.backing = 0; this.backSteer = 1; this.visits.clear(); this.smoothed = null;
    this.blockedRun = 0; this.wedged = false; this.captain?.reset(); this.lastBack = -999; this.repeats = 0; this.turning = 0;
    this.gyroHeading = null; this.externalPose = null; this.mapCaptain?.reset(); this.pressedNow = false; this.pressedTicks = 0; this.escapeMachine?.reset();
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
  flagReached(): void { this.flagAge = Infinity; this.captain?.flagReached(); this.mapCaptain?.flagReached(this.x, this.y); }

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
    // Is the robot really going anywhere? Without a speed measurement, the only evidence is what the senses show.
    if ((o.stuckTicks ?? 0) > 0 && !speedMeasured) {
      const front = Math.max(estimates[3], estimates[4], estimates[5]);
      this.blockedRun = front > 0.92 && speed > 8 ? this.blockedRun + 1 : (this.wedged && front > 0.92 ? this.blockedRun : 0);
      this.wedged = this.blockedRun >= (o.stuckTicks ?? 0) || this.pressedTicks >= BUMPER_HOLD || (this.escapeMachine?.pressedFor ?? 0) >= (this.escapeMachine?.options.hold ?? 99);
      if (this.wedged) speed = 0;
    } else { this.wedged = false; this.blockedRun = 0; }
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
    // Frame averaging of the nine clearance sectors (the surface estimate is left as it is).
    const keep = o.smoothing ?? 0;
    if (keep > 0) {
      if (!this.smoothed) this.smoothed = Array.from({ length: SECTORS }, (_, k) => estimates[k]);
      for (let k = 0; k < SECTORS; k += 1) { this.smoothed[k] = keep * this.smoothed[k] + (1 - keep) * estimates[k]; outEstimates[k] = this.smoothed[k]; }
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

  /** The action to take: the brain's, unless the back-out reflex has the wheel. `sensors` are the conditioned inputs the brain saw. */
  reflex(action: Action, sensors: ArrayLike<number>, deadZone = 0): Action {
    const out = this.backOut(action, sensors);
    if (!this.options.deadZoneComp || deadZone <= 0) return out;
    const lift = (v: number): number => (v > 0.02 ? Math.min(1, deadZone + (1 - deadZone) * v) : v);
    return { ...out, throttle: lift(out.throttle), reverse: out.reverse === undefined ? out.reverse : lift(out.reverse) };
  }

  private backOut(action: Action, sensors: ArrayLike<number>): Action {
    if (!this.options.reflex) return action;
    if (this.escapeMachine) {
      const speed = sensors[11] * 90, front = Math.max(sensors[5], sensors[6], sensors[7]);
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
    const speed = sensors[11] * 90, front = Math.max(sensors[5], sensors[6], sensors[7]);
    const water = this.options.avoidWater === true && sensors[14] < -0.85 && (action.throttle > 0.05 || speed > 4);
    const pushing = this.pressedTicks >= BUMPER_HOLD && action.throttle > 0.05;
    if ((speed < 4 && front > 0.92 && this.ticks > 20) || water || pushing) {
      this.pressedTicks = 0;
      this.captain?.deadEnd(this.x, this.y, this.heading); this.mapCaptain?.deadEnd(this.x, this.y, this.heading);
      this.repeats = this.ticks - this.lastBack < 150 ? this.repeats + 1 : 0; this.lastBack = this.ticks;
      if (this.options.escape && this.repeats >= 1) { this.turning = 120; this.turnSide = (this.repeats % 2 ? 1 : -1) * -Math.sign(sensors[15] || 1); return { steer: this.turnSide, throttle: 0, brake: 0, reverse: 0.8 }; }
      this.backing = 24; this.backSteer = -Math.sign(sensors[15] || 1);
      return { steer: this.backSteer, throttle: 0, brake: 0, reverse: 0.7 };
    }
    return action;
  }
}
