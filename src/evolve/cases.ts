// Stages of the curriculum, how trial batteries are drawn from them, and how one trial is run and scored.
import { SpikingNetwork, type BrainSnapshot } from "../core";
import { mulberry32 } from "../vision/rng";
import { runEpisode, type EpisodeResult, type EpisodeOptions } from "./drive";
import { BASE_OBJECTIVE, NO_TRAITS, creditedGoals, episodeDescriptor, episodeTraits, overseer, scoreEpisode, type Objective, type Traits } from "./objective";
import { applyKit, changeBody, sampleReality, SENSOR_KIT, UPGRADED_KIT, varyBody, type Reality, type RobotKit } from "./reality";
import { waypointCourse } from "./courses";
import { runLife, type LifeSpec } from "./life";
import { DEFAULT_MAP_CAPTAIN } from "./map-captain";
import { runScreen } from "./screen";
import { simulatedCalibration } from "./calibration-sim";
import { buildScenario, type ScenarioSpec } from "./scenario";
import { DEFAULT_RANGES, type RealityRanges } from "./reality";
import type { HabitatKind } from "./habitats";
import { DEFAULT_SENSE_MEMORY, SenseMemory, type SenseMemoryOptions } from "./sense-memory";

export type StageDef = {
  id: string; title: string; blurb: string;
  habitat: HabitatKind | "mixed";
  /** Clutter range drawn per trial. */
  difficulty: [number, number];
  goals: number; minPath: number; maxPath: number; maxTicks: number; empty?: boolean;
  /** Reality severity range drawn per trial (see reality.ts), and what the robot may know about its own speed. */
  severity: [number, number];
  speedFeedback: "measured" | "command";
  /** Success rate (flags reached / flags) on the exam at which the stage counts as mastered. */
  mastery: number;
  /**
   * "search" (the default): find the flags in a place seen for the first time. "school": driver school, a waypoint course with
   * the next waypoint's bearing handed over every tick (courses.ts); success is the share of waypoints. "life": a life of several
   * trials in one place from the same dock (life.ts); success is the share of flags found.
   */
  kind?: "search" | "school" | "life";
  /** What the robot carries on this stage when the run does not choose (a run set to the lean or the upgraded robot keeps its own). */
  kit?: RobotKit;
  /** Front-end settings this stage needs on top of the run's (always given, even with the memory switched off). */
  memory?: Partial<SenseMemoryOptions>;
  /** Every trial gets a body of its own (reality.ts, varyBody) with this spread; absent or 0: the nominal body. */
  body?: number;
  /** For a life: trials per life and where the flags stand. The clock per trial is `maxTicks`. */
  life?: Omit<LifeSpec, "maxTicks">;
};

export const STAGES: StageDef[] = [
  { id: "meadow", title: "1 · Find the flag on an empty lawn", blurb: "No obstacles, an ideal drivetrain. Learn to turn until the pink flag appears, then drive to it.",
    habitat: "lawn", difficulty: [0, 0], empty: true, goals: 1, minPath: 60, maxPath: 220, maxTicks: 1450, severity: [0, 0.2], speedFeedback: "measured", mastery: 0.95 },
  { id: "search", title: "2 · Search a lightly cluttered place", blurb: "A few trees, tables and bollards; two flags in a row. Searching, not just steering.",
    habitat: "mixed", difficulty: [0.1, 0.35], goals: 2, minPath: 90, maxPath: 340, maxTicks: 1950, severity: [0.2, 0.5], speedFeedback: "measured", mastery: 0.85 },
  { id: "outdoors", title: "3 · Lawn and pavement with branches and kerbs", blurb: "Thin twigs, kerbs, bollards, mud and sand; grass to paving to tarmac.",
    habitat: "lawn", difficulty: [0.4, 0.8], goals: 2, minPath: 100, maxPath: 380, maxTicks: 2200, severity: [0.4, 0.8], speedFeedback: "measured", mastery: 0.75 },
  { id: "indoors", title: "4 · A flat: legs, feet, doors and two floors", blurb: "Table and chair legs, sofa feet, rugs, parquet and tile, doorways between rooms.",
    habitat: "apartment", difficulty: [0.4, 0.8], goals: 2, minPath: 100, maxPath: 420, maxTicks: 2450, severity: [0.5, 0.9], speedFeedback: "measured", mastery: 0.7 },
  { id: "everywhere", title: "5 · Everywhere, with the real robot's flaws", blurb: "Any of the three places, a motor dead zone and lag, noisy eyes, no speed sensor. Three flags.",
    habitat: "mixed", difficulty: [0.3, 0.9], goals: 3, minPath: 100, maxPath: 420, maxTicks: 2750, severity: [0.8, 1.3], speedFeedback: "command", mastery: 0.65 },
  { id: "gauntlet", title: "6 · A bad day", blurb: "Flat battery, low light, wet floor, crowded rooms: the stage that decides what is worth carrying to hardware.",
    habitat: "mixed", difficulty: [0.5, 1], goals: 3, minPath: 120, maxPath: 460, maxTicks: 3000, severity: [1.2, 1.9], speedFeedback: "command", mastery: 0.55 },
  { id: "school", title: "7 · Driver school", blurb: "Waypoint courses through clutter, the next waypoint's bearing handed over every tick as a captain does: learn to follow it round things, quickly and without stopping.",
    habitat: "mixed", difficulty: [0.3, 0.9], goals: 1, minPath: 60, maxPath: 460, maxTicks: 1800, severity: [0.3, 1.0], speedFeedback: "measured", mastery: 0.6, kind: "school" },
  { id: "life", title: "8 · Living in one place", blurb: "Three trials from the same dock, one flag each, five minutes each, with the upgraded robot (sharp flag detector, gyro, optical flow) and the map captain keeping its map.",
    habitat: "mixed", difficulty: [0.4, 0.9], goals: 1, minPath: 100, maxPath: 460, maxTicks: 9000, severity: [0.4, 1.3], speedFeedback: "measured", mastery: 0.9, kind: "life",
    kit: UPGRADED_KIT, memory: { escape: true, mapCaptain: { ...DEFAULT_MAP_CAPTAIN, keepMap: true } }, life: { trials: 3, placement: "favourite" } },
  { id: "forest", title: "9 · The forest, in a body it has never met", blurb: "Trunks, fallen branches, mud and things that walk. Camera, sonar, forward laser and gyro; a different weight, motors and steering every trial, calibrated once against a wall.",
    habitat: "forest", difficulty: [0.3, 0.8], goals: 2, minPath: 100, maxPath: 420, maxTicks: 2700, severity: [0.5, 1.2], speedFeedback: "command", mastery: 0.6,
    kit: SENSOR_KIT, memory: { body: { adapt: true } }, body: 1 },
];

export type CaseSpec = {
  stage: number;
  scenario: ScenarioSpec;
  /** Seed for noise, sonar speckle and flag aliasing in this trial. */
  seed: number;
  severity: number;
  speedFeedback: "measured" | "command";
  objective: Objective;
  trace?: boolean;
  /** Echo-model beam sampling in degrees; 2 is the reference, 3 the resource-sparse setting. */
  rayStepDeg?: number;
  /** Give the brain the short-term memory of sense-memory.ts (a remembered flag, covered ground, a back-out reflex). */
  senseMemory?: boolean | SenseMemoryOptions;
  /** Driver school: the flag's direction is handed to the brain as a captain would (see drive.ts); never used in exams. */
  guided?: boolean | "own" | "heading";
  /** With guided "heading": the compass and gyro the bearing comes from (drive.ts). */
  compass?: import("./drive").CompassOptions;
  /** Run this genetic screen instead of a scored trial (see screen.ts). */
  screen?: import("./screen").ScreenKind;
  /** The seed this case was drawn with (so a hard case can be drawn again). */
  key?: number;
  /** How good the accelerometer is as a knock detector (reality.ts): the share of real knocks it reports and false knocks a tick. */
  knockModel?: { hit?: number; falseRate?: number };
  /** Flaw ranges to draw the reality from, when they come from a measured robot. */
  realityRanges?: RealityRanges;
  /** What the robot carries (the run's setting; a stage may override it). Absent: as built. */
  kit?: RobotKit;
  /** Overrides the stage's body spread (0 = the nominal body), and whether the calibration routine is run first (default yes). */
  body?: number; calibrate?: boolean;
  /** Run this trial as a waypoint course (driver school) in this stage's place, with this stage's robot. */
  course?: boolean;
  /** The body changes in the middle of the trial (reality.ts, changeBody). */
  change?: boolean;
  /** Experiments: motor commands arrive this many ticks late; the camera delivers a frame every this many ticks. */
  delayTicks?: number; camEvery?: number;
  /** Seconds without new ground, approach or flag after which a trial is called off (default 25; 0 = never). */
  stall?: number;
};

export type CaseOutcome = {
  /** Why a single trial ended: goals, timeout, pinned, stall, idle or crash. */
  endedBy?: string;
  stage: number; score: number; traits: Traits; descriptor: number[];
  goals: number; goalTarget: number; ticks: number; crashed: boolean; collisions: number; pain: number;
  reachFrac: number; kind: HabitatKind; trace?: number[]; goalsAt?: { x: number; y: number }[];
  /** The tick at which each flag was reached, in order (single trials only). */
  goalTicks?: number[];
  /** The overseer's findings: share of time reversing, share of time along walls, seconds pinned, and times it got out of a pin. */
  watch?: { reverse: number; wall: number; pinSeconds: number; recoveries: number };
  /** Present when the case was a genetic screen. */
  screen?: { kind: import("./screen").ScreenKind; failed: boolean; note: string };
};

const hash = (...values: number[]): number => {
  let h = 2166136261;
  for (const v of values) { h ^= Math.floor(v) & 0xffffffff; h = Math.imul(h, 16777619); h ^= h >>> 13; }
  return h >>> 0;
};

/** Draw one case from a stage with a given seed. Everything about it is a function of (stage, seed). */
export function caseFor(stageIndex: number, seed: number, objective: Objective = BASE_OBJECTIVE, fixed?: { severity?: number; difficulty?: number; pocket?: boolean }): CaseSpec {
  const stage = STAGES[stageIndex], r = mulberry32(hash(stageIndex, seed, 77));
  const difficulty = fixed?.difficulty ?? stage.difficulty[0] + (stage.difficulty[1] - stage.difficulty[0]) * r();
  const severity = fixed?.severity ?? stage.severity[0] + (stage.severity[1] - stage.severity[0]) * r();
  return {
    stage: stageIndex, seed: hash(seed, 31), severity, speedFeedback: stage.speedFeedback, objective, key: seed,
    scenario: { habitat: stage.habitat, seed: hash(stageIndex, seed, 5) % 1000003, difficulty, goals: stage.goals, minPath: stage.minPath, maxPath: stage.maxPath, maxTicks: stage.maxTicks, empty: stage.empty, ...(fixed?.pocket ? { pocket: true } : {}) },
  };
}

/** Fresh trials for training: `size` of them, a share replayed from earlier stages so skills are not forgotten. */
export type HardCase = { stage: number; key: number; pocket?: boolean; solved: number };
export type BatteryExtras = {
  /** Cases the leader has failed before; `hardShare` of the battery is drawn from them. */
  hard?: HardCase[]; hardShare?: number;
  /** Share of current-or-later-stage trials that start in a dead-end pocket. */
  pocketShare?: number;
  /** Share of current-stage trials run as driver school (see `guided`). */
  guidedShare?: number;
  /** Relative chance of each earlier stage being the one rehearsed (index = stage); omitted means all equal. */
  replayWeights?: number[];
};
/** Which earlier stage to rehearse: uniformly, or in proportion to `weights` (the stage that is being forgotten most comes up most). */
function pickStage(u: number, stageIndex: number, weights?: number[]): number {
  if (!weights || weights.length < stageIndex) return Math.floor(u * stageIndex);
  const total = weights.slice(0, stageIndex).reduce((a, w) => a + Math.max(0, w), 0);
  if (!(total > 0)) return Math.floor(u * stageIndex);
  let x = u * total;
  for (let st = 0; st < stageIndex; st += 1) { x -= Math.max(0, weights[st]); if (x <= 0) return st; }
  return stageIndex - 1;
}
export function trainingBattery(stageIndex: number, generation: number, runSeed: number, size: number, objective: Objective, replayShare = 0.3, extras: BatteryExtras = {}): CaseSpec[] {
  const r = mulberry32(hash(runSeed, generation, 9));
  const cases: CaseSpec[] = [];
  // Hard-example mining draws from its own stream, so turning it off leaves the other draws as they were.
  const rh = mulberry32(hash(runSeed, generation, 21));
  for (let i = 0; i < size; i += 1) {
    const replay = stageIndex > 0 && r() < replayShare;
    const stage = replay ? pickStage(r(), stageIndex, extras.replayWeights) : stageIndex;
    const pocket = stageIndex >= 1 && (extras.pocketShare ?? 0) > 0 && rh() < (extras.pocketShare ?? 0);
    const useHard = (extras.hard?.length ?? 0) > 0 && rh() < (extras.hardShare ?? 0);
    if (useHard) {
      const h = extras.hard![Math.floor(rh() * extras.hard!.length)];
      cases.push(caseFor(h.stage, h.key, h.stage === stageIndex ? objective : BASE_OBJECTIVE, h.pocket ? { pocket: true } : undefined));
      continue;
    }
    cases.push(caseFor(stage, hash(runSeed, generation, i), BASE_OBJECTIVE, pocket && stage === stageIndex ? { pocket: true } : undefined));
  }
  // The current stage uses the emphasis currently being tried; replayed stages are always scored the base way.
  const rg = mulberry32(hash(runSeed, generation, 33));
  return cases.map((c) => {
    if (c.stage !== stageIndex) return c;
    const guided = (STAGES[c.stage].kind ?? "search") === "search" && (extras.guidedShare ?? 0) > 0 && rg() < (extras.guidedShare ?? 0);
    return { ...c, objective, ...(guided ? { guided: true } : {}) };
  });
}

/** A fixed set of trials per stage, the same every time, so exam scores are comparable across the whole run. */
export function examBattery(stageIndex: number, size: number, tag = 0): CaseSpec[] {
  const stage = STAGES[stageIndex], mid = (stage.severity[0] + stage.severity[1]) / 2;
  return Array.from({ length: size }, (_, i) => caseFor(stageIndex, 9_000_000 + tag * 100_000 + i, BASE_OBJECTIVE, { severity: mid }));
}

export function runCase(snapshot: BrainSnapshot, spec: CaseSpec): CaseOutcome {
  if (spec.screen) {
    const r = runScreen(snapshot, spec.screen, spec.seed);
    return { stage: spec.stage, score: r.failed ? -1 : 0, traits: { ...NO_TRAITS }, descriptor: [], goals: 0, goalTarget: 0, ticks: 0, crashed: false, collisions: 0, pain: 0, reachFrac: 0, kind: "lawn", screen: r };
  }
  return runCaseWith(SpikingNetwork.fromJSON(snapshot), spec);
}

/** A case driven by any controller with a brain's step/reset (a brain, or a scripted driver for the baselines). */
export function runCaseWith(brain: SpikingNetwork, spec: CaseSpec, watch?: { after?: EpisodeOptions["after"]; observe?: EpisodeOptions["observe"] }): CaseOutcome {
  const stage = STAGES[spec.stage], kind = stage?.kind ?? "search", kit = spec.kit ?? stage?.kit;
  const base = buildScenario(spec.scenario);
  const realityOf = (salt: number): Reality => {
    const reality = applyKit(sampleReality(mulberry32(salt === 0 ? hash(spec.seed, 4) : hash(spec.seed, 4, salt)), spec.severity, spec.speedFeedback, spec.realityRanges ?? DEFAULT_RANGES), kit);
    if (spec.rayStepDeg && spec.rayStepDeg !== 2) reality.sonar = { ...reality.sonar, rayStepDeg: spec.rayStepDeg };
    const spread = spec.body ?? stage?.body ?? 0;
    if (spread > 0) varyBody(reality, mulberry32(hash(spec.seed, 8)), spread);
    if (spec.change) changeBody(reality, mulberry32(hash(spec.seed, 16)));
    if (spec.camEvery) reality.camEvery = spec.camEvery;
    if (spec.knockModel?.hit !== undefined) reality.knockHit = spec.knockModel.hit;
    if (spec.knockModel?.falseRate !== undefined) reality.knockFalse = spec.knockModel.falseRate;
    if (reality.laser || reality.imu) {
      // Daylight shortens the laser's reach and rough ground shakes the gyro.
      const outdoors = mulberry32(hash(spec.seed, 12));
      reality.sun = base.kind === "apartment" ? 0 : outdoors() * (base.kind === "forest" ? 0.5 : 0.8);
      reality.rough = base.kind === "forest" ? 0.6 + 0.4 * outdoors() : base.kind === "apartment" ? 0 : 0.3;
    }
    return reality;
  };
  const memory = memoryOf(spec, stage, kit);
  if (memory && memory.body && spec.calibrate !== false && !memory.body.calibration) memory.body = { ...memory.body, calibration: simulatedCalibration(realityOf(0), spec.seed) };
  if (kind === "life") {
    const results = runLife(brain, base, { trials: stage.life?.trials ?? 3, maxTicks: stage.maxTicks, placement: stage.life?.placement ?? "favourite" }, spec.seed, new SenseMemory(memory || DEFAULT_SENSE_MEMORY), (t) => realityOf(t + 1), { trace: spec.trace });
    return lifeOutcome(spec, results, base.kind);
  }
  const school = kind === "school" || spec.course === true;
  const scenario = school ? waypointCourse(base, spec.seed) ?? base : base;
  const result: EpisodeResult = runEpisode(brain, scenario, realityOf(0), { seed: spec.seed, trace: spec.trace, memory, guided: spec.guided || school, ...(spec.compass ? { compass: spec.compass } : {}), ...(school ? { stallCutoffSeconds: 0 } : spec.stall !== undefined ? { stallCutoffSeconds: spec.stall } : {}), ...(watch?.after ? { after: watch.after } : {}), ...(watch?.observe ? { observe: watch.observe } : {}), ...(spec.delayTicks ? { delayTicks: spec.delayTicks } : {}) });
  return {
    stage: spec.stage, score: scoreEpisode(result, spec.objective), traits: episodeTraits(result), descriptor: episodeDescriptor(result),
    goals: result.goals, goalTarget: result.goalTarget, ticks: result.ticks, crashed: result.crashed, collisions: result.collisions, pain: result.pain, endedBy: result.endedBy ?? (result.crashed ? "crash" : result.goals >= result.goalTarget ? "goals" : "timeout"),
    reachFrac: creditedGoals(result) / Math.max(1, result.goalTarget), kind: scenario.kind, trace: result.trace, goalsAt: result.goalsAt, goalTicks: result.goalTicks,
    watch: (() => { const w = overseer(result); return { reverse: w.reverse, wall: w.wall, pinSeconds: w.pinSeconds, recoveries: result.recoveries }; })(),
  };
}

/** One outcome for a whole life: scores, traits and watch averaged over its trials, flags counted over all of them. */
function lifeOutcome(spec: CaseSpec, results: EpisodeResult[], kind: HabitatKind): CaseOutcome {
  const n = Math.max(1, results.length), mean = (f: (r: EpisodeResult) => number): number => results.reduce((a, r) => a + f(r), 0) / n;
  const traits = results.map(episodeTraits), descriptors = results.map(episodeDescriptor), watches = results.map((r) => overseer(r));
  const avg = (k: keyof Traits): number => traits.reduce((a, t) => a + (t[k] ?? 0), 0) / n;
  const last = results[results.length - 1];
  return {
    stage: spec.stage, score: mean((r) => scoreEpisode(r, spec.objective)),
    traits: { search: avg("search"), safety: avg("safety"), speed: avg("speed"), smooth: avg("smooth"), tidy: avg("tidy") },
    descriptor: (descriptors[0] ?? []).map((_, k) => descriptors.reduce((a, d) => a + d[k], 0) / n),
    goals: results.reduce((a, r) => a + r.goals, 0), goalTarget: results.length, ticks: results.reduce((a, r) => a + r.ticks, 0), crashed: results.some((r) => r.crashed),
    collisions: results.reduce((a, r) => a + r.collisions, 0), pain: mean((r) => r.pain),
    reachFrac: mean((r) => creditedGoals(r) / Math.max(1, r.goalTarget)), kind, trace: last?.trace, goalsAt: last?.goalsAt,
    watch: { reverse: watches.reduce((a, w) => a + w.reverse, 0) / n, wall: watches.reduce((a, w) => a + w.wall, 0) / n, pinSeconds: watches.reduce((a, w) => a + w.pinSeconds, 0) / n, recoveries: mean((r) => r.recoveries) },
  };
}

/** The front end a case runs with: the run's setting, the stage's additions on top, and a map captain told the robot's flag detector. */
export function memoryOf(spec: Pick<CaseSpec, "senseMemory">, stage: StageDef | undefined, kit: RobotKit | undefined): false | SenseMemoryOptions {
  const run = spec.senseMemory === true ? DEFAULT_SENSE_MEMORY : spec.senseMemory || null;
  if (!run && !stage?.memory) return false;
  const merged: SenseMemoryOptions = { ...DEFAULT_SENSE_MEMORY, ...(run ?? {}), ...(stage?.memory ?? {}) };
  if (merged.mapCaptain) merged.mapCaptain = { ...merged.mapCaptain, detector: kit?.flagDetector ?? 1, ...(kit?.mapCell ? { cell: kit.mapCell } : {}) };
  // The escape turn only for a robot that measures its speed: without that it ended pinned far more often (lean robot, stages 5-6: 13 % of flags with it, 57 % without).
  if (merged.escape && !(kit?.flow)) merged.escape = false;
  // The body layer belongs to a robot with the laser or the gyro. A run's own settings of it win over the stage's (experiments).
  // The car gets out of a jam by its own path and a spin (measured: runs ending trapped fell from 4-8 % to 0-2 %).
  if (kit?.car && merged.unstick === undefined) merged.unstick = "pivot";
  if (kit?.laser || kit?.imu) merged.body = { adapt: true, ...(kit.car ? { car: true } : {}), ...(merged.body ?? {}), ...(run?.body ?? {}) }; else delete merged.body;
  return merged;
}

export function runCases(snapshot: BrainSnapshot, specs: CaseSpec[]): CaseOutcome[] {
  // Parse the brain once and reuse it across trials (each trial resets its state).
  return specs.map((spec) => runCase(snapshot, spec));
}

export type Aggregate = {
  n: number; score: number; se: number; reach: number; crash: number; pain: number; traits: Traits; descriptor: number[];
  /** Overseer means over the trials: share reversing, share along walls, seconds pinned per trial, recoveries per trial. */
  watch: { reverse: number; wall: number; pinSeconds: number; recoveries: number };
  perStage: Record<number, { n: number; score: number; reach: number }>;
};

/** Mean score, its standard error across trials, and the trait / behaviour averages. */
export function aggregate(outcomes: CaseOutcome[]): Aggregate {
  const n = Math.max(1, outcomes.length), mean = (f: (o: CaseOutcome) => number): number => outcomes.reduce((s, o) => s + f(o), 0) / n;
  const score = mean((o) => o.score);
  const variance = outcomes.reduce((s, o) => s + (o.score - score) ** 2, 0) / Math.max(1, n - 1);
  const traits: Traits = { search: mean((o) => o.traits.search), safety: mean((o) => o.traits.safety), speed: mean((o) => o.traits.speed), smooth: mean((o) => o.traits.smooth), tidy: mean((o) => o.traits.tidy ?? 0) };
  const watch = { reverse: mean((o) => o.watch?.reverse ?? 0), wall: mean((o) => o.watch?.wall ?? 0), pinSeconds: mean((o) => o.watch?.pinSeconds ?? 0), recoveries: mean((o) => o.watch?.recoveries ?? 0) };
  const descriptor = outcomes[0]?.descriptor.map((_, k) => mean((o) => o.descriptor[k])) ?? [];
  const perStage: Aggregate["perStage"] = {};
  for (const o of outcomes) {
    const e = (perStage[o.stage] ??= { n: 0, score: 0, reach: 0 });
    e.n += 1; e.score += o.score; e.reach += o.reachFrac;
  }
  for (const e of Object.values(perStage)) { e.score /= e.n; e.reach /= e.n; }
  return { n: outcomes.length, score, se: Math.sqrt(variance / n), reach: mean((o) => o.reachFrac), crash: mean((o) => (o.crashed ? 1 : 0)), pain: mean((o) => o.pain), traits, descriptor, watch, perStage };
}
