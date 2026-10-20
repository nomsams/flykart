import { describe, expect, it } from "vitest";
import type { Action } from "../core";
import { EscapeMachine } from "./escape";
import { DEFAULT_SENSE_MEMORY, SenseMemory, memoryFor } from "./sense-memory";
import { kartToSkidSteer } from "../robot/evolve-pilot";

const drive = (steer = 0): Action => ({ steer, throttle: 0.6, brake: 0, reverse: 0 });
/** 19 inputs: nothing in front, nothing on the sonar, open-heading hint `hint`. */
const sensors = (over: Record<number, number> = {}): number[] => { const s = new Array(19).fill(0); for (const [k, v] of Object.entries(over)) s[Number(k)] = v; return s; };
/** Drive for `n` ticks steering `steer`, nothing in sight. */
const cruise = (m: EscapeMachine, n: number, steer: number, s = sensors()): void => { for (let t = 0; t < n; t += 1) expect(m.step(drive(steer), s, null)).toBeNull(); };

describe("the escape state machine", () => {
  it("leaves the wheel with the brain until something is wrong", () => {
    const m = new EscapeMachine();
    cruise(m, 100, 0.3);
    expect(m.state).toBe("drive");
  });

  it("takes the sonar as a bumper: a close echo for half a second while driving forward is a press, a graze is not", () => {
    const m = new EscapeMachine();
    cruise(m, 25, 0);
    const close = sensors({ 17: 0.97, 18: 1 });
    for (let t = 0; t < 10; t += 1) expect(m.step(drive(), close, null)).toBeNull();
    for (let t = 0; t < 5; t += 1) m.step(drive(), sensors({ 17: 0.2, 18: 1 }), null); // a farther echo again: the count starts over
    for (let t = 0; t < 14; t += 1) expect(m.step(drive(), close, null)).toBeNull();
    const out = m.step(drive(), close, null);
    expect(out).not.toBeNull();
    expect(out!.reverse).toBeGreaterThan(0);
    expect(m.lastReason).toBe("sonar pressed");
  });

  it("counts the silence right after a close echo (the 2 cm blind zone) as still pressed", () => {
    const m = new EscapeMachine();
    cruise(m, 25, 0);
    m.step(drive(), sensors({ 17: 0.98, 18: 1 }), null);
    let out: Action | null = null;
    for (let t = 0; t < 20 && !out; t += 1) out = m.step(drive(), sensors(), null); // silence: inside the blind zone
    expect(out).not.toBeNull();
    const open = new EscapeMachine();
    cruise(open, 25, 0);
    for (let t = 0; t < 40; t += 1) expect(open.step(drive(), sensors(), null)).toBeNull(); // silence in open space is not a press
  });

  it("backs out with the nose swinging away from the side it had been turning to, then arcs that way, when nothing is in front", () => {
    const left = new EscapeMachine();
    cruise(left, 80, -0.8); // turning left
    const back = left.step(drive(-0.8), sensors(), "front blocked")!;
    expect(left.lastSide).toBe(1); // it ends up heading right
    expect(back.reverse).toBeGreaterThan(0);
    expect(back.steer).toBeLessThan(0); // the kart turns the other way round when reversing: the nose swings right
    for (let t = 0; t < 40 && left.state === "back"; t += 1) left.step(drive(-0.8), sensors(), null);
    expect(left.state).toBe("drive");
    expect(left.veer).toBe(1); // the brain is then pointed to the right, and drives
    expect(left.step(drive(-0.8), sensors(), null)).toBeNull();
    for (let t = 0; t < 40; t += 1) left.step(drive(-0.8), sensors(), null);
    expect(left.veer).toBe(0); // and the veer wears off
    const right = new EscapeMachine();
    cruise(right, 80, 0.8);
    right.step(drive(0.8), sensors(), "front blocked");
    expect(right.lastSide).toBe(-1);
  });

  it("can swing toward the side it was turning to instead (the experiment's other polarity)", () => {
    const m = new EscapeMachine({ back: 20, swing: 24, hold: 15, toward: true });
    cruise(m, 80, -0.8);
    m.step(drive(-0.8), sensors(), "front blocked");
    expect(m.lastSide).toBe(-1);
  });

  it("goes by the open-heading hint when there is something in front, whatever it was turning to", () => {
    const m = new EscapeMachine();
    cruise(m, 80, -0.8);
    m.step(drive(-0.8), sensors({ 5: 0.95, 6: 0.95, 7: 0.95, 15: -0.6 }), "front blocked");
    expect(m.lastSide).toBe(-1); // open to the left, so left, although it had been turning left
  });

  it("tries the other side the second time in a row only when asked to (it hurt in the measurements)", () => {
    const plain = new EscapeMachine();
    cruise(plain, 80, 0.8);
    plain.step(drive(0.8), sensors(), "front blocked");
    const same = plain.lastSide;
    while (plain.state === "back") plain.step(drive(0.8), sensors(), null);
    plain.step(drive(0.8), sensors(), "front blocked");
    expect(plain.lastSide).toBe(same);
    const m = new EscapeMachine({ back: 24, swing: 30, hold: 15, escalate: true });
    cruise(m, 80, 0.8);
    m.step(drive(0.8), sensors(), "front blocked");
    const first = m.lastSide;
    while (m.state === "back") m.step(drive(0.8), sensors(), null);
    m.step(drive(0.8), sensors(), "front blocked");
    expect(m.lastSide).toBe(-first);
  });

  it("points the brain's mission input to the escape side while it veers, but never over a flag the camera sees", () => {
    const m = new SenseMemory({ ...DEFAULT_SENSE_MEMORY, smartEscape: true });
    const est = new Array(10).fill(0.1), out = [0, 0], conditioned = new Array(10).fill(0), blocked = sensors({ 11: 0, 5: 0.97, 6: 0.97, 7: 0.97 });
    for (let t = 0; t < 40; t += 1) { m.condition(est, [0, 0], 30, -0.8, conditioned, out, false); m.reflex(drive(-0.8), sensors({ 11: 0.4 })); }
    for (let t = 0; t < 60 && m.escapeMachine!.state !== "back"; t += 1) { m.condition(est, [0, 0], 0, -0.8, conditioned, out, false); m.reflex(drive(-0.8), blocked); }
    expect(m.escapeMachine!.state).toBe("back");
    for (let t = 0; t < 40 && m.escapeMachine!.state === "back"; t += 1) m.reflex(drive(-0.8), blocked);
    m.condition(est, [0, 0], 30, 0, conditioned, out, false);
    expect(out[0]).toBeGreaterThan(0); // it had been turning left: veer right
    expect(out[1]).toBeGreaterThan(0);
    m.condition(est, [-0.2, 0.4], 30, 0, conditioned, out, false);
    expect(out).toEqual([-0.2, 0.4]);
  });

  it("is wired into the sense memory, which then reads the speed as 0 while the sonar is pressed", () => {
    const m = new SenseMemory({ ...DEFAULT_SENSE_MEMORY, smartEscape: true });
    const est = new Array(10).fill(0.1), out = [0, 0], conditioned = new Array(10).fill(0);
    const close = sensors({ 11: 0.4, 17: 0.97, 18: 1 });
    let acted: Action | null = null;
    for (let t = 0; t < 60; t += 1) {
      m.condition(est, [0, 0], 36, 0, conditioned, out, false);
      acted = m.reflex(drive(), close);
      if (acted.reverse && acted.reverse > 0) break;
    }
    expect(acted!.reverse).toBeGreaterThan(0);
    expect(m.escapeMachine!.state).toBe("back");
  });
});

describe("choosing the machine", () => {
  it("is off unless asked for, in the memory a run stamps on its trials", () => {
    expect(memoryFor(true)).toBe(true);
    expect(memoryFor(true, null, null, true)).toEqual({ ...DEFAULT_SENSE_MEMORY, smartEscape: true });
    expect(memoryFor(false, null, null, true)).toBe(false);
  });
});

describe("the kart and the skid-steer robot", () => {
  it("steer the same way going forward and opposite ways going backward", () => {
    expect(kartToSkidSteer({ steer: 0.5, throttle: 0.6, brake: 0, reverse: 0 }).steer).toBe(0.5);
    expect(kartToSkidSteer({ steer: 0.5, throttle: 0, brake: 0, reverse: 0.7 }).steer).toBe(-0.5);
  });
});
