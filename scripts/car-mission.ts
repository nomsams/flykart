// The whole chain in the simulator: the brain drives to the spot the planner names in front of the charging bay (told the
// direction, as with an outside tracker), then charging mode (dock.ts) takes over and reverses it in.
//
//   npx vite-node scripts/car-mission.ts [--brain=file] [--trials=60] [--route=direct|around] [--captain=none|heuristic|map] [--trace=seed] [--face=radians (default 0.7, 0 = off)] [--patience=seconds] [--open=closeness]
// direct: the planner only names the spot. around: a car that starts behind the wall is first sent past the wall's end.
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { mulberry32 } from "../src/vision/rng";
import type { WorldDef } from "../src/vision/world/world";
import { bayBoxes, dockTrial, type BayOptions } from "../src/evolve/dock-sim";
import { runEpisode } from "../src/evolve/drive";
import type { Scenario } from "../src/evolve/scenario";
import { DEFAULT_CAPTAIN } from "../src/evolve/captain";
import { DEFAULT_MAP_CAPTAIN } from "../src/evolve/map-captain";
import { DEFAULT_SENSE_MEMORY, PLANNER_FACE } from "../src/evolve/sense-memory";
import { loadDriver, SOURCES } from "./car-brains";

const args = process.argv.slice(2), flag = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const trials = Number(flag("trials") ?? 60), file = flag("brain") ?? SOURCES.room9;
const brain = loadDriver(file) as BrainSnapshot;
const around = flag("route") !== "direct", captain = flag("captain") ?? "none";
const faceFrom = Number(flag("face") ?? PLANNER_FACE.from);
const front = { ...DEFAULT_SENSE_MEMORY, ...(faceFrom ? { face: { from: faceFrom, patience: flag("patience") ? 30 * Number(flag("patience")) : PLANNER_FACE.patience, open: flag("open") ? Number(flag("open")) : PLANNER_FACE.open } } : {}), unstick: "pivot" as const, body: { adapt: true, car: true },
  ...(captain === "heuristic" ? { captain: DEFAULT_CAPTAIN } : {}), ...(captain === "map" ? { mapCaptain: DEFAULT_MAP_CAPTAIN } : {}) };
const CM = 1 / 1.1, BAY: BayOptions = { clearance: 4, flare: 7 };

/** The bay, its wall and a few crates standing about on the way there. */
function room(seed: number): WorldDef {
  const r = mulberry32(seed * 17 + 3), { guides, wall } = bayBoxes(BAY);
  const crates = Array.from({ length: 5 }, () => ({ x: (-20 + r() * 220) * CM, y: (r() < 0.5 ? -1 : 1) * (60 + r() * 90) * CM, heading: r() * 3, halfLength: (4 + r() * 6) * CM, halfWidth: (4 + r() * 6) * CM }));
  const obstacles: WorldDef["obstacles"] = [...guides, wall, ...crates].map((b) => ({
    kind: "prop", x: b.x, y: b.y, radius: Math.hypot(b.halfLength, b.halfWidth) + 1, height: 20, tone: 1, label: "board",
    parts: [{ shape: "box", x: b.x, y: b.y, heading: b.heading, halfLength: b.halfLength, halfWidth: b.halfWidth, z0: 0, z1: 20, color: [0.82, 0.8, 0.76] }],
  }));
  return { seed, half: 316, patches: [], zones: [], base: "pavement", boundary: "wall", obstacles };
}

let arrived = 0, docked = 0, clean = 0, knocks = 0, drive = 0, charge = 0, behind = 0, behindArrived = 0;
for (let seed = 1; seed <= trials; seed += 1) {
  const result = dockTrial(seed, BAY, 1, ({ reality }) => {
    const r = mulberry32(seed * 29 + 1), side = r() < 0.5 ? -1 : 1;
    const start = { x: (30 + r() * 150) * CM, y: side * (150 + r() * 80) * CM, heading: (r() * 2 - 1) * Math.PI };
    const scenario: Scenario = { spec: { habitat: "lawn", seed, difficulty: 0.5, goals: 1, minPath: 0, maxPath: 999, maxTicks: 1800 }, kind: "lawn", world: room(seed), start, goals: [{ x: 45 * CM, y: 0 }], reachable: 1 };
    const hidden = start.x > 70 * CM;
    if (hidden) behind += 1;
    // The wall reaches 90 cm to each side: the extra waypoint is past its end, on the bay's side of it.
    const route = hidden && around ? [{ x: 50 * CM, y: side * 135 * CM }] : [];
    let pose = start, tick = 0;
    const outcome = runEpisode(SpikingNetwork.fromJSON(brain), scenario, reality, {
      seed, memory: front, guided: true, route, stallCutoffSeconds: 0,
      after: ({ x, y, heading, action }) => {
        pose = { x, y, heading }; tick += 1;
        if (flag("trace") !== String(seed) || tick % 60) return;
        const to = route.length ? route[0] : scenario.goals[0], off = Math.atan2(to.y - y, to.x - x) - heading;
        console.log(`  ${(tick / 30).toFixed(0)}s at ${(x / CM).toFixed(0)},${(y / CM).toFixed(0)} target ${(Math.atan2(Math.sin(off), Math.cos(off)) * 57.3).toFixed(0)} deg ${(Math.hypot(to.x - x, to.y - y) / CM).toFixed(0)} cm | steer ${action.steer.toFixed(2)} go ${action.throttle.toFixed(2)} brake ${action.brake.toFixed(2)} back ${(action.reverse ?? 0).toFixed(2)} spin ${(action.pivot ?? 0).toFixed(2)}`);
      },
    });
    knocks += outcome.collisions;
    if (args.includes("--why") && outcome.goals < scenario.goals.length) console.log(`  seed ${seed} no arrival: start ${(start.x / CM).toFixed(0)},${(start.y / CM).toFixed(0)} end ${(pose.x / CM).toFixed(0)},${(pose.y / CM).toFixed(0)} waypoints ${outcome.goals}/${scenario.goals.length} after ${(outcome.ticks / 30).toFixed(0)} s, knocks ${outcome.collisions}`);
    if (outcome.goals < scenario.goals.length) return null;
    if (hidden) behindArrived += 1;
    arrived += 1; drive += outcome.ticks / 30;
    return pose;
  });
  if ("taught" in result) continue;
  if (args.includes("--why") && !result.docked) console.log(`  seed ${seed} not docked: ${result.phase} retries ${result.retries}, off by ${result.along.toFixed(0)},${result.aside.toFixed(0)} cm ${result.crooked.toFixed(0)} deg`);
  if (result.docked) { docked += 1; charge += result.seconds; if (result.touches === 0) clean += 1; }
}
console.log(`brain: ${file}, route: ${around ? "around the wall" : "direct"}, captain: ${captain}, face over ${faceFrom || "off"}`);
console.log(`started behind the wall: ${behindArrived}/${behind} arrived; started in front of it: ${arrived - behindArrived}/${trials - behind}`);
console.log(`reached the spot in front of the bay: ${arrived}/${trials} (${(drive / Math.max(1, arrived)).toFixed(0)} s; ${(knocks / trials).toFixed(1)} knocks on the way)`);
console.log(`then docked: ${docked}/${arrived} (${(charge / Math.max(1, docked)).toFixed(0)} s), ${clean} of them without touching a guide`);
