// The two sensors the real robot gained, as the simulator sees them: a forward laser ranger (time of flight) and a gyro.
//
// The laser's numbers follow the DYP R01 datasheet (the part whose listing matches): about 19 degrees of detection angle, 2 cm
// blind zone, +-1 cm to 25 cm and +-4 % beyond, about 2.4 m on white card and 1 m on black in the lab, less in bright light.
// The gyro is a BMI160 after its zero offset has been measured at rest. Neither model has been checked against the real units.
import { gaussian, type Random } from "../vision/rng";
import { CM_PER_PIXEL, MOUNT } from "../vision/robot";
import { SolidIndex } from "./solid-index";

export const LASER = { fovDeg: 19, rays: 5, blindCm: 2, cycleTicks: 2, darkCm: 100, whiteCm: 240 } as const;
const MAX_PX = LASER.whiteCm / CM_PER_PIXEL;
/** Hits within this of the nearest one count as the same thing. */
const SAME_PX = 12;

export class LaserRanger {
  private readonly scale: number;
  /** `sun`: 0 indoors or deep shade, 1 full daylight (the datasheet's outdoor figure is under half the indoor range). */
  constructor(private readonly random: Random, private readonly sun = 0) { this.scale = 1 + gaussian(random) * 0.015; }

  /** One reading from the robot's pose: the distance from the sensor in px, or null when nothing answers. */
  read(index: SolidIndex, x: number, y: number, heading: number): number | null {
    const random = this.random, lx = x + Math.cos(heading) * MOUNT.forward, ly = y + Math.sin(heading) * MOUNT.forward;
    const candidates = index.collect(lx, ly, MAX_PX + 4, SolidIndex.COLLIDES | SolidIndex.OPAQUE);
    const half = ((LASER.fovDeg / 2) * Math.PI) / 180;
    const hits: { range: number; moving: boolean }[] = [];
    for (let k = 0; k < LASER.rays; k += 1) {
      const angle = heading - half + (k / (LASER.rays - 1)) * 2 * half;
      const hit = index.beam(lx, ly, angle, MOUNT.height, MAX_PX, candidates);
      // Dark things answer from less far; the edge of the range is ragged.
      const reach = ((LASER.darkCm + (LASER.whiteCm - LASER.darkCm) * hit.reflect) * (1 - 0.55 * this.sun) * (0.92 + 0.16 * random())) / CM_PER_PIXEL;
      if (hit.range < Math.min(reach, MAX_PX)) hits.push(hit);
    }
    if (!hits.length) return null;
    hits.sort((a, b) => a.range - b.range);
    let range = hits[0].range;
    const support = hits.filter((h) => h.range < range + SAME_PX).length, behind = hits.find((h) => h.range >= range + SAME_PX);
    const edge = support === 1, moving = hits[0].moving;
    // A thing at the edge of the spot, or one that moves while the sensor integrates, can read as the background or as a
    // distance between the two that nothing is standing at.
    if ((edge && random() < 0.4) || (moving && random() < 0.25)) {
      const far = behind?.range ?? Math.min(MAX_PX, range * 1.7);
      range = random() < 0.6 ? far : range + (far - range) * random();
    }
    let cm = range * CM_PER_PIXEL * this.scale;
    cm += gaussian(random) * (cm <= 25 ? 0.5 : 0.02 * cm);
    return cm < LASER.blindCm ? null : cm / CM_PER_PIXEL;
  }
}

export class GyroModel {
  private bias: number; private readonly scale: number;
  /** `rough`: 0 a smooth floor, 1 a forest floor, which shakes the chassis. */
  constructor(private readonly random: Random, private readonly rough = 0) {
    // What is left after the zero offset was measured at rest: about 5 degrees a minute, and slowly wandering.
    this.bias = gaussian(random) * 0.0015; this.scale = 1 + gaussian(random) * 0.012;
  }
  /** The yaw rate the chip reports, in rad/s, for a true rate in rad/s. */
  read(trueRate: number): number {
    this.bias += gaussian(this.random) * 0.00008;
    return trueRate * this.scale + this.bias + gaussian(this.random) * (0.004 + 0.03 * this.rough);
  }
}
