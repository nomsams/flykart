// The stack's gain assumes a camera frame every 0.1 s (10 frames a second). Web reports for the ESP32-CAM vary: about 10 fps at
// small sizes in some projects, 5 fps at 320x240 in another. So: how much of the stack's gain is left at 7.5 and 5 frames a second?
// Each camera speed has the room brain and the small stack (mirror twin, stuck check) on the same drives; the difference is paired.
//
//   npx vite-node scripts/car-fps.ts [--drives=240] [--workers=4]
//
// Results: runs/car/fps.txt, fps.json.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { mixed } from "./body-trials";
import type { Driver } from "./car-brains";
import { BASELINE, driverOf, specsOf, type Config } from "./car-ideas";
import { columns, score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const n = Number(flag("drives") ?? 240), workers = Number(flag("workers") ?? 4), quick = args.includes("--quick");
const FILE = quick ? "fps-quick" : "fps";
const log = (text: string): void => { console.log(text); appendFileSync(`runs/car/${FILE}.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const setup = JSON.parse(readFileSync("runs/car/stack-config.json", "utf8")) as { spec: Config["spec"]; memory: Config["memory"]; map: Config["map"]; kit: Config["kit"] };
const around: Config = { ...BASELINE, memory: setup.memory, map: setup.map, spec: setup.spec, kit: setup.kit };
const withCamera = (c: Config, every: number): Config => ({ ...c, spec: { ...c.spec, camEvery: every } });

const set = mixed(7_000_000, quick ? 8 : n);
const pool = await Pool.create("scripts/diagnose-worker.ts", "car-fps", workers);
log(`${clock()} camera speed against the stack's gain, ${set.length} drives per line`);
const rows: { fps: number; room: number; stack: number; diff: number; ci: number }[] = [];
for (const every of [3, 4, 6]) {
  const fps = 30 / every;
  const room = await score(pool, driverOf(withCamera(BASELINE, every)) as Driver, specsOf(withCamera(BASELINE, every), set));
  const stackConfig = withCamera({ ...around, ensemble: "mirror" }, every);
  const stack = await score(pool, driverOf(stackConfig) as Driver, specsOf(stackConfig, set));
  const d = stack.rows.map((r, i) => r.flags - room.rows[i].flags), m = d.reduce((a, v) => a + v, 0) / d.length;
  const ci = 196 * Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / (d.length - 1) / d.length);
  rows.push({ fps, room: 100 * room.flags, stack: 100 * stack.flags, diff: 100 * m, ci });
  log(`  ${fps.toFixed(1)} frames a second: room brain ${(100 * room.flags).toFixed(0)}%, stack ${(100 * stack.flags).toFixed(0)}%  | stack against the room brain: ${m >= 0 ? "+" : ""}${(100 * m).toFixed(1)} ±${ci.toFixed(1)}\n      room: ${columns(room)}\n      stack: ${columns(stack)}`);
  writeFileSync(`runs/car/${FILE}.json`, JSON.stringify(rows, null, 1));
}
log(`${clock()} done`);
await pool.close();
process.exit(0);
