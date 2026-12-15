import { impactSeverity } from "./impact";

export type Vec = { x: number; y: number };
export type Action = { steer: number; throttle: number; brake: number; reverse?: number; /** Spin on the spot (positive: to the right); only a car with its own chassis model can. */ pivot?: number };
export type Sensors = number[];
export type TrackId = "grand-loop" | "switchback" | "zigzag" | "hairpin" | "oval-sprint" | "sharp-turn" | "deep-hairpin" | "chicane" | "corkscrew" | "mountain-pass" | "tight-corners" | "grand-prix" | "castle-run" | "needle-eye" | "rainbow-rally";
export type TrackRef = TrackDefinition | TrackId;
export type PhysicsConfig = {
  wallsEnabled: boolean;
  /** Continuous ordered laps before completion (1..5). */
  lapTarget?: number;
  /** Scale collision teaching cost by pre-impact relative speed. */
  impactPain?: boolean;
  adaptiveTimeLimit?: boolean;
  maxAdaptiveExtensions?: number;
  checkpointCount?: number;
  ruthlessCulling?: boolean;
  cullWindowTicks?: number;
  minProgressPerWindow?: number;
  cullPatience?: number;
  /** Fractional episode-to-episode variation applied to grip, engine force,
   * and steering response during evaluation. Zero keeps exact base physics. */
  domainRandomization?: number;
  gripScale?: number;
  engineScale?: number;
  steeringScale?: number;
  /**
   * Keep contact as a sensor/reward event without applying rigid-body
   * separation or momentum transfer. This is useful when many candidates are
   * evaluated in one visual scene: they can overlap, pay the same contact
   * penalty, and continue driving instead of forming a traffic jam.
   */
  softCollisions?: boolean;
};

export type TrackDefinition = {
  id: TrackId;
  name: string;
  points: Vec[];
  width: number;
  segmentLengths: number[];
  cumulativeLengths: number[];
  length: number;
};

export const TRACK_WIDTH = 112;
export const CAR_LENGTH = 24;
export const CAR_WIDTH = 14;
export const CAR_COLLISION_DIAMETER = Math.hypot(CAR_LENGTH, CAR_WIDTH) * 0.78;
export const LANE_SPACING = 32;
export const STEP = 1 / 30;
export const MAX_TICKS = 1500;
export const TAU = Math.PI * 2;
export const CHECKPOINT_COUNT = 8;
export const ADAPTIVE_REWARD_WINDOW_TICKS = 300;
export const MAX_ADAPTIVE_EXTENSIONS = 6;
export const CLOSE_PROXIMITY_DISTANCE = CAR_COLLISION_DIAMETER * 2.75;
export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = { wallsEnabled: true, adaptiveTimeLimit: false, maxAdaptiveExtensions: MAX_ADAPTIVE_EXTENSIONS };

export function requestedLaps(config: PhysicsConfig): number {
  return Number.isFinite(config.lapTarget) ? clamp(Math.floor(config.lapTarget!), 1, 5) : 1;
}

export function progressPerSecond(progress: number, ticks: number): number {
  return progress / Math.max(STEP, Math.max(1, ticks) * STEP);
}

/**
 * Score lap pace without rewarding an early death. Incomplete attempts are
 * charged the complete lap-time budget; only a finished lap earns credit for
 * completing sooner than that budget.
 */
export function progressPerLapTime(progress: number, ticks: number, finished = false, lapTimeTicks = MAX_TICKS): number {
  const denominatorTicks = finished ? Math.max(1, ticks) : Math.max(1, lapTimeTicks);
  return clamp(progress, 0, 1) / (denominatorTicks * STEP);
}

export function adaptiveTimeLimitForExtensions(extensionCount: number): number {
  return MAX_TICKS * (1 + clamp(Math.floor(extensionCount), 0, MAX_ADAPTIVE_EXTENSIONS));
}

function createTrack(id: TrackId, name: string, points: Vec[], width = TRACK_WIDTH): TrackDefinition {
  const segmentLengths = points.map((point, index) => Math.hypot(point.x - points[(index + 1) % points.length].x, point.y - points[(index + 1) % points.length].y));
  const cumulativeLengths: number[] = [0];
  segmentLengths.forEach((segmentLength) => cumulativeLengths.push(cumulativeLengths[cumulativeLengths.length - 1] + segmentLength));
  return { id, name, points, width, segmentLengths, cumulativeLengths, length: cumulativeLengths[cumulativeLengths.length - 1] };
}

export const TRACKS: TrackDefinition[] = [
  createTrack("grand-loop", "Grand loop", [
    { x: -310, y: -100 }, { x: -205, y: -165 }, { x: -30, y: -185 },
    { x: 170, y: -155 }, { x: 305, y: -65 }, { x: 315, y: 70 },
    { x: 195, y: 155 }, { x: 5, y: 180 }, { x: -190, y: 145 },
    { x: -315, y: 50 },
  ]),
  createTrack("switchback", "Switchback", [
    { x: -325, y: -120 }, { x: -205, y: -185 }, { x: 45, y: -185 },
    { x: 300, y: -120 }, { x: 330, y: -20 }, { x: 90, y: 20 },
    { x: -160, y: 30 }, { x: -285, y: 105 }, { x: -130, y: 180 },
    { x: 135, y: 175 }, { x: 320, y: 105 }, { x: 275, y: 20 },
    { x: 30, y: -20 }, { x: -220, y: -35 },
  ]),
  createTrack("zigzag", "Zigzag", [
    { x: -325, y: -80 }, { x: -245, y: -175 }, { x: -40, y: -135 },
    { x: 100, y: -205 }, { x: 290, y: -135 }, { x: 325, y: -10 },
    { x: 180, y: 55 }, { x: 300, y: 150 }, { x: 115, y: 190 },
    { x: -65, y: 125 }, { x: -210, y: 190 }, { x: -330, y: 95 },
  ]),
  createTrack("hairpin", "Hairpin", [
    { x: -205, y: -155 }, { x: 180, y: -155 }, { x: 230, y: -145 }, { x: 270, y: -115 },
    { x: 300, y: -70 }, { x: 315, y: -15 }, { x: 310, y: 40 }, { x: 285, y: 90 },
    { x: 245, y: 125 }, { x: 185, y: 150 }, { x: -180, y: 150 }, { x: -235, y: 135 },
    { x: -280, y: 105 }, { x: -310, y: 60 }, { x: -325, y: 5 }, { x: -320, y: -50 },
    { x: -295, y: -100 }, { x: -250, y: -135 },
  ]),
  createTrack("oval-sprint", "Oval sprint", [
    { x: -325, y: -125 }, { x: -235, y: -190 }, { x: 160, y: -190 }, { x: 315, y: -105 },
    { x: 325, y: 95 }, { x: 215, y: 180 }, { x: -180, y: 180 }, { x: -325, y: 90 },
  ]),
  createTrack("sharp-turn", "Sharp turn", [
    { x: -330, y: -145 }, { x: 225, y: -145 }, { x: 295, y: -90 }, { x: 295, y: 125 },
    { x: 240, y: 165 }, { x: -285, y: 165 }, { x: -345, y: 105 }, { x: -345, y: -85 },
  ]),
  createTrack("deep-hairpin", "Deep hairpin", [
    { x: -210, y: -150 }, { x: 170, y: -150 }, { x: 235, y: -145 }, { x: 285, y: -120 },
    { x: 320, y: -65 }, { x: 325, y: 5 }, { x: 300, y: 70 }, { x: 245, y: 120 },
    { x: 170, y: 145 }, { x: 95, y: 120 }, { x: -190, y: 100 }, { x: -245, y: 95 },
    { x: -295, y: 65 }, { x: -325, y: 10 }, { x: -325, y: -55 }, { x: -295, y: -110 },
    { x: -245, y: -145 },
  ]),
  createTrack("chicane", "Chicane", [
    { x: -340, y: -160 }, { x: -270, y: -205 }, { x: -150, y: -190 }, { x: -50, y: -115 },
    { x: 50, y: -60 }, { x: 150, y: -95 }, { x: 250, y: -170 }, { x: 325, y: -105 },
    { x: 340, y: -15 }, { x: 285, y: 55 }, { x: 190, y: 35 }, { x: 100, y: 90 },
    { x: 20, y: 180 }, { x: -100, y: 205 }, { x: -210, y: 155 }, { x: -300, y: 190 },
    { x: -350, y: 110 }, { x: -300, y: 30 }, { x: -345, y: -25 },
  ]),
  createTrack("corkscrew", "Corkscrew", [
    { x: -315, y: -125 }, { x: -250, y: -195 }, { x: -105, y: -215 }, { x: 20, y: -165 },
    { x: 80, y: -75 }, { x: 190, y: -35 }, { x: 300, y: -80 }, { x: 335, y: 10 },
    { x: 285, y: 90 }, { x: 200, y: 70 }, { x: 140, y: 125 }, { x: 185, y: 195 },
    { x: 70, y: 215 }, { x: -30, y: 165 }, { x: -115, y: 100 }, { x: -210, y: 145 },
    { x: -325, y: 95 }, { x: -340, y: 10 }, { x: -275, y: -45 },
  ]),
  createTrack("mountain-pass", "Mountain pass", [
    { x: -340, y: -120 }, { x: -285, y: -195 }, { x: -180, y: -145 }, { x: -80, y: -215 },
    { x: 30, y: -150 }, { x: 130, y: -215 }, { x: 260, y: -160 }, { x: 335, y: -75 },
    { x: 280, y: -10 }, { x: 335, y: 65 }, { x: 255, y: 145 }, { x: 320, y: 190 },
    { x: 185, y: 215 }, { x: 85, y: 155 }, { x: -20, y: 215 }, { x: -135, y: 155 },
    { x: -255, y: 205 }, { x: -340, y: 135 }, { x: -290, y: 55 }, { x: -350, y: 10 },
  ]),
  createTrack("tight-corners", "Tight corners", [
    { x: -315, y: -170 }, { x: -70, y: -170 }, { x: -15, y: -125 }, { x: 55, y: -170 },
    { x: 250, y: -170 }, { x: 325, y: -100 }, { x: 315, y: -25 }, { x: 250, y: 25 },
    { x: 315, y: 85 }, { x: 280, y: 165 }, { x: 80, y: 165 }, { x: 20, y: 110 },
    { x: -55, y: 165 }, { x: -275, y: 165 }, { x: -345, y: 95 }, { x: -330, y: 20 },
    { x: -270, y: -25 }, { x: -330, y: -95 },
  ]),
  createTrack("grand-prix", "Grand Prix", [
    { x: -335, y: -120 }, { x: -250, y: -185 }, { x: -60, y: -185 }, { x: 100, y: -150 },
    { x: 290, y: -180 }, { x: 340, y: -90 }, { x: 300, y: -10 }, { x: 200, y: 20 },
    { x: 260, y: 100 }, { x: 330, y: 160 }, { x: 250, y: 210 }, { x: 60, y: 190 },
    { x: -80, y: 220 }, { x: -220, y: 175 }, { x: -335, y: 205 }, { x: -360, y: 120 },
    { x: -300, y: 60 }, { x: -350, y: -10 },
  ], 128),
  createTrack("castle-run", "Castle Run", [
    { x: -330, y: -170 }, { x: -120, y: -170 }, { x: -50, y: -110 }, { x: 40, y: -170 },
    { x: 250, y: -170 }, { x: 320, y: -105 }, { x: 260, y: -35 }, { x: 175, y: -15 },
    { x: 230, y: 60 }, { x: 310, y: 75 }, { x: 330, y: 155 }, { x: 230, y: 205 },
    { x: 90, y: 175 }, { x: 30, y: 105 }, { x: -60, y: 165 }, { x: -250, y: 165 },
    { x: -330, y: 95 }, { x: -270, y: 25 }, { x: -340, y: -40 },
  ], 104),
  createTrack("needle-eye", "Needle Eye", [
    { x: -330, y: -170 }, { x: -80, y: -170 }, { x: -20, y: -125 }, { x: -70, y: -80 },
    { x: -260, y: -80 }, { x: -310, y: -25 }, { x: -260, y: 25 }, { x: -30, y: 25 },
    { x: 45, y: 75 }, { x: -10, y: 125 }, { x: -220, y: 125 }, { x: -300, y: 180 },
    { x: -80, y: 215 }, { x: 180, y: 195 }, { x: 310, y: 130 }, { x: 280, y: 45 },
    { x: 170, y: 5 }, { x: 260, y: -45 }, { x: 325, y: -110 },
  ], 84),
  createTrack("rainbow-rally", "Rainbow Rally", [
    { x: -335, y: -150 }, { x: -230, y: -205 }, { x: -60, y: -160 }, { x: 60, y: -215 },
    { x: 220, y: -165 }, { x: 330, y: -95 }, { x: 250, y: -35 }, { x: 150, y: -60 },
    { x: 80, y: 15 }, { x: 170, y: 90 }, { x: 300, y: 75 }, { x: 340, y: 155 },
    { x: 220, y: 210 }, { x: 60, y: 170 }, { x: -20, y: 105 }, { x: -140, y: 150 },
    { x: -280, y: 220 }, { x: -345, y: 120 }, { x: -280, y: 55 },
  ], 118),
];

export const DEFAULT_TRACK = TRACKS[0];
// Kept as a point array for the original public API and existing experiments.
export const track: Vec[] = DEFAULT_TRACK.points;

export function resolveTrack(trackRef: TrackRef = DEFAULT_TRACK): TrackDefinition {
  if (typeof trackRef !== "string") return trackRef;
  const result = TRACKS.find((candidate) => candidate.id === trackRef);
  if (!result) throw new Error(`unknown track id: ${trackRef}`);
  return result;
}

export type TrackDiagnostics = {
  length: number;
  width: number;
  cornerCount: number;
  hardTurnCount: number;
  maxTurnDegrees: number;
  maxTurnSweepDegrees: number;
  averageTurnDegrees: number;
  minSegmentLength: number;
};

export function trackDiagnostics(trackRef: TrackRef = DEFAULT_TRACK): TrackDiagnostics {
  const route = resolveTrack(trackRef);
  const signedTurns = route.points.map((point, index) => {
    const previous = route.points[(index - 1 + route.points.length) % route.points.length];
    const next = route.points[(index + 1) % route.points.length];
    const incoming = Math.atan2(point.y - previous.y, point.x - previous.x);
    const outgoing = Math.atan2(next.y - point.y, next.x - point.x);
    return wrapAngle(outgoing - incoming) * 180 / Math.PI;
  });
  const turns = signedTurns.map(Math.abs);
  const hardTurns = turns.filter((turn) => turn >= 60);
  // A hairpin can be made from many gentle vertices, so the largest local
  // angle alone hides how much steering is required. Start after a straight
  // section when possible and accumulate contiguous turns in the same
  // direction; this reports a useful sweep without counting both sides of a
  // whole closed lap as one corner.
  const turnSamples = signedTurns.map((turn, index) => ({
    turn,
    // Sparse route definitions represent long straights as one segment, so
    // they may have no explicit zero-angle vertex. Treat either side of a
    // long segment as a sweep boundary as well.
    isStraight: Math.abs(turn) < 4
      || route.segmentLengths[index] >= 180
      || route.segmentLengths[(index - 1 + route.points.length) % route.points.length] >= 180,
  }));
  const straightIndex = turnSamples.findIndex((sample) => sample.isStraight);
  const orderedTurns = straightIndex >= 0
    ? [...turnSamples.slice(straightIndex + 1), ...turnSamples.slice(0, straightIndex + 1)]
    : turnSamples;
  let activeDirection = 0;
  let activeSweep = 0;
  let maxTurnSweep = 0;
  orderedTurns.forEach((sample) => {
    const magnitude = Math.abs(sample.turn);
    const direction = Math.sign(sample.turn);
    if (sample.isStraight || magnitude < 4 || direction === 0) {
      maxTurnSweep = Math.max(maxTurnSweep, activeSweep);
      activeDirection = 0;
      activeSweep = 0;
    } else if (activeDirection === direction) {
      activeSweep += magnitude;
    } else {
      maxTurnSweep = Math.max(maxTurnSweep, activeSweep);
      activeDirection = direction;
      activeSweep = magnitude;
    }
  });
  maxTurnSweep = Math.max(maxTurnSweep, activeSweep);
  return {
    length: route.length,
    width: route.width,
    cornerCount: turns.filter((turn) => turn >= 8).length,
    hardTurnCount: hardTurns.length,
    maxTurnDegrees: Math.max(...turns),
    maxTurnSweepDegrees: maxTurnSweep,
    averageTurnDegrees: turns.reduce((sum, turn) => sum + turn, 0) / turns.length,
    minSegmentLength: Math.min(...route.segmentLengths),
  };
}

export type RoadObjectKind = "stalled-car" | "barrier" | "cone" | "oil" | "wall" | "bush";

export type RewardConfig = {
  progressPerSecond: number;
  correctDirectionPerSecond: number;
  movementPerSecond: number;
  standingStillPerSecond: number;
  wrongDirectionPerSecond: number;
  reverseProgressPerSecond: number;
  offTrackPerSecond: number;
  edgePenaltyPerSecond: number;
  proximityPenaltyPerSecond: number;
  hazardPenaltyPerSecond: number;
  centerlinePerSecond?: number;
  controlChangePerSecond?: number;
  controlConflictPerSecond?: number;
  spikeEnergyPerSecond?: number;
  collision: number;
  crash: number;
  checkpoint: number;
  finish: number;
};

export const DEFAULT_REWARD_CONFIG: RewardConfig = {
  progressPerSecond: 14,
  correctDirectionPerSecond: 5.25,
  movementPerSecond: 5.2,
  standingStillPerSecond: 0.85,
  wrongDirectionPerSecond: 20.5,
  reverseProgressPerSecond: 5,
  offTrackPerSecond: 24,
  edgePenaltyPerSecond: 1.2,
  proximityPenaltyPerSecond: 1,
  hazardPenaltyPerSecond: 7.5,
  centerlinePerSecond: 5.35,
  controlChangePerSecond: 0.08,
  controlConflictPerSecond: 0.5,
  spikeEnergyPerSecond: 0.04,
  collision: 10,
  crash: 75,
  checkpoint: 100,
  finish: 300,
};

export type RewardBreakdown = {
  progress: number;
  direction: number;
  movement: number;
  standingStill: number;
  wrongDirection: number;
  reverseProgress: number;
  offTrack: number;
  edge: number;
  proximity: number;
  hazard: number;
  centerline: number;
  controlChange: number;
  controlConflict: number;
  spikeEnergy: number;
  collision: number;
  crash: number;
  checkpoint: number;
  finish: number;
  total: number;
};

export type RewardTotals = RewardBreakdown;

export const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
export const wrapAngle = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

/**
 * Rank brains for reproduction without allowing reward scale to hide route
 * mastery. A completed lap wins first, then greater coverage wins, and raw
 * reward breaks ties between brains that solved the route equally well.
 */
export function evolutionSelectionScore(progress: number, fitness: number, finished = false): number {
  return (finished ? 1_000_000_000 : 0) + clamp(progress, 0, 1) * 1_000_000 + fitness;
}

export type EvolutionCandidate = { progress: number; fitness: number; finished: boolean };

/**
 * Blend route progress with reward for parent selection. Reward is normalized
 * inside the current generation so its arbitrary scale cannot dominate the
 * slider. Completed laps remain above every incomplete candidate.
 */
export function blendedEvolutionSelectionScore(candidate: EvolutionCandidate, progressWeight: number, fitnessMin: number, fitnessMax: number): number {
  const progressShare = clamp(progressWeight, 0, 1);
  const normalizedProgress = clamp(candidate.progress, 0, 1);
  const safeMin = Number.isFinite(fitnessMin) ? fitnessMin : 0;
  const safeMax = Number.isFinite(fitnessMax) ? fitnessMax : safeMin;
  const fitnessRange = safeMax - safeMin;
  const normalizedFitness = Number.isFinite(candidate.fitness)
    ? fitnessRange > 1e-9 ? clamp((candidate.fitness - safeMin) / fitnessRange, 0, 1) : 0.5
    : 0;
  return (candidate.finished ? 2 : 0) + progressShare * normalizedProgress + (1 - progressShare) * normalizedFitness;
}

/**
 * Compare candidates lexicographically so an arbitrary reward scale can never
 * overpower route mastery. Positive means `a` is the better candidate.
 */
export function compareEvolutionCandidates(a: EvolutionCandidate, b: EvolutionCandidate): number {
  if (a.finished !== b.finished) return a.finished ? 1 : -1;
  const progressDifference = clamp(a.progress, 0, 1) - clamp(b.progress, 0, 1);
  if (progressDifference !== 0) return progressDifference;
  return a.fitness - b.fitness;
}

export function shouldAcceptEvolutionCandidate(candidate: EvolutionCandidate, incumbent?: EvolutionCandidate): boolean {
  return !incumbent || compareEvolutionCandidates(candidate, incumbent) > 0;
}
const hash = (seed: number): number => {
  const value = Math.sin(seed * 12.9898) * 43758.5453;
  return value - Math.floor(value);
};
export function physicsForEpisode(config: PhysicsConfig, seed: number, trackRef: TrackRef = DEFAULT_TRACK): PhysicsConfig {
  const route = resolveTrack(trackRef); const variation = clamp(config.domainRandomization ?? 0, 0, 0.35);
  return { ...config,
    gripScale: 1 + (hash(seed * 1.17 + route.length) * 2 - 1) * variation,
    engineScale: 1 + (hash(seed * 2.31 + route.width) * 2 - 1) * variation,
    steeringScale: 1 + (hash(seed * 3.73 + route.points.length) * 2 - 1) * variation,
  };
}
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const scale = (a: Vec, amount: number): Vec => ({ x: a.x * amount, y: a.y * amount });
const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y;
const normalize = (a: Vec): Vec => scale(a, 1 / (Math.hypot(a.x, a.y) || 1));

export type NeuronSnapshot = { spikes: number[]; outputs: number[] };
export type BrainSnapshot = {
  version: 1 | 2;
  inputCount: number;
  hiddenCount: number;
  inputWeights: number[];
  recurrentWeights: number[];
  outputWeights: number[];
  bias: number[];
  outputCount?: number;
  mutationSigma?: number;
  /** Membrane leak per tick (default 0.86, about 7 ticks of memory). The input gain scales with 1 - leak so a steady input gives the same steady voltage. */
  leak?: number;
};

export class SpikingNetwork {
  /** 17 for the original sensor vector; 19 when a sonar's two extra inputs are appended (see FlyKart Vision). */
  readonly inputCount: number;
  /** 48 for every brain the racer, Vision and the 3D habitat know; FlyKart Evolve may grow it (8 to 4096; the car size study goes past the old 512). */
  readonly hiddenCount: number;
  // Typed arrays: same doubles, same arithmetic, but flat memory the JIT can keep in registers.
  private readonly inputWeights: Float64Array;
  private readonly recurrentWeights: Float64Array;
  private readonly outputWeights: Float64Array;
  private readonly bias: Float64Array;
  /** Indices of the neurons that spiked last tick; spikes are 0/1, so only these contribute to the next sums. */
  private readonly active: Int32Array;
  private voltage: number[];
  private spikes: number[];
  private nextSpikes: number[];
  private readonly readout: number[];
  private mutationSigma = 1;
  private leak = 0.86;
  private gain = 0.22;
  private readonly snapshot: NeuronSnapshot;

  constructor(seed = Math.random(), inputCount = 17, hiddenCount = 48) {
    this.inputCount = inputCount;
    this.hiddenCount = hiddenCount;
    const random = () => hash(seed += 1.234567) * 2 - 1;
    this.active = new Int32Array(this.hiddenCount);
    this.inputWeights = Float64Array.from({ length: this.hiddenCount * this.inputCount }, () => random() * 0.8);
    this.recurrentWeights = Float64Array.from({ length: this.hiddenCount * this.hiddenCount }, () => random() * 0.16);
    // Four outputs: steer, throttle, brake, and a gated reverse request.
    // fromJSON still accepts the original three-output checkpoints.
    this.outputWeights = Float64Array.from({ length: 4 * this.hiddenCount }, () => random() * 0.5);
    this.bias = Float64Array.from({ length: this.hiddenCount }, () => random() * 0.06);
    this.voltage = new Array(this.hiddenCount).fill(0);
    this.spikes = new Array(this.hiddenCount).fill(0);
    this.nextSpikes = new Array(this.hiddenCount).fill(0);
    this.readout = [0, 0, 0, 0];
    this.snapshot = { spikes: [...this.spikes], outputs: [0, 0, 0, 0] };
  }

  clone(): SpikingNetwork {
    const result = new SpikingNetwork(0.5, this.inputCount, this.hiddenCount);
    result.inputWeights.set(this.inputWeights);
    result.recurrentWeights.set(this.recurrentWeights);
    result.outputWeights.set(this.outputWeights);
    result.bias.set(this.bias);
    result.mutationSigma = this.mutationSigma;
    result.setLeak(this.leak);
    return result;
  }

  mutate(rate: number, amount: number, seed: number): SpikingNetwork {
    const result = this.clone();
    let cursor = seed;
    const noise = () => {
      cursor += 1; const a = hash(cursor) * 2 - 1;
      cursor += 1; const b = hash(cursor) * 2 - 1;
      return Math.sqrt(-2 * Math.log(Math.max(0.0001, (a + 1) / 2))) * Math.cos(TAU * (b + 1) / 2);
    };
    result.mutationSigma = clamp(this.mutationSigma * Math.exp(noise() * 0.06), 0.5, 2);
    const change = (weights: Float64Array, layerScale: number, limit: number) => weights.forEach((value, index) => {
      if (hash(cursor += 1) < rate) weights[index] = clamp(value + noise() * amount * result.mutationSigma * layerScale, -limit, limit);
    });
    change(result.inputWeights, 1, 3); change(result.recurrentWeights, 0.45, 1.5); change(result.outputWeights, 0.75, 3); change(result.bias, 0.25, 0.8);
    return result;
  }

  crossover(partner: SpikingNetwork, seed: number, partnerProbability = 0.5): SpikingNetwork {
    const result = this.clone(); let cursor = seed;
    // Copy whole hidden-neuron units: input row, recurrent input row, bias,
    // and that neuron's contribution to every output. Flat array crossover
    // splits these coupled genes apart and usually destroys useful behavior.
    const partnerNeuron = Array.from({ length: this.hiddenCount }, () => hash(cursor += 1) < partnerProbability);
    for (let neuron = 0; neuron < this.hiddenCount; neuron += 1) {
      if (!partnerNeuron[neuron]) continue;
      const inputStart = neuron * this.inputCount;
      result.inputWeights.set(partner.inputWeights.subarray(inputStart, inputStart + this.inputCount), inputStart);
      const recurrentStart = neuron * this.hiddenCount;
      result.recurrentWeights.set(partner.recurrentWeights.subarray(recurrentStart, recurrentStart + this.hiddenCount), recurrentStart);
      result.bias[neuron] = partner.bias[neuron];
      for (let output = 0; output < 4; output += 1) result.outputWeights[output * this.hiddenCount + neuron] = partner.outputWeights[output * this.hiddenCount + neuron];
    }
    result.mutationSigma = (this.mutationSigma + partner.mutationSigma) / 2;
    result.reset(); return result;
  }

  reset(): void {
    this.voltage.fill(0); this.spikes.fill(0); this.nextSpikes.fill(0); this.readout.fill(0); this.snapshot.spikes.fill(0); this.snapshot.outputs.fill(0);
  }

  step(inputs: Sensors): Action {
    if (inputs.length !== this.inputCount || inputs.some((value) => !Number.isFinite(value))) throw new Error("invalid neural input vector");
    const hidden = this.hiddenCount, count = this.inputCount, weights = this.inputWeights, recurrent = this.recurrentWeights, active = this.active;
    // Spikes are exactly 0 or 1: adding w * 0 never changes a sum, so only last tick's spikers are visited (same result, in the same order).
    let spiking = 0;
    for (let previous = 0; previous < hidden; previous += 1) if (this.spikes[previous] !== 0) active[spiking++] = previous;
    for (let neuron = 0; neuron < hidden; neuron += 1) {
      let current = this.bias[neuron];
      const inputBase = neuron * count, recurrentBase = neuron * hidden;
      for (let input = 0; input < count; input += 1) current += weights[inputBase + input] * inputs[input];
      for (let k = 0; k < spiking; k += 1) current += recurrent[recurrentBase + active[k]] * this.spikes[active[k]];
      const voltage = this.voltage[neuron] * this.leak + current * this.gain;
      this.nextSpikes[neuron] = voltage > 0.42 ? 1 : 0;
      this.voltage[neuron] = this.nextSpikes[neuron] === 1 ? 0 : voltage;
    }
    const previousSpikes = this.spikes; this.spikes = this.nextSpikes; this.nextSpikes = previousSpikes;
    for (let output = 0; output < this.readout.length; output += 1) {
      let instantaneous = 0;
      for (let neuron = 0; neuron < this.hiddenCount; neuron += 1) { const spike = this.spikes[neuron]; if (spike !== 0) instantaneous += this.outputWeights[output * this.hiddenCount + neuron] * spike; }
      this.readout[output] = this.readout[output] * 0.72 + Math.tanh(instantaneous) * 0.28;
    }
    for (let neuron = 0; neuron < this.hiddenCount; neuron += 1) this.snapshot.spikes[neuron] = this.spikes[neuron];
    for (let output = 0; output < this.readout.length; output += 1) this.snapshot.outputs[output] = this.readout[output];
    // Reverse is deliberately gated: a neutral/legacy brain keeps reverse at zero,
    // while evolution can learn a distinct reverse signal when it is useful.
    const drive = this.readout[1] - this.readout[2];
    const throttle = clamp(drive, 0, 1); const brake = clamp(-drive, 0, 1);
    const reverse = clamp((this.readout[3] - 0.25) / 0.75, 0, 1);
    return { steer: this.readout[0], throttle: reverse > 0 ? 0 : throttle, brake, reverse };
  }

  trainActionReadout(inputs: Sensors, target: Action, learningRate = 0.015): number {
    const predicted = this.step(inputs);
    const targets = [clamp(target.steer, -1, 1), clamp(target.throttle - target.brake, -1, 1), clamp(target.brake - target.throttle, -1, 1), clamp(target.reverse ?? 0, 0, 1)];
    const predictedValues = [predicted.steer, predicted.throttle - predicted.brake, predicted.brake - predicted.throttle, predicted.reverse ?? 0];
    let loss = 0;
    for (let output = 0; output < 4; output += 1) {
      const error = targets[output] - predictedValues[output]; loss += error * error;
      for (let neuron = 0; neuron < this.hiddenCount; neuron += 1) {
        const index = output * this.hiddenCount + neuron;
        this.outputWeights[index] = clamp(this.outputWeights[index] + learningRate * error * this.spikes[neuron], -3, 3);
      }
    }
    return loss / 4;
  }

  activity(): NeuronSnapshot { return this.snapshot; }

  /** Membrane voltages carried into the next tick (0 right after a spike).
   * A read-only view for inspection tools; the simulation never uses it. */
  potentials(): readonly number[] { return this.voltage; }

  /** Membrane leak (0 to 0.98); the gain follows so that the steady-state voltage for a given input is unchanged. */
  private setLeak(leak: number): void { this.leak = clamp(leak, 0, 0.98); this.gain = this.leak === 0.86 ? 0.22 : (1 - this.leak) * (0.22 / 0.14); }

  toJSON(): BrainSnapshot {
    return { version: 2, ...(this.leak !== 0.86 ? { leak: this.leak } : {}), inputCount: this.inputCount, hiddenCount: this.hiddenCount, outputCount: 4, mutationSigma: this.mutationSigma,
      inputWeights: [...this.inputWeights], recurrentWeights: [...this.recurrentWeights], outputWeights: [...this.outputWeights], bias: [...this.bias] };
  }

  static fromJSON(snapshot: BrainSnapshot): SpikingNetwork {
    const arrays = [snapshot.inputWeights, snapshot.recurrentWeights, snapshot.outputWeights, snapshot.bias];
    const legacyInputCount = 9;
    const supportedInputCount = snapshot.version === 1 ? legacyInputCount : snapshot.inputCount === 19 ? 19 : 17;
    if (![1, 2].includes(snapshot.version) || snapshot.inputCount !== supportedInputCount || !Number.isInteger(snapshot.hiddenCount) || snapshot.hiddenCount < 8 || snapshot.hiddenCount > 4096 || (snapshot.version === 1 && snapshot.hiddenCount !== 48) || arrays.some((value) => !Array.isArray(value) || value.some((item) => !Number.isFinite(item)))) throw new Error("checkpoint format does not match this FlyKart build");
    const legacyOutputLength = snapshot.hiddenCount * 3;
    const currentOutputLength = snapshot.hiddenCount * 4;
    if (snapshot.inputWeights.length !== snapshot.inputCount * snapshot.hiddenCount || snapshot.recurrentWeights.length !== snapshot.hiddenCount ** 2 || (snapshot.outputWeights.length !== legacyOutputLength && snapshot.outputWeights.length !== currentOutputLength) || snapshot.bias.length !== snapshot.hiddenCount) throw new Error("checkpoint dimensions are invalid");
    const result = new SpikingNetwork(0.5, snapshot.version === 1 ? 17 : snapshot.inputCount, snapshot.hiddenCount);
    if (snapshot.inputCount === result.inputCount) result.inputWeights.set(snapshot.inputWeights);
    else {
      result.inputWeights.fill(0);
      for (let neuron = 0; neuron < result.hiddenCount; neuron += 1) {
        for (let input = 0; input < legacyInputCount; input += 1) result.inputWeights[neuron * result.inputCount + input] = snapshot.inputWeights[neuron * legacyInputCount + input];
      }
    }
    result.recurrentWeights.set(snapshot.recurrentWeights);
    const outputWeights = snapshot.outputWeights.length === legacyOutputLength ? [...snapshot.outputWeights, ...new Array(result.hiddenCount).fill(0)] : snapshot.outputWeights;
    result.outputWeights.set(outputWeights);
    result.bias.set(snapshot.bias);
    result.mutationSigma = clamp(snapshot.mutationSigma ?? 1, 0.5, 2);
    if (snapshot.leak !== undefined) result.setLeak(snapshot.leak);
    result.reset(); return result;
  }
}

export type MutationPopulationOptions = {
  plateauStreak?: number;
  plateauPatience?: number;
  immigrantFraction?: number;
  breedingPool?: SpikingNetwork[];
  parentCount?: number;
  /** Mate every descendant with the protected incumbent. The pool is ordered
   * by route progress and the weights define the deterministic 10-slot
   * mating schedule (for example 80/20 = eight winner slots and two runner-up
   * slots). */
  incumbentMatingPool?: SpikingNetwork[];
  incumbentMatingWeights?: number[];
  /** Additional exact elites kept after the breeding incumbent. */
  eliteNetworks?: SpikingNetwork[];
};

/**
 * Build the next generation while preserving the exact incumbent in slot 1.
 * During a plateau, the tail of the population becomes deterministic random
 * immigrants and the remaining scouts use larger mutations. This creates a
 * real escape route from a local optimum while preserving the selected
 * objective winner exactly in slot 1.
 */
export function createMutationPopulation(size: number, parent: SpikingNetwork | undefined, seed: number, rate = 0.1, amount = 0.16, options: MutationPopulationOptions = {}): SpikingNetwork[] {
  const safeSize = Math.max(1, Math.floor(size));
  const stableParent = parent?.clone() ?? new SpikingNetwork(seed);
  const plateauStreak = Math.max(0, Math.floor(options.plateauStreak ?? 0));
  const plateauPatience = Math.max(1, Math.floor(options.plateauPatience ?? 3));
  const exploring = plateauStreak >= plateauPatience;
  const immigrantFraction = clamp(options.immigrantFraction ?? 0.1, 0, 1);
  const immigrantCount = exploring ? Math.min(safeSize - 1, Math.max(1, Math.floor((safeSize - 1) * immigrantFraction))) : 0;
  const immigrantStart = safeSize - immigrantCount;
  const breedingPool = (options.breedingPool ?? []).filter((network) => network instanceof SpikingNetwork);
  const incumbentMatingPool = (options.incumbentMatingPool ?? []).filter((network) => network instanceof SpikingNetwork);
  const incumbentMatingWeights = (options.incumbentMatingWeights ?? []).map((weight) => Math.max(0, Number(weight) || 0)).slice(0, incumbentMatingPool.length);
  const hasIncumbentMating = incumbentMatingPool.length > 0 && incumbentMatingWeights.some((weight) => weight > 0);
  const matingSchedule: number[] = [];
  if (hasIncumbentMating) {
    let allocatedSlots = 0;
    const totalWeight = Math.max(0.0001, incumbentMatingWeights.reduce((sum, value) => sum + value, 0));
    incumbentMatingWeights.forEach((weight, index) => {
      const slots = index === incumbentMatingWeights.length - 1 ? Math.max(0, 10 - allocatedSlots) : Math.max(0, Math.round((weight / totalWeight) * 10));
      for (let slot = 0; slot < slots; slot += 1) matingSchedule.push(index);
      allocatedSlots += slots;
    });
  }
  const parentCount = clamp(Math.floor(options.parentCount ?? 3), 2, 12);
  const parents = breedingPool.length > 0 ? breedingPool.slice(0, parentCount) : [stableParent];
  const exactElites = (options.eliteNetworks ?? []).filter((network) => network instanceof SpikingNetwork).slice(0, 2);
  const children: SpikingNetwork[] = [stableParent, ...exactElites.map((network) => network.clone())].slice(0, safeSize);
  const protectedCount = children.length;
  for (let index = children.length; index < safeSize; index += 1) {
    if (exploring && index >= immigrantStart) {
      children.push(new SpikingNetwork(seed + 90000 + index * 17, stableParent.inputCount));
      continue;
    }
    // Keep most descendants close to the breeding incumbent. Every fifth
    // non-elite child is a crossover; the rest are local mutations. This
    // avoids repeatedly scrambling a recurrent controller's full behavior.
    if (hasIncumbentMating && (index - protectedCount) % 5 === 0) {
      const mateIndex = matingSchedule[(index - 1) % Math.max(1, matingSchedule.length)] ?? 0;
      const mate = incumbentMatingPool[mateIndex] ?? incumbentMatingPool[0];
      const crossed = stableParent.crossover(mate, seed + 30000 + index * 19, 0.5);
      children.push(crossed.mutate(clamp(rate * 0.85, 0, 0.95), clamp(amount * 0.85, 0, 2), seed + index + 1));
      continue;
    }
    if (parents.length > 1) {
      const mother = parents[(index - 1) % parents.length];
      const father = parents[index % parents.length];
      const crossed = mother.crossover(father, seed + 30000 + index * 19, 0.5);
      children.push(crossed.mutate(clamp(rate * 0.85, 0, 0.95), clamp(amount * 0.85, 0, 2), seed + index + 1));
      continue;
    }
    const scoutMultiplier = exploring ? 1.25 + (index % 3) * 0.2 : 1;
    children.push(stableParent.mutate(clamp(rate * scoutMultiplier, 0, 0.95), clamp(amount * scoutMultiplier, 0, 2), seed + index + 1));
  }
  return children;
}

export type Car = {
  position: Vec; heading: number; speed: number; progress: number; totalProgress: number; netProgress: number; forwardDistance: number; laps: number; bestProgress: number;
  trackId: TrackId; distanceAlong: number; nearestDistance: number; offTrackTicks: number; collisions: number; ticks: number; score: number;
  crashed: boolean; crashReason?: string; timedOut: boolean; finished: boolean; eliminated: boolean; eliminationReason?: string; timeLimit: number; timeExtensions: number; rewardWindowScore: number; rewardWindowTicks: number; rewardWindowProgressStart: number; previousRewardRate: number; progressWindowStart: number; progressWindowTicks: number; poorProgressWindows: number; nextCheckpoint: number; checkpointsPassed: number; stationaryTicks: number; wrongDirectionTicks: number; consecutiveOffTrackTicks: number; forwardAlignment: number; lastReward: number;
  lateralOffset: number; collisionCooldown: number; steering: number;
  rewardBreakdown: RewardBreakdown; rewardTotals: RewardTotals; nearestOpponentDistance: number; collisionRadius: number;
  color: string; name: string; network?: SpikingNetwork; action: Action; trail: Vec[]; isFly: boolean; isObstacle: boolean; obstacleKind?: RoadObjectKind;
};

function emptyRewards(): RewardBreakdown {
  return { progress: 0, direction: 0, movement: 0, standingStill: 0, wrongDirection: 0, reverseProgress: 0, offTrack: 0, edge: 0, proximity: 0, hazard: 0, centerline: 0, controlChange: 0, controlConflict: 0, spikeEnergy: 0, collision: 0, crash: 0, checkpoint: 0, finish: 0, total: 0 };
}

function addRewards(target: RewardTotals, current: RewardBreakdown): void {
  (Object.keys(target) as (keyof RewardBreakdown)[]).forEach((key) => { target[key] += current[key]; });
}

export type StartLine = { point: Vec; tangent: Vec; normal: Vec; distanceAlong: number };

export function startLine(trackRef: TrackRef = DEFAULT_TRACK): StartLine {
  const route = resolveTrack(trackRef); const point = route.points[0]; const tangent = gateTangentAtDistance(0, route);
  return { point, tangent, normal: { x: -tangent.y, y: tangent.x }, distanceAlong: 0 };
}

export function startPosition(lane = 0, trackRef: TrackRef = DEFAULT_TRACK): Car {
  const route = resolveTrack(trackRef); const line = startLine(route); const point = add(line.point, scale(line.normal, lane * LANE_SPACING));
  const rewardBreakdown = emptyRewards();
  return { position: point, heading: Math.atan2(line.tangent.y, line.tangent.x), speed: 0, progress: 0, distanceAlong: 0,
    totalProgress: 0, netProgress: 0, forwardDistance: 0, laps: 0, bestProgress: 0, trackId: route.id, nearestDistance: 0, offTrackTicks: 0, collisions: 0, ticks: 0, score: 0,
    crashed: false, timedOut: false, finished: false, eliminated: false, timeLimit: MAX_TICKS, timeExtensions: 0, rewardWindowScore: 0, rewardWindowTicks: 0, rewardWindowProgressStart: 0, previousRewardRate: 0, progressWindowStart: 0, progressWindowTicks: 0, poorProgressWindows: 0, nextCheckpoint: 1, checkpointsPassed: 0, stationaryTicks: 0, wrongDirectionTicks: 0, consecutiveOffTrackTicks: 0, forwardAlignment: 1, lastReward: 0, lateralOffset: 0, collisionCooldown: 0, steering: 0, nearestOpponentDistance: Infinity,
    rewardBreakdown, rewardTotals: { ...rewardBreakdown }, color: "#f19a69", name: "bot", action: { steer: 0, throttle: 1, brake: 0 }, trail: [], isFly: false, isObstacle: false, collisionRadius: CAR_COLLISION_DIAMETER / 2 };
}

export function createRoadObstacles(count: number, trackRef: TrackRef = DEFAULT_TRACK, seed = 1, kind: RoadObjectKind | "mixed" = "stalled-car"): Car[] {
  const route = resolveTrack(trackRef); const safeCount = clamp(Math.floor(count), 0, 64); const obstacles: Car[] = [];
  for (let index = 0; index < safeCount; index += 1) {
    const distanceSeed = hash(seed * 17.31 + index * 7.19); const laneSeed = hash(seed * 3.71 + index * 11.47);
    const distance = 120 + distanceSeed * Math.max(80, route.length - 260); const lane = Math.floor(laneSeed * 3) - 1;
    const mixedKinds: RoadObjectKind[] = ["stalled-car", "barrier", "cone", "oil"];
    const objectKind: RoadObjectKind = kind === "mixed" ? mixedKinds[Math.floor(hash(seed * 5.17 + index * 13.41) * mixedKinds.length)] : kind;
    const sample = pointAtDistance(distance, route); const normal = { x: -sample.tangent.y, y: sample.tangent.x };
    const car = startPosition(lane * 0.92, route);
    car.position = add(sample.point, scale(normal, lane * LANE_SPACING * 0.92)); car.heading = Math.atan2(sample.tangent.y, sample.tangent.x);
    const nearest = nearestTrack(car.position, route); car.progress = nearest.progress; car.distanceAlong = nearest.distanceAlong; car.bestProgress = nearest.progress;
    car.speed = 0; car.action = { steer: 0, throttle: 0, brake: 1, reverse: 0 }; car.color = objectKind === "barrier" ? "#e0a15b" : objectKind === "cone" ? "#f08b47" : objectKind === "oil" ? "#8275c8" : "#d07c72"; car.name = `${objectKind} ${index + 1}`; car.isObstacle = true; car.obstacleKind = objectKind; car.collisionRadius = objectKind === "barrier" ? CAR_COLLISION_DIAMETER * 0.7 : objectKind === "cone" ? CAR_COLLISION_DIAMETER * 0.34 : objectKind === "oil" ? 0 : CAR_COLLISION_DIAMETER / 2;
    if (objectKind === 'wall' || objectKind === 'bush') {
      car.color = objectKind === 'wall' ? '#b4bac4' : '#40905b';
      car.collisionRadius = objectKind === 'wall' ? 19 : 12;
    }
    obstacles.push(car);
  }
  return obstacles;
}

export function pointAtDistance(distanceAlong: number, trackRef: TrackRef = DEFAULT_TRACK): { point: Vec; tangent: Vec; distanceAlong: number } {
  const route = resolveTrack(trackRef);
  const wrapped = ((distanceAlong % route.length) + route.length) % route.length;
  let segmentIndex = route.segmentLengths.length - 1;
  for (let index = 0; index < route.segmentLengths.length; index += 1) {
    if (wrapped <= route.cumulativeLengths[index + 1]) { segmentIndex = index; break; }
  }
  const segmentLength = Math.max(1, route.segmentLengths[segmentIndex]);
  const t = clamp((wrapped - route.cumulativeLengths[segmentIndex]) / segmentLength, 0, 1);
  const a = route.points[segmentIndex]; const b = route.points[(segmentIndex + 1) % route.points.length];
  return { point: add(a, scale(sub(b, a), t)), tangent: normalize(sub(b, a)), distanceAlong: wrapped };
}

function gateTangentAtDistance(distanceAlong: number, route: TrackDefinition): Vec {
  const sample = pointAtDistance(distanceAlong, route);
  // A checkpoint can land exactly on a polygon corner. Averaging a short
  // sample on either side makes the gate bisect that corner instead of using
  // whichever segment happened to win the boundary comparison.
  const blendDistance = Math.min(22, Math.max(4, route.width * 0.18));
  const before = pointAtDistance(distanceAlong - blendDistance, route);
  const after = pointAtDistance(distanceAlong + blendDistance, route);
  const blended = add(before.tangent, after.tangent);
  return Math.hypot(blended.x, blended.y) > 0.2 ? normalize(blended) : sample.tangent;
}

export type TrackCheckpoint = { index: number; progress: number; point: Vec; tangent: Vec; normal: Vec; distanceAlong: number };

export function trackCheckpoint(index: number, trackRef: TrackRef = DEFAULT_TRACK, checkpointCount = CHECKPOINT_COUNT): TrackCheckpoint {
  const route = resolveTrack(trackRef); const count = clamp(Math.floor(checkpointCount), 2, 64); const safeIndex = ((Math.round(index) % count) + count) % count;
  const sample = pointAtDistance(route.length * safeIndex / count, route);
  const tangent = gateTangentAtDistance(sample.distanceAlong, route);
  return { index: safeIndex, progress: safeIndex / count, point: sample.point, tangent, normal: { x: -tangent.y, y: tangent.x }, distanceAlong: sample.distanceAlong };
}

function cross(a: Vec, b: Vec): number { return a.x * b.y - a.y * b.x; }

function forwardArcDistance(from: number, to: number, length: number): number {
  return ((to - from) % length + length) % length;
}

function circularArcDistance(from: number, to: number, length: number): number {
  const forward = forwardArcDistance(from, to, length);
  return Math.min(forward, length - forward);
}

function signedArcDistance(from: number, to: number, length: number): number {
  const forward = forwardArcDistance(from, to, length);
  return forward <= length / 2 ? forward : forward - length;
}

function lateralOffset(position: Vec, closest: { point: Vec; tangent: Vec }, route: TrackDefinition): number {
  return clamp(cross(closest.tangent, sub(position, closest.point)) / Math.max(1, route.width / 2), -1.5, 1.5);
}

type OpponentInfo = { other: Car; distance: number; forward: number; side: number };

function nearestOpponent(car: Car, others: Car[]): OpponentInfo | undefined {
  const forward = { x: Math.cos(car.heading), y: Math.sin(car.heading) };
  const side = { x: -forward.y, y: forward.x };
  const route = resolveTrack(car.trackId);
  return others.filter((other) => {
    if (other === car || other.crashed || other.finished || other.timedOut || other.eliminated || other.trackId !== car.trackId) return false;
    const arcSeparation = circularArcDistance(car.distanceAlong, other.distanceAlong, route.length);
    return arcSeparation < Math.max(220, route.width * 2.5) || dist(car.position, other.position) < route.width * 0.7;
  }).map((other) => {
    const offset = sub(other.position, car.position); const distance = Math.hypot(offset.x, offset.y); const direction = normalize(offset);
    return { other, distance, forward: dot(direction, forward), side: dot(direction, side) };
  }).sort((a, b) => a.distance - b.distance)[0];
}

export function nearestTrack(position: Vec, trackRef: TrackRef = DEFAULT_TRACK, referenceDistanceAlong?: number, directionHint = 1): { point: Vec; tangent: Vec; distance: number; progress: number; distanceAlong: number; segmentIndex: number; segmentT: number } {
  const route = resolveTrack(trackRef);
  const candidates: { point: Vec; tangent: Vec; distance: number; progress: number; distanceAlong: number; segmentIndex: number; segmentT: number }[] = [];
  for (let index = 0; index < route.points.length; index += 1) {
    const a = route.points[index]; const b = route.points[(index + 1) % route.points.length]; const segment = sub(b, a);
    const t = clamp(dot(sub(position, a), segment) / Math.max(1, dot(segment, segment)), 0, 1);
    const point = add(a, scale(segment, t)); const distance = dist(position, point);
    const distanceAlong = route.cumulativeLengths[index] + route.segmentLengths[index] * t;
    candidates.push({ point, tangent: normalize(segment), distance, progress: distanceAlong / route.length, distanceAlong, segmentIndex: index, segmentT: t });
  }
  const nearest = candidates.reduce((best, candidate) => candidate.distance < best.distance ? candidate : best, candidates[0]);
  if (referenceDistanceAlong === undefined) return nearest;
  // At a crossover, two road segments can be equally close. Keeping the
  // projection near the previous route distance prevents the car from
  // teleporting from one branch of an 8-shaped track to the other and then
  // collecting checkpoints or finish credit out of order. If the old branch
  // is genuinely far away, fall back to the globally nearest segment so an
  // off-road car can still recover normally.
  // At crossovers the intended branch can be noticeably farther in screen
  // space, so keep a road-width-sized candidate set. Rank it by both route
  // continuity and physical distance: route distance preserves topology at a
  // crossing, while physical distance prevents an ordinary corner from
  // clinging to the previous segment endpoint.
  const continuityWindow = Math.max(10, route.width * 0.72);
  return candidates.filter((candidate) => candidate.distance <= nearest.distance + continuityWindow)
    .reduce((best, candidate) => {
      const candidateDelta = signedArcDistance(referenceDistanceAlong, candidate.distanceAlong, route.length);
      const bestDelta = signedArcDistance(referenceDistanceAlong, best.distanceAlong, route.length);
      // The first and last segment share the start/finish vertex. Around
      // that seam, prefer the candidate in the requested travel direction;
      // otherwise a tiny numerical distance advantage at the vertex can make
      // a forward car look as though it moved backwards for one tick.
      const nearSeam = referenceDistanceAlong < route.width * 0.5 || referenceDistanceAlong > route.length - route.width * 0.5;
      if (nearSeam && Math.sign(candidateDelta) !== Math.sign(directionHint) && Math.sign(bestDelta) === Math.sign(directionHint)) return best;
      const candidateScore = circularArcDistance(referenceDistanceAlong, candidate.distanceAlong, route.length) + candidate.distance * 3;
      const bestScore = circularArcDistance(referenceDistanceAlong, best.distanceAlong, route.length) + best.distance * 3;
      const scoreDelta = candidateScore - bestScore;
      if (scoreDelta < -0.001) return candidate;
      if (Math.abs(scoreDelta) <= 0.001 && Math.sign(candidateDelta) === Math.sign(directionHint) && Math.sign(bestDelta) !== Math.sign(directionHint)) return candidate;
      return best;
    }, nearest);
}

export function sensorValues(car: Car, others: Car[], trackRef?: TrackRef, checkpointCount=CHECKPOINT_COUNT): Sensors {
  const route = resolveTrack(trackRef ?? car.trackId); const closest = nearestTrack(car.position, route, car.ticks > 0 ? car.distanceAlong : undefined, car.speed < -0.5 ? -1 : 1);
  // At low speed, a shorter lookahead lets the controller commit to a tight
  // corner. At high speed, the horizon grows so it begins braking and turning
  // before the apex instead of reacting after it has left the road.
  const lookaheadDistance = clamp(56 + Math.abs(car.speed) * 0.42, 56, 112);
  const lookahead = pointAtDistance(closest.distanceAlong + lookaheadDistance, route); const desiredHeading = Math.atan2(lookahead.point.y - car.position.y, lookahead.point.x - car.position.x);
  const headingError = wrapAngle(desiredHeading - car.heading) / Math.PI;
  const tangentHeading = Math.atan2(lookahead.tangent.y, lookahead.tangent.x); const curvature = wrapAngle(tangentHeading - car.heading) / Math.PI;
  const nearLookahead = pointAtDistance(closest.distanceAlong + 30, route);
  const farLookahead = pointAtDistance(closest.distanceAlong + 150, route);
  const nearCurvature = wrapAngle(Math.atan2(nearLookahead.tangent.y, nearLookahead.tangent.x) - car.heading) / Math.PI;
  const farCurvature = wrapAngle(Math.atan2(farLookahead.tangent.y, farLookahead.tangent.x) - car.heading) / Math.PI;
  const opponent = nearestOpponent(car, others);
  const signedLateral = lateralOffset(car.position, closest, route);
  const centerlineProximity = clamp(1 - Math.abs(signedLateral), -1, 1);
  const edgeClearance = clamp(1 - closest.distance / Math.max(1, route.width / 2), -1, 1);
  const forward = { x: Math.cos(car.heading), y: Math.sin(car.heading) };
  const forwardAlignment = dot(forward, closest.tangent);
  const checkpoint = trackCheckpoint(car.nextCheckpoint, route, checkpointCount);
  const checkpointHeading = wrapAngle(Math.atan2(checkpoint.point.y - car.position.y, checkpoint.point.x - car.position.x) - car.heading) / Math.PI;
  const opponentRelativeSpeed = opponent ? (opponent.other.speed - car.speed) / 90 : 0;
  return [clamp(headingError, -1, 1), clamp(curvature, -1, 1), clamp(signedLateral, -1, 1),
    clamp(car.speed / 90, -1, 1), centerlineProximity,
    opponent && opponent.distance < 180 ? clamp(1 - opponent.distance / 180, 0, 1) : 0, opponent && opponent.distance < 180 ? clamp(opponent.side, -1, 1) : 0,
    edgeClearance, clamp(forwardAlignment, -1, 1),
    opponent ? clamp(opponent.forward, -1, 1) : 0, clamp(opponentRelativeSpeed, -1, 1),
    clamp(nearCurvature, -1, 1), clamp(farCurvature, -1, 1), clamp(checkpointHeading, -1, 1),
    clamp(car.action.steer, -1, 1), clamp(car.action.throttle - car.action.brake, -1, 1), opponent?.other.isObstacle ? 1 : 0];
}

export function heuristicAction(car: Car, others: Car[], trackRef?: TrackRef, checkpointCount=CHECKPOINT_COUNT): Action {
  const sensors = sensorValues(car, others, trackRef, checkpointCount); const lateral = sensors[2]; const opponentPressure = sensors[5];
  const opponent = nearestOpponent(car, others); const opponentIsAhead = Boolean(opponent && opponent.forward > 0.12);
  const closeTraffic = Boolean(opponent && opponent.distance < CLOSE_PROXIMITY_DISTANCE);
  const avoid = opponentPressure > 0 ? -sensors[6] * opponentPressure * (closeTraffic ? 2.2 : 1.35) : 0;
  const steer = clamp(sensors[0] * 1.55 + sensors[1] * 0.7 - lateral * 1.85 + avoid, -1, 1);
  const targetSpeed = clamp(82 - Math.abs(sensors[1]) * 44 - Math.abs(lateral) * 30 - (opponentIsAhead ? opponentPressure * 25 : 0), 18, 82);
  const emergencyBrake = opponentIsAhead && closeTraffic ? 0.8 : 0;
  const brake = emergencyBrake > 0 ? emergencyBrake : car.speed > targetSpeed + 5 ? clamp((car.speed - targetSpeed) / 35, 0, 1) : Math.abs(steer) > 0.94 ? 0.18 : 0;
  // If a stopped car has a close obstacle in front, briefly back away rather
  // than feeding another stationary car into the collision chain.
  const reverse = opponentIsAhead && closeTraffic && car.speed < 5 ? 0.48 : Math.abs(lateral) > 1.05 && car.speed < 6 && sensors[0] * car.forwardAlignment < -0.2 ? 0.32 : 0;
  return { steer, throttle: reverse > 0 ? 0 : clamp(0.45 + (targetSpeed - Math.max(0, car.speed)) / 85, 0.25, 1), brake, reverse };
}

export function stepCar(car: Car, action: Action, others: Car[], trackRef?: TrackRef, rewardConfig: RewardConfig = DEFAULT_REWARD_CONFIG, physicsConfig: PhysicsConfig = DEFAULT_PHYSICS_CONFIG): void {
  if (car.crashed || car.finished || car.timedOut || car.eliminated) return;
  const previousAction = { ...car.action };
  const route = resolveTrack(trackRef ?? car.trackId); const checkpointCount = clamp(Math.floor(physicsConfig.checkpointCount ?? CHECKPOINT_COUNT), 2, 64); const directionHint = car.speed < -0.5 || ((action.reverse ?? 0) > action.throttle && car.speed <= 0) ? -1 : 1; const continuityReference = car.ticks > 0 ? car.distanceAlong : undefined; const nearby = nearestTrack(car.position, route, continuityReference, directionHint); const offTrackBefore = nearby.distance > route.width / 2; const grip = (offTrackBefore ? 0.68 : 1) * clamp(physicsConfig.gripScale ?? 1, 0.6, 1.4);
  const steeringDirection = car.speed < -0.5 ? -1 : 1;
  // A car with almost no forward speed cannot keep rotating at full steering
  // authority. This prevents neural candidates from spinning in place while
  // still allowing a slow reverse/turn escape when they are genuinely stuck.
  const lowSpeedSteering = clamp(Math.abs(car.speed) / 18, 0.18, 1);
  const stationarySteering = car.stationaryTicks > 18 ? clamp(1 - (car.stationaryTicks - 18) / 24, 0.2, 1) : 1;
  // Spiking outputs can alternate sharply on adjacent ticks. A short actuator
  // response window behaves like a real steering rack and removes visible
  // left/right shake without hiding sustained steering intent.
  const requestedSteering = clamp(action.steer, -1, 1);
  car.steering += (requestedSteering - car.steering) * 0.24;
  if (Math.abs(car.steering) < 0.0001) car.steering = 0;
  car.heading += car.steering * (0.65 + Math.abs(car.speed) / 150) * grip * clamp(physicsConfig.steeringScale ?? 1, 0.65, 1.35) * steeringDirection * lowSpeedSteering * stationarySteering * STEP;
  const forwardThrottle = clamp(action.throttle, 0, 1); const reverseThrottle = clamp(action.reverse ?? 0, 0, 1); const brake = clamp(action.brake, 0, 1);
  const engineScale = clamp(physicsConfig.engineScale ?? 1, 0.65, 1.35);
  let acceleration = forwardThrottle * 55 * engineScale - reverseThrottle * 45 * engineScale - car.speed * 0.23;
  if (car.speed > 0) acceleration -= brake * 75; else if (car.speed < 0) acceleration += brake * 75;
  car.speed = clamp(car.speed + acceleration * STEP, -48, 90);
  const previousPosition = { ...car.position };
  car.position = add(car.position, { x: Math.cos(car.heading) * car.speed * STEP, y: Math.sin(car.heading) * car.speed * STEP });
  let updated = nearestTrack(car.position, route, continuityReference, directionHint); const rawOffTrackDistance = updated.distance; const wasOffTrack = rawOffTrackDistance > route.width / 2;
  if (wasOffTrack && physicsConfig.wallsEnabled) {
    const offset = sub(car.position, updated.point); const offsetDirection = normalize(offset);
    const safeCenterDistance = route.width / 2 - CAR_WIDTH * 0.65;
    const pull = clamp((updated.distance - safeCenterDistance) * (updated.distance > route.width * 1.25 ? 0.5 : 0.2), 1.5, 18);
    car.position = sub(car.position, scale(offsetDirection, pull));
    updated = nearestTrack(car.position, route, continuityReference, directionHint);
  }
  // Leaving the road should be survivable, but it must be an unattractive
  // strategy. The first pixels outside the asphalt cut speed to about half;
  // deeper excursions apply progressively stronger drag. Use the largest
  // observed distance this tick so wall recovery cannot erase the consequence
  // of an excursion before the vehicle's dynamics are updated.
  const outsideDistance = Math.max(nearby.distance, rawOffTrackDistance, updated.distance);
  const outsideDepth = Math.max(0, outsideDistance - route.width / 2);
  if (outsideDepth > 0) {
    const outsideRatio = outsideDepth / Math.max(1, route.width / 2);
    const outsideSpeedFactor = clamp(0.5 / (1 + outsideRatio * 0.75), 0.08, 0.5);
    car.speed *= outsideSpeedFactor;
  }
  const rawDelta = updated.progress - car.progress; let localDelta = rawDelta;
  if (localDelta < -0.5) localDelta += 1; else if (localDelta > 0.5) localDelta -= 1;
  // Callers may restore a car by setting progress/position without also
  // filling the cached distanceAlong field. Keep checkpoint validation robust
  // for those restored or imported states, while preserving the true start
  // line sentinel at distance zero.
  const previousDistanceAlong = car.distanceAlong === 0 && car.progress > 0.02 ? car.progress * route.length : car.distanceAlong;
  const forward = { x: Math.cos(car.heading), y: Math.sin(car.heading) }; const alignment = dot(forward, updated.tangent);
  const line = startLine(route); const movement = sub(car.position, previousPosition);
  const crossesGate = (gate: { point: Vec; tangent: Vec; normal: Vec; distanceAlong?: number }): boolean => {
    const previousSide = dot(sub(previousPosition, gate.point), gate.tangent); const currentSide = dot(sub(car.position, gate.point), gate.tangent);
    if (!(previousSide < 0 && currentSide >= 0 && dot(movement, gate.tangent) > 0.01)) return false;
    const arcTravel = forwardArcDistance(previousDistanceAlong, updated.distanceAlong, route.length);
    const gateAhead = gate.distanceAlong === undefined ? 0 : forwardArcDistance(previousDistanceAlong, gate.distanceAlong, route.length);
    const maxArcTravel = Math.max(CAR_LENGTH * 1.5, Math.abs(car.speed) * STEP * 2.2 + 8);
    if (gate.distanceAlong !== undefined && (arcTravel > maxArcTravel || gateAhead > arcTravel + maxArcTravel)) return false;
    const denominator = previousSide - currentSide; const crossingFraction = clamp(previousSide / denominator, 0, 1);
    const crossingPoint = add(previousPosition, scale(movement, crossingFraction));
    const crossingOffset = Math.abs(dot(sub(crossingPoint, gate.point), gate.normal));
    // A wide gate at a hairpin can geometrically reach a nearby parallel
    // section of road. Confirm that the crossing point is also near the gate's
    // intended arc-length position, otherwise a car on the return lane could
    // collect a checkpoint by crossing the wrong physical lane.
    if (gate.distanceAlong !== undefined) {
      const centerlineDistance = dist(crossingPoint, gate.point);
      if (centerlineDistance > route.width / 2 - CAR_WIDTH * 0.25) return false;
      // Crossovers can put another branch a few pixels closer than the branch
      // that owns this gate. Anchor the projection to the expected gate's arc
      // so the nearby lane cannot steal the crossing's route identity.
      const crossingTrack = nearestTrack(crossingPoint, route, gate.distanceAlong, 1);
      const directError = Math.abs(crossingTrack.distanceAlong - gate.distanceAlong);
      const wrappedError = Math.min(directError, route.length - directError);
      if (wrappedError > Math.max(route.width * 0.45, CAR_LENGTH * 2.5)) return false;
    }
    return crossingOffset <= route.width * 0.5 + CAR_WIDTH;
  };
  const directedStartCross = crossesGate(line);
  const expectedCheckpoint = car.nextCheckpoint;
  const expectedGate = trackCheckpoint(expectedCheckpoint, route, checkpointCount);
  const arcTravel = forwardArcDistance(previousDistanceAlong, updated.distanceAlong, route.length);
  const gateAhead = forwardArcDistance(previousDistanceAlong, expectedGate.distanceAlong, route.length);
  const maxCheckpointArcTravel = Math.max(CAR_LENGTH * 1.5, Math.abs(car.speed) * STEP * 2.2 + 8);
  // At a polygon corner, the visually correct blended gate can differ a few
  // pixels from the projection segment. Route-distance crossing is an
  // equivalent, continuity-safe fallback while the car remains on the road.
  const crossedExpectedArc = arcTravel > 0.0001 && arcTravel <= maxCheckpointArcTravel && gateAhead <= arcTravel + 0.75 && updated.distance <= route.width / 2 + CAR_WIDTH;
  const intermediateCheckpointCrossed = expectedCheckpoint > 0 && (crossesGate(expectedGate) || crossedExpectedArc) && alignment > 0.15 && car.speed > 2;
  // The start gate is also the finish gate, but it is only valid after all
  // intermediate gates were crossed in order and nearly one full lap elapsed.
  const signedProgressDelta = alignment > -0.35 ? localDelta : Math.min(0, localDelta);
  const projectedNetProgress = car.netProgress + signedProgressDelta;
  const lapTarget = requestedLaps(physicsConfig);
  const projectedNovelProgress = Math.max(car.totalProgress, clamp(projectedNetProgress, 0, lapTarget));
  const lapCrossed = expectedCheckpoint === 0 && directedStartCross && projectedNovelProgress >= car.laps + 0.95 && alignment > 0.15 && car.speed > 2;
  const checkpointCrossed = intermediateCheckpointCrossed || lapCrossed;
  if (intermediateCheckpointCrossed) {
    car.checkpointsPassed += 1;
    car.nextCheckpoint = expectedCheckpoint === checkpointCount - 1 ? 0 : expectedCheckpoint + 1;
  } else if (lapCrossed) {
    car.checkpointsPassed += 1;
    car.nextCheckpoint = car.laps + 1 >= lapTarget ? checkpointCount : 1;
  }
  const firstFinish = lapCrossed && car.laps + 1 >= lapTarget && !car.finished;
  car.netProgress = clamp(projectedNetProgress, -1, lapTarget + 1);
  car.forwardDistance += Math.max(0, localDelta);
  const validForwardDelta = Math.max(0, projectedNovelProgress - car.totalProgress);
  if (lapCrossed) { car.laps += 1; car.finished = firstFinish; }
  car.totalProgress = projectedNovelProgress; car.progress = updated.progress; car.distanceAlong = updated.distanceAlong; car.bestProgress = Math.max(car.bestProgress, car.totalProgress);
  car.nearestDistance = updated.distance; const offTrackDistance = outsideDistance; const offTrack = offTrackDistance > route.width / 2; if (offTrack) car.offTrackTicks += 1;
  car.consecutiveOffTrackTicks = offTrack ? car.consecutiveOffTrackTicks + 1 : 0;
  const offTrackSeverity = offTrack ? 1 + clamp((offTrackDistance - route.width / 2) / Math.max(1, route.width / 2), 0, 3) : 0;
  car.lateralOffset = lateralOffset(car.position, updated, route);
  if (car.ticks === 0 && car.timeLimit === MAX_TICKS) car.timeLimit *= lapTarget;
  car.ticks += 1; if (car.ticks % 8 === 0) car.trail.push({ ...car.position }); if (car.trail.length > 38) car.trail.shift();
  const collisionsBefore = car.collisions;
  let contact = false;
  let contactPain = 0;
  let severeCollision = false;
  const carIndex = others.indexOf(car);
  const clampToRoad = (target: Car): void => {
    if (!physicsConfig.wallsEnabled) return;
    const targetTrack = nearestTrack(target.position, route);
    const maxCenterDistance = route.width / 2 - CAR_WIDTH * 0.65;
    if (targetTrack.distance > maxCenterDistance) target.position = add(targetTrack.point, scale(normalize(sub(target.position, targetTrack.point)), maxCenterDistance));
  };
  const setCollisionSpeed = (target: Car, velocity: Vec): void => {
    const forward = { x: Math.cos(target.heading), y: Math.sin(target.heading) };
    target.speed = clamp(dot(velocity, forward) * 0.86, -48, 90);
  };
  others.forEach((other, otherIndex) => {
    if (other === car || other.crashed || other.finished || other.timedOut || other.eliminated || other.trackId !== car.trackId || (other.isObstacle && other.obstacleKind === "oil")) return;
    let offset = sub(car.position, other.position); let distance = Math.hypot(offset.x, offset.y);
    // Tall test walls use their visible oriented rectangle, not its bounding circle.
    if (other.isObstacle && other.obstacleKind === 'wall') {
      const c = Math.cos(other.heading), s = Math.sin(other.heading);
      const x = dot(offset, { x:c, y:s }), y = dot(offset, { x:-s, y:c });
      let dx = x - clamp(x,-4,4), dy = y - clamp(y,-19,19);
      if (dx === 0 && dy === 0) {
        if (4 - Math.abs(x) < 19 - Math.abs(y)) dx = (x < 0 ? -1 : 1) * (Math.abs(x)-4);
        else dy = (y < 0 ? -1 : 1) * (Math.abs(y)-19);
        offset = { x:-(c*dx-s*dy), y:-(s*dx+c*dy) }; distance = -Math.hypot(dx,dy);
      } else { offset = { x:c*dx-s*dy, y:s*dx+c*dy }; distance = Math.hypot(dx,dy); }
    }
    const collisionDistance = (car.collisionRadius ?? CAR_COLLISION_DIAMETER / 2) + (other.obstacleKind === 'wall' ? 0 : (other.collisionRadius ?? CAR_COLLISION_DIAMETER / 2));
    if (distance >= collisionDistance) return;
    contact = true;
    const fixed = other.isObstacle && (other.obstacleKind === 'wall' || other.obstacleKind === 'bush');
    const normal = Math.hypot(offset.x,offset.y) > 0.0001 ? normalize(offset) : scale(updated.tangent, -1);
    const beforeVelocity = { x: Math.cos(car.heading) * car.speed - Math.cos(other.heading) * other.speed, y: Math.sin(car.heading) * car.speed - Math.sin(other.heading) * other.speed };
    if (car.collisionCooldown <= 0) contactPain += impactSeverity(-dot(beforeVelocity, normal));
    if (!physicsConfig.softCollisions && fixed) {
      car.position = add(car.position, scale(normal, collisionDistance - distance + .75));
      if (dot(beforeVelocity,normal) < -115) severeCollision = true;
      car.speed *= .18;
    } else if (!physicsConfig.softCollisions) {
      const tangent = updated.tangent; const fallback = { x: -tangent.y, y: tangent.x };
      const direction = distance > 0.0001 ? scale(offset, 1 / distance) : scale(fallback, carIndex < otherIndex ? 1 : -1);
      const separation = (collisionDistance - distance) + 0.75;
      // Equal-mass separation keeps both cars movable. The old one-sided push
      // made a stopped car behave like a wall and created traffic pileups.
      car.position = add(car.position, scale(direction, separation * 0.5));
      other.position = sub(other.position, scale(direction, separation * 0.5));
      const carForward = { x: Math.cos(car.heading), y: Math.sin(car.heading) };
      const otherForward = { x: Math.cos(other.heading), y: Math.sin(other.heading) };
      const carVelocity = scale(carForward, car.speed); const otherVelocity = scale(otherForward, other.speed);
      const relativeNormalSpeed = dot(sub(carVelocity, otherVelocity), direction);
      if (relativeNormalSpeed < -115) severeCollision = true;
      if (relativeNormalSpeed < 0) {
        const impulse = -(1 + 0.42) * relativeNormalSpeed * 0.5;
        setCollisionSpeed(car, add(carVelocity, scale(direction, impulse)));
        setCollisionSpeed(other, sub(otherVelocity, scale(direction, impulse)));
      } else {
        car.speed *= 0.82; other.speed *= 0.94;
      }
    }
    if (car.collisionCooldown <= 0) car.collisions += 1;
    if (other.collisionCooldown <= 0) other.collisions += 1;
    car.collisionCooldown = 6; other.collisionCooldown = Math.max(other.collisionCooldown, 6);
    if (!physicsConfig.softCollisions) { clampToRoad(car); if (!fixed) clampToRoad(other); }
  });
  if (contact) {
    // Soft contact deliberately leaves the vehicle's velocity untouched. It
    // still receives the collision-count penalty above and the continuous
    // proximity penalty below, so overlapping is possible but not free.
    if (!physicsConfig.softCollisions) car.speed *= 0.38;
    if (car.collisionCooldown <= 0) car.collisions += 1;
    car.collisionCooldown = 6;
    if (!physicsConfig.softCollisions) clampToRoad(car);
  } else car.collisionCooldown = Math.max(0, car.collisionCooldown - 1);
  const collisionDelta = car.collisions - collisionsBefore;
  const oilHazard = others.some((other) => other !== car && other.trackId === car.trackId && other.isObstacle && other.obstacleKind === "oil" && dist(car.position, other.position) < 28);
  if (oilHazard) car.speed *= 0.88;
  // These are consecutive-state counters, not lifetime totals. Leaving them
  // latched meant a car that accumulated 42 slow ticks across several turns
  // eventually lost all steering authority forever and appeared to die just
  // after a checkpoint.
  const standingStill = Math.abs(car.speed) < 3;
  car.stationaryTicks = standingStill ? car.stationaryTicks + 1 : 0;
  car.wrongDirectionTicks = alignment < -0.25 ? car.wrongDirectionTicks + 1 : 0;
  if (!car.finished && (severeCollision || car.consecutiveOffTrackTicks >= 300 || (!physicsConfig.wallsEnabled && outsideDepth > route.width * 1.5))) {
    car.crashed = true;
    car.crashReason = severeCollision ? "high-energy collision" : "irrecoverably off track";
    car.speed = 0;
  }
  const reward = emptyRewards();
  // Potential-based progress: reward only newly reached route coverage. Going
  // backward and replaying the same asphalt cannot farm progress repeatedly.
  reward.progress = validForwardDelta * rewardConfig.progressPerSecond;
  reward.direction = Math.max(0, alignment) * rewardConfig.correctDirectionPerSecond * STEP;
  reward.movement = offTrack ? 0 : clamp(car.speed / 60, 0, 1) * rewardConfig.movementPerSecond * STEP;
  reward.standingStill = standingStill ? rewardConfig.standingStillPerSecond * STEP : 0;
  reward.wrongDirection = Math.max(0, -alignment) * rewardConfig.wrongDirectionPerSecond * STEP;
  reward.reverseProgress = Math.max(0, -localDelta) * rewardConfig.reverseProgressPerSecond;
  reward.offTrack = offTrack ? rewardConfig.offTrackPerSecond * offTrackSeverity * STEP : 0;
  const edgeRisk = clamp((Math.abs(car.lateralOffset) - 0.55) / 0.45, 0, 1);
  reward.edge = edgeRisk * rewardConfig.edgePenaltyPerSecond * STEP;
  const opponent = nearestOpponent(car, others);
  car.nearestOpponentDistance = opponent?.distance ?? Infinity;
  const proximityDenominator = Math.max(1, CLOSE_PROXIMITY_DISTANCE - CAR_COLLISION_DIAMETER * 1.05);
  const proximityRisk = opponent ? clamp((CLOSE_PROXIMITY_DISTANCE - opponent.distance) / proximityDenominator, 0, 1) : 0;
  reward.proximity = proximityRisk * rewardConfig.proximityPenaltyPerSecond * STEP;
  reward.hazard = oilHazard ? rewardConfig.hazardPenaltyPerSecond * STEP : 0;
  reward.centerline = Math.max(0, 1 - Math.abs(car.lateralOffset)) * (rewardConfig.centerlinePerSecond ?? 0) * STEP;
  const controlChange = Math.abs(action.steer - previousAction.steer) + Math.abs(action.throttle - previousAction.throttle) + Math.abs(action.brake - previousAction.brake) + Math.abs((action.reverse ?? 0) - (previousAction.reverse ?? 0));
  reward.controlChange = controlChange * (rewardConfig.controlChangePerSecond ?? 0) * STEP;
  reward.controlConflict = Math.min(forwardThrottle, brake) * (rewardConfig.controlConflictPerSecond ?? 0) * STEP;
  const spikeRate = car.network ? car.network.activity().spikes.reduce((sum, spike) => sum + spike, 0) / car.network.hiddenCount : 0;
  reward.spikeEnergy = spikeRate * (rewardConfig.spikeEnergyPerSecond ?? 0) * STEP;
  reward.collision = (physicsConfig.impactPain ? contactPain : collisionDelta) * rewardConfig.collision;
  reward.crash = car.crashed ? rewardConfig.crash : 0;
  reward.checkpoint = checkpointCrossed ? rewardConfig.checkpoint : 0;
  reward.finish = firstFinish ? rewardConfig.finish : 0;
  reward.total = reward.progress + reward.direction + reward.movement + reward.centerline + reward.checkpoint + reward.finish - reward.standingStill - reward.wrongDirection - reward.reverseProgress - reward.offTrack - reward.edge - reward.proximity - reward.hazard - reward.controlChange - reward.controlConflict - reward.spikeEnergy - reward.collision - reward.crash;
  car.rewardWindowScore += reward.total; car.rewardWindowTicks += 1;
  car.progressWindowTicks += 1;
  const cullWindowTicks = clamp(Math.floor(physicsConfig.cullWindowTicks ?? ADAPTIVE_REWARD_WINDOW_TICKS), 30, MAX_TICKS);
  const minimumWindowProgress = clamp(physicsConfig.minProgressPerWindow ?? 0.02, 0, 1);
  const cullPatience = clamp(Math.floor(physicsConfig.cullPatience ?? 2), 1, 10);
  if (physicsConfig.ruthlessCulling === true && car.progressWindowTicks >= cullWindowTicks && !car.finished) {
    const windowProgress = Math.max(0, car.totalProgress - car.progressWindowStart);
    car.poorProgressWindows = windowProgress < minimumWindowProgress ? car.poorProgressWindows + 1 : 0;
    car.progressWindowStart = car.totalProgress;
    car.progressWindowTicks = 0;
    if (car.poorProgressWindows >= cullPatience) {
      car.eliminated = true;
      car.eliminationReason = `progress watchdog: ${(windowProgress * 100).toFixed(1)}% < ${(minimumWindowProgress * 100).toFixed(1)}% per window`;
      car.speed = 0;
    }
  }
  const windowSeconds = Math.max(STEP, car.rewardWindowTicks * STEP); const windowRate = car.rewardWindowScore / windowSeconds;
  const rewardWindowProgress = Math.max(0, car.totalProgress - car.rewardWindowProgressStart);
  const minimumProgressRate = minimumWindowProgress / Math.max(STEP, cullWindowTicks * STEP);
  const progressRate = rewardWindowProgress / windowSeconds;
  const maxExtensions = clamp(Math.floor(physicsConfig.maxAdaptiveExtensions ?? MAX_ADAPTIVE_EXTENSIONS), 0, MAX_ADAPTIVE_EXTENSIONS);
  const atTimeLimit = car.ticks >= car.timeLimit;
  if (atTimeLimit && !car.finished && !car.eliminated) {
    // The first extension requires a non-negative recent rate. A second
    // extension is stricter: the newest rate must improve on the previous
    // completed window, so stalled or degrading candidates still terminate.
    const rateIsImproving = car.timeExtensions === 0 || windowRate > car.previousRewardRate;
    const progressIsViable = physicsConfig.ruthlessCulling !== true || progressRate >= minimumProgressRate;
    const canExtend = physicsConfig.adaptiveTimeLimit === true && car.timeExtensions < maxExtensions && windowRate >= 0 && rateIsImproving && progressIsViable;
    if (canExtend) {
      car.timeExtensions += 1; car.timeLimit = adaptiveTimeLimitForExtensions(car.timeExtensions) * lapTarget; car.previousRewardRate = windowRate; car.rewardWindowScore = 0; car.rewardWindowTicks = 0; car.rewardWindowProgressStart = car.totalProgress;
    } else {
      car.timedOut = true; car.previousRewardRate = windowRate; car.rewardWindowScore = 0; car.rewardWindowTicks = 0; car.rewardWindowProgressStart = car.totalProgress;
    }
  } else if (car.rewardWindowTicks >= ADAPTIVE_REWARD_WINDOW_TICKS) {
    car.previousRewardRate = windowRate; car.rewardWindowScore = 0; car.rewardWindowTicks = 0; car.rewardWindowProgressStart = car.totalProgress;
  }
  car.forwardAlignment = alignment; car.lastReward = reward.total; car.rewardBreakdown = reward; addRewards(car.rewardTotals, reward); car.score += reward.total; car.action = { ...action };
}

export type EvaluationResult = { fitness: number; progress: number; ticks: number; laps: number; finished: boolean; crashed: boolean; eliminated: boolean; checkpointsPassed: number; checkpointRate: number; collisions: number; offTrackTicks: number; trackId: TrackId; rewardTotals: RewardTotals };

export function evaluate(network: SpikingNetwork, trackRef: TrackRef = DEFAULT_TRACK, rewardConfig: RewardConfig = DEFAULT_REWARD_CONFIG, physicsConfig: PhysicsConfig = DEFAULT_PHYSICS_CONFIG, ghost = false, obstacleCount = 0, obstacleSeed = 1, obstacleKind: RoadObjectKind | "mixed" = "stalled-car"): EvaluationResult {
  const route = resolveTrack(trackRef); const car = startPosition(0, route); car.network = network; network.reset();
  const line = startLine(route); const obstacles = [startPosition(-1, route), startPosition(1, route)]; obstacles[0].position = add(obstacles[0].position, scale(line.tangent, 55)); obstacles[1].position = add(obstacles[1].position, scale(line.tangent, 115));
  const roadObjects = createRoadObstacles(obstacleCount, route, obstacleSeed, obstacleKind);
  const cars = ghost ? [car, ...roadObjects] : [car, ...obstacles, ...roadObjects];
  const episodePhysics = physicsForEpisode(physicsConfig, obstacleSeed, route);
  const maxExtensions = clamp(Math.floor(physicsConfig.maxAdaptiveExtensions ?? MAX_ADAPTIVE_EXTENSIONS), 0, MAX_ADAPTIVE_EXTENSIONS);
  const lapTarget = requestedLaps(episodePhysics);
  car.timeLimit = MAX_TICKS * lapTarget;
  const simulationLimit = adaptiveTimeLimitForExtensions(physicsConfig.adaptiveTimeLimit === true ? maxExtensions : 0) * lapTarget;
  for (let tick = 0; tick < simulationLimit && !car.crashed && !car.finished && !car.timedOut && !car.eliminated; tick += 1) {
    // Freeze decisions before moving any car. Otherwise the first vehicle in
    // the array gets a different world state from the final vehicle.
    const carAction = network.step(sensorValues(car, cars, route, episodePhysics.checkpointCount));
    const botActions = ghost ? [] : obstacles.map((bot) => heuristicAction(bot, cars, route, episodePhysics.checkpointCount));
    stepCar(car, carAction, cars, route, rewardConfig, episodePhysics);
    if (!ghost) obstacles.forEach((bot, index) => stepCar(bot, botActions[index], cars, route, rewardConfig, { ...episodePhysics, ruthlessCulling: false }));
  }
  return { fitness: car.score, progress: car.totalProgress / lapTarget, ticks: car.ticks, laps: car.laps, finished: car.finished, crashed: car.crashed, eliminated: car.eliminated,
    checkpointsPassed: car.checkpointsPassed, checkpointRate: clamp(car.checkpointsPassed / Math.max(1, (episodePhysics.checkpointCount ?? CHECKPOINT_COUNT) * lapTarget), 0, 1), collisions: car.collisions, offTrackTicks: car.offTrackTicks,
    trackId: route.id, rewardTotals: { ...car.rewardTotals } };
}

export type GeneralistEvaluation = { fitness: number; progress: number; meanProgress: number; worstProgress: number; completionRate: number; checkpointRate: number; crashRate: number; collisionRate: number; offTrackRate: number; progressRate: number; ticks: number; laps: number; finished: boolean; eliminated: boolean; rewardTotals: RewardTotals; episodes: EvaluationResult[] };

export function evaluateGeneralist(network: SpikingNetwork, trackRefs: TrackRef[] = TRACKS, rewardConfig: RewardConfig = DEFAULT_REWARD_CONFIG, physicsConfig: PhysicsConfig = DEFAULT_PHYSICS_CONFIG, ghost = false, obstacleCount = 0, obstacleSeed: number | number[] = 1, obstacleKind: RoadObjectKind | "mixed" = "stalled-car"): GeneralistEvaluation {
  const routes = trackRefs.length > 0 ? trackRefs.map(resolveTrack) : [DEFAULT_TRACK];
  const seeds = Array.isArray(obstacleSeed) && obstacleSeed.length > 0 ? obstacleSeed : [Number(obstacleSeed) || 1];
  const episodes = routes.flatMap((route, routeIndex) => seeds.map((seed, seedIndex) => evaluate(network, route, rewardConfig, physicsConfig, ghost, obstacleCount, seed + routeIndex * 97 + seedIndex * 7919, obstacleKind)));
  const average = (selector: (episode: EvaluationResult) => number): number => episodes.reduce((sum, episode) => sum + selector(episode), 0) / episodes.length;
  const lowerTail = (selector: (episode: EvaluationResult) => number): number => {
    const values = episodes.map(selector).sort((a, b) => a - b); const count = Math.max(1, Math.ceil(values.length * 0.25));
    return values.slice(0, count).reduce((sum, value) => sum + value, 0) / count;
  };
  const rewardTotals = emptyRewards();
  (Object.keys(rewardTotals) as (keyof RewardBreakdown)[]).forEach((key) => { rewardTotals[key] = average((episode) => episode.rewardTotals[key]); });
  const meanFitness = average((episode) => episode.fitness); const worstFitness = lowerTail((episode) => episode.fitness);
  const meanProgress = average((episode) => episode.progress); const worstProgress = lowerTail((episode) => episode.progress);
  return { fitness: meanFitness * 0.7 + worstFitness * 0.3, progress: meanProgress * 0.7 + worstProgress * 0.3, meanProgress, worstProgress,
    completionRate: average((episode) => episode.finished ? 1 : 0), checkpointRate: average((episode) => episode.checkpointRate), crashRate: average((episode) => episode.crashed ? 1 : 0),
    collisionRate: average((episode) => episode.collisions), offTrackRate: average((episode) => episode.offTrackTicks / Math.max(1, episode.ticks)),
    progressRate: average((episode) => progressPerLapTime(episode.progress, episode.ticks, episode.finished, MAX_TICKS * requestedLaps(physicsConfig))),
    ticks: episodes.reduce((sum, episode) => sum + episode.ticks, 0), laps: episodes.reduce((sum, episode) => sum + episode.laps, 0), finished: episodes.every((episode) => episode.finished), eliminated: episodes.some((episode) => episode.eliminated), rewardTotals, episodes };
}

/** Seed an SNN readout from the deterministic heuristic, then let evolution
 * improve beyond the teacher. This provides useful steering/braking behavior
 * without making the heuristic part of the deployed controller. */
export function createHeuristicImitationNetwork(trackRefs: TrackRef[] = [DEFAULT_TRACK], seed = 1, stepsPerTrack = 240, epochs = 2): SpikingNetwork {
  const routes = trackRefs.length > 0 ? trackRefs.map(resolveTrack) : [DEFAULT_TRACK]; const network = new SpikingNetwork(seed);
  for (let epoch = 0; epoch < Math.max(1, Math.floor(epochs)); epoch += 1) {
    routes.forEach((route) => {
      const car = startPosition(0, route); network.reset(); car.network = network;
      for (let tick = 0; tick < stepsPerTrack && !car.finished && !car.crashed; tick += 1) {
        const sensors = sensorValues(car, [car], route); const teacher = heuristicAction(car, [car], route);
        network.trainActionReadout(sensors, teacher, 0.018 / (epoch + 1));
        stepCar(car, teacher, [car], route, DEFAULT_REWARD_CONFIG, { ...DEFAULT_PHYSICS_CONFIG, adaptiveTimeLimit: false });
      }
    });
  }
  network.reset(); return network;
}

export function createNetworkPopulation(size: number): SpikingNetwork[] {
  if (!Number.isInteger(size) || size < 1) throw new Error("population size must be a positive integer");
  return Array.from({ length: size }, (_, index) => new SpikingNetwork(index + 1));
}
