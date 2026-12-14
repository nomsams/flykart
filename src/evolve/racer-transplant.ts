// Put the trained visual racer (Vision's track brain) into the open world without training a new one.
//
// The racer reads a road: heading to a point ahead, curvature, distance from the centre line, edges, traffic. The world's 19
// inputs say where the open way toward the goal is and what stands left, ahead and right. `translate` turns the second into the
// first: the open way is the road. The translation is linear (inputs_racer = A x inputs_world + c) and a neuron's current is
// linear in its inputs, so it is written into the input weights: W' = W A, bias' = bias + W c. The result is an ordinary
// 19-input brain that acts exactly as the untouched racer behind the translator. Recurrent and output weights are the racer's.
import type { BrainSnapshot } from "../core";
import { SECTOR_SPAN } from "../vision/world/world";

/** How strongly each world quantity is presented as the racer's road. These are all there is to fit before any retraining. */
export type RoadGains = {
  /** The open way, as the heading to the road ahead and as its curvature. */
  heading: number; curve: number;
  /** Right side nearer than left, as being right of the centre line. */
  lateral: number;
  /** What is straight ahead, as traffic; which side of ahead it is on; what is beside, as a near road edge. */
  front: number; side: number; edge: number;
  /** The goal's bearing, as the next checkpoint and as the far bend. */
  checkpoint: number; far: number;
  /** The racer's own speed feedback, and the sonar's echo added to what is ahead. */
  speed: number; sonar: number;
};
export const ROAD_GAINS: RoadGains = { heading: 1, curve: 1, lateral: 1, front: 1, side: 1, edge: 0.5, checkpoint: 1, far: 0.5, speed: 1, sonar: 0.5 };

/** Fitted in the forest for the repository's visual racer (scripts/evolve-racer-transplant.ts). */
export const FITTED_ROAD_GAINS: RoadGains = { heading: 2.15, curve: 1.96, lateral: 0.18, front: 0.22, side: 1.43, edge: 0.19, checkpoint: 2.37, far: 0.03, speed: 1.06, sonar: 1.29 };

const WORLD_INPUTS = 19, ROAD_INPUTS = 17;

/** The translation as a matrix over the world's 19 inputs and a constant. */
export function roadTranslation(g: RoadGains): { matrix: number[][]; constant: number[] } {
  const matrix = Array.from({ length: ROAD_INPUTS }, () => new Array<number>(WORLD_INPUTS).fill(0)), constant = new Array<number>(ROAD_INPUTS).fill(0);
  const set = (road: number, world: number, value: number): void => { matrix[road][world] += value; };
  const open = SECTOR_SPAN / Math.PI; // world input 15 is the open heading over the sector span; the racer's headings are over pi
  set(0, 15, g.heading * open); set(1, 15, g.curve * open); set(11, 15, g.curve * open);
  // World inputs 2..10 are the nine sectors, left to right.
  for (let k = 0; k < 3; k += 1) { set(2, 8 + k, g.lateral / 3); set(2, 2 + k, -g.lateral / 3); set(7, 8 + k, -g.edge / 6); set(7, 2 + k, -g.edge / 6); }
  constant[7] = 1; constant[4] = 1; constant[8] = 1; // on the road, centred and facing along it
  for (const road of [5, 9, 16]) { set(road, 5, 0.25 * g.front); set(road, 6, 0.5 * g.front); set(road, 7, 0.25 * g.front); }
  set(5, 17, g.sonar);
  set(6, 7, g.side); set(6, 5, -g.side);
  set(3, 11, g.speed);
  set(12, 0, g.far); set(13, 0, g.checkpoint);
  set(14, 12, 1); set(15, 13, 1);
  return { matrix, constant };
}

export function translate(world: ArrayLike<number>, g: RoadGains = ROAD_GAINS): number[] {
  const { matrix, constant } = roadTranslation(g);
  return matrix.map((row, i) => row.reduce((sum, a, j) => sum + a * world[j], constant[i]));
}

/** The racer (17 inputs, or 19 with its two sonar inputs) as a 19-input world brain. */
export function transplantRacer(racer: BrainSnapshot, gains: RoadGains = ROAD_GAINS): BrainSnapshot {
  const from = racer.inputCount;
  if (from !== ROAD_INPUTS && from !== WORLD_INPUTS) throw new Error(`a racer reads 17 or 19 inputs, not ${from}`);
  const { matrix, constant } = roadTranslation(gains);
  const inputWeights: number[] = [], bias = [...racer.bias];
  for (let n = 0; n < racer.hiddenCount; n += 1) {
    const row = racer.inputWeights.slice(n * from, (n + 1) * from);
    for (let j = 0; j < WORLD_INPUTS; j += 1) {
      let w = 0;
      for (let i = 0; i < ROAD_INPUTS; i += 1) w += row[i] * matrix[i][j];
      // A racer that already listens to the sonar keeps doing so: the sonar means the same in both places.
      if (from === WORLD_INPUTS && j >= ROAD_INPUTS) w += row[j];
      inputWeights.push(w);
    }
    for (let i = 0; i < ROAD_INPUTS; i += 1) bias[n] += row[i] * constant[i];
  }
  return { ...racer, inputCount: WORLD_INPUTS, inputWeights, bias };
}
