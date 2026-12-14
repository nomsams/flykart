import { describe, expect, it } from "vitest";
import { mulberry32 } from "../vision/rng";
import { BodyAdapter, FACTORY_CALIBRATION, LaserFilter, lever, nominalSpeed } from "./body";
import { simulatedCalibration } from "./calibration-sim";
import { memoryOf, STAGES } from "./cases";
import { generateForest, stepWalkers } from "./habitats";
import { LaserRanger } from "./range-sensors";
import { BASE_KIT, IDEAL_REALITY, SENSOR_KIT, type Reality } from "./reality";
import { DEFAULT_SENSE_MEMORY, SenseMemory } from "./sense-memory";
import { SolidIndex } from "./solid-index";

const body = (plant: Partial<Reality["plant"]>): Reality => ({ ...IDEAL_REALITY, plant: { ...IDEAL_REALITY.plant, ...plant } });

describe("calibration", () => {
  it("measures a weak, pulling, twitchy body it was not told about", () => {
    const c = simulatedCalibration(body({ deadband: 0.18, powerScale: 0.7, turnScale: 1.5, steerBias: 0.12, motorLag: 0.7, delayTicks: 1 }), 3);
    expect(c.ok).toBe(true);
    expect(Math.abs(c.deadband - 0.18)).toBeLessThan(0.07);
    expect(Math.abs(c.speedGain / 0.7 - 1)).toBeLessThan(0.15);
    // Grip of the pavement it is measured on (1.02) is part of how the body turns.
    expect(Math.abs(c.turnGain / (1.5 * 1.02) - 1)).toBeLessThan(0.12);
    expect(Math.abs(c.turnBias - 0.12 * 1.5)).toBeLessThan(0.08);
  });
});

describe("body adapter", () => {
  /** Drive a body with the given turn gain and pull, the adapter learning from a perfect gyro. */
  function drive(adapter: BodyAdapter, turnGain: number, bias: number, ticks: number): { wanted: number; got: number } {
    let wheel = 0, speed = 0, rate = 0, error = 0, asked = 0;
    for (let t = 0; t < ticks; t += 1) {
      adapter.observe(rate, undefined, false, false);
      const wanted = { steer: Math.sin(t / 40) * 0.6, throttle: 0.7, brake: 0, reverse: 0 };
      const motor = adapter.compensate(wanted);
      adapter.commanded(motor);
      wheel += (motor.steer - wheel) * 0.24;
      speed = nominalSpeed(speed, (motor.throttle - 0.1) / 0.9, 0, 0);
      rate = (turnGain * wheel + bias) * lever(speed);
      if (t > ticks - 200) { error += Math.abs(rate - wanted.steer * lever(speed)); asked += Math.abs(wanted.steer * lever(speed)); }
    }
    return { wanted: asked / 200, got: error / 200 };
  }

  it("learns a body's steering and then turns it as asked", () => {
    const still = drive(new BodyAdapter(FACTORY_CALIBRATION, false), 1.7, 0.2, 600);
    const adapter = new BodyAdapter(FACTORY_CALIBRATION, true), learned = drive(adapter, 1.7, 0.2, 600);
    expect(adapter.turnGain).toBeGreaterThan(1.45);
    expect(adapter.turnBias).toBeGreaterThan(0.12);
    expect(learned.got).toBeLessThan(still.got * 0.5);
  });

  it("says it is stuck when it should be swinging round and is not", () => {
    const adapter = new BodyAdapter();
    for (let t = 0; t < 90 && !adapter.stuck; t += 1) { adapter.observe(0, undefined, false, false); adapter.commanded(adapter.compensate({ steer: 1, throttle: 0.8, brake: 0, reverse: 0 })); }
    expect(adapter.stuck).toBe(true);
    expect(adapter.speed).toBe(0);
  });

  it("says it is stuck when the thing ahead stops getting closer", () => {
    const adapter = new BodyAdapter();
    for (let t = 0; t < 150 && !adapter.stuck; t += 1) { adapter.observe(0, t % 2 ? undefined : 60, false, false); adapter.commanded(adapter.compensate({ steer: 0, throttle: 0.8, brake: 0, reverse: 0 })); }
    expect(adapter.stuck).toBe(true);
  });
});

describe("laser filter", () => {
  it("ignores a single wild reading", () => {
    const f = new LaserFilter();
    for (let t = 0; t < 20; t += 1) f.update(t % 2 ? undefined : 80, 0, 0);
    f.update(20, 0, 0);
    expect(f.range).toBeGreaterThan(75);
    expect(f.moving).toBe(false);
  });

  it("accepts something new that stays", () => {
    const f = new LaserFilter();
    for (let t = 0; t < 20; t += 1) f.update(t % 2 ? undefined : 150, 0, 0);
    for (let t = 0; t < 8; t += 1) f.update(t % 2 ? undefined : 40, 0, 0);
    expect(f.range).toBeCloseTo(40, 0);
  });

  it("tells a thing walking up from the robot's own approach", () => {
    const own = new LaserFilter(), walking = new LaserFilter();
    // The robot drives at 30 px/s toward a wall; a standing robot watches someone walk up at 30 px/s.
    for (let t = 0; t < 60; t += 1) {
      own.update(t % 2 ? undefined : 140 - t, 30, 0);
      walking.update(t % 2 ? undefined : 140 - t, 0, 0);
    }
    expect(own.moving).toBe(false);
    expect(walking.approaching).toBe(true);
  });
});

describe("filter and body model together", () => {
  it("still notices it is stuck: a wall that stops getting closer is not a thing walking away", () => {
    const f = new LaserFilter(), a = new BodyAdapter();
    let stuck = false;
    for (let t = 0; t < 180; t += 1) {
      const sample = t % 2 ? undefined : 60;
      f.update(sample, a.speed, 0);
      a.observe(0, f.forModel(sample), f.moving, false);
      a.commanded(a.compensate({ steer: 0, throttle: 0.8, brake: 0, reverse: 0 }));
      stuck ||= a.stuck;
    }
    expect(stuck).toBe(true);
  });

  it("keeps something crossing the beam out of the speed estimate", () => {
    const f = new LaserFilter();
    for (let t = 0; t < 20; t += 1) f.update(t % 2 ? undefined : 150, 0, 0);
    f.update(40, 0, 0);
    expect(f.forModel(40)).toBeNull();
  });
});

describe("the forest and the laser in it", () => {
  const world = generateForest(11, 0.6);
  it("has trunks and things that walk, without stepping on the robot", () => {
    const walkers = world.obstacles.filter((o) => o.walk).map((o) => structuredClone(o));
    expect(walkers.length).toBeGreaterThan(0);
    const first = walkers[0], was = { x: first.x, y: first.y };
    for (let t = 0; t < 200; t += 1) stepWalkers(walkers, 5000, 5000);
    expect(Math.hypot(first.x - was.x, first.y - was.y)).toBeGreaterThan(0);
    // A robot standing on the walker's line is never walked into.
    for (let t = 0; t < 600; t += 1) { const x = (first.walk!.x0 + first.walk!.x1) / 2, y = (first.walk!.y0 + first.walk!.y1) / 2; stepWalkers([first], x, y); }
    expect(Math.hypot(first.x - (first.walk!.x0 + first.walk!.x1) / 2, first.y - (first.walk!.y0 + first.walk!.y1) / 2)).toBeGreaterThan(first.radius);
  });

  it("reads a wall at its distance, and farther things when they are bright", () => {
    const wall = (distance: number, shade: number): SolidIndex => new SolidIndex({
      seed: 1, half: 316, patches: [], zones: [], base: "grass", boundary: "fence",
      obstacles: [{ kind: "prop", x: distance + 4, y: 0, radius: 90, height: 60, tone: 1, parts: [{ shape: "box", x: distance + 4, y: 0, halfLength: 4, halfWidth: 80, z0: 0, z1: 60, color: [shade, shade, shade] }] }],
    }, mulberry32(1));
    const read = (index: SolidIndex): number[] => { const laser = new LaserRanger(mulberry32(4)); return Array.from({ length: 40 }, () => laser.read(index, -11, 0, 0)).filter((v): v is number => v !== null); };
    const near = read(wall(60, 0.8));
    expect(near.length).toBeGreaterThan(35);
    expect(near.sort((a, b) => a - b)[near.length >> 1]).toBeCloseTo(60, -1);
    // 150 px is 165 cm: white card answers from there, black does not.
    expect(read(wall(150, 0.95)).length).toBeGreaterThan(30);
    expect(read(wall(150, 0.05)).length).toBeLessThan(5);
  });
});

describe("the front end with the new sensors", () => {
  it("puts a laser echo into the centre of the view and corrects the motor command", () => {
    const memory = new SenseMemory({ ...DEFAULT_SENSE_MEMORY, body: { adapt: true, rezero: false, calibration: { ...FACTORY_CALIBRATION, deadband: 0.2, turnGain: 2 } } });
    const out = new Array(10).fill(0), seen = [0, 0];
    memory.sense({ gyro: 0, laser: 20 });
    memory.condition(new Array(10).fill(0), [0, 0], 0, 0, out, seen);
    expect(out[4]).toBeGreaterThan(0.8);
    expect(out[0]).toBe(0);
    const motor = memory.reflex({ steer: 0.6, throttle: 0.5, brake: 0, reverse: 0 }, new Array(19).fill(0));
    expect(motor.steer).toBeCloseTo(0.3);
    expect(motor.throttle).toBeCloseTo(0.6);
    expect(memory.wanted.steer).toBe(0.6);
  });

  it("stands at the dock and takes the gyro's new zero while standing", () => {
    const memory = new SenseMemory({ ...DEFAULT_SENSE_MEMORY, body: { adapt: true, calibration: { ...FACTORY_CALIBRATION } } });
    const out = new Array(10).fill(0), seen = [0, 0], drive = { steer: 0, throttle: 0.5, brake: 0, reverse: 0 };
    // The gyro now reads 0.03 rad/s too much (it was 0 when calibrated).
    let motor = drive;
    for (let t = 0; t < 30; t += 1) { memory.sense({ gyro: 0.03 }); memory.condition(new Array(10).fill(0), [0, 0], 0, 0, out, seen); motor = memory.reflex(drive, new Array(19).fill(0)) as typeof drive; }
    expect(motor.throttle).toBe(0);
    const before = memory.pose.heading;
    for (let t = 0; t < 90; t += 1) { memory.sense({ gyro: 0.03 }); memory.condition(new Array(10).fill(0), [0, 0], 0, 0, out, seen); memory.reflex({ ...drive, throttle: 0 }, new Array(19).fill(0)); }
    const drifted = Math.abs(memory.pose.heading - before);
    expect(drifted).toBeLessThan(0.03); // 0.09 rad without re-zeroing
  });

  it("is given only to a robot that carries the parts", () => {
    const stage = STAGES.find((s) => s.id === "forest")!;
    const sensors = memoryOf({ senseMemory: true }, stage, SENSOR_KIT), plain = memoryOf({ senseMemory: true }, stage, BASE_KIT);
    expect(sensors && sensors.body?.adapt).toBe(true);
    expect(plain && plain.body).toBeFalsy();
    const off = memoryOf({ senseMemory: { ...DEFAULT_SENSE_MEMORY, body: { adapt: false } } }, stage, SENSOR_KIT);
    expect(off && off.body?.adapt).toBe(false);
  });
});
