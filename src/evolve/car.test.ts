import { describe, expect, it } from "vitest";
import { mulberry32 } from "../vision/rng";
import { CAR_CHASSIS, IDEAL_PLANT, WorldSim, type WorldDef } from "../vision/world/world";
import { carModel } from "./body";
import { simulatedCalibration } from "./calibration-sim";
import { applyKit, CAR_KIT, sampleReality } from "./reality";
import { DEFAULT_SENSE_MEMORY, PLANNER_FACE, SenseMemory } from "./sense-memory";
import { Unstick } from "./unstick";

const empty: WorldDef = { seed: 1, half: 316, patches: [], zones: [], base: "pavement", boundary: "wall", obstacles: [] };
const sim = (world = empty, start = { x: 0, y: 0, heading: 0 }) =>
  new WorldSim(1, { world, start, goals: [{ x: -290, y: -290 }], goalLimit: 1, maxTicks: 6000, plant: { ...IDEAL_PLANT, chassis: CAR_CHASSIS } });
const drive = { steer: 0, throttle: 1, brake: 0, reverse: 0 };

describe("the car", () => {
  it("drives at its top speed, as the model of it says", () => {
    const s = sim(), model = carModel(CAR_CHASSIS);
    let v = 0;
    for (let i = 0; i < 90; i += 1) { s.step(drive); v = model.speed(v, 1, 0, 0); }
    expect(s.kart.speed).toBeCloseTo(CAR_CHASSIS.vmax, 0);
    expect(v).toBeCloseTo(CAR_CHASSIS.vmax, 0);
  });
  it("spins on the spot", () => {
    const s = sim();
    for (let i = 0; i < 30; i += 1) s.step({ steer: 0, throttle: 0, brake: 0, reverse: 0, pivot: 0.75 });
    expect(Math.hypot(s.kart.x, s.kart.y)).toBeLessThan(0.5);
    expect(s.kart.heading).toBeGreaterThan(1);
  });
  it("stops with its nose at a wall, and can back off", () => {
    const wall: WorldDef = { ...empty, obstacles: [{ kind: "prop", x: 64, y: 0, radius: 80, height: 40, tone: 1, label: "wall", parts: [{ shape: "box", x: 64, y: 0, heading: 0, halfLength: 4, halfWidth: 70, z0: 0, z1: 40, color: [0.8, 0.8, 0.8] }] }] };
    const s = sim(wall);
    for (let i = 0; i < 150; i += 1) s.step(drive);
    expect(s.kart.x + CAR_CHASSIS.halfLength).toBeLessThan(60.5);
    expect(s.kart.x + CAR_CHASSIS.halfLength).toBeGreaterThan(58);
    const at = s.kart.x;
    for (let i = 0; i < 30; i += 1) s.step({ steer: 0, throttle: 0, brake: 0, reverse: 1 });
    expect(at - s.kart.x).toBeGreaterThan(15);
  });
  it("is measured by the calibration routine", () => {
    for (const power of [0.7, 1, 1.4]) {
      const reality = applyKit(sampleReality(mulberry32(3), 0.5, "command"), CAR_KIT);
      reality.plant = { ...reality.plant, powerScale: power, steerBias: 0, turnScale: 1, deadband: 0.15 };
      const c = simulatedCalibration(reality, 5);
      expect(c.notes).toEqual([]);
      expect(c.speedGain).toBeGreaterThan(0.75 * power);
      expect(c.speedGain).toBeLessThan(1.3 * power);
      expect(c.turnGain).toBeGreaterThan(0.6);
      expect(c.turnGain).toBeLessThan(1.7);
    }
  });
  it("gets out of a jam by going back along its own path and turning", () => {
    const u = new Unstick("pivot");
    for (let i = 0; i < 20; i += 1) u.remember({ steer: 0.4, throttle: 0.6, brake: 0, reverse: 0 });
    u.start(100, 0.5);
    const first = u.step(1, 0)!;
    expect(first.reverse).toBeGreaterThan(0.5);
    expect(first.steer).toBeCloseTo(0.4);
    let turn = null;
    for (let i = 0; i < 20 && !turn?.pivot; i += 1) turn = u.step(1, 0);
    expect(turn!.pivot).toBeGreaterThan(0);
    let ticks = 0;
    while (u.step(0.1, 1.6) && ticks < 100) ticks += 1;
    expect(ticks).toBeLessThan(40);
  });
});

describe("facing a planner's waypoint", () => {
  const forward = { steer: 0, throttle: 0.6, brake: 0, reverse: 0 };
  const clear = [0, 0, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.3, 0, 0, 0, 0, 0, 0, 0];
  const memory = () => new SenseMemory({ ...DEFAULT_SENSE_MEMORY, face: { from: 0.7, patience: 90 } });

  it("spins to a new waypoint behind it, then leaves the wheel to the brain", () => {
    const m = memory();
    m.target(2.5, 100, 1);
    expect(m.reflex(forward, clear).pivot).toBeGreaterThan(0);
    m.target(0.1, 100, 1);
    expect(m.reflex(forward, clear)).toEqual(forward);
    // Turning away again (round something) is the brain's business while it is getting nearer.
    m.target(-2, 80, 1);
    expect(m.reflex(forward, clear)).toEqual(forward);
  });

  it("faces a different waypoint at once", () => {
    const m = memory();
    m.target(0, 100, 1); m.reflex(forward, clear);
    m.target(-2, 100, 2);
    expect(m.reflex(forward, clear).pivot).toBeLessThan(0);
  });

  it("leaves the brain to it when something is close", () => {
    const m = new SenseMemory({ ...DEFAULT_SENSE_MEMORY, face: PLANNER_FACE });
    const crate = [...clear];
    crate[4] = 0.9;
    m.target(2.5, 100, 1);
    expect(m.reflex(forward, crate)).toEqual(forward);
  });

  it("does nothing without the option", () => {
    const m = new SenseMemory(DEFAULT_SENSE_MEMORY);
    m.target(3, 100, 1);
    expect(m.reflex(forward, clear)).toEqual(forward);
  });
});
