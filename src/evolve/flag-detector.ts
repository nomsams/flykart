// The flag detector of the upgraded robot, as it would run on the ESP32-CAM: find the pink pennant in a 160 x 120 colour frame and
// report it the way the brain expects, as a bearing (units of pi, + to the right) and an apparent size on the 48 x 24 scale.
//
// The simulator models this detector geometrically (drive.ts, `flagCue` with `detectScale`); this is the pixel version, kept here so
// it is tested and so the C version in docs/robot-upgrades.md has a reference to be checked against. Colour is judged by
// chromaticity (each channel's share of the brightness), so it holds in dim light: the pennant is #ff3399 (red 56 %, green 11 %,
// blue 33 %); a red kerb (#d9362c: 69 / 17 / 14 %) and grass fail it.

export type DetectedFlag = { visible: boolean; bearing: number; size: number; pixels: number; column: number };
const NONE: DetectedFlag = { visible: false, bearing: 0, size: 0, pixels: 0, column: 0 };

/** Is this colour the pennant's pink? r, g, b in 0..255. */
export function isPink(r: number, g: number, b: number): boolean {
  const sum = r + g + b;
  if (sum < 90) return false; // too dark to judge
  return r / sum > 0.45 && g / sum < 0.2 && b / sum > 0.2 && b < r;
}

/** The camera's horizontal field of view (as the simulated camera: 104 degrees). */
export const CAMERA_HFOV = (104 * Math.PI) / 180;

/**
 * Find the largest 4-connected pink blob in an RGB frame (`rgb` = width * height * 3 bytes, rows top to bottom) and report it on
 * the brain's scale. `minPixels` is the smallest blob believed, in pixels of this frame (2 at 48 x 24, so about 22 at 160 x 120:
 * the reach of the 48 x 24 detector; 2 at 160 x 120 is the 3.3 times longer reach of the sharp one). `stride` 4 reads RGBA.
 */
export function detectFlag(rgb: ArrayLike<number>, width: number, height: number, hfov = CAMERA_HFOV, minPixels = Math.round(2 * (width / 48) ** 2), stride = 3): DetectedFlag {
  const n = width * height, mask = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) mask[i] = isPink(rgb[i * stride], rgb[i * stride + 1], rgb[i * stride + 2]) ? 1 : 0;
  const stack = new Int32Array(n);
  let best = 0, bestSum = 0;
  for (let i = 0; i < n; i += 1) {
    if (mask[i] !== 1) continue;
    // Flood fill this blob, marking it 2, and keep its pixel count and the sum of its columns.
    let top = 0, count = 0, columns = 0;
    mask[i] = 2; stack[top++] = i;
    while (top > 0) {
      const p = stack[--top], x = p % width, y = (p - x) / width;
      count += 1; columns += x;
      if (x > 0 && mask[p - 1] === 1) { mask[p - 1] = 2; stack[top++] = p - 1; }
      if (x < width - 1 && mask[p + 1] === 1) { mask[p + 1] = 2; stack[top++] = p + 1; }
      if (y > 0 && mask[p - width] === 1) { mask[p - width] = 2; stack[top++] = p - width; }
      if (y < height - 1 && mask[p + width] === 1) { mask[p + width] = 2; stack[top++] = p + width; }
    }
    if (count > best) { best = count; bestSum = columns; }
  }
  if (best < minPixels) return NONE;
  const column = bestSum / best, scale = width / 48;
  const normalised = ((column + 0.5) / width) * 2 - 1;
  const bearing = Math.atan(normalised * Math.tan(hfov / 2)) / Math.PI;
  // The same size the 48 x 24 detector would report for this blob: its pixels shrunk to that frame.
  const size = Math.min(1, Math.sqrt(best / (scale * scale) / (48 * 24)) * 4);
  return { visible: true, bearing, size, pixels: best, column };
}
