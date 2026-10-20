import { describe, expect, it } from "vitest";
import { SpikingNetwork } from "../core";
import { Swarm } from "./swarm";

describe("a swarm of brains with a plain vote", () => {
  const a = new SpikingNetwork(31, 19).toJSON(), b = new SpikingNetwork(32, 19).toJSON();
  const inputs = Array.from({ length: 80 }, (_, t) => Array.from({ length: 19 }, (_, i) => Math.sin(t * 0.21 + i * 1.3) * 0.8));

  it("is one brain when it has one member, and the same brain when every member is the same", () => {
    const alone = SpikingNetwork.fromJSON(a), one = new Swarm([a]), twin = new Swarm([a, a, a]);
    for (const x of inputs) { const want = alone.step(x), got = one.step(x), both = twin.step(x); expect(got).toEqual(want); expect(both.steer).toBeCloseTo(want.steer, 12); expect(both.throttle).toBeCloseTo(want.throttle, 12); }
  });

  it("averages what its members would do on their own", () => {
    const na = SpikingNetwork.fromJSON(a), nb = SpikingNetwork.fromJSON(b), swarm = new Swarm([a, b]);
    for (const x of inputs) {
      const p = na.step(x), q = nb.step(x), s = swarm.step(x);
      expect(s.steer).toBeCloseTo((p.steer + q.steer) / 2, 10); expect(s.throttle).toBeCloseTo((p.throttle + q.throttle) / 2, 10);
      expect(s.brake).toBeCloseTo((p.brake + q.brake) / 2, 10); expect(s.reverse).toBeCloseTo(((p.reverse ?? 0) + (q.reverse ?? 0)) / 2, 10);
    }
  });

  it("starts every trial afresh after reset, and refuses an empty swarm", () => {
    const swarm = new Swarm([a, b], "scaled"), first = inputs.slice(0, 20).map((x) => swarm.step(x));
    swarm.reset();
    expect(inputs.slice(0, 20).map((x) => swarm.step(x))).toEqual(first);
    expect(() => new Swarm([])).toThrow(/at least one/);
  });
});
