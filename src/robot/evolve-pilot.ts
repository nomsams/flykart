// An Evolve brain driving the 3D robot, behind the same front end it was bred with.
//
// Evolve breeds a brain behind a front end (src/evolve/sense-memory.ts): the flag remembered when it leaves the picture, a
// back-out reflex, a stuck check, dead-zone compensation, a water reflex, an escape turn, and a captain (heuristic, or the map
// captain with Bayesian search). In the 3D robot habitat the same brain used to get raw inputs, with a flag cue of a different
// scale and a camera of a different width, so what it did there said little about what it had learned. This pilot gives it the
// Evolve front end and the Evolve flag detector on the 3D camera's 160 x 120 frame, for one of three robots:
//   base      as built: the flag found at the reach of the 48 x 24 frame, speed = the command, odometry from the commands
//   lean      the lean ESP32-CAM: camera at 160 x 120 (the flag found 3.3 times as far), HC-SR04, a collision sensor; no gyro,
//             no flow sensor, so odometry is still from the commands; map cells of 16 px to fit the ESP32's RAM
//   upgraded  + a gyro (heading with 3 degrees a minute of drift) and an optical-flow sensor (true speed, 6 % noise)
//   sensors   lean + a forward laser and a BMI160 gyro, with the body layer (evolve/body.ts) that learns how this body drives
//   car       the sensors robot as the car being built: its own speed and turning model, and out of a jam by its own path and a spin
import type { Action, SpikingNetwork } from "../core";
import { gaussian, mulberry32 } from "../vision/rng";
import { CM_PER_PIXEL } from "../vision/robot";
import { worldDomain } from "../vision/world/worldDomain";
import { DEFAULT_CAPTAIN } from "../evolve/captain";
import { detectFlag, type DetectedFlag } from "../evolve/flag-detector";
import { DEFAULT_MAP_CAPTAIN } from "../evolve/map-captain";
import { BASE_KIT, CAR_KIT, LEAN_KIT, SENSOR_KIT, UPGRADED_KIT, type RobotKit } from "../evolve/reality";
import { GyroModel } from "../evolve/range-sensors";
import { DEFAULT_SENSE_MEMORY, SenseMemory, type SenseMemoryOptions } from "../evolve/sense-memory";

/**
 * Evolve's kart steers like a car: while it reverses, a steering command turns the heading the other way round. The 3D robot is a
 * skid-steer machine: its yaw is the difference of its wheel speeds, whichever way it travels, so the same steering command turns
 * it the same way in reverse as forward. A brain bred in the kart (and the front end's own back-out, which counts on it) reverses
 * toward the wrong side on the robot unless the steering is flipped for the motors while it reverses.
 */
export function kartToSkidSteer(action: Action): Action {
  return (action.reverse ?? 0) > 0.05 ? { ...action, steer: -action.steer } : action;
}

export type PilotKitName = "base" | "lean" | "upgraded" | "sensors" | "car";
export type PilotCaptain = "map" | "heuristic" | "none";
export const PILOT_KITS: Record<PilotKitName, { kit: RobotKit; title: string }> = {
  base: { kit: BASE_KIT, title: "As built: flag at 48 x 24 reach, speed = command" },
  lean: { kit: LEAN_KIT, title: "Lean ESP32-CAM: camera 160 x 120, HC-SR04, collision sensor" },
  upgraded: { kit: UPGRADED_KIT, title: "Upgraded: + gyro + optical-flow sensor" },
  sensors: { kit: SENSOR_KIT, title: "Laser + gyro: lean ESP32-CAM, forward laser, BMI160" },
  car: { kit: CAR_KIT, title: "Car: laser + gyro, spins out of jams" },
};
/** Metres per Evolve world pixel. */
const M = CM_PER_PIXEL / 100;
const NO_FLAG: DetectedFlag = { visible: false, bearing: 0, size: 0, pixels: 0, column: 0 };

export type PilotInput = {
  /** The clearance network's nine sectors and the surface, as the 3D camera estimates them. */
  estimates: ArrayLike<number>;
  /** The latest 160 x 120 RGBA camera frame, and whether it arrived since the last step (frames come at the camera's rate). */
  frame: ArrayLike<number> | null; frameFresh: boolean;
  /** The camera's horizontal field of view in degrees. */
  hfovDeg: number;
  /** The command speed (-1..1, as the brain's speed input), last steering and drive. */
  body: { speed: number; lastSteer: number; lastDrive: number };
  sonar: { closeness: number; echo: boolean };
  /** The front bumper switch is pressed (the robot touches something while driving forward). */
  bumped: boolean;
  /** The robot's own pose estimate from its commands (metres, radians). */
  odometry: { x: number; z: number; heading: number };
  /** The truth, for the upgraded robot's gyro and flow sensor only (never an input otherwise). */
  truth: { heading: number; speed: number };
  /** Motor dead zone, as a share of full drive. */
  deadband: number;
  /** A new forward laser reading in Evolve px (null: no answer); absent when there is none this tick. */
  laser?: number | null;
};
export type PilotStep = { /** The escape machine's state and why it last fired ("" when the escape is the plain back-out). */ escape: string; action: Action; sensors: number[]; flag: DetectedFlag; waypoint: { x: number; z: number } | null; goal: { x: number; z: number } | null; stuck: boolean };

/** Front-end settings for a robot and a captain (the captain's map cell and detector follow the robot). */
export type PilotEscape = "plain" | "machine";
export function pilotMemory(kitName: PilotKitName, captain: PilotCaptain, escape: PilotEscape = "plain"): SenseMemoryOptions {
  const kit = PILOT_KITS[kitName].kit;
  return {
    // The escape turn only when the robot measures its speed (see cases.ts, memoryOf).
    ...DEFAULT_SENSE_MEMORY, escape: kit.flow,
    ...(captain === "map" ? { mapCaptain: { ...DEFAULT_MAP_CAPTAIN, detector: kit.flagDetector, ...(kit.mapCell ? { cell: kit.mapCell } : {}) } } : {}),
    ...(captain === "heuristic" ? { captain: DEFAULT_CAPTAIN } : {}),
    ...(escape === "machine" ? { smartEscape: true } : {}),
    ...(kit.laser || kit.imu ? { body: { adapt: true, ...(kit.car ? { car: true } : {}) } } : {}),
    ...(kit.car ? { unstick: "pivot" as const } : {}),
  };
}

export class EvolvePilot {
  readonly memory: SenseMemory;
  readonly kit: RobotKit;
  private flag: DetectedFlag = NO_FLAG;
  private readonly conditioned = new Array(10).fill(0);
  private readonly seen = [0, 0];
  private sensors: number[] = new Array(19).fill(0);
  private start: { heading: number } | null = null;
  private drift = 0; private random = mulberry32(17);
  private x = 0; private y = 0;
  private chip = new GyroModel(mulberry32(23)); private chipHeading: number | null = null;
  constructor(readonly kitName: PilotKitName, readonly captain: PilotCaptain, readonly escape: PilotEscape = "plain") {
    this.kit = PILOT_KITS[kitName].kit;
    this.memory = new SenseMemory(pilotMemory(kitName, captain, escape));
  }

  reset(): void { this.memory.reset(); this.flag = NO_FLAG; this.start = null; this.drift = 0; this.random = mulberry32(17); this.x = 0; this.y = 0; this.chip = new GyroModel(mulberry32(23)); this.chipHeading = null; }

  step(controller: SpikingNetwork, input: PilotInput): PilotStep {
    const adapter = this.memory.adapter;
    if (adapter) {
      // The motors' dead zone as the 3D robot is set (on the real robot the calibration routine measures it).
      adapter.deadband = input.deadband;
      const rate = this.chipHeading === null ? 0 : Math.atan2(Math.sin(input.truth.heading - this.chipHeading), Math.cos(input.truth.heading - this.chipHeading)) * 30;
      this.chipHeading = input.truth.heading;
      this.memory.sense({ gyro: this.chip.read(rate), ...(input.laser !== undefined ? { laser: input.laser } : {}) });
    }
    // The flag, by Evolve's detector, on each new camera frame; held between frames as the robot holds its last estimate.
    if (input.frameFresh) {
      this.flag = input.frame ? detectFlag(input.frame, 160, 120, (input.hfovDeg * Math.PI) / 180, this.kit.flagDetector > 1 ? 2 : 22, 4) : NO_FLAG;
    }
    const mission = this.flag.visible ? [this.flag.bearing, this.flag.size] : [0, 0];
    // Speed and pose: the upgraded robot measures them, the others know only their commands.
    const measured = this.kit.flow, dt = 1 / 30;
    const speedPx = measured ? (input.truth.speed / M) * (1 + gaussian(this.random) * 0.06) : input.body.speed * 90;
    if (this.kit.gyro) {
      this.start ??= { heading: input.truth.heading };
      this.drift += gaussian(this.random) * 0.0016;
      const heading = Math.atan2(Math.sin(input.truth.heading - this.start.heading), Math.cos(input.truth.heading - this.start.heading)) + this.drift;
      this.x += Math.cos(heading) * speedPx * dt; this.y += Math.sin(heading) * speedPx * dt;
      this.memory.odometry(this.x, this.y, heading);
    } else if (!adapter) this.memory.odometry(input.odometry.x / M, input.odometry.z / M, input.odometry.heading);
    if (input.bumped && this.kit.bumper) this.memory.bump();
    this.memory.condition(input.estimates, mission, speedPx, input.body.lastSteer, this.conditioned, this.seen, measured);
    const body = adapter
      ? { speed: adapter.speed / this.memory.fullSpeed, lastSteer: this.memory.wanted.steer, lastDrive: this.memory.wanted.throttle - this.memory.wanted.brake }
      : { speed: this.memory.stuck ? 0 : measured ? speedPx / 90 : input.body.speed, lastSteer: input.body.lastSteer, lastDrive: input.body.lastDrive };
    if (this.sensors.length !== controller.inputCount) this.sensors = new Array(controller.inputCount).fill(0);
    worldDomain.sensors(this.conditioned, this.seen, body, this.sensors);
    if (controller.inputCount > 17) { this.sensors[17] = input.sonar.closeness; this.sensors[18] = input.sonar.echo ? 1 : 0; }
    const decided = controller.step(this.sensors);
    const action = this.memory.reflex(decided, this.sensors, input.deadband);
    const captain = this.memory.mapCaptain;
    // The map captain works in its own frame: the dock frame for a gyro, the world frame for command odometry.
    const toWorld = (p: { x: number; y: number } | null): { x: number; z: number } | null => {
      if (!p) return null;
      if (!this.kit.gyro && !adapter) return { x: p.x * M, z: p.y * M };
      // The body layer's map starts at the dock, like the gyro robot's, but from its own dead reckoning.
      if (adapter) { const own = this.memory.pose, h = input.truth.heading - own.heading, c = Math.cos(h), s = Math.sin(h); return { x: input.odometry.x + ((p.x - own.x) * c - (p.y - own.y) * s) * M, z: input.odometry.z + ((p.x - own.x) * s + (p.y - own.y) * c) * M }; }
      const h0 = this.start?.heading ?? 0, ox = input.odometry.x - this.x * M * Math.cos(h0) + this.y * M * Math.sin(h0), oz = input.odometry.z - this.x * M * Math.sin(h0) - this.y * M * Math.cos(h0);
      return { x: ox + (p.x * Math.cos(h0) - p.y * Math.sin(h0)) * M, z: oz + (p.x * Math.sin(h0) + p.y * Math.cos(h0)) * M };
    };
    const machine = this.memory.escapeMachine, escape = machine ? (machine.state === "back" ? `backing out (${machine.lastReason})` : machine.veer ? "veering " + (machine.veer > 0 ? "right" : "left") : "") : "";
    return { escape, action, sensors: this.sensors, flag: this.flag, waypoint: toWorld(captain?.waypoint ?? null), goal: toWorld(captain?.goalPoint ?? null), stuck: this.memory.stuck };
  }
}
