// Getting out of a jam with a robot that cannot see behind itself.
//
// The plain reflex reverses in a curve, into ground nothing has looked at. These two use what the robot does know:
//   retrace  drive the last second backwards, command by command: that ground was empty a moment ago.
//   pivot    retrace a little so the corners have room, then spin on the spot (a robot with a motor on each side can) toward
//            the more open side until the way ahead is clear. A second jam soon after keeps turning the same way, so it
//            cannot sit there looking left, right, left.
// Cheap enough for the ESP32 as it is: a ring of the last motor commands and a few counters.
import type { Action } from "../core";

export type UnstickStyle = "retrace" | "pivot";

const DT = 1 / 30, KEPT = 45;

export class Unstick {
  private path: { steer: number; drive: number }[] = [];
  private back: Action[] = [];
  private turning = 0; private turned = 0; private still = 0; private flipped = false;
  private side = 1; private last = -Infinity;
  constructor(readonly style: UnstickStyle) {}
  reset(): void { this.path = []; this.back = []; this.turning = 0; this.turned = 0; this.still = 0; this.flipped = false; this.side = 1; this.last = -Infinity; }
  get busy(): boolean { return this.back.length > 0 || this.turning > 0; }

  /** Every command driven forward in the ordinary way, so there is a path to go back along. */
  remember(action: Action): void {
    const drive = action.throttle - (action.reverse ?? 0);
    if (drive > 0.05 && action.brake < 0.5) { this.path.push({ steer: action.steer, drive }); if (this.path.length > KEPT) this.path.shift(); }
  }

  private retrace(ticks: number): Action[] {
    const out: Action[] = [];
    for (let i = 0; i < ticks; i += 1) {
      const p = this.path.pop();
      out.push({ steer: p?.steer ?? 0, throttle: 0, brake: 0, reverse: Math.max(0.55, p?.drive ?? 0.55) });
    }
    return out;
  }

  /** A jam: begin. `open` is the camera's open heading (positive = to the right). */
  start(tick: number, open: number): void {
    const again = tick - this.last < 150;
    this.last = tick;
    if (this.style === "retrace") { this.back = this.retrace(30); return; }
    if (!again) this.side = open < 0 ? -1 : 1;
    this.back = this.retrace(again ? 18 : 10);
    this.turning = 75; this.turned = 0; this.still = 0; this.flipped = false;
  }

  /**
   * The command for this tick while getting out, or null when done. `front` is the nearest thing in the middle sectors
   * (0 clear .. 1 touching) and `yawRate` what the gyro says.
   */
  step(front: number, yawRate: number): Action | null {
    if (this.back.length) return this.back.shift()!;
    if (this.turning <= 0) return null;
    this.turning -= 1;
    this.turned += Math.abs(yawRate) * DT;
    // Told to spin and not spinning: a corner is caught. Back off and try the other way, once.
    this.still = Math.abs(yawRate) < 0.15 ? this.still + 1 : 0;
    if (this.still > 18) {
      this.still = 0;
      if (this.flipped) { this.turning = 0; this.back = this.retrace(18); return this.back.shift()!; }
      this.flipped = true; this.side = -this.side; this.back = this.retrace(8);
      return this.back.shift()!;
    }
    if ((this.turned > 0.7 && front < 0.75) || this.turned > 3.4) { this.turning = 0; return null; }
    return { steer: 0, throttle: 0, brake: 0, reverse: 0, pivot: this.side * 0.75 };
  }
}
