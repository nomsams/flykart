import { describe, expect, it } from "vitest";
import { detectFlag, isPink } from "./flag-detector";

/** A 160 x 120 frame of grass with optional rectangles painted in. */
function frame(rects: { x: number; y: number; w: number; h: number; rgb: [number, number, number] }[]): Uint8Array {
  const W = 160, H = 120, f = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i += 1) { f[i * 3] = 63; f[i * 3 + 1] = 154; f[i * 3 + 2] = 69; }
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y += 1) for (let x = r.x; x < r.x + r.w; x += 1) { const i = (y * W + x) * 3; f[i] = r.rgb[0]; f[i + 1] = r.rgb[1]; f[i + 2] = r.rgb[2]; }
  return f;
}
const PINK: [number, number, number] = [255, 51, 153];

describe("the pink-blob flag detector", () => {
  it("tells the pennant's pink from a red kerb, grass, asphalt and white, in bright and in dim light", () => {
    expect(isPink(255, 51, 153)).toBe(true);
    expect(isPink(90, 18, 54)).toBe(true); // the same pink at a third of the light
    expect(isPink(217, 54, 44)).toBe(false); // kerb red
    expect(isPink(63, 154, 69)).toBe(false); // grass
    expect(isPink(75, 79, 87)).toBe(false); // asphalt
    expect(isPink(242, 242, 238)).toBe(false); // white
    expect(isPink(20, 4, 12)).toBe(false); // too dark to judge
  });

  it("reports the bearing on the right side and nothing for a blob too small to believe", () => {
    const right = detectFlag(frame([{ x: 120, y: 50, w: 6, h: 10, rgb: PINK }]), 160, 120);
    const left = detectFlag(frame([{ x: 20, y: 50, w: 6, h: 10, rgb: PINK }]), 160, 120);
    expect(right.visible && left.visible).toBe(true);
    expect(right.bearing).toBeGreaterThan(0); expect(left.bearing).toBeLessThan(0);
    expect(detectFlag(frame([{ x: 80, y: 50, w: 3, h: 3, rgb: PINK }]), 160, 120).visible).toBe(false);
    expect(detectFlag(frame([]), 160, 120).visible).toBe(false);
  });

  it("reports the size a 48 x 24 detector would see, and follows the largest blob", () => {
    // 20 x 15 pixels at 160 x 120 is 6 x 4.5 at 48 x 24: size = sqrt(27 / 1152) * 4.
    const d = detectFlag(frame([{ x: 70, y: 40, w: 20, h: 15, rgb: PINK }, { x: 2, y: 2, w: 6, h: 6, rgb: PINK }]), 160, 120);
    expect(d.pixels).toBe(300);
    expect(d.size).toBeCloseTo(Math.sqrt(27 / 1152) * 4, 6);
    expect(Math.abs(d.bearing)).toBeLessThan(0.02);
  });
});
