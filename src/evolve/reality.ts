// The reality gap, as numbers that can be drawn from a distribution.
//
// A brain evolved against a perfect simulator learns the simulator. Every episode here draws a fresh "reality":
// how rough the camera's estimates are, how often a frame is lost, how late the motors answer, how weak the
// battery is, how noisy this particular HC-SR04 is. `severity` 0 is the ideal simulator, 1 is a typical cheap
// robot, 2 is a bad day (low light, flat battery, wet floor). None of this is measured from hardware; the
// ranges are plausible engineering values, and `RealityGapNote` says so wherever they are shown.
import { Random, gaussian } from "../vision/rng";
import { NOISE_LEVELS, NoiseSpec, blendNoise } from "../vision/interface";
import { HC_SR04, type SonarSpec } from "../vision/robot";
import { CAR_CHASSIS, IDEAL_PLANT, type PlantSpec } from "../vision/world/world";

export type Reality = {
  severity: number;
  /** Error of the camera's clearance estimates, in sensor units, with latency in ticks. */
  noise: NoiseSpec;
  /** Ticks between camera frames, and the chance a frame is lost and the last one held. */
  camEvery: number; camDrop: number;
  /** Multiplier on how many pixels the flag covers (exposure, white balance), and chance per frame it is missed. */
  flagGain: number; flagMiss: number;
  /** Error of the flag's pixel column, in pixels. */
  bearingSigmaPx: number;
  sonar: SonarSpec;
  plant: PlantSpec;
  /** "command" is what the real ESP32 has (no encoders); "measured" is the simulator's true speed. */
  speedFeedback: "command" | "measured";
  /** Stretches of a trial (start tick, length) when the sonar returns nothing, or the camera delivers the same frame. */
  faults: { sonarOut: [number, number][]; cameraFreeze: [number, number][] };
  /** What-if knobs for experiments (absent in every stage): the pennant raised this many px on a taller pole, and a flag seen through anything in the way. */
  flagLift?: number; flagSeeThrough?: boolean;
  /** Resolution of the flag detector relative to the 48 x 24 frame (1 = the same frame; 3.33 = a 160 x 120 colour-blob detector on the ESP32-CAM). */
  flagDetectScale?: number;
  /** An optical-flow ground sensor (see RobotKit): the speed input is the true speed with this relative noise (0.06 = 6 %). */
  flowNoise?: number;
  /** A MEMS gyro (see RobotKit): the robot knows its heading change since the start, off by a random walk of this many radians per tick. */
  gyroDrift?: number;
  /** A front bumper switch: pressed while the robot touches something and drives forward. */
  bumper?: boolean;
  /** A forward laser ranger and a gyro reporting its yaw rate (range-sensors.ts), with the daylight and the roughness of the ground they work in (0..1). */
  laser?: boolean; imu?: boolean; sun?: number; rough?: number;
  /** The accelerometer as a knock detector: share of real collisions it reports (default 0.85) and false knocks a tick (default 0.002 x roughness). */
  knockHit?: number; knockFalse?: number;
  /** The body changes in the middle of the trial (a tired motor, a twig in a wheel): from `tick` on, these values replace the plant's. */
  change?: { tick: number; plant: Partial<PlantSpec> };
};

/**
 * What the robot carries. "As built" is the ESP32-CAM robot of this repository: the flag found in the same 48 x 24 frame the
 * clearance network sees, no gyro, and a speed input that only echoes its own command. "Upgraded" adds three cheap parts, each
 * measured in the README to matter: a pink-blob detector on the camera's 160 x 120 frame (3.3 times the detection range), a MEMS
 * gyro (about 3 degrees a minute of drift once calibrated) and a PMW3901-type optical-flow sensor looking at the floor (true
 * speed, about 6 % noise).
 */
export type RobotKit = {
  flagDetector: number; gyro: boolean; flow: boolean;
  /** A collision sensor: a front bumper switch (a microswitch behind the front bumper). */
  bumper?: boolean;
  /** A forward laser ranger (time of flight), and a BMI160 gyro: see range-sensors.ts and body.ts. */
  laser?: boolean; imu?: boolean;
  /** The car being built (a motor on each side, rectangular body: world.ts, CAR_CHASSIS) instead of the original round kart. */
  car?: boolean;
  /** Map cell size the robot can afford for its map captain, in px (8 reference, 16 for the ESP32's own RAM). */
  mapCell?: number;
};
export const BASE_KIT: RobotKit = { flagDetector: 1, gyro: false, flow: false };
export const UPGRADED_KIT: RobotKit = { flagDetector: 3.33, gyro: true, flow: true };
/**
 * The lean ESP32-CAM robot: only the camera and the HC-SR04, nothing added. The sonar is its bumper: a close echo, or none just
 * after one, while driving forward is a press (escape.ts). A real bumper switch (`bumper`) stays available as an option. The camera runs at
 * QQVGA, 160 x 120 RGB565, one step above the OV2640's smallest frame: the pink-blob detector reads that frame (3.3 times the
 * flag range of 48 x 24) and the clearance network a 48 x 24 copy shrunk from it. The map captain uses 16 px cells so its maps fit
 * in the ESP32's own RAM. See docs/robot-upgrades.md for the budget.
 */
export const LEAN_KIT: RobotKit = { flagDetector: 3.33, gyro: false, flow: false, mapCell: 16 };
/** The parts the user has: the camera, the HC-SR04, a forward laser and a BMI160. No optical flow, no encoders. */
export const SENSOR_KIT: RobotKit = { flagDetector: 3.33, gyro: false, flow: false, laser: true, imu: true, mapCell: 16 };
/** The sensors robot with the car's own body and drive. */
export const CAR_KIT: RobotKit = { ...SENSOR_KIT, car: true };

/**
 * Give the reality a body of its own: another weight, wheel spacing, motors and battery. `spread` 1 covers the bodies the
 * robot is trained across; above 1 reaches bodies it never saw.
 */
export function varyBody(reality: Reality, random: Random, spread: number): Reality {
  const wide = (sigma: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, Math.exp(gaussian(random) * sigma * spread)));
  const p = reality.plant;
  reality.plant = {
    ...p,
    turnScale: wide(0.35, 0.4, 2.2),
    powerScale: wide(0.28, 0.5, 1.7) * Math.max(0.85, p.powerScale),
    steerBias: Math.max(-0.35, Math.min(0.35, gaussian(random) * 0.12 * spread)),
    deadband: Math.max(0, Math.min(0.4, between(random, 0.02, 0.06 + 0.22 * spread))),
    motorLag: Math.exp(-1 / 30 / Math.max(0.03, between(random, 0.05, 0.1 + 0.2 * spread))),
  };
  return reality;
}

/** Something happens to the body 10 to 25 seconds in: it pulls to one side, and turns and drives more weakly. */
export function changeBody(reality: Reality, random: Random): Reality {
  const p = reality.plant, side = random() < 0.5 ? -1 : 1;
  reality.change = {
    tick: 300 + Math.floor(random() * 450),
    plant: { steerBias: Math.max(-0.45, Math.min(0.45, p.steerBias + side * between(random, 0.18, 0.3))), turnScale: (p.turnScale ?? 1) * between(random, 0.55, 0.8), powerScale: p.powerScale * between(random, 0.65, 0.85) },
  };
  return reality;
}

/** Fit a robot kit to a drawn reality. */
export function applyKit(reality: Reality, kit: RobotKit | undefined): Reality {
  if (!kit) return reality;
  reality.flagDetectScale = Math.max(1, Math.min(6, kit.flagDetector));
  if (kit.flow) { reality.speedFeedback = "measured"; reality.flowNoise = 0.06; }
  if (kit.gyro) reality.gyroDrift = 0.0016;
  if (kit.bumper) reality.bumper = true;
  if (kit.laser) reality.laser = true;
  if (kit.imu) reality.imu = true;
  if (kit.car) reality.plant = { ...reality.plant, chassis: CAR_CHASSIS };
  return reality;
}
export function validateKit(raw: unknown): RobotKit {
  const k = (raw ?? {}) as Partial<RobotKit>;
  return {
    flagDetector: typeof k.flagDetector === "number" && Number.isFinite(k.flagDetector) ? Math.max(1, Math.min(6, k.flagDetector)) : 1, gyro: k.gyro === true, flow: k.flow === true,
    ...(k.bumper === true ? { bumper: true } : {}), ...(k.laser === true ? { laser: true } : {}), ...(k.imu === true ? { imu: true } : {}), ...(k.car === true ? { car: true } : {}), ...(typeof k.mapCell === "number" ? { mapCell: k.mapCell >= 12 ? 16 : 8 } : {}),
  };
}

/**
 * The ranges the drivetrain and camera flaws are drawn from. The defaults are plausible values; replace them with
 * what a real robot logged (`--reality=measured.json`) and the whole run is bred against that robot instead.
 */
export type RealityRanges = {
  /** Duty below which the motors do not turn, as a fraction (at severity 1). */
  deadband: [number, number];
  /** Motor response time constant, seconds. */
  tau: [number, number];
  /** Camera frame intervals to choose among, in 30 Hz ticks. */
  camEvery: number[];
};
export const DEFAULT_RANGES: RealityRanges = { deadband: [0.04, 0.2], tau: [0.08, 0.25], camEvery: [3, 4, 6] };

export function validateRanges(raw: unknown): RealityRanges {
  const r = raw as Partial<RealityRanges>, pair = (v: unknown, lo: number, hi: number): [number, number] => {
    if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi) || v[0] > v[1]) throw new Error(`Expected a [low, high] pair between ${lo} and ${hi}.`);
    return [v[0], v[1]];
  };
  const camEvery = r.camEvery === undefined ? DEFAULT_RANGES.camEvery : r.camEvery;
  if (!Array.isArray(camEvery) || !camEvery.length || camEvery.some((v) => !Number.isInteger(v) || v < 1 || v > 30)) throw new Error("camEvery must list whole numbers of ticks between 1 and 30.");
  return { deadband: r.deadband === undefined ? DEFAULT_RANGES.deadband : pair(r.deadband, 0, 0.5), tau: r.tau === undefined ? DEFAULT_RANGES.tau : pair(r.tau, 0.01, 1), camEvery };
}

export const IDEAL_REALITY: Reality = {
  severity: 0, noise: NOISE_LEVELS[0].spec, camEvery: 1, camDrop: 0, flagGain: 1, flagMiss: 0, bearingSigmaPx: 0, sonar: HC_SR04, plant: { ...IDEAL_PLANT }, speedFeedback: "measured", faults: { sonarOut: [], cameraFreeze: [] },
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const between = (r: Random, lo: number, hi: number): number => lo + (hi - lo) * r();

/** Draw one reality at the given severity (0 ideal, 1 typical, 2 harsh). */
export function sampleReality(random: Random, severity: number, speedFeedback: "command" | "measured" = "command", ranges: RealityRanges = DEFAULT_RANGES): Reality {
  const s = Math.max(0, Math.min(2.5, severity));
  if (s <= 0) return { ...IDEAL_REALITY, speedFeedback };
  // Camera estimate noise walks up the named ladder (clean, mild, rough, harsh, brutal) and then jitters around it.
  const level = Math.min(3.99, s * 1.5), index = Math.floor(level);
  const base = blendNoise(NOISE_LEVELS[index].spec, NOISE_LEVELS[index + 1].spec, level - index);
  const jitter = 0.7 + random() * 0.6;
  const noise: NoiseSpec = { ...base, white: base.white * jitter, correlated: base.correlated * jitter, bias: base.bias * (0.6 + random() * 0.8) };
  const sonar: SonarSpec = {
    ...HC_SR04,
    noiseBaseCm: HC_SR04.noiseBaseCm * lerp(1, between(random, 1.5, 3), Math.min(1, s)),
    noiseProportional: HC_SR04.noiseProportional * lerp(1, between(random, 1.5, 3), Math.min(1, s)),
    ghostProbability: Math.min(0.03, HC_SR04.ghostProbability * lerp(1, between(random, 2, 8), Math.min(1, s))),
    soundScaleSigma: HC_SR04.soundScaleSigma * lerp(1, 2, Math.min(1, s)),
    threshold: HC_SR04.threshold * lerp(1, between(random, 1, 2), Math.min(1, s)),
    lobeSigmaDeg: HC_SR04.lobeSigmaDeg + gaussian(random) * 1.5 * Math.min(1, s),
  };
  // Drivetrain: dead zone at low duty, first-order motor response (tau 0.08-0.25 s at severity 1), unequal sides, a sagging battery.
  const tau = Math.max(0.02, between(random, ranges.tau[0], ranges.tau[1]) * Math.min(1.4, s));
  const plant: PlantSpec = {
    steerGain: 1 + gaussian(random) * 0.07 * s,
    steerBias: gaussian(random) * 0.045 * s,
    powerScale: Math.max(0.55, 1 - Math.abs(gaussian(random)) * 0.12 * s - 0.04 * s),
    brakeScale: Math.max(0.5, 1 - Math.abs(gaussian(random)) * 0.1 * s),
    deadband: Math.min(0.35, between(random, ranges.deadband[0], ranges.deadband[1]) * Math.min(1.3, s)),
    motorLag: Math.exp(-1 / 30 / tau),
    delayTicks: Math.round(random() * 2.5 * Math.min(1.5, s)),
    gripScale: Math.max(0.6, 1 - Math.abs(gaussian(random)) * 0.1 * s),
    dragScale: 1 + Math.abs(gaussian(random)) * 0.15 * s,
  };
  const isDefaultFrames = ranges.camEvery.length === 3 && ranges.camEvery[0] === 3 && ranges.camEvery[1] === 4 && ranges.camEvery[2] === 6;
  const camEvery = s < 0.3 ? 1 : isDefaultFrames ? (random() < 0.5 ? 3 : random() < 0.6 ? 4 : 6) : ranges.camEvery[Math.floor(random() * ranges.camEvery.length)];
  const reality: Reality = {
    severity: s, noise, sonar, plant, speedFeedback, camEvery,
    camDrop: Math.min(0.3, between(random, 0, 0.1) * s),
    flagGain: Math.max(0.35, 1 + gaussian(random) * 0.22 * s),
    flagMiss: Math.min(0.4, between(random, 0.01, 0.1) * s),
    bearingSigmaPx: between(random, 0.25, 0.8) * Math.min(1.5, s),
    faults: { sonarOut: [], cameraFreeze: [] },
  };
  // From a rough day upward, a sensor sometimes goes quiet for a few seconds (a loose wire, a dropped frame stream). Drawn last,
  // so nothing about a milder reality changes.
  if (s >= 1.2) {
    const stretch = (): [number, number][] => random() < 0.4 ? Array.from({ length: 1 + Math.floor(random() * 2) }, () => [90 + Math.floor(random() * 700), 45 + Math.floor(random() * 120)] as [number, number]) : [];
    reality.faults = { sonarOut: stretch(), cameraFreeze: stretch() };
  }
  return reality;
}

export const RealityGapNote = "Reality is a distribution of plausible values, not a measurement of any one robot: wheel dead zone, motor lag, battery sag, sensor noise, frame rate and lighting are drawn per episode.";
