import { describe, expect, it } from "vitest";
import { BASELINES, reachOf } from "./baselines";
import { STAGES } from "./cases";

describe("scripted reference drivers", () => {
  it("keep their state per run and are repeatable", () => {
    const a = reachOf("explorer", 1, 6), b = reachOf("explorer", 1, 6);
    expect(b).toBe(a);
    const driver = BASELINES.explorer();
    expect(driver.inputCount).toBe(19);
    const quiet = new Array(19).fill(0); quiet[16] = 0.5;
    for (let t = 0; t < 40; t += 1) driver.step(quiet);
    driver.reset();
    expect(driver.step(quiet)).toEqual(BASELINES.explorer().step(quiet));
  }, 60000);

  it("order as expected on a cluttered stage on the raw senses: searching beats turning and driving", () => {
    expect(STAGES.length).toBe(8);
    const spinner = reachOf("spinner", 1, 12, 9100, false), explorer = reachOf("explorer", 1, 12, 9100, false);
    expect(explorer).toBeGreaterThan(spinner + 0.1);
  }, 120000);

  it("are measured behind the platform's short-term memory by default, which does not hurt the turn-and-go driver", () => {
    const raw = reachOf("spinner", 1, 12, 9100, false), behind = reachOf("spinner", 1, 12);
    expect(behind).toBeGreaterThanOrEqual(raw);
  }, 120000);

  it("follow a remembered bearing for a while after the flag drops out of the picture", () => {
    const driver = BASELINES.explorer();
    const seen = new Array(19).fill(0); seen[0] = 0.4; seen[1] = 0.5; seen[16] = 0.5;
    const gone = new Array(19).fill(0); gone[16] = 0.5;
    const during = driver.step(seen), after = driver.step(gone);
    expect(Math.sign(after.steer)).toBe(Math.sign(during.steer));
    for (let t = 0; t < 60; t += 1) driver.step(gone);
    // After the memory has run out it explores again: nothing in the picture, nothing ahead is blocked, so it goes straight.
    expect(Math.abs(driver.step(gone).steer)).toBeLessThan(Math.abs(after.steer));
  });
});
