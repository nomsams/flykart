import { describe, expect, it } from "vitest";
import { DEFAULT_MAP_CAPTAIN, MapCaptain, validateMapCaptain } from "./map-captain";
import { DEFAULT_SENSE_MEMORY, SenseMemory, memoryFor } from "./sense-memory";

const open = (): number[] => new Array(10).fill(0.1);
/** Drive `n` ticks standing at (x, y) facing `heading`, with nothing in the picture. */
const look = (m: MapCaptain, n: number, x = 0, y = 0, heading = 0, est = open()): { spoke: boolean; out: number[] } => {
  const out = [0, 0]; let spoke = false;
  for (let t = 0; t < n; t += 1) spoke = m.advise(x, y, heading, est, [0, 0], false, out);
  return { spoke, out };
};

describe("the map captain", () => {
  it("names a waypoint to drive at when nothing is in sight, through the two flag inputs", () => {
    const m = new MapCaptain(DEFAULT_MAP_CAPTAIN);
    const { spoke, out } = look(m, 12);
    expect(spoke).toBe(true);
    expect(out[1]).toBe(DEFAULT_MAP_CAPTAIN.size);
    expect(Math.abs(out[0])).toBeLessThanOrEqual(1);
  });

  it("lowers its belief where it has looked and found nothing, never to zero, and lets it creep back", () => {
    const m = new MapCaptain(DEFAULT_MAP_CAPTAIN);
    const ahead = m.cell(60, 0), behind = m.cell(-60, 0);
    look(m, 30);
    expect(m.belief(ahead)).toBeLessThan(0.3);
    expect(m.belief(ahead)).toBeGreaterThan(0);
    expect(m.belief(behind)).toBeCloseTo(1, 1);
    const low = m.belief(ahead);
    look(m, 300, 0, 0, Math.PI); // facing away: the cell ahead is no longer looked at
    expect(m.belief(ahead)).toBeGreaterThan(low);
  });

  it("lets the driver go straight at a flag it sees close, and steers to a flag it has seen when it is out of the picture", () => {
    const m = new MapCaptain(DEFAULT_MAP_CAPTAIN), out = [0, 0];
    expect(m.advise(0, 0, 0, open(), [0.05, 0.5], false, out)).toBe(false);
    m.advise(0, 0, 0, open(), [0.1, 0.2], false, out); // seen far: about 105 px away, a little to the right
    expect(m.flag).not.toBeNull();
    const { spoke, out: o } = look(m, 12);
    expect(spoke).toBe(true);
    expect(o[0]).toBeGreaterThan(0);
  });

  it("keeps its map from one trial to the next only when told to", () => {
    const wall = open(); for (const k of [3, 4, 5]) wall[k] = 0.8; // something about 44 px ahead
    const kept = new MapCaptain({ ...DEFAULT_MAP_CAPTAIN, keepMap: true }), fresh = new MapCaptain(DEFAULT_MAP_CAPTAIN);
    const blockedAhead = (m: MapCaptain): boolean => [40, 44, 48].some((d) => m.blocked(m.cell(d, 0)));
    look(kept, 30, 0, 0, 0, wall); look(fresh, 30, 0, 0, 0, wall);
    expect(blockedAhead(kept) && blockedAhead(fresh)).toBe(true);
    kept.reset(); fresh.reset();
    expect(blockedAhead(kept)).toBe(true);
    expect(blockedAhead(fresh)).toBe(false);
  });

  it("checks the places where flags were found before first, with sugar on", () => {
    const m = new MapCaptain({ ...DEFAULT_MAP_CAPTAIN, keepMap: true, sugar: true });
    m.flagReached(-120, 40);
    expect(m.spots).toEqual([{ x: -120, y: 40 }]);
    m.reset();
    look(m, 12);
    expect(m.goal).toBe(m.cell(-120, 40));
  });

  it("clamps its settings", () => {
    expect(validateMapCaptain({ search: "frontier", detector: 99, size: -1, keepMap: true, edge: 0 })).toEqual({ search: "frontier", detector: 6, size: 0.05, keepMap: true, sugar: false, edge: 0.2 });
    expect(validateMapCaptain(undefined)).toEqual(DEFAULT_MAP_CAPTAIN);
  });

  it("sits behind the sense memory and replaces the heuristic captain", () => {
    const opts = memoryFor(true, null, DEFAULT_MAP_CAPTAIN);
    expect(opts).toEqual({ ...DEFAULT_SENSE_MEMORY, mapCaptain: DEFAULT_MAP_CAPTAIN });
    const m = new SenseMemory(opts as typeof DEFAULT_SENSE_MEMORY), est = open(), out = [0, 0];
    for (let t = 0; t < 12; t += 1) m.condition(open(), [0, 0], 30, 0, est, out, true);
    expect(m.mapCaptain).not.toBeNull();
    expect(out[1]).toBe(DEFAULT_MAP_CAPTAIN.size);
  });

  it("follows a gyro for its heading when the robot has one", () => {
    const m = new SenseMemory(DEFAULT_SENSE_MEMORY), est = open(), out = [0, 0];
    m.gyro(0.7); m.condition(open(), [0, 0], 0, 0, est, out, true);
    expect(m.pose.heading).toBeCloseTo(0.7, 6);
    m.gyro(-0.2); m.condition(open(), [0, 0], 30, 1, est, out, true); // steering hard left, but the gyro says -0.2
    expect(m.pose.heading).toBeCloseTo(-0.2, 6);
  });
});
