import { describe, expect, it } from "vitest";
import { Captain, DEFAULT_CAPTAIN, validateCaptain } from "./captain";
import { SenseMemory, DEFAULT_SENSE_MEMORY, memoryFor } from "./sense-memory";
import { trainingBattery, caseFor } from "./cases";
import { BASE_OBJECTIVE } from "./objective";
import { runEpisode } from "./drive";
import { IDEAL_REALITY } from "./reality";
import { buildScenario } from "./scenario";
import { SpikingNetwork } from "../core";
import { repositoryBrain } from "./test-brain";
import { InlineBackend } from "./backend";
import { EvolutionEngine } from "./engine";
import type { CaseSpec } from "./cases";
import type { BrainSnapshot } from "../core";

const open = (): number[] => new Array(10).fill(0);

describe("the captain", () => {
  it("stays quiet while a real flag is in view and names a place to go when nothing is", () => {
    const c = new Captain(), out = [0, 0];
    expect(c.advise(0, 0, 0, open(), [0.2, 0.4], true, out)).toBe(false);
    expect(out).toEqual([0.2, 0.4]);
    expect(c.advise(0, 0, 0, open(), [0.2, 0.4], false, out)).toBe(false); // still reported by the sense memory: not the captain's to speak over
    const c2 = new Captain();
    expect(c2.advise(0, 0, 0, open(), [0, 0], false, out)).toBe(true);
    expect(out[1]).toBe(DEFAULT_CAPTAIN.size);
  });

  it("heads for open ground rather than a wall", () => {
    const c = new Captain({ ...DEFAULT_CAPTAIN, commit: 20 }), out = [0, 0];
    const wallAhead = open(); for (const k of [3, 4, 5]) wallAhead[k] = 0.95;
    c.advise(0, 0, 0, wallAhead, [0, 0], false, out);
    expect(Math.abs(out[0])).toBeGreaterThan(0.1); // turns toward one of the open flanks
  });

  it("goes back to where a flag was last seen after it drops out of the picture, and forgets it once reached", () => {
    const c = new Captain({ ...DEFAULT_CAPTAIN, flagMemory: 300 }), out = [0, 0];
    c.advise(0, 0, 0, open(), [0.25, 0.3], true, out); // 45 degrees to the left, about 70 px away
    c.advise(0, 0, 0, open(), [0, 0], false, out);
    expect(out[0]).toBeCloseTo(0.25, 1);
    expect(out[1]).toBe(DEFAULT_CAPTAIN.size);
    c.flagReached();
    c.advise(0, 0, 0, open(), [0, 0], false, out);
    expect(out[0]).not.toBeCloseTo(0.25, 1); // exploring now, not the old bearing
    const e = new Captain({ ...DEFAULT_CAPTAIN, flagMemory: 0 });
    e.advise(0, 0, 0, open(), [0.25, 0.3], true, out);
    e.advise(0, 0, 0, open(), [0, 0], false, out);
    expect(out[0]).not.toBeCloseTo(0.25, 1);
  });

  it("drops its choice and marks the ground ahead as covered at a dead end", () => {
    const c = new Captain({ ...DEFAULT_CAPTAIN, commit: 500 }), out = [0, 0];
    c.advise(0, 0, 0, open(), [0, 0], false, out);
    const first = out[0];
    c.deadEnd(0, 0, 0);
    c.advise(0, 0, 0, open(), [0, 0], false, out);
    expect(Math.abs(out[0])).toBeGreaterThanOrEqual(Math.abs(first)); // it chose again, and not straight into the same dead end
    expect(Math.abs(out[0])).toBeGreaterThan(0);
  });

  it("clamps its settings and ignores nonsense", () => {
    expect(validateCaptain({ size: 9, commit: -5, novelty: NaN, flagMemory: 1e6 })).toEqual({ size: 0.6, commit: 20, novelty: DEFAULT_CAPTAIN.novelty, flagMemory: 600, detour: DEFAULT_CAPTAIN.detour });
    expect(validateCaptain(undefined)).toEqual(DEFAULT_CAPTAIN);
  });

  it("is spoken through the same two inputs a flag uses, so any brain works with it", () => {
    const m = new SenseMemory({ ...DEFAULT_SENSE_MEMORY, captain: DEFAULT_CAPTAIN }), est = open(), out = [0, 0];
    m.condition(open(), [0, 0], 30, 0, est, out);
    expect(out[1]).toBe(DEFAULT_CAPTAIN.size);
    const none = new SenseMemory(DEFAULT_SENSE_MEMORY);
    none.condition(open(), [0, 0], 30, 0, est, out);
    expect(out).toEqual([0, 0]);
    expect(memoryFor(false, DEFAULT_CAPTAIN)).toBe(false);
    expect(memoryFor(true, null)).toBe(true);
    expect(memoryFor(true, DEFAULT_CAPTAIN)).toEqual({ ...DEFAULT_SENSE_MEMORY, captain: DEFAULT_CAPTAIN });
  });
});

describe("driver school", () => {
  it("marks only current-stage training trials, in about the share asked for, and never when the share is 0", () => {
    const none = trainingBattery(2, 7, 1, 200, BASE_OBJECTIVE, 0.3, {});
    expect(none.some((c) => c.guided)).toBe(false);
    const some = trainingBattery(2, 7, 1, 400, BASE_OBJECTIVE, 0.3, { guidedShare: 0.25 });
    const current = some.filter((c) => c.stage === 2), guided = current.filter((c) => c.guided);
    expect(guided.length / current.length).toBeGreaterThan(0.15);
    expect(guided.length / current.length).toBeLessThan(0.35);
    expect(some.filter((c) => c.stage !== 2).some((c) => c.guided)).toBe(false);
  });

  it("hands the brain the flag's direction from the first tick, even a flag the camera cannot see", () => {
    const spec = caseFor(1, 5), sc = buildScenario(spec.scenario), seen: number[] = [], plain: number[] = [];
    runEpisode(SpikingNetwork.fromJSON(repositoryBrain()), sc, { ...IDEAL_REALITY }, { seed: spec.seed, guided: true, onTick: (s) => { if (seen.length < 5) seen.push(s[1]); } });
    expect(seen.length).toBe(5);
    expect(seen.every((v) => v > 0)).toBe(true);
    runEpisode(SpikingNetwork.fromJSON(repositoryBrain()), sc, { ...IDEAL_REALITY }, { seed: spec.seed, onTick: (s) => { if (plain.length < 5) plain.push(s[1]); } });
    expect(plain.every((v) => v === 0)).toBe(true);
  });

  it("lets a trained brain still run its trials with a captain in front", () => {
    const spec = caseFor(0, 3), r = runEpisode(SpikingNetwork.fromJSON(repositoryBrain()), buildScenario(spec.scenario), { ...IDEAL_REALITY }, { seed: spec.seed, memory: { ...DEFAULT_SENSE_MEMORY, captain: DEFAULT_CAPTAIN } });
    expect(r.ticks).toBeGreaterThan(30);
    expect(r.endedBy).toBeDefined();
  });
});

describe("the engine hands the crew to every trial", () => {
  const base = { population: 4, parents: 2, elites: 1, battery: 3, examSize: 2, examEvery: 1, patience: 2, tournamentSize: 2, branchesPerStage: 1, maxGenerationsPerBranch: 2, lastStage: 0, runSeed: 9 };
  const record = async (config: Record<string, unknown>, fix?: (e: EvolutionEngine) => void): Promise<CaseSpec[]> => {
    const seen: CaseSpec[] = [], inline = new InlineBackend();
    const spy = { get size() { return inline.size; }, evaluate: (brains: BrainSnapshot[], cases: CaseSpec[]) => { seen.push(...cases); return inline.evaluate(brains, cases); } };
    const engine = EvolutionEngine.fresh(repositoryBrain(), config, spy);
    fix?.(engine);
    await engine.run(() => engine.state.generation >= 3);
    return seen;
  };

  it("stamps the captain on every trial and runs a share of the training trials as driver school", async () => {
    const seen = await record({ ...base, guidedShare: 1 });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((c) => typeof c.senseMemory === "object" && (c.senseMemory as { captain?: unknown }).captain)).toBe(true);
    expect(seen.some((c) => c.guided)).toBe(true);
  }, 120000);

  it("leaves the captain and the driver school out when told to, and for a run saved before they existed", async () => {
    const off = await record({ ...base, captain: null, guidedShare: 0 });
    expect(off.every((c) => c.senseMemory === true && !c.guided)).toBe(true);
    const old = await record({ ...base, guidedShare: 0 }, (e) => { delete (e.state.config as { captain?: unknown }).captain; });
    expect(old.every((c) => c.senseMemory === true)).toBe(true);
  }, 120000);
});
