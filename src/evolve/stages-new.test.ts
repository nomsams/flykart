import { describe, expect, it } from "vitest";
import { STAGES, caseFor, examBattery, memoryOf, runCase, trainingBattery, type CaseSpec } from "./cases";
import { waypointCourse, TICKS_PER_WAYPOINT } from "./courses";
import { flagSpots, lifeFlags, runLife } from "./life";
import { DEFAULT_MAP_CAPTAIN } from "./map-captain";
import { BASE_OBJECTIVE } from "./objective";
import { applyKit, BASE_KIT, IDEAL_REALITY, UPGRADED_KIT, validateKit } from "./reality";
import { buildScenario } from "./scenario";
import { DEFAULT_SENSE_MEMORY, SenseMemory } from "./sense-memory";
import { runEpisode } from "./drive";
import { SpikingNetwork, type BrainSnapshot } from "../core";
import { repositoryBrain } from "./test-brain";
import { InlineBackend } from "./backend";
import { EvolutionEngine } from "./engine";

const SCHOOL = STAGES.findIndex((s) => s.kind === "school"), LIFE = STAGES.findIndex((s) => s.kind === "life");

describe("the robot kit", () => {
  it("fits the upgraded parts to a drawn reality and leaves the robot as built alone", () => {
    const r = applyKit({ ...IDEAL_REALITY, speedFeedback: "command" }, UPGRADED_KIT);
    expect(r.flagDetectScale).toBeCloseTo(3.33, 6);
    expect(r.speedFeedback).toBe("measured");
    expect(r.flowNoise).toBeGreaterThan(0);
    expect(r.gyroDrift).toBeGreaterThan(0);
    const b = applyKit({ ...IDEAL_REALITY, speedFeedback: "command" }, BASE_KIT);
    expect(b.speedFeedback).toBe("command");
    expect(b.gyroDrift).toBeUndefined();
    expect(validateKit({ flagDetector: 50, gyro: "yes" })).toEqual({ flagDetector: 6, gyro: false, flow: false });
  });

  it("gives the sense memory a gyro heading that stays close to the truth", () => {
    const spec = caseFor(2, 11), sc = buildScenario(spec.scenario), mem = new SenseMemory(DEFAULT_SENSE_MEMORY);
    const reality = applyKit({ ...IDEAL_REALITY }, UPGRADED_KIT);
    let start = 0, worst = 0;
    runEpisode(SpikingNetwork.fromJSON(repositoryBrain()), { ...sc, spec: { ...sc.spec, maxTicks: 900 } }, reality, { seed: spec.seed, memory: mem, stallCutoffSeconds: 0, observe: (t) => {
      if (t.tick === 0) start = t.heading;
      const err = Math.atan2(Math.sin(t.heading - start - mem.pose.heading), Math.cos(t.heading - start - mem.pose.heading));
      if (t.tick > 2) worst = Math.max(worst, Math.abs(err));
    } });
    expect(worst).toBeLessThan(0.15); // 30 s: under 9 degrees
  });
});

describe("driver school and living in one place", () => {
  it("are the last two stages, after the six search stages", () => {
    expect(STAGES.length).toBe(8);
    expect(SCHOOL).toBe(6); expect(LIFE).toBe(7);
    expect(STAGES.slice(0, 6).every((s) => (s.kind ?? "search") === "search")).toBe(true);
    expect(STAGES[LIFE].kit).toEqual(UPGRADED_KIT);
  });

  it("builds courses of waypoints 48 px apart with 3 s for each", () => {
    const base = buildScenario(caseFor(SCHOOL, 3).scenario), course = waypointCourse(base, 3)!;
    expect(course.goals.length).toBeGreaterThan(3);
    expect(course.spec.maxTicks).toBe(course.goals.length * TICKS_PER_WAYPOINT);
    for (let i = 1; i < course.goals.length; i += 1) expect(Math.hypot(course.goals[i].x - course.goals[i - 1].x, course.goals[i].y - course.goals[i - 1].y)).toBeLessThanOrEqual(48 * Math.SQRT2 + 1);
  });

  it("runs a driver-school case as a guided course, scored on the share of waypoints", () => {
    const out = runCase(repositoryBrain(), { ...caseFor(SCHOOL, 5), senseMemory: true });
    expect(out.goalTarget).toBeGreaterThan(3);
    expect(out.reachFrac).toBeGreaterThan(0);
    expect(out.reachFrac).toBeLessThanOrEqual(1);
  });

  it("puts a life's flags at three favourite spots, or anywhere, always on reachable floor", () => {
    const base = buildScenario(caseFor(LIFE, 2).scenario), spots = flagSpots(base);
    expect(spots.length).toBeGreaterThan(20);
    const fav = lifeFlags(base, { trials: 12, maxTicks: 100, placement: "favourite" }, 4);
    expect(new Set(fav.map((f) => `${f.x},${f.y}`)).size).toBeLessThanOrEqual(3);
    const any = lifeFlags(base, { trials: 12, maxTicks: 100, placement: "anywhere" }, 4);
    expect(new Set(any.map((f) => `${f.x},${f.y}`)).size).toBeGreaterThan(3);
  });

  it("lives several trials with one memory, so the captain's map carries over", () => {
    const base = buildScenario(caseFor(LIFE, 2).scenario);
    const mem = new SenseMemory({ ...DEFAULT_SENSE_MEMORY, mapCaptain: { ...DEFAULT_MAP_CAPTAIN, keepMap: true } });
    const results = runLife(SpikingNetwork.fromJSON(repositoryBrain()), base, { trials: 2, maxTicks: 300, placement: "favourite" }, 9, mem, () => ({ ...IDEAL_REALITY }));
    expect(results).toHaveLength(2);
    // Something was mapped in the first trial and is still blocked after the second one began.
    let any = false; for (let c = 0; c < 191 * 191 && !any; c += 1) any = mem.mapCaptain!.blocked(c);
    expect(any).toBe(true);
  });

  it("runs a life case through the upgraded robot and the map captain, whatever the run's settings", () => {
    const spec: CaseSpec = { ...caseFor(LIFE, 1), senseMemory: false };
    const merged = memoryOf(spec, STAGES[LIFE], STAGES[LIFE].kit);
    expect(merged && merged.mapCaptain?.detector).toBeCloseTo(3.33, 6);
    expect(merged && merged.escape).toBe(true);
    expect(memoryOf({ senseMemory: false }, STAGES[0], undefined)).toBe(false);
  }, 60000);

  it("never runs driver school or lives as guided trials, and exams them like any stage", () => {
    const battery = trainingBattery(SCHOOL, 3, 1, 40, BASE_OBJECTIVE, 0, { guidedShare: 1 });
    expect(battery.some((c) => c.guided)).toBe(false);
    expect(examBattery(LIFE, 3).every((c) => c.stage === LIFE)).toBe(true);
  });
});

describe("the engine", () => {
  it("stamps the robot kit and the map captain on every trial", async () => {
    const seen: CaseSpec[] = [], inline = new InlineBackend();
    const spy = { get size() { return inline.size; }, evaluate: (brains: BrainSnapshot[], cases: CaseSpec[]) => { seen.push(...cases); return inline.evaluate(brains, cases); } };
    const engine = EvolutionEngine.fresh(repositoryBrain(), { population: 4, parents: 2, elites: 1, battery: 2, examSize: 2, examEvery: 1, patience: 2, tournamentSize: 2, branchesPerStage: 1, maxGenerationsPerBranch: 2, lastStage: 0, runSeed: 3, kit: UPGRADED_KIT, mapCaptain: DEFAULT_MAP_CAPTAIN, captain: null }, spy);
    await engine.run(() => engine.state.generation >= 2);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((c) => c.kit?.gyro === true && typeof c.senseMemory === "object" && (c.senseMemory as { mapCaptain?: unknown }).mapCaptain)).toBe(true);
  }, 120000);
});
