// One headless trial of a brain with a camera, a sonar and no compass.
//
// The controller sees exactly what the real robot's controller would see:
//   * nine clearance sectors and the surface ahead, as the camera network would estimate them (here: the true
//     geometry, minus anything too thin or far for 48 x 24 pixels, plus the estimator's noise and lag);
//   * where the pink flag is in the image and how large it looks, only when it is in view, not hidden behind
//     something, and big enough to cover two pixels (otherwise 0, 0: "I see nothing");
//   * the HC-SR04's echo, with its dropouts and ghosts;
//   * its own commanded speed and last pedals (no encoders, no compass, no map, no position).
// The flag's position, the distance to it, the pose and the score are never inputs.
import { SpikingNetwork, clamp, STEP } from "../core";
import { EstimateCorruptor, NoiseSpec } from "../vision/interface";
import { gaussian, mulberry32 } from "../vision/rng";
import { ROBOT_PROFILE, MOUNT } from "../vision/robot";
import { assembleInputs } from "../vision/inputs";
import { worldDomain, WorldEpisode } from "../vision/world/worldDomain";
import { KART_RADIUS, SECTORS, SURFACE_VALUE, surfaceAt } from "../vision/world/world";
import { SearchJudge, validateSearchJudge } from "../vision/world/search-judge";
import { DEFAULT_SENSE_MEMORY, SenseMemory, type SenseMemoryOptions } from "./sense-memory";
import { SolidIndex } from "./solid-index";
import { stepWalkers } from "./habitats";
import { GyroModel, LASER, LaserRanger } from "./range-sensors";
import type { Reality } from "./reality";
import type { Scenario } from "./scenario";

/** Camera focal length in pixels: a 48-pixel-wide image over a 104 degree field of view. */
export const CAMERA = { width: 48, height: 24, hfov: (104 * Math.PI) / 180 };
const FOCAL = CAMERA.width / 2 / Math.tan(CAMERA.hfov / 2);
/** The pink pennant on the flag: 7 px wide, from 28 to 46 px up (the world's flag sprite), in world pixels. */
const PENNANT = { width: 7, z0: 28.5, z1: 46 };
/** Pixels of pennant at a distance of 1 px, so that pixels = K / D^2 (before exposure). */
export const FLAG_K = FOCAL * FOCAL * PENNANT.width * (PENNANT.z1 - PENNANT.z0);
/** The tracker needs a component of at least this many pixels. */
export const FLAG_MIN_PIXELS = 2;

export type EpisodeOptions = {
  seed: number;
  /** Keep a pose trace (every `traceEvery` ticks) for drawing. */
  trace?: boolean; traceEvery?: number;
  /** Judge settings; defaults are the open world's loop / jitter guard with zero chill off. */
  judge?: Partial<import("../vision/world/search-judge").SearchJudgeSettings>;
  /** Draw per-tick sensor values for the inspector. */
  inputs?: boolean;
  /** End a trial after this many seconds with no new ground, no approach and no flag (default 25; 0 = never). */
  stallCutoffSeconds?: number;
  /** Keep every (inputs, action) pair of the trial, for lifetime learning from a successful run. */
  record?: boolean;
  /** Short-term memory in front of the brain (see sense-memory.ts): true for the defaults, or the settings; absent means the raw senses. */
  memory?: boolean | SenseMemoryOptions | SenseMemory;
  /** Called every tick with the controller's inputs and the true speed (px/s): for experiments that check a sensing estimate against the truth. */
  /** Driver school: the mission inputs come from the true position of the nearest flag (a captain who always knows where to go, a little off), whatever the camera shows. */
  /** "own": the same, but computed from where the robot believes it is (its own dead reckoning), as a planner without outside positioning would. */
  guided?: boolean | "own" | "heading";
  /** With `guided: "heading"`: the compass and gyro that the bearing comes from (default: ideal). */
  compass?: CompassOptions;
  /** With `guided`: places to pass, in this order, before heading for the flags (px). Flags themselves are taken in any order. */
  route?: readonly { x: number; y: number }[];
  onTick?: (sensors: number[], trueSpeed: number) => void;
  /** Motor commands reach the wheels this many ticks late, as over a radio link (default 0). */
  delayTicks?: number;
  /** Diagnostics only: called after each tick with the true pose, the motor command given and the front end. Never an input. */
  after?: (info: { tick: number; x: number; y: number; heading: number; action: { steer: number; throttle: number; brake: number; reverse?: number }; memory: SenseMemory | null }) => void;
  /** Experiments only: called before the controller decides, with the true state (pose, flags left, the flag the camera shows). Never an input. */
  observe?: (truth: { tick: number; x: number; y: number; heading: number; speed: number; goals: readonly { x: number; y: number }[]; seen: { x: number; y: number } | null; index: SolidIndex; world: import("../vision/world/world").WorldDef }) => void;
};

export type EpisodeResult = {
  goals: number; goalTarget: number; ticks: number; maxTicks: number; goalTicks: number[];
  crashed: boolean; crashReason?: string; collisions: number; pain: number;
  judgePenalty: number; cells: number; loopSeconds: number; jitterSeconds: number; blindReverseSeconds: number;
  /** Why the trial ended: all flags found, a crash, the time limit, ten seconds without moving, eight pinned, or the judge giving up on a run that finds nothing new. */
  endedBy?: "goals" | "crash" | "timeout" | "idle" | "pinned" | "stall";
  reverseTicks: number; idleTicks: number; path: number; net: number; turn: number; meanSpeed: number;
  firstSeenTick: number | null; visibleTicks: number; bestSize: number;
  /** Overseer: ticks spent moving within `WALL_GAP` of a wall or furniture (away from any flag it is approaching). */
  wallTicks: number;
  /** Delayed pain: seconds spent pinned (against something, going nowhere) past the grace period, how many times, and the pain they cost. */
  pinSeconds: number; pinEvents: number; pinPain: number;
  /** Times it was stuck for a second or more and then got itself out. */
  recoveries: number;
  /** Where the kart was every so often (x, y, heading), when requested. */
  trace?: number[];
  goalsAt?: { x: number; y: number }[];
  /** With `record`: the controller's inputs and the action it took at every tick. */
  samples?: { input: number[]; action: { steer: number; throttle: number; brake: number; reverse: number } }[];
};

export type FlagCue = { visible: boolean; bearing: number; size: number; pixels: number; forward: number };
const NO_CUE: FlagCue = { visible: false, bearing: 0, size: 0, pixels: 0, forward: 0 };
/**
 * The overseer's yardsticks, in world pixels (1 px = 1.1 cm; the kart's body radius is 8 px).
 * Driving with less than WALL_GAP of free space beside the body is "very close to the walls".
 * Being pinned means touching something (less than PIN_NEAR of free space) without leaving a PIN_ESCAPE disc.
 */
/** Bearing error of a guide, in radians (about 4 degrees): the captain's dead reckoning is not exact. */
const GUIDE_SIGMA = 0.07;
/**
 * A magnetic compass and a gyro, for "heading" guidance: the car is told which way (in the world) the next flag lies, not how far,
 * and must keep that bearing with what it has. The compass can be noisy, biased and jammed for stretches (then it reads nonsense);
 * the gyro drifts. `use`: "raw" trusts the compass, "gyro" only turns from the compass reading at the start, "fused" keeps the gyro
 * going and takes the compass back only while its turns agree with the gyro's (a jammed compass does not).
 */
export type CompassOptions = {
  use: "raw" | "gyro" | "fused";
  /** Radians of noise per tick on the compass. */ noise: number;
  /** Largest constant error in radians (each trial draws half to full of it, either sign). */ bias: number;
  /** Share of the time the compass is jammed, in stretches of about 8 s. */ jam: number;
  /** Radians per tick of gyro bias (a standard deviation across trials) and of gyro noise per tick. */ gyroBias: number; gyroNoise: number;
};
export const IDEAL_COMPASS: CompassOptions = { use: "raw", noise: 0, bias: 0, jam: 0, gyroBias: 0, gyroNoise: 0 };
export const WALL_GAP = 6, PIN_NEAR = 4, PIN_ESCAPE = 14, PIN_GRACE_SECONDS = 1.5, PIN_RAMP_SECONDS = 6, PIN_GIVE_UP_SECONDS = 8;
/** Pain units for a pin of `seconds`: nothing inside the grace period, then growing with the square of how long it stays (capped). */
export function pinCost(seconds: number): number {
  if (seconds <= PIN_GRACE_SECONDS) return 0;
  const t = (seconds - PIN_GRACE_SECONDS) / PIN_RAMP_SECONDS;
  return Math.min(1.5, t * t);
}
/** What the controller reads when the sonar is not answering. */
const DEAD_ECHO = { range: 400 / 1.1, echo: false, strength: 0, validityOnly: true };

/** What a flag at (gx, gy) looks like from the camera: bearing and apparent size, or nothing. */
export function flagCue(index: SolidIndex, x: number, y: number, heading: number, gx: number, gy: number, flagGain: number, bearingSigmaPx: number, random: () => number, lift = 0, seeThrough = false, detectScale = 1): FlagCue {
  const z0 = PENNANT.z0 + lift, z1 = PENNANT.z1 + lift;
  const lx = x + Math.cos(heading) * MOUNT.forward, ly = y + Math.sin(heading) * MOUNT.forward;
  const dx = gx - lx, dy = gy - ly;
  const forward = dx * Math.cos(heading) + dy * Math.sin(heading), right = -dx * Math.sin(heading) + dy * Math.cos(heading);
  if (forward < 4) return NO_CUE;
  const column = CAMERA.width / 2 + (FOCAL * right) / forward;
  if (column < 1 || column > CAMERA.width - 1) return NO_CUE;
  // Rows the pennant covers, from the same pinhole model the software camera uses; the part above the top row is lost,
  // which is why a flag disappears when the robot gets close.
  const pitch = ROBOT_PROFILE.worldCamera.pitch, cosP = Math.cos(pitch), sinP = Math.sin(pitch), h = MOUNT.height;
  const rowOf = (z: number): number => CAMERA.height / 2 + (FOCAL * ((h - z) * cosP - forward * sinP)) / (forward * cosP + (h - z) * sinP);
  const rows = Math.max(0, Math.min(CAMERA.height, rowOf(z0)) - Math.max(0, rowOf(z1)));
  // Measured against the real renderer (calibration test): detected pixels are about 0.75 of the geometric area, and a
  // blob of 1-3 pixels is found only some of the time as it falls across the pixel grid.
  const pixelsFloat = ((FOCAL * PENNANT.width) / forward) * rows * 0.75 * flagGain;
  // A flag detector run on a frame `detectScale` times wider and taller (the clearance network keeps its 48 x 24) sees
  // detectScale^2 times the pixels, so it finds the flag from detectScale times as far. The size it reports stays on the
  // 48 x 24 scale, so a brain reads "small and far" as it always has.
  const found = clamp((pixelsFloat * detectScale * detectScale - 1) / 2, 0, 1);
  if (found <= 0 || random() >= found) return NO_CUE;
  const pixels = detectScale > 1 ? Math.max(0.25, pixelsFloat) : Math.max(FLAG_MIN_PIXELS, Math.round(pixelsFloat));
  // Sight line to the middle of the pennant, from the lens.
  if (!seeThrough && !index.lineOfSight(lx, ly, MOUNT.height, gx, gy, (z0 + z1) / 2)) return NO_CUE;
  const u = clamp(column + (gaussian(random) * bearingSigmaPx) / detectScale, 0.5, CAMERA.width - 0.5);
  const normalised = ((Math.floor(u * detectScale) / detectScale + 0.5 / detectScale - 0.5) / (CAMERA.width - 1)) * 2 - 1;
  const bearing = Math.atan(normalised * Math.tan(CAMERA.hfov / 2)) / Math.PI;
  const size = Math.min(1, Math.sqrt(pixels / (CAMERA.width * CAMERA.height)) * 4);
  return { visible: true, bearing, size, pixels, forward };
}

/** Scale a noise spec from simulation ticks to camera frames (the estimator only runs when a frame arrives). */
function perFrame(spec: NoiseSpec, camEvery: number): NoiseSpec {
  return { ...spec, correlationTicks: Math.max(1, spec.correlationTicks / camEvery), delayTicks: Math.round(spec.delayTicks / camEvery) };
}

export function runEpisode(brain: SpikingNetwork, scenario: Scenario, reality: Reality, options: EpisodeOptions): EpisodeResult {
  const seed = options.seed, random = mulberry32(seed * 7919 + 13);
  const maxTicks = scenario.spec.maxTicks;
  // A copy: a body that changes during the trial is written into it.
  const plant = { ...reality.plant };
  const episode = new WorldEpisode({
    seed, world: scenario.world, start: scenario.start, goals: scenario.goals, goalLimit: scenario.goals.length, maxTicks, headless: true,
    profile: ROBOT_PROFILE, sonar: reality.sonar, sonarFeedback: "echo-valid", speedFeedback: reality.speedFeedback, plant, goalRadius: 24,
  });
  const sim = episode.sim, kart = sim.kart;
  const index = new SolidIndex(sim.world, mulberry32(seed * 31 + 7));
  const judge = new SearchJudge(validateSearchJudge({ ...{ enabled: true, zeroChill: false, delaySeconds: 6, cutoffSeconds: 12, weight: 1, loopGuard: true, blindReverse: true, antiJitter: true, jitterWindowSeconds: 4, jitterWeight: 2 }, ...options.judge }));
  judge.reset(kart.x, kart.y);
  const corruptor = new EstimateCorruptor(perFrame(reality.noise, reality.camEvery), random, worldDomain.noiseScale);
  const truth = new Array(SECTORS + 1).fill(0), estimates = new Array(SECTORS + 1).fill(0), sensors = new Array(brain.inputCount).fill(0);
  let cue: FlagCue = NO_CUE, cueGoal: { x: number; y: number } | null = null;
  const memory = options.memory instanceof SenseMemory ? options.memory : options.memory ? new SenseMemory(options.memory === true ? DEFAULT_SENSE_MEMORY : options.memory) : null;
  memory?.reset();
  const conditioned = new Array(SECTORS + 1).fill(0), seenFlag = [0, 0];
  brain.reset();
  const result: EpisodeResult = {
    goals: 0, goalTarget: scenario.goals.length, ticks: 0, maxTicks, goalTicks: [], crashed: false, collisions: 0, pain: 0, judgePenalty: 0, cells: 0,
    loopSeconds: 0, jitterSeconds: 0, blindReverseSeconds: 0, reverseTicks: 0, idleTicks: 0, path: 0, net: 0, turn: 0, meanSpeed: 0, firstSeenTick: null, visibleTicks: 0, bestSize: 0,
    wallTicks: 0, pinSeconds: 0, pinEvents: 0, pinPain: 0, recoveries: 0,
  };
  if (options.trace) { result.trace = []; result.goalsAt = scenario.goals.map((g) => ({ ...g })); }
  const traceEvery = options.traceEvery ?? 3, stallCutoff = options.stallCutoffSeconds ?? 25;
  const start = { x: kart.x, y: kart.y }, startHeading = kart.heading;
  let gyroDrift = 0;
  // "heading" guidance: the world bearing of the next flag, and what the car thinks its own heading is.
  const compass = options.guided === "heading" ? options.compass ?? IDEAL_COMPASS : null;
  const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
  const cState = { started: false, last: kart.heading, aim: 0, aimGoals: -1, cBias: 0, gBias: 0, jammed: false, jamLeft: 0, junk: 0, gyro: 0, fused: 0, history: [] as { c: number; g: number }[] };
  if (compass) {
    cState.cBias = (random() < 0.5 ? -1 : 1) * compass.bias * (0.5 + random()); cState.gBias = gaussian(random) * compass.gyroBias;
    cState.jamLeft = compass.jam > 0 ? 90 + Math.floor(random() * 300) : 1e9;
  }
  // Things that walk, and the extra sensors.
  const walkers = sim.world.obstacles.filter((o) => o.walk);
  const ranger = reality.laser ? new LaserRanger(mulberry32(seed * 101 + 9), reality.sun ?? 0) : null;
  const gyroChip = reality.imu ? new GyroModel(mulberry32(seed * 103 + 3), reality.rough ?? 0) : null;
  let chipHeading = kart.heading, chipCollisions = 0;
  let passed = 0, goalsBefore = 0, speedSum = 0, previousHeading = kart.heading, idleRun = 0;
  // Pinned streak: ticks since the kart first touched something at `anchor`, and how long it has been clear of it.
  let pinTicks = 0, pinFree = 0, anchorX = 0, anchorY = 0;
  const endPin = (escaped: boolean): void => {
    const seconds = pinTicks / 30;
    if (seconds > PIN_GRACE_SECONDS) { result.pinSeconds += seconds; result.pinEvents += 1; result.pinPain = Math.min(3, result.pinPain + pinCost(seconds)); }
    if (escaped && seconds >= 1) result.recoveries += 1;
    pinTicks = 0; pinFree = 0;
  };
  let endedBy: EpisodeResult["endedBy"];
  const inFlight: { steer: number; throttle: number; brake: number; reverse?: number; pivot?: number }[] = [];
  while (!episode.done) {
    const tick = sim.status.ticks;
    if (walkers.length) stepWalkers(walkers, kart.x, kart.y);
    if (reality.change && tick === reality.change.tick) Object.assign(plant, reality.change.plant);
    // The camera delivers a frame every `camEvery` ticks; between frames the controller holds the last estimate.
    const frozen = reality.faults.cameraFreeze.some(([from, length]) => tick >= from && tick < from + length);
    if (!frozen && tick % reality.camEvery === 0 && random() >= reality.camDrop) {
      index.clearance(kart.x, kart.y, kart.heading, truth, true);
      truth[SECTORS] = SURFACE_VALUE[surfaceAt(sim.world, kart.x + Math.cos(kart.heading) * 28, kart.y + Math.sin(kart.heading) * 28)];
      corruptor.apply(truth, estimates);
      // The nearest flag still on the field that the camera can see.
      cue = NO_CUE; cueGoal = null;
      for (const g of sim.goals) {
        const c = flagCue(index, kart.x, kart.y, kart.heading, g.x, g.y, reality.flagGain, reality.bearingSigmaPx, random, reality.flagLift ?? 0, reality.flagSeeThrough ?? false, reality.flagDetectScale ?? 1);
        if (c.visible && (!cue.visible || c.forward < cue.forward)) { cue = c; cueGoal = g; }
      }
      if (cue.visible && random() < reality.flagMiss) { cue = NO_CUE; cueGoal = null; }
    }
    if (cue.visible) { result.visibleTicks += 1; result.bestSize = Math.max(result.bestSize, cue.size); if (result.firstSeenTick === null) result.firstSeenTick = tick; }
    const silent = reality.faults.sonarOut.some(([from, length]) => tick >= from && tick < from + length);
    const sensed = episode.proprioception();
    // An optical-flow sensor measures speed over the floor, with a little noise; a gyro measures the turn since the start.
    let body = reality.flowNoise ? { ...sensed, speed: sensed.speed * (1 + gaussian(random) * reality.flowNoise) } : sensed;
    if (memory && (ranger || gyroChip)) {
      const rate = Math.atan2(Math.sin(kart.heading - chipHeading), Math.cos(kart.heading - chipHeading)) * 30; chipHeading = kart.heading;
      const knocked = sim.status.collisions > chipCollisions; chipCollisions = sim.status.collisions;
      memory.sense({
        gyro: gyroChip ? gyroChip.read(rate) : 0, impact: gyroChip !== null && ((knocked && random() < (reality.knockHit ?? 0.85)) || random() < (reality.knockFalse ?? 0.002 * (reality.rough ?? 0))),
        ...(ranger && tick % LASER.cycleTicks === 0 ? { laser: ranger.read(index, kart.x, kart.y, kart.heading) } : {}),
      });
    }
    // A robot that models its body knows what it asked for (the motors may be given something else) and estimates its speed.
    if (memory?.adapter) body = { ...body, speed: clamp(memory.adapter.speed / memory.fullSpeed, -1, 1), lastSteer: clamp(memory.wanted.steer, -1, 1), lastDrive: clamp(memory.wanted.throttle - memory.wanted.brake, -1, 1) };
    if (memory && reality.gyroDrift !== undefined) { gyroDrift += gaussian(random) * reality.gyroDrift; memory.gyro(Math.atan2(Math.sin(kart.heading - startHeading), Math.cos(kart.heading - startHeading)) + gyroDrift); }
    const mission = [cue.visible ? cue.bearing : 0, cue.visible ? cue.size : 0];
    if (options.guided && sim.goals.length > 0) {
      let near = sim.goals[0], nd = Infinity;
      for (const g of sim.goals) { const d = Math.hypot(g.x - kart.x, g.y - kart.y); if (d < nd) { nd = d; near = g; } }
      const route = options.route;
      while (route && passed < route.length && Math.hypot(route[passed].x - kart.x, route[passed].y - kart.y) < 30) passed += 1;
      if (route && passed < route.length) { near = route[passed]; nd = Math.hypot(near.x - kart.x, near.y - kart.y); }
      let off = Math.atan2(near.y - kart.y, near.x - kart.x) - kart.heading + gaussian(random) * GUIDE_SIGMA;
      if (options.guided === "own" && memory) {
        // The waypoint as the planner gave it at the start (in the start's frame), seen from where the robot thinks it is now.
        const c = Math.cos(startHeading), s = Math.sin(startHeading), gx = (near.x - start.x) * c + (near.y - start.y) * s, gy = -(near.x - start.x) * s + (near.y - start.y) * c, own = memory.pose;
        off = Math.atan2(gy - own.y, gx - own.x) - own.heading;
        nd = Math.hypot(gx - own.x, gy - own.y);
      }
      if (compass) {
        // The commander's order: "that way" (the bearing from where it stood when the order was given), kept with compass and gyro.
        const turned = wrap(kart.heading - cState.last); cState.last = kart.heading;
        const gyroStep = turned + cState.gBias + gaussian(random) * compass.gyroNoise;
        cState.jamLeft -= 1;
        if (cState.jamLeft <= 0) { cState.jammed = !cState.jammed; const mean = cState.jammed ? 240 : (240 * (1 - compass.jam)) / Math.max(0.02, compass.jam); cState.jamLeft = Math.max(30, mean * (0.5 + random())); }
        cState.junk = wrap(cState.junk + gaussian(random) * 0.25);
        const reading = cState.jammed ? cState.junk : wrap(kart.heading + cState.cBias + gaussian(random) * compass.noise);
        if (!cState.started) { cState.started = true; cState.gyro = reading; cState.fused = reading; } else {
          cState.gyro = wrap(cState.gyro + gyroStep); cState.fused = wrap(cState.fused + gyroStep);
          cState.history.push({ c: reading, g: cState.gyro }); if (cState.history.length > 31) cState.history.shift();
          const past = cState.history[0], agrees = cState.history.length < 31 || Math.abs(wrap(wrap(reading - past.c) - wrap(cState.gyro - past.g))) < 0.2;
          if (agrees) cState.fused = wrap(cState.fused + 0.05 * wrap(reading - cState.fused));
        }
        if (cState.aimGoals !== sim.status.goals) { cState.aimGoals = sim.status.goals; cState.aim = Math.atan2(near.y - kart.y, near.x - kart.x); }
        const believed = compass.use === "raw" ? reading : compass.use === "gyro" ? cState.gyro : cState.fused;
        // Only a direction, no distance: it goes to the map captain as a prior over where to look, not in as a flag in the picture.
        memory?.hint(wrap(cState.aim - believed), sim.status.goals);
      } else {
      mission[0] = clamp(Math.atan2(Math.sin(off), Math.cos(off)) / Math.PI, -1, 1); mission[1] = clamp(21 / Math.max(1, nd), 0.12, 1);
      }
      // A new waypoint is one given after the last was reached; the nearer of two flags changing places is not.
      if (!compass) memory?.target(Math.atan2(Math.sin(off), Math.cos(off)), nd, passed * 64 + sim.goals.length);
    }
    if (memory) { memory.condition(estimates, mission, body.speed * (memory.adapter ? memory.fullSpeed : 90), body.lastSteer, conditioned, seenFlag, reality.speedFeedback === "measured"); mission[0] = seenFlag[0]; mission[1] = seenFlag[1]; }
    assembleInputs(worldDomain, memory ? conditioned : estimates, mission, memory?.stuck ? { ...body, speed: 0 } : body, silent ? DEAD_ECHO : episode.sonar(), brain.inputCount, sensors);
    options.observe?.({ tick, x: kart.x, y: kart.y, heading: kart.heading, speed: kart.speed, goals: sim.goals, seen: cue.visible ? cueGoal : null, index, world: sim.world });
    const decided = brain.step(sensors);
    // The brain's own decision is what is recorded for learning; the reflex may overrule it when the robot is pinned.
    if (options.record) (result.samples ??= []).push({ input: sensors.slice(), action: { steer: decided.steer, throttle: decided.throttle, brake: decided.brake, reverse: decided.reverse ?? 0 } });
    let action = memory ? memory.reflex(decided, sensors, reality.plant.deadband) : decided;
    if (options.delayTicks) { inFlight.push(action); action = inFlight.length > options.delayTicks ? (inFlight.shift() as typeof action) : { steer: 0, throttle: 0, brake: 0, reverse: 0 }; }
    const x0 = kart.x, y0 = kart.y;
    episode.step(action);
    const goalsNow = sim.status.goals;
    if (goalsNow > goalsBefore) { for (let g = goalsBefore; g < goalsNow; g += 1) result.goalTicks.push(sim.status.ticks); goalsBefore = goalsNow; cue = NO_CUE; cueGoal = null; memory?.flagReached(); }
    options.onTick?.(sensors, kart.speed);
    options.after?.({ tick, x: kart.x, y: kart.y, heading: kart.heading, action, memory });
    const moved = Math.hypot(kart.x - x0, kart.y - y0);
    result.path += moved; speedSum += Math.abs(kart.speed);
    const dh = Math.atan2(Math.sin(kart.heading - previousHeading), Math.cos(kart.heading - previousHeading)); result.turn += Math.abs(dh); previousHeading = kart.heading;
    if ((action.reverse ?? 0) > action.throttle + 0.1 || kart.speed < -0.5) result.reverseTicks += 1;
    idleRun = Math.abs(kart.speed) < 2 ? idleRun + 1 : 0; if (idleRun > 0) result.idleTicks += 1;
    // Overseer. Free space beside the body decides both questions: is it hugging the wall, and is it stuck against it?
    const gap = index.gap(kart.x, kart.y, 24);
    const touching = gap < PIN_NEAR;
    // A front bumper switch: pressed when something is right at the nose (not beside the body) while the robot drives forward.
    if (reality.bumper && memory && action.throttle > (action.reverse ?? 0) && !index.free(kart.x + Math.cos(kart.heading) * (KART_RADIUS + 3), kart.y + Math.sin(kart.heading) * (KART_RADIUS + 3), 3)) memory.bump();
    if (pinTicks > 0 && Math.hypot(kart.x - anchorX, kart.y - anchorY) > PIN_ESCAPE) { endPin(true); }
    if (touching) { if (pinTicks === 0) { anchorX = kart.x; anchorY = kart.y; } pinTicks += 1; pinFree = 0; }
    else if (pinTicks > 0) { pinTicks += 1; pinFree += 1; if (pinFree > 10) endPin(true); }
    if (pinTicks === 0 && gap < WALL_GAP && Math.abs(kart.speed) > 8) {
      // A flag that happens to stand near a wall is not the robot's fault: no charge within 45 px of one.
      let approaching = false;
      for (const g of sim.goals) if (Math.hypot(g.x - kart.x, g.y - kart.y) < 45) { approaching = true; break; }
      if (!approaching) result.wallTicks += 1;
    }
    const feedback = judge.observe(kart.x, kart.y, sim.status.ticks, cue.size, goalsNow, goalsNow >= scenario.goals.length, sim.status.collisions, {
      visualSearch: true, reverse: kart.speed < -0.5 || (action.reverse ?? 0) > action.throttle + 0.1, targetVisible: cue.visible, heading: kart.heading, drive: action.throttle - (action.reverse ?? 0),
    });
    result.judgePenalty += feedback.penalty;
    if (options.trace && sim.status.ticks % traceEvery === 0) result.trace!.push(kart.x, kart.y, kart.heading);
    if (options.inputs && sim.status.ticks === 1) void 0;
    // A robot that has stopped for ten seconds and is not reaching anything is out of the running: end the trial.
    if (idleRun > 300) { endedBy = "idle"; break; }
    // Pinned for good: it is not going to back out, and the pain it has earned is the lesson.
    if (pinTicks / 30 >= PIN_GIVE_UP_SECONDS) { endedBy = "pinned"; break; }
    // Likewise one that has covered no new ground and not neared the flag for a long time (circling, rocking): the judge
    // has already charged it, and the rest of the trial would only repeat the same loop.
    if (stallCutoff > 0 && judge.seconds >= stallCutoff && goalsNow < scenario.goals.length) { endedBy = "stall"; break; }
  }
  if (pinTicks > 0) endPin(false);
  const status = sim.status;
  result.endedBy = endedBy ?? (status.goals >= scenario.goals.length ? "goals" : status.crashed ? "crash" : "timeout");
  result.ticks = status.ticks; result.goals = status.goals; result.crashed = status.crashed; result.crashReason = status.crashReason;
  result.collisions = status.collisions; result.pain = status.pain;
  result.cells = judge.cells; result.loopSeconds = judge.looping ? judge.seconds : 0; result.jitterSeconds = judge.jitterSeconds; result.blindReverseSeconds = judge.blindReverseSeconds;
  result.net = Math.hypot(kart.x - start.x, kart.y - start.y); result.meanSpeed = speedSum / Math.max(1, status.ticks);
  void STEP;
  return result;
}
