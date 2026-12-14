// One drive for scripts/car-swap.ts: optionally the laser's reading goes to the brain's two sonar inputs, and every time
// something comes up against the body it is counted by side. The body is the car's rectangle; the truth comes from the
// simulator, which the brain never sees.
import { parentPort } from "node:worker_threads";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { runCaseWith, type CaseSpec } from "../src/evolve/cases";
import { LASER, LaserRanger } from "../src/evolve/range-sensors";
import { mulberry32 } from "../src/vision/rng";
import { SONAR_USEFUL_RANGE_PX } from "../src/vision/robot";
import { CAR_CHASSIS } from "../src/vision/world/world";

export const SIDES = ["front", "rear", "left", "right"] as const;
export type Side = (typeof SIDES)[number];
export type Drive = { flags: number; crashed: boolean; trapped: boolean; stuck: number; knocks: number; touches: Record<Side, number>; reversing: number };

const { halfLength: L, halfWidth: W } = CAR_CHASSIS, GAP = 1.5;
/** Points just outside each side, as [ahead, to the right] of the centre in px. */
const PROBES: Record<Side, [number, number][]> = {
  front: [-0.8, 0, 0.8].map((k) => [L + GAP, k * W]), rear: [-0.8, 0, 0.8].map((k) => [-L - GAP, k * W]),
  left: [-0.6, 0, 0.6].map((k) => [k * L, -W - GAP]), right: [-0.6, 0, 0.6].map((k) => [k * L, W + GAP]),
};

parentPort!.on("message", ({ brain, spec, laserAsSonar }: { brain: BrainSnapshot; spec: CaseSpec; laserAsSonar: boolean }) => {
  const net = SpikingNetwork.fromJSON(brain), step = net.step.bind(net);
  const sun = spec.scenario.habitat === "apartment" ? 0 : spec.scenario.habitat === "forest" ? 0.25 : 0.4;
  const laser = new LaserRanger(mulberry32(spec.seed * 107 + 5), sun);
  let range: number | null = null;
  if (laserAsSonar) net.step = ((sensors: number[]) => {
    const s = sensors.slice();
    s[17] = range === null ? 0 : Math.max(0, Math.min(1, 1 - range / SONAR_USEFUL_RANGE_PX)); s[18] = range === null ? 0 : 1;
    return step(s);
  }) as typeof net.step;
  const touches: Record<Side, number> = { front: 0, rear: 0, left: 0, right: 0 }, was: Record<Side, boolean> = { front: false, rear: false, left: false, right: false };
  const xs: number[] = [], ys: number[] = [];
  let stuck = 0, reversing = 0;
  const outcome = runCaseWith(net, spec, {
    observe: ({ tick, x, y, heading, index }) => {
      if (tick % LASER.cycleTicks === 0) range = laser.read(index, x, y, heading);
      const c = Math.cos(heading), s = Math.sin(heading);
      for (const side of SIDES) {
        const now = PROBES[side].some(([a, r]) => !index.free(x + c * a - s * r, y + s * a + c * r, 1));
        if (now && !was[side]) touches[side] += 1;
        was[side] = now;
      }
    },
    after: ({ x, y, action }) => {
      const t = xs.length; xs.push(x); ys.push(y);
      const back = (action.reverse ?? 0) > action.throttle + 0.05;
      if (back) reversing += 1;
      if ((action.throttle > 0.15 || back) && t >= 30 && Math.hypot(x - xs[t - 30], y - ys[t - 30]) < 4) stuck += 1;
    },
  });
  const result: Drive = { flags: outcome.goals / Math.max(1, outcome.goalTarget), crashed: outcome.crashed, trapped: outcome.endedBy === "pinned" || outcome.endedBy === "idle", stuck: stuck / 30, knocks: outcome.collisions, touches, reversing: reversing / 30 };
  parentPort!.postMessage(result);
});
