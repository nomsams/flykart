// The captain of a two-part controller: a tank with a captain and a driver.
//
// The driver is the evolved spiking brain. It is good at what a reactive brain is good at: steering round what the camera and
// the sonar show, keeping its speed sensible, driving at a flag it can see. What it cannot do is decide where to go when
// nothing is in sight, because that needs memory: where the robot has been, where a flag was last seen, which way was a dead
// end. On stages 2-6 that decision is most of the task (a five-line scripted explorer with those memories found two to three
// times as many flags as the evolved winners).
//
// The captain makes that decision and nothing else. It sees the same camera estimates as the driver, and it keeps a dead-
// reckoned map of ground covered, the last place a flag was seen and the places that turned out to be dead ends. It speaks to
// the driver through the one channel the driver already understands: the bearing and the apparent size of "the flag". When a
// real flag is in view the captain says nothing and the driver sees the real thing. When it is not, the captain names a heading
// toward ground not yet covered (or toward the remembered flag) as a flag of modest size, and the driver goes there, avoiding
// whatever is in the way as it always does. The driver's 19 inputs are unchanged, so every brain file works with a captain.
//
// The captain is a heuristic with four numbers (see CaptainParams), small enough to tune per stage on a frozen driver.
import { SECTOR_ANGLES } from "../vision/world/world";

export type CaptainParams = {
  /** Apparent size reported for a place the captain has chosen (0..1): how hard the driver is pulled toward it. */
  size: number;
  /** Ticks a chosen heading is held before the captain chooses again (30 ticks = 1 s). */
  commit: number;
  /** Weight of ground not covered yet against open space when choosing a heading. */
  novelty: number;
  /** Ticks a flag that has left the picture is still steered to, from where it was last seen. 0 = not at all. */
  flagMemory: number;
  /** Ticks to keep going round an obstacle between the robot and a known flag before trying straight again; 0 = drive straight at it. */
  detour: number;
};

/** Measured grid on the repository's visual brain and the bundled controller, stages 1-5; see the README. */
export const DEFAULT_CAPTAIN: CaptainParams = { size: 0.3, commit: 60, novelty: 1.5, flagMemory: 240, detour: 0 };
export const CAPTAIN_BOUNDS: Record<keyof CaptainParams, [number, number]> = { size: [0.1, 0.6], commit: [20, 150], novelty: [0.3, 4], flagMemory: [0, 600], detour: [0, 150] };

const CELL = 28;
/** Distance to a flag in px from its apparent size: the pennant covers about 72 size^2 pixels and K/D^2 of them (see drive.ts). */
const FLAG_DISTANCE_PER_SIZE = 21;
const wrap = (a: number): number => { let r = a; while (r > Math.PI) r -= 2 * Math.PI; while (r < -Math.PI) r += 2 * Math.PI; return r; };
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function validateCaptain(raw: Partial<CaptainParams> | undefined): CaptainParams {
  const out = { ...DEFAULT_CAPTAIN };
  for (const key of Object.keys(CAPTAIN_BOUNDS) as (keyof CaptainParams)[]) {
    const v = raw?.[key], [lo, hi] = CAPTAIN_BOUNDS[key];
    if (typeof v === "number" && Number.isFinite(v)) out[key] = clamp(v, lo, hi);
  }
  return out;
}

export class Captain {
  private readonly visits = new Map<string, number>();
  private target = 0; private hold = 0; private chosen = false;
  private flagX = 0; private flagY = 0; private flagAge = Infinity;
  private mark = { x: 0, y: 0, tick: 0 }; private ticks = 0;
  private detourLeft = 0; private detourSide = 1;
  constructor(readonly params: CaptainParams = DEFAULT_CAPTAIN) {}

  reset(): void {
    this.visits.clear(); this.target = 0; this.hold = 0; this.chosen = false; this.flagAge = Infinity;
    this.mark = { x: 0, y: 0, tick: 0 }; this.ticks = 0; this.detourLeft = 0; this.detourSide = 1;
  }

  /**
   * The way toward a known flag at relative bearing `goal`: straight at it while that is open, otherwise round the obstacle on
   * the more open side, keeping to that side (as the Bug algorithms of Lumelsky and Stepanov do) until the direct way clears.
   */
  private around(goal: number, estimates: ArrayLike<number>): number {
    const ticks = this.params.detour;
    if (ticks <= 0 || Math.abs(goal) > SECTOR_ANGLES[8] + 0.2) { this.detourLeft = 0; return goal; } // behind: just turn to it
    let k = 0; for (let j = 1; j < 9; j += 1) if (Math.abs(SECTOR_ANGLES[j] - goal) < Math.abs(SECTOR_ANGLES[k] - goal)) k = j;
    const blocked = Math.max(estimates[k], estimates[Math.max(0, k - 1)] * 0.8, estimates[Math.min(8, k + 1)] * 0.8) > 0.7;
    if (!blocked && this.detourLeft < ticks - 10) { this.detourLeft = 0; return goal; }
    if (this.detourLeft <= 0) {
      let left = 0, right = 0;
      for (let j = 0; j < 9; j += 1) { const open = 1 - estimates[j]; if (j > k) left += open; else if (j < k) right += open; }
      this.detourSide = left >= right ? 1 : -1; this.detourLeft = ticks;
    }
    this.detourLeft -= 1;
    // The open sector on the chosen side that is closest to the flag; the last one on that side if none is open.
    let pick = this.detourSide > 0 ? 8 : 0;
    for (let step = 1; step < 9; step += 1) { const j = k + this.detourSide * step; if (j < 0 || j > 8) break; if (estimates[j] < 0.55) { pick = j; break; } }
    return SECTOR_ANGLES[pick];
  }

  /** The flag has been reached: forget where it was. */
  flagReached(): void { this.flagAge = Infinity; }

  private key(x: number, y: number): string { return `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`; }
  private touch(x: number, y: number, weight: number): void {
    for (let dx = -2; dx <= 2; dx += 1) for (let dy = -2; dy <= 2; dy += 1) {
      const k = this.key(x + dx * CELL, y + dy * CELL);
      this.visits.set(k, (this.visits.get(k) ?? 0) + (dx === 0 && dy === 0 ? weight : weight * 0.25));
    }
  }

  /** A dead end: the robot had to back out here. The ground just ahead counts as covered and the current choice is dropped. */
  deadEnd(x: number, y: number, heading: number): void {
    for (const d of [20, 45, 70]) this.touch(x + Math.cos(heading) * d, y + Math.sin(heading) * d, 2);
    this.hold = 0;
  }

  /**
   * Called each tick after the sense memory has updated its pose. `seen` is true when `mission` came from the camera this tick
   * (not from the sense memory's short remembered flag); `mission` is copied into `out`, with the captain's choice in it when
   * no flag is known. Returns true when the captain is speaking.
   */
  advise(x: number, y: number, heading: number, estimates: ArrayLike<number>, mission: ArrayLike<number>, seen: boolean, out: number[]): boolean {
    const p = this.params;
    this.ticks += 1;
    this.touch(x, y, 1);
    out[0] = mission[0]; out[1] = mission[1];
    let goal: number | null = null, size = 0, own = false;
    if (seen) {
      // Where is it? Bearing and size give the direction and (roughly) the distance, in the dead-reckoned frame.
      const distance = FLAG_DISTANCE_PER_SIZE / Math.max(0.05, mission[1]), angle = heading + mission[0] * Math.PI;
      this.flagX = x + Math.cos(angle) * distance; this.flagY = y + Math.sin(angle) * distance; this.flagAge = 0;
      this.hold = 0; goal = mission[0] * Math.PI; size = mission[1];
    } else if (mission[1] > 0) {
      goal = mission[0] * Math.PI; size = mission[1]; // the sense memory is still reporting a flag that has just dropped out of the picture
    } else if (this.flagAge < p.flagMemory) {
      // A flag seen a while ago and not reached: go back to where it was.
      this.flagAge += 1;
      const dx = this.flagX - x, dy = this.flagY - y;
      if (Math.hypot(dx, dy) > 26) { goal = wrap(Math.atan2(dy, dx) - heading); size = p.size; own = true; }
      else this.flagAge = Infinity; // standing where it was and it is not there
    }
    if (goal !== null) {
      const way = this.around(goal, estimates);
      if (way === goal && !own) { this.detourLeft = 0; return false; } // the way is clear: the driver sees the real flag
      out[0] = clamp(way / Math.PI, -1, 1); out[1] = size;
      return true;
    }
    this.detourLeft = 0;
    // Nothing known: choose a heading toward open, uncovered ground and hold it for a while.
    const front = Math.max(estimates[3], estimates[4], estimates[5]);
    // The watchdog: a heading that has gone nowhere for 1.5 s is not being followed (a wall the camera does not show).
    if (this.ticks - this.mark.tick >= 45) {
      if (this.chosen && this.hold > 0 && Math.hypot(x - this.mark.x, y - this.mark.y) < 10) { this.deadEnd(x, y, heading); }
      this.mark = { x, y, tick: this.ticks };
    }
    if (!this.chosen || this.hold <= 0 || (front > 0.8 && this.hold < p.commit - 10)) {
      let best = 4, bestScore = -Infinity;
      for (let k = 0; k < 9; k += 1) {
        const a = heading + SECTOR_ANGLES[k];
        let fresh = 0;
        for (const d of [60, 120, 180]) fresh += 1 / (1 + (this.visits.get(this.key(x + Math.cos(a) * d, y + Math.sin(a) * d)) ?? 0)) / 3;
        const score = (1 - estimates[k]) * (0.3 + p.novelty * fresh) - 0.1 * Math.abs(SECTOR_ANGLES[k]) - (estimates[k] > 0.85 ? 1 : 0);
        if (score > bestScore) { bestScore = score; best = k; }
      }
      this.target = heading + SECTOR_ANGLES[best]; this.hold = p.commit; this.chosen = true;
    }
    this.hold -= 1;
    out[0] = clamp(wrap(this.target - heading) / Math.PI, -1, 1); out[1] = p.size;
    return true;
  }
}
