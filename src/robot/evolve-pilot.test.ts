import { describe, expect, it } from "vitest";
import type { Action, SpikingNetwork } from "../core";
import { EvolvePilot, kartToSkidSteer, PILOT_KITS, pilotMemory, type PilotInput } from "./evolve-pilot";
import { DEFAULT_ADAPTER, motorRequests } from "./controls";
import { ESP_WIRING, DEFAULT_ROBOT, wiringIssues } from "./model";
import { wiringConnections } from "./wiring-diagram";

/** A stand-in brain that always drives forward. */
const forward = (): SpikingNetwork => ({ inputCount: 19, step: (): Action => ({ steer: 0, throttle: 0.5, brake: 0, reverse: 0 }), reset() { /* none */ } }) as unknown as SpikingNetwork;
/** A 160 x 120 RGBA frame of floor with a pink pennant painted at column `x`. */
function frame(x: number | null): Uint8ClampedArray {
  const f = new Uint8ClampedArray(160 * 120 * 4);
  for (let i = 0; i < 160 * 120; i++) { f[i * 4] = 190; f[i * 4 + 1] = 150; f[i * 4 + 2] = 110; f[i * 4 + 3] = 255; }
  if (x !== null) for (let y = 30; y < 50; y++) for (let c = x; c < x + 8; c++) { const i = (y * 160 + c) * 4; f[i] = 255; f[i + 1] = 51; f[i + 2] = 153; }
  return f;
}
const input = (over: Partial<PilotInput> = {}): PilotInput => ({
  estimates: new Array(10).fill(0.2), frame: null, frameFresh: true, hfovDeg: 104, body: { speed: 0.3, lastSteer: 0, lastDrive: 0.3 },
  sonar: { closeness: 0, echo: false }, bumped: false, odometry: { x: 0, z: 0, heading: 0 }, truth: { heading: 0, speed: 0.2 }, deadband: 0.14, ...over,
});

describe("the Evolve pilot in the 3D habitat", () => {
  it("gives each robot its front end: the escape turn only with a speed measurement, small map cells on the lean robot", () => {
    expect(pilotMemory("lean", "map").escape).toBe(false);
    expect(pilotMemory("lean", "map").mapCaptain?.cell).toBe(16);
    expect(pilotMemory("upgraded", "map").escape).toBe(true);
    expect(pilotMemory("base", "none").mapCaptain).toBeUndefined();
    expect(pilotMemory("base", "heuristic").captain).toBeTruthy();
    expect(PILOT_KITS.lean.kit.bumper).toBeFalsy(); // camera and sonar only: the sonar is the bumper
    expect(pilotMemory("lean", "map").smartEscape).toBeUndefined();
    expect(pilotMemory("lean", "map", "machine").smartEscape).toBe(true);
  });

  it("reads the flag from the camera's 160 x 120 frame the way Evolve does, and holds it between frames", () => {
    const p = new EvolvePilot("lean", "none");
    const right = p.step(forward(), input({ frame: frame(120), frameFresh: true }));
    expect(right.flag.visible).toBe(true);
    expect(right.sensors[0]).toBeGreaterThan(0); // to the right, in units of pi
    expect(right.sensors[1]).toBeGreaterThan(0);
    const held = p.step(forward(), input({ frame: frame(null), frameFresh: false }));
    expect(held.flag.visible).toBe(true);
    const gone = p.step(forward(), input({ frame: frame(null), frameFresh: true }));
    expect(gone.flag.visible).toBe(false);
  });

  it("finds the flag from further away on the lean robot than as built (a small blob counts)", () => {
    const tiny = new Uint8ClampedArray(frame(null));
    for (let y = 40; y < 43; y++) for (let c = 80; c < 83; c++) { const i = (y * 160 + c) * 4; tiny[i] = 255; tiny[i + 1] = 51; tiny[i + 2] = 153; }
    expect(new EvolvePilot("lean", "none").step(forward(), input({ frame: tiny })).flag.visible).toBe(true);
    expect(new EvolvePilot("base", "none").step(forward(), input({ frame: tiny })).flag.visible).toBe(false);
  });

  it("has no bumper on the lean robot: contact alone changes nothing, and a switch is only used on a robot that has one", () => {
    const p = new EvolvePilot("lean", "none");
    let last = p.step(forward(), input({ bumped: true }));
    for (let t = 0; t < 40; t++) last = p.step(forward(), input({ bumped: true }));
    expect(last.action.reverse ?? 0).toBe(0);
  });

  it("with the escape state machine, takes the sonar as the bumper: a close echo held while driving backs the robot out", () => {
    const p = new EvolvePilot("lean", "none", "machine");
    const close = input({ sonar: { closeness: 0.97, echo: true } });
    let last = p.step(forward(), input());
    for (let t = 0; t < 40; t++) last = p.step(forward(), input());
    for (let t = 0; t < 10; t++) last = p.step(forward(), close);
    expect(last.action.reverse ?? 0).toBe(0); // a graze
    for (let t = 0; t < 20; t++) last = p.step(forward(), close);
    expect(last.action.reverse ?? 0).toBeGreaterThan(0);
    expect(last.escape).toMatch(/backing out/);
    // The plain back-out does not use the sonar this way.
    const plain = new EvolvePilot("lean", "none");
    for (let t = 0; t < 70; t++) last = plain.step(forward(), close);
    expect(last.action.reverse ?? 0).toBe(0);
  });

  it("gives the laser robot its body layer: a laser echo reaches the brain's centre view and the dead zone is lifted", () => {
    expect(pilotMemory("sensors", "none").body?.adapt).toBe(true);
    expect(pilotMemory("lean", "none").body).toBeUndefined();
    const p = new EvolvePilot("sensors", "none");
    let step = p.step(forward(), input({ laser: 20 }));
    expect(step.action.throttle).toBe(0); // standing at the dock to zero the gyro
    for (let t = 0; t < 30; t += 1) step = p.step(forward(), input({ laser: 20 }));
    expect(step.sensors[2 + 4]).toBeGreaterThan(0.8);
    expect(step.action.throttle).toBeCloseTo(0.14 + 0.86 * 0.5);
  });

  it("lets the map captain name a waypoint in world metres", () => {
    const p = new EvolvePilot("lean", "map");
    let last = p.step(forward(), input());
    for (let t = 0; t < 30; t++) last = p.step(forward(), input({ odometry: { x: t * 0.01, z: 0, heading: 0 } }));
    expect(last.waypoint).not.toBeNull();
    expect(Math.abs(last.waypoint!.x)).toBeLessThan(10);
  });
});

describe("the bumper switch in the wiring", () => {
  it("fits on GPIO33 beside the motors and the sonar, with a note about the LED pad, and clashes are errors", () => {
    const w = { ...ESP_WIRING, bumper: 33 };
    const issues = wiringIssues(w);
    expect(issues.errors).toEqual([]);
    expect(issues.notes.some((n) => /Bumper switch on GPIO33/.test(n))).toBe(true);
    expect(wiringIssues({ ...ESP_WIRING, bumper: 12 }).errors.length).toBeGreaterThan(0);
    const net = wiringConnections(w, DEFAULT_ROBOT).find((n) => n.id === "bumper")!;
    expect(net.pin).toBe(33);
    expect(net.state).toBe("note");
    expect(wiringConnections(ESP_WIRING, DEFAULT_ROBOT).find((n) => n.id === "bumper")!.state).toBe("off");
  });
});

describe("the car in the 3D habitat", () => {
  it("has the car's front end, and a spin turns the two sides against each other", () => {
    const memory = pilotMemory("car", "map");
    expect(memory.unstick).toBe("pivot");
    expect(memory.body).toMatchObject({ adapt: true, car: true });
    const spin = motorRequests(kartToSkidSteer({ steer: 0, throttle: 0, brake: 0, reverse: 0, pivot: 0.5 }), DEFAULT_ADAPTER);
    expect(spin.left).toBeGreaterThan(0);
    expect(spin.right).toBeCloseTo(-spin.left);
    const straight = motorRequests({ steer: 0, throttle: 0.5, brake: 0, reverse: 0 }, DEFAULT_ADAPTER);
    expect(straight.right).toBeCloseTo(straight.left);
  });
});
