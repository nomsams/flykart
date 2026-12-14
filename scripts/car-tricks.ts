// What else gets more out of the car's brain? All on the room brain, with the same unseen trials for every variant.
//   1. memory taken away or added, piece by piece      2. several "flies" at one wheel, and a centring reflex
//   3. abliteration: remove the activity that comes before getting stuck      4. every neuron knocked out or turned up in turn
//   5. 23 volume knobs (19 senses, 4 outputs) searched with many more runs per variant than the night's training had
//
//   npx vite-node scripts/car-tricks.ts [--workers=4] [--only=1,2,3,4,5]      writes runs/car/tricks/
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { runCaseWith, type CaseSpec } from "../src/evolve/cases";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import { DEFAULT_CAPTAIN } from "../src/evolve/captain";
import { brainFile } from "../src/evolve/persist";
import type { SenseMemoryOptions } from "../src/evolve/sense-memory";
import { mulberry32 } from "../src/vision/rng";
import { CAR_FRONT, mixed } from "./body-trials";
import { loadDriver, SOURCES, type Driver } from "./car-brains";
import { knobbed, removeDirection, scaleNeuron, type Trick } from "./car-controllers";
import { score, worth, type Score } from "./car-score";
import { Pool } from "./pool";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const only = (flag("only") ?? "1,2,3,4,5").split(",").map(Number);
const dir = "runs/car/tricks";
mkdirSync(dir, { recursive: true });
const log = (text: string): void => { console.log(text); appendFileSync(`${dir}/log.txt`, `${text}\n`); };
const clock = (): string => new Date().toTimeString().slice(0, 5);

const room = loadDriver(SOURCES.room9) as BrainSnapshot, racer = loadDriver(SOURCES.racer) as BrainSnapshot, graft = loadDriver("runs/car/night1/graft-child.json") as BrainSnapshot;
const front: SenseMemoryOptions = { ...CAR_FRONT, captain: null, mapCaptain: DEFAULT_MAP_CAPTAIN };
const withFront = (specs: CaseSpec[], memory: SenseMemoryOptions): CaseSpec[] => specs.map((s) => ({ ...s, senseMemory: memory }));
const sets = (usualSeed: number, oddSeed: number, n: number): CaseSpec[] => [...mixed(usualSeed, n), ...mixed(oddSeed, n / 2).map((s) => ({ ...s, body: 1.6, change: true }) as CaseSpec)];

const pool = await Pool.create("scripts/diagnose-worker.ts", "car-tricks", Number(flag("workers") ?? 4));
const measure = (driver: BrainSnapshot | Trick, specs: CaseSpec[], memory = front): Promise<Score> => score(pool, driver as Driver, withFront(specs, memory));

/** A variant against the plain brain on the same trials: the difference and how sure it is (95 %). */
const against = (s: Score, base: Score, f: (d: Score["rows"][number]) => number): string => {
  const d = s.rows.map((r, i) => f(r) - f(base.rows[i])), mean = d.reduce((a, v) => a + v, 0) / d.length;
  const se = Math.sqrt(d.reduce((a, v) => a + (v - mean) ** 2, 0) / (d.length - 1) / d.length);
  return `${mean >= 0 ? "+" : ""}${(100 * mean).toFixed(1)} ±${(196 * se).toFixed(1)}`;
};
const report = (name: string, s: Score, base: Score): void => log(`  ${name.padEnd(44)} flags ${(100 * s.flags).toFixed(0)}%  trapped ${(100 * s.trapped).toFixed(1)}%  stuck ${s.stuck.toFixed(1)}s  knocks ${s.knocks.toFixed(1)}  | against plain: flags ${against(s, base, (r) => r.flags)}  fit ${against(s, base, worth)}`);

const SCREEN = sets(940_000, 950_000, 320), PROOF = sets(960_000, 970_000, 480);
let screenBase: Score | null = null, proofBase: Score | null = null;
const plain = async (which: "screen" | "proof"): Promise<Score> => {
  if (which === "screen") return (screenBase ??= await measure(room, SCREEN));
  return (proofBase ??= await measure(room, PROOF));
};
const variant = async (name: string, driver: BrainSnapshot | Trick, memory = front): Promise<void> => report(name, await measure(driver, SCREEN, memory), await plain("screen"));

if (only.includes(1)) {
  log(`${clock()} 1. memory (${SCREEN.length} trials each)`);
  report("plain: room brain, 2 s flag memory, 16 px map", await plain("screen"), await plain("screen"));
  await variant("no recurrent connections in the brain", { ...room, recurrentWeights: room.recurrentWeights.map(() => 0) });
  await variant("recurrent connections doubled", { ...room, recurrentWeights: room.recurrentWeights.map((w) => 2 * w) });
  await variant("no memory of a flag that left the picture", room, { ...front, persistTicks: 0 });
  await variant("flag remembered 20 s", room, { ...front, persistTicks: 600 });
  await variant("no map (no captain at all)", room, { ...front, mapCaptain: null });
  await variant("small captain instead of the map", room, { ...front, mapCaptain: null, captain: DEFAULT_CAPTAIN });
}

// The map's cell size comes from the kit (16 px on the car), and a car with `unstick` left undefined gets it back:
// both are overridden here, where the first version of stage 1 silently changed nothing.
if (only.includes(6)) {
  log(`${clock()} 6. map cell size and path memory (${SCREEN.length} trials each)`);
  const base = await plain("screen");
  const fine = SCREEN.map((s) => ({ ...s, kit: { ...s.kit!, mapCell: 8 } }));
  report("map with 8 px cells (four times the memory)", await measure(room, fine), base);
  report("no memory of its own path when stuck", await measure(room, SCREEN, { ...front, unstick: null as unknown as undefined }), base);
  // The one stage 2 result whose interval excluded zero, again on trials it was not picked on.
  report("three zoomed flies, 720 new trials", await measure({ trick: "zoom", brains: [room] }, PROOF), await plain("proof"));
}

if (only.includes(2)) {
  log(`${clock()} 2. several flies at one wheel`);
  await variant("a fly and its mirror image", { trick: "mirror", brains: [room] });
  await variant("swarm: room, racer and graft vote", { trick: "swarm", brains: [room, racer, graft] });
  await variant("three flies, each sees one third", { trick: "thirds", brains: [room] });
  await variant("three flies, each zoomed on its part", { trick: "zoom", brains: [room] });
  await variant("centring reflex, gentle", { trick: "centre", brains: [room], k: 0.3 });
  await variant("centring reflex, strong", { trick: "centre", brains: [room], k: 0.9 });
}

if (only.includes(3)) {
  log(`${clock()} 3. abliteration: which activity comes before getting stuck?`);
  const h = room.hiddenCount, before = new Array(h).fill(0), usual = new Array(h).fill(0);
  let nBefore = 0, nUsual = 0, events = 0;
  for (const spec of withFront(mixed(990_000, 160), front)) {
    const net = SpikingNetwork.fromJSON(room), spikes: number[][] = [], xs: number[] = [], ys: number[] = [], stuck: boolean[] = [];
    runCaseWith(net, spec, {
      after: ({ x, y, action }) => {
        const t = xs.length;
        xs.push(x); ys.push(y); spikes.push([...net.activity().spikes]);
        stuck.push(t >= 30 && (action.throttle > 0.15 || (action.reverse ?? 0) > 0.15) && Math.hypot(x - xs[t - 30], y - ys[t - 30]) < 4);
      },
    });
    // Being stuck shows a second after it starts: the lead-up is the second before that.
    const lead = new Set<number>();
    stuck.forEach((s, t) => { if (s && !stuck[t - 1]) { events += 1; for (let u = Math.max(0, t - 60); u < t - 30; u += 1) lead.add(u); } });
    spikes.forEach((row, t) => {
      if (stuck[t]) return;
      const into = lead.has(t) ? before : usual;
      for (let n = 0; n < h; n += 1) into[n] += row[n];
      if (lead.has(t)) nBefore += 1; else nUsual += 1;
    });
  }
  const direction = before.map((v, n) => v / nBefore - usual[n] / nUsual);
  const ranked = direction.map((v, n) => ({ n, v, a: before[n] / nBefore, b: usual[n] / nUsual })).sort((a, b) => b.v - a.v);
  log(`  ${events} times stuck. Neurons that fire more just before: ${ranked.slice(0, 5).map((r) => `#${r.n} (${(100 * r.a).toFixed(0)}% of ticks against ${(100 * r.b).toFixed(0)}%)`).join(", ")}`);
  await variant("that direction removed from the outputs", removeDirection(room, direction));
  let cut = room;
  for (const r of ranked.slice(0, 5)) cut = scaleNeuron(cut, r.n, 0);
  await variant("those five neurons removed", cut);
}

if (only.includes(4)) {
  log(`${clock()} 4. each neuron removed (x0) or turned up (x1.6), 64 trials each`);
  const trials = mixed(980_000, 64), base = await measure(room, trials);
  const found: { n: number; scale: number; gain: number }[] = [];
  for (let n = 0; n < room.hiddenCount; n += 1) {
    for (const scale of [0, 1.6]) { const s = await measure(scaleNeuron(room, n, scale), trials); found.push({ n, scale, gain: s.fit - base.fit }); }
    if (n % 8 === 7) log(`  ${clock()} ${n + 1} neurons done`);
  }
  found.sort((a, b) => b.gain - a.gain);
  const effect = Array.from({ length: room.hiddenCount }, (_, n) => ({ n, loss: -found.find((f) => f.n === n && f.scale === 0)!.gain })).sort((a, b) => b.loss - a.loss);
  log(`  most needed: ${effect.slice(0, 6).map((e) => `#${e.n} (${(-100 * e.loss).toFixed(0)})`).join(", ")}; removable with no loss: ${effect.filter((e) => e.loss <= 0).length} of ${room.hiddenCount}`);
  log(`  best changes while searching: ${found.slice(0, 5).map((f) => `#${f.n} x${f.scale} (+${(100 * f.gain).toFixed(0)})`).join(", ")}`);
  // The best few by the search are partly luck: put them together and test on trials the search never saw.
  const chosen = found.filter((f, i) => found.findIndex((g) => g.n === f.n) === i).slice(0, 4);
  let edited = room;
  for (const c of chosen) edited = scaleNeuron(edited, c.n, c.scale);
  report(`the best 4 changes together, ${PROOF.length} new trials`, await measure(edited, PROOF), await plain("proof"));
  report(`the best 1 change, ${PROOF.length} new trials`, await measure(scaleNeuron(room, chosen[0].n, chosen[0].scale), PROOF), await plain("proof"));
  writeFileSync(`${dir}/edited.json`, brainFile(edited, { fitness: 0, generation: 0, label: "room brain with 4 neurons edited", run: "car-tricks" }));
}

if (only.includes(5)) {
  log(`${clock()} 5. 23 volume knobs, 16 variants on 48 runs each per step`);
  const size = room.inputCount + 4, r = mulberry32(41), gauss = (): number => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());
  let mean = new Array(size).fill(0), spread = new Array(size).fill(0.3);
  for (let g = 1; g <= 14; g += 1) {
    const trials = mixed(1_500_000 + g * 100, 48), candidates = [mean, ...Array.from({ length: 16 }, () => mean.map((m, i) => m + spread[i] * gauss()))], fits: number[] = [];
    for (const c of candidates) fits.push((await measure(knobbed(room, c), trials)).fit);
    const elite = fits.map((f, i) => [f, i] as const).sort((a, b) => b[0] - a[0]).slice(0, 5).map(([, i]) => candidates[i]);
    mean = mean.map((_, i) => elite.reduce((a, c) => a + c[i], 0) / elite.length);
    spread = spread.map((s, i) => Math.max(0.08, 0.7 * Math.sqrt(elite.reduce((a, c) => a + (c[i] - mean[i]) ** 2, 0) / elite.length) + 0.3 * s));
    log(`  ${clock()} step ${g}: fit of the middle ${fits[0].toFixed(3)}, best variant ${Math.max(...fits).toFixed(3)}`);
  }
  const tuned = knobbed(room, mean);
  report(`knobs tuned, ${PROOF.length} new trials`, await measure(tuned, PROOF), await plain("proof"));
  log(`  knobs (x): ${mean.map((v, i) => `${i}:${Math.exp(v).toFixed(2)}`).join(" ")}`);
  writeFileSync(`${dir}/knobs.json`, brainFile(tuned, { fitness: 0, generation: 14, label: "room brain with 23 volume knobs tuned", run: "car-tricks" }));
}

log(`${clock()} done`);
await pool.close();
process.exit(0);
