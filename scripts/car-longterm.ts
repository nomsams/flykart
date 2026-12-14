// Does the car gain from remembering a place between drives? Four drives from the same dock in the same place, one flag each.
// Forgetting after each drive is compared with keeping the wall map, and keeping the map and the spots where flags stood.
//
//   npx vite-node scripts/car-longterm.ts [--workers=4] [--places=240]      appends to runs/car/tricks/log.txt
import { appendFileSync, mkdirSync } from "node:fs";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import type { CaseSpec } from "../src/evolve/cases";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES } from "./car-brains";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
mkdirSync("runs/car/tricks", { recursive: true });
// --dry: a trial run that stays out of the log.
const log = (text: string): void => { console.log(text); if (!args.includes("--dry")) appendFileSync("runs/car/tricks/log.txt", `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

type Life = { flags: number; seconds: number; knocks: number; crashed: boolean };
const TRIALS = 4, room = loadDriver(SOURCES.room9);
const pool = await Pool.create("scripts/life-worker.ts", "car-longterm", Number(flag("workers") ?? 4));
// No compass to the flag: with one, there is nothing to remember about where to look.
const places = mixed(1_000_000, Number(flag("places") ?? 240)).map((s) => ({ ...s, guided: false }) as CaseSpec);

const run = (keepMap: boolean, sugar: boolean, placement: "favourite" | "random"): Promise<Life[]> => Promise.all(places.map((s) => pool.run<Life>({
  brain: room, trials: TRIALS, placement,
  spec: { ...s, senseMemory: { ...CAR_FRONT, captain: null, mapCaptain: { ...DEFAULT_MAP_CAPTAIN, keepMap, sugar } } },
})));
const against = (a: Life[], b: Life[], f: (l: Life) => number, scale: number): string => {
  const d = a.map((r, i) => f(r) - f(b[i])), mean = d.reduce((s, v) => s + v, 0) / d.length;
  const se = Math.sqrt(d.reduce((s, v) => s + (v - mean) ** 2, 0) / (d.length - 1) / d.length);
  return `${mean >= 0 ? "+" : ""}${(scale * mean).toFixed(1)} ±${(scale * 1.96 * se).toFixed(1)}`;
};
const report = (name: string, r: Life[], base: Life[]): void => {
  const mean = (f: (l: Life) => number): number => r.reduce((a, l) => a + f(l), 0) / r.length;
  log(`  ${name.padEnd(36)} flags ${(100 * mean((l) => l.flags)).toFixed(0)}%  ${mean((l) => l.seconds).toFixed(0)} s a drive  knocks ${mean((l) => l.knocks).toFixed(1)}  | against forgetting: flags ${against(r, base, (l) => l.flags, 100)}  seconds ${against(r, base, (l) => l.seconds, 1)}`);
};

for (const placement of ["favourite", "random"] as const) {
  log(`${clock()} 7. long-term memory, flags ${placement === "favourite" ? "at three usual spots" : "anywhere"} (${places.length} places, ${TRIALS} drives each)`);
  const base = await run(false, false, placement);
  report("forgets everything between drives", base, base);
  report("keeps the wall map", await run(true, false, placement), base);
  report("keeps the map and the flag spots", await run(true, true, placement), base);
}
await pool.close();
