// The calibration routine of body.ts, run on the simulated robot: a wall a metre ahead of a robot with this episode's body,
// laser and gyro. The brain's front end is then given what the routine measured, never the true values.
import { mulberry32 } from "../vision/rng";
import { MOUNT } from "../vision/robot";
import { WorldSim, type WorldDef } from "../vision/world/world";
import { calibrate, carModel, KART_MODEL, type CalibrationResult, type CalibrationRig } from "./body";
import { GyroModel, LASER, LaserRanger } from "./range-sensors";
import type { Reality } from "./reality";
import { SolidIndex } from "./solid-index";

/** A robot on a bare floor facing a pale wall 100 cm from its laser. */
export function wallRig(reality: Reality, seed: number): CalibrationRig & { sim: WorldSim } {
  const start = { x: -150, y: 0, heading: 0 }, face = start.x + MOUNT.forward + 100 / 1.1;
  const world: WorldDef = {
    seed: 1, half: 316, patches: [], zones: [], base: "pavement", boundary: "wall",
    obstacles: [{ kind: "prop", x: face + 4, y: 0, radius: 130, height: 60, tone: 1, label: "wall", parts: [{ shape: "box", x: face + 4, y: 0, heading: 0, halfLength: 4, halfWidth: 120, z0: 0, z1: 60, color: [0.85, 0.84, 0.8] }] }],
  };
  const sim = new WorldSim(seed, { world, start, goals: [{ x: -290, y: -290 }], goalLimit: 1, maxTicks: 6000, plant: reality.plant });
  const index = new SolidIndex(sim.world, mulberry32(1)), laser = new LaserRanger(mulberry32(seed * 101 + 9), 0), gyro = new GyroModel(mulberry32(seed * 103 + 3), 0);
  let heading = sim.kart.heading, tick = 0;
  return {
    sim,
    step(motor) {
      sim.step(motor);
      const rate = Math.atan2(Math.sin(sim.kart.heading - heading), Math.cos(sim.kart.heading - heading)) * 30;
      heading = sim.kart.heading; tick += 1;
      return { gyro: gyro.read(rate), ...(tick % LASER.cycleTicks === 0 ? { laser: laser.read(index, sim.kart.x, sim.kart.y, sim.kart.heading) } : {}) };
    },
  };
}

const cache = new Map<string, CalibrationResult>();
/** What the routine measures on this episode's body (cached: a population is tried on the same bodies). */
export function simulatedCalibration(reality: Reality, seed: number): CalibrationResult {
  const key = `${seed}:${JSON.stringify(reality.plant)}`;
  let found = cache.get(key);
  if (!found) { found = calibrate(wallRig(reality, seed), reality.plant.chassis ? carModel(reality.plant.chassis) : KART_MODEL); if (cache.size > 2000) cache.clear(); cache.set(key, found); }
  return found;
}
