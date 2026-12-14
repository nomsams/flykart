import { describe, expect, it } from "vitest";
import { SpikingNetwork, type BrainSnapshot } from "../core";
import { mulberry32 } from "../vision/rng";
import { flatten, graft, ONE, unflatten } from "./graft";
import school from "../../brains/driver-school-1.json?raw";
import saved from "../../assets/flykart-visual.json?raw";
import { transplantRacer } from "./racer-transplant";

const a = SpikingNetwork.fromJSON((JSON.parse(school) as { network: BrainSnapshot }).network).toJSON() as BrainSnapshot;
const b = transplantRacer((JSON.parse(saved) as { racer: { controller: { network: BrainSnapshot } } }).racer.controller.network);

describe("graft", () => {
  it("is exactly one parent when that parent alone has the wheel", () => {
    for (const [parent, genes] of [[a, [ONE(1), ONE(0)]], [b, [ONE(0), ONE(1)]]] as const) {
      const alone = SpikingNetwork.fromJSON(parent), child = SpikingNetwork.fromJSON(graft([a, b], [...genes]));
      const random = mulberry32(5);
      for (let t = 0; t < 200; t += 1) {
        const inputs = Array.from({ length: 19 }, () => random() * 2 - 1);
        const x = alone.step(inputs), y = child.step(inputs);
        expect(y.steer).toBeCloseTo(x.steer, 9);
        expect(y.throttle).toBeCloseTo(x.throttle, 9);
      }
    }
  });

  it("holds both parents' neurons, and its genes survive flattening", () => {
    expect(graft([a, b], [ONE(0.5), ONE(0.5)]).hiddenCount).toBe(a.hiddenCount + b.hiddenCount);
    const genes = [ONE(0.5), { output: [1, 2, 3, 4] as [number, number, number, number], drive: 0.9, gate: -0.2 }];
    expect(unflatten(flatten(genes))).toEqual(genes);
  });
});
