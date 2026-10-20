import { describe, expect, it } from "vitest";
import { DEFAULT_SENSE_MEMORY, SenseMemory } from "./sense-memory";
import { caseFor } from "./cases";
import { runEpisode } from "./drive";
import { IDEAL_REALITY } from "./reality";
import { buildScenario } from "./scenario";
import { SpikingNetwork, type Action } from "../core";

const clear = (): number[] => new Array(10).fill(0);
const tick = (m: SenseMemory, mission: number[], speed = 40, steer = 0): { est: number[]; mission: number[] } => {
  const est = new Array(10).fill(0), out = [0, 0];
  m.condition(clear(), mission, speed, steer, est, out);
  return { est, mission: out };
};

describe("the memory in front of the brain", () => {
  it("is on by default with the flag memory and the reflex, and with the map of covered ground off", () => {
    expect(DEFAULT_SENSE_MEMORY).toEqual({ persistTicks: 60, inhibition: 0, reflex: true, stuckTicks: 10, deadZoneComp: true, avoidWater: true });
  });

  it("takes a robot that keeps driving at a blocked front for the set time to be wedged, reports it as stopped, and lets go once the front clears", () => {
    const m = new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: true, stuckTicks: 10 });
    const blocked = [0, 0, 0, 0.95, 0.95, 0.95, 0, 0, 0, 0];
    const out = new Array(10).fill(0), mission = [0, 0];
    for (let t = 0; t < 9; t += 1) m.condition(blocked, [0, 0], 40, 0, out, mission);
    expect(m.stuck).toBe(false);
    m.condition(blocked, [0, 0], 40, 0, out, mission);
    expect(m.stuck).toBe(true);
    m.condition(blocked, [0, 0], 0, 0, out, mission); // it now reads its own speed as 0, and must stay wedged while the front stays blocked
    expect(m.stuck).toBe(true);
    m.condition(clear(), [0, 0], 0, 0, out, mission);
    expect(m.stuck).toBe(false);
  });

  it("never second-guesses a measured speed, and a short pause at a wall is not being stuck", () => {
    const m = new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: true, stuckTicks: 10 });
    const blocked = [0, 0, 0, 0.95, 0.95, 0.95, 0, 0, 0, 0], out = new Array(10).fill(0), mission = [0, 0];
    for (let t = 0; t < 30; t += 1) m.condition(blocked, [0, 0], 40, 0, out, mission, true);
    expect(m.stuck).toBe(false);
    const n = new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: true, stuckTicks: 10 });
    for (let t = 0; t < 6; t += 1) n.condition(blocked, [0, 0], 40, 0, out, mission);
    n.condition(clear(), [0, 0], 40, 0, out, mission);
    for (let t = 0; t < 6; t += 1) n.condition(blocked, [0, 0], 40, 0, out, mission);
    expect(n.stuck).toBe(false);
  });

  it("turns round in a multi-point turn when backing out has just failed, with escape on", () => {
    const pinned = new Array(19).fill(0); pinned[5] = pinned[6] = pinned[7] = 0.97; pinned[15] = 0.3;
    const go = { steer: 0, throttle: 0.5, brake: 0, reverse: 0 };
    const run = (escape: boolean): Action[] => {
      const m = new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: true, escape }), out: Action[] = [];
      for (let t = 0; t < 21; t += 1) m.condition(clear(), [0, 0], 0, 0, new Array(10).fill(0), [0, 0]);
      for (let t = 0; t < 80; t += 1) out.push(m.reflex(go, pinned));
      return out;
    };
    const plain = run(false), turning = run(true);
    expect(plain.slice(0, 24).every((a) => (a.reverse ?? 0) > 0)).toBe(true);
    // The second back-out comes right after the first: without escape it backs out again, with escape it starts going forward
    // with the wheel the other way partway through (a three-point turn).
    expect(plain.slice(25, 80).some((a) => a.throttle > 0)).toBe(false);
    expect(turning.slice(25, 80).some((a) => a.throttle > 0)).toBe(true);
  });

  it("lifts a gentle pedal out of the motor dead zone and leaves a zero pedal alone", () => {
    const m = new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: false, deadZoneComp: true });
    const none = new Array(19).fill(0);
    expect(m.reflex({ steer: 0.2, throttle: 0.1, brake: 0, reverse: 0 }, none, 0.2).throttle).toBeCloseTo(0.28, 6);
    expect(m.reflex({ steer: 0, throttle: 0, brake: 0, reverse: 0 }, none, 0.2).throttle).toBe(0);
    expect(m.reflex({ steer: 0, throttle: 1, brake: 0, reverse: 0 }, none, 0.2).throttle).toBe(1);
    const off = new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: false });
    expect(off.reflex({ steer: 0, throttle: 0.1, brake: 0, reverse: 0 }, none, 0.2).throttle).toBe(0.1);
  });

  it("keeps reporting a flag that has left the picture for the set time, and then stops", () => {
    const m = new SenseMemory({ persistTicks: 20, inhibition: 0, reflex: false });
    expect(tick(m, [0.2, 0.5]).mission).toEqual([0.2, 0.5]);
    for (let t = 1; t <= 20; t += 1) {
      const seen = tick(m, [0, 0], 0, 0).mission;
      expect(seen[1], `tick ${t}`).toBeGreaterThan(0);
      expect(seen[0]).toBeCloseTo(0.2, 6);
    }
    expect(tick(m, [0, 0], 0, 0).mission).toEqual([0, 0]);
  });

  it("turns the remembered bearing as the robot turns, and forgets a flag that has been reached", () => {
    const m = new SenseMemory({ persistTicks: 60, inhibition: 0, reflex: false });
    tick(m, [0.3, 0.4]);
    let bearing = 0.3;
    for (let t = 0; t < 15; t += 1) bearing = tick(m, [0, 0], 40, 1).mission[0];
    expect(bearing).toBeLessThan(0.3); // steering towards a flag on that side brings it round to straight ahead
    expect(bearing).toBeGreaterThan(-1);
    m.flagReached();
    expect(tick(m, [0, 0]).mission).toEqual([0, 0]);
  });

  it("makes ground already covered look partly blocked when the map is on, and leaves it alone when off", () => {
    const on = new SenseMemory({ persistTicks: 0, inhibition: 0.5, reflex: false }), off = new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: false });
    let last = { est: clear(), mission: [0, 0] };
    for (let t = 0; t < 400; t += 1) { tick(off, [0, 0], 0, 0); last = tick(on, [0, 0], 0, 0); } // standing still: the ground ahead is covered by the 5x5 patch
    expect(Math.max(...last.est.slice(0, 9))).toBeGreaterThan(0);
    expect(Math.max(...tick(off, [0, 0], 0, 0).est)).toBe(0);
    // Not while a flag is in view: then the brain should simply go to it.
    expect(Math.max(...tick(on, [0.1, 0.4], 0, 0).est.slice(0, 9))).toBe(0);
  });

  it("backs out for a fixed time when pinned, steering away, then hands the wheel back", () => {
    const m = new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: true });
    const pinned = new Array(19).fill(0); pinned[6] = 0.99; pinned[15] = 0.5;
    const free = new Array(19).fill(0); free[11] = 0.5;
    const brain = { steer: 0.1, throttle: 0.9, brake: 0, reverse: 0 };
    for (let t = 0; t < 21; t += 1) m.condition(clear(), [0, 0], 0, 0, new Array(10).fill(0), [0, 0]);
    const first = m.reflex(brain, pinned);
    expect(first.reverse).toBeGreaterThan(0.5); expect(first.throttle).toBe(0); expect(Math.sign(first.steer)).toBe(-1);
    for (let t = 0; t < 24; t += 1) expect(m.reflex(brain, free).reverse).toBeGreaterThan(0.5);
    expect(m.reflex(brain, free)).toEqual(brain);
    // Never in the first moments of a trial, when the robot has not got going yet.
    const fresh = new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: true });
    expect(fresh.reflex(brain, pinned)).toEqual(brain);
    // Off, it never interferes.
    expect(new SenseMemory({ persistTicks: 0, inhibition: 0, reflex: false }).reflex(brain, pinned)).toEqual(brain);
  });
});

describe("trials with the memory", () => {
  it("are repeatable and differ from the raw senses only through the memory", () => {
    const brain = new SpikingNetwork(5, 19), spec = caseFor(1, 31), scenario = buildScenario(spec.scenario);
    const run = (memory?: boolean) => runEpisode(brain, scenario, IDEAL_REALITY, { seed: spec.seed, memory });
    const a = run(true), b = run(true), raw = run();
    expect(b.path).toBe(a.path); expect(b.ticks).toBe(a.ticks);
    expect(run(false).path).toBe(raw.path);
  });
});
