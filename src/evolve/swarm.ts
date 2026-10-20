// A swarm of brains that drive together: every member sees the same inputs and the actions are averaged.
//
// This is the fly lab's face swarm applied to driving, with its main finding built in: a plain vote is hard to beat (a
// judge that learns whom to trust overfit and did worse), and it only helps when the members make different mistakes. Tried
// on the first run's stage winners it did not help: they are descendants of one another, so their mistakes are alike
// (swarm 38-39 % of flags over six stages against 41 % for the best single brain). It is here to be pointed at brains from
// independent runs, with \`npm run evolve:swarm\`.
import { SpikingNetwork, type Action, type BrainSnapshot } from "../core";

/** "equal": every member counts the same. "scaled": a member's say is divided by how strongly it usually steers, so a member that always shouts does not drown the others. */
export type Vote = "equal" | "scaled";

export class Swarm {
  readonly inputCount = 19;
  private readonly nets: SpikingNetwork[];
  private readonly usual: number[];
  constructor(members: BrainSnapshot[], readonly vote: Vote = "equal") {
    if (!members.length) throw new Error("A swarm needs at least one brain.");
    this.nets = members.map((m) => SpikingNetwork.fromJSON(m));
    this.usual = members.map(() => 0.3);
  }
  get size(): number { return this.nets.length; }
  reset(): void { for (const n of this.nets) n.reset(); this.usual.fill(0.3); }
  step(sensors: number[]): Action {
    let steer = 0, throttle = 0, brake = 0, reverse = 0, total = 0;
    this.nets.forEach((net, i) => {
      const a = net.step(sensors);
      this.usual[i] = 0.98 * this.usual[i] + 0.02 * Math.abs(a.steer);
      const w = this.vote === "scaled" ? 0.3 / Math.max(0.1, this.usual[i]) : 1;
      steer += w * a.steer; throttle += w * a.throttle; brake += w * a.brake; reverse += w * (a.reverse ?? 0); total += w;
    });
    return { steer: steer / total, throttle: throttle / total, brake: brake / total, reverse: reverse / total };
  }
}
