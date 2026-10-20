// An escape state machine with a memory of how the robot was moving, and the sonar as the bumper.
//
//   DRIVE  the brain drives. The machine only watches: which way has the robot been steering (a slow average of its steering while
//          it drove forward), and is the sonar pressed against something?
//   BACK   reverse for a short while, steering so that the nose swings away from the side the robot had been turning toward
//          (in the kart's steering law, which turns the other way when reversing; the 3D pilot converts it for a skid-steer robot).
//   then DRIVE again with a VEER: for about a second the mission input the brain reads is nudged toward that side (a waypoint at
//          the edge of its view), so the brain itself steers out, round whatever it sees. A first version took the wheel for a
//          forward arc of its own and drove straight back into the obstacle: 59 % of flags against 75 % with no escape at all.
//
// Why a memory. A robot that turns left into a corner or a bush catches its left front corner. When it then backs out, the open
// space is on the right (it was already turning away from nothing, toward the obstacle), and the camera and the sonar, which look
// ahead, often show nothing in front to tell it so. "I was turning left when I stopped" is the best clue it has, so it backs out
// with the nose swinging right and then arcs right. When something IS in front, the open-heading hint (the brain's input 15) decides
// the side instead, as the older back-out did.
//
// The sonar as a bumper. A robot without a bumper switch can still tell that it is pushing against something: the HC-SR04 reads a
// very close echo, and inside its 2 cm blind zone it reads nothing at all, so "a close echo, then none, while driving forward" is a
// press. A press that lasts half a second is the trigger (a graze does not, or a back-out at every contact turns into a cascade).
//
// Optionally (`escalate`), repeats within 8 s alternate the side and lengthen the back-out and the veer; measured not to help.
import type { Action } from "../core";

export type EscapeOptions = {
  /** Ticks of reverse (30 = 1 s) and of veer after it (the mission input nudged toward the escape side), before escalation. */
  back: number; swing: number;
  /** Ticks the sonar must read "pressed" while driving forward to count as pushing against something. */
  hold: number;
  /** Experiment: swing the nose toward the side it was turning to instead of away from it. */
  toward?: boolean;
  /**
   * Escalate on repeats within 8 s: the second try goes to the other side, the third backs out and veers for longer. Measured to
   * hurt (the other side is toward the obstacle when something is in front): 40-49 % of flags on stages 5-6 against 55 % without
   * the machine. Off by default.
   */
  escalate?: boolean;
};
export const DEFAULT_ESCAPE: EscapeOptions = { back: 24, swing: 30, hold: 15 };

/** Echo closer than this (closeness is 1 - range / 200 px) counts as touching distance: 14 px, 15 cm from the sonar. */
const CLOSE = 0.93;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export type EscapeState = "drive" | "back";

export class EscapeMachine {
  state: EscapeState = "drive";
  /** Slow average of the steering while driving forward: its sign is the side the robot has been turning toward. */
  turn = 0;
  private left = 0; private side = 1; private veerLeft = 0; private repeats = 0; private lastTrigger = -999;
  private pressed = 0; private inBlindZone = false; private ticks = 0;
  /** The side to veer toward (+1 right, -1 left, 0 none) while the veer after a back-out lasts. */
  get veer(): number { return this.veerLeft > 0 ? this.side : 0; }
  /** Ticks the sonar has read "pressed" in a row (reset when it triggers). */
  get pressedFor(): number { return this.pressed; }
  /** What the last trigger was and which way it swung, for the inspector and the tests. */
  lastReason = ""; lastSide = 0;
  constructor(readonly options: EscapeOptions = DEFAULT_ESCAPE) {}

  reset(): void { this.state = "drive"; this.turn = 0; this.left = 0; this.side = 1; this.veerLeft = 0; this.repeats = 0; this.lastTrigger = -999; this.pressed = 0; this.inBlindZone = false; this.ticks = 0; this.lastReason = ""; this.lastSide = 0; }

  /**
   * Is the sonar pressed against something while the robot drives forward? A close echo says so; so does silence after one, for
   * as long as no farther echo comes (the obstacle is inside the 2 cm blind zone). A valid echo that is not close, or reversing,
   * ends it.
   */
  private sonarPress(action: Action, sensors: ArrayLike<number>): boolean {
    const echo = sensors[18] > 0, close = echo && sensors[17] > CLOSE;
    if (close) this.inBlindZone = true;
    else if (echo || (action.reverse ?? 0) > 0.05) this.inBlindZone = false;
    return action.throttle > 0.05 && (action.reverse ?? 0) < 0.05 && (close || this.inBlindZone);
  }

  /**
   * One tick. `trigger` is the rest of the reflex's reasons to back out (the front of the camera blocked and not moving, water ahead);
   * returns the action to take instead of the brain's, or null to leave the wheel with the brain.
   */
  step(action: Action, sensors: ArrayLike<number>, trigger: string | null): Action | null {
    this.ticks += 1;
    const o = this.options;
    if (this.state === "back") {
      this.left -= 1;
      if (this.left <= 0) { this.state = "drive"; this.veerLeft = o.swing + (o.escalate && this.repeats >= 2 ? 15 : 0); }
      return { steer: -this.side, throttle: 0, brake: 0, reverse: 0.7 };
    }
    if (this.veerLeft > 0) this.veerLeft -= 1;
    // DRIVE: remember the turn, watch for a reason to leave.
    if (action.throttle > 0.1 && (action.reverse ?? 0) < 0.05) this.turn = 0.94 * this.turn + 0.06 * clamp(action.steer, -1, 1);
    this.pressed = this.sonarPress(action, sensors) ? this.pressed + 1 : 0;
    const reason = trigger ?? (this.pressed >= o.hold ? "sonar pressed" : null);
    if (!reason || this.ticks < 20) return null;
    this.pressed = 0;
    this.repeats = this.ticks - this.lastTrigger < 240 ? this.repeats + 1 : 0; this.lastTrigger = this.ticks;
    // Which side? Something in front: toward the side the brain's open-heading hint says is open. Nothing in front, but stuck: the
    // nose swings away from the side it was turning toward.
    const front = Math.max(sensors[5], sensors[6], sensors[7]), sonarAhead = sensors[18] > 0 && sensors[17] > 0.5;
    const hint = Math.sign(sensors[15] || 0);
    let swingSide: number;     // the side the robot ends up heading toward (+1 = steering right, as the brain's steer)
    if ((front > 0.6 || sonarAhead) && hint !== 0) swingSide = hint;
    else if (Math.abs(this.turn) > 0.12) swingSide = -Math.sign(this.turn) * (o.toward ? -1 : 1);
    else swingSide = hint || 1;
    if (o.escalate && this.repeats % 2 === 1) swingSide = -swingSide; // the second try in a row goes the other way
    // `side` is the side the robot ends up heading toward (+1 = right). The kart turns the other way round when it reverses, so the
    // reverse steer is -side (the nose swings toward `side`) and the forward arc steers +side.
    this.side = swingSide;
    this.state = "back"; this.left = o.back + (o.escalate && this.repeats >= 2 ? 15 : 0); this.veerLeft = 0;
    this.lastReason = reason; this.lastSide = swingSide;
    return { steer: -this.side, throttle: 0, brake: 0, reverse: 0.7 };
  }
}
