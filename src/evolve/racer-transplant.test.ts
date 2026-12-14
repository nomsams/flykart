import { describe, expect, it } from "vitest";
import { SpikingNetwork, type BrainSnapshot } from "../core";
import { mulberry32 } from "../vision/rng";
import { ROAD_GAINS, translate, transplantRacer } from "./racer-transplant";
import saved from "../../assets/flykart-visual.json?raw";

const bundle = JSON.parse(saved) as { racer: { controller: { network: BrainSnapshot } } };
const racer = bundle.racer.controller.network;

describe("racer transplant", () => {
  it("acts exactly as the untouched racer behind the translator", () => {
    const original = SpikingNetwork.fromJSON(racer), moved = SpikingNetwork.fromJSON(transplantRacer(racer));
    const random = mulberry32(3);
    for (let t = 0; t < 300; t += 1) {
      const world = Array.from({ length: 19 }, () => random() * 2 - 1);
      const a = original.step(translate(world)), b = moved.step(world);
      expect(b.steer).toBeCloseTo(a.steer, 9);
      expect(b.throttle).toBeCloseTo(a.throttle, 9);
    }
  });

  it("keeps the racer's own recurrent and output weights", () => {
    const moved = transplantRacer(racer, ROAD_GAINS);
    expect(moved.recurrentWeights).toEqual(racer.recurrentWeights);
    expect(moved.outputWeights).toEqual(racer.outputWeights);
    expect(moved.inputCount).toBe(19);
  });
});
