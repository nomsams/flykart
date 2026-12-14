import { describe, expect, it } from "vitest";
import { fitWall } from "./dock";
import { dockTrial, type BayOptions, type DockTrial } from "./dock-sim";

const ROOMY: BayOptions = { clearance: 4, flare: 7 };
const run = (seeds: number, options: BayOptions): DockTrial[] => Array.from({ length: seeds }, (_, i) => {
  const r = dockTrial(i + 1, options);
  if ("taught" in r) throw new Error(r.why);
  return r;
});

describe("the wall scan", () => {
  it("finds the wall's direction through the beam's width, also across +-180 degrees", () => {
    for (const direction of [0.3, 3.1, -3.05]) {
      const samples = Array.from({ length: 50 }, (_, i) => {
        const turn = -0.6 + (i / 49) * 1.2, edge = Math.max(0, Math.abs(turn) - 0.166);
        return { heading: Math.atan2(Math.sin(direction + turn), Math.cos(direction + turn)), range: (80 - 11 * Math.cos(turn)) / Math.cos(edge) };
      });
      const wall = fitWall(samples)!;
      expect(Math.abs(Math.atan2(Math.sin(wall.direction - direction), Math.cos(wall.direction - direction)))).toBeLessThan(0.02);
      expect(wall.distance).toBeCloseTo(80, 0);
    }
  });
  it("refuses readings from one direction", () => {
    expect(fitWall(Array.from({ length: 30 }, () => ({ heading: 0.2, range: 60 })))).toBeNull();
  });
});

describe("docking", () => {
  it("is taught from the bay and reverses into it from anywhere in front, with bodies it has not met", () => {
    const trials = run(20, ROOMY);
    expect(trials.filter((t) => t.docked).length).toBeGreaterThanOrEqual(19);
    expect(trials.filter((t) => t.touches === 0).length).toBeGreaterThanOrEqual(14);
  }, 120_000);
  it("does not claim to be docked when something is in the bay", () => {
    for (const t of run(6, { ...ROOMY, blocked: true })) expect(t.phase).toBe("failed");
  }, 120_000);
});
