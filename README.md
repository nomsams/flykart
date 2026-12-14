# FlyKart

FlyKart is a small original racing environment for experimenting with fly-inspired controllers. It is intentionally not a claim that a biological fly can drive a car: the first controller is a compact recurrent leaky integrate-and-fire network with a simple sensor interface.

**Play in your browser:** [https://nomsams.github.io/flykart/](https://nomsams.github.io/flykart/)

The companion [machine-learning compendium](https://nomsams.github.io/flykart/machine-learning.html) covers biophysics, neural-network topologies, connectomes, linear algebra, LLMs, CUDA, YOLO, distillation, LoRA, neuroevolution, interactive labs, optimization, and real-world AI deployment.

[The car guide](https://nomsams.github.io/flykart/car-guide.html) explains the robot car for beginners: what the 48-neuron brain perceives, how it is trained, what was tested in simulation, and what is still missing (build notes: [docs/car-build.md](docs/car-build.md)).

## The compendium's guided route and brain inspector

[`public/machine-learning.html`](public/machine-learning.html) opens with a fourteen-chapter guided route that follows one question, *which parts of a neuron must the kart keep?*, from a living cell (Hodgkin–Huxley) through LIF, the artificial neuron, spiking networks, learning, and hardware, to the real 17 → 48 → 4 FlyKart controller. Each chapter is split into lettered parts, carries interactive labs, and ends with a "kept / dropped / price" ledger; a sticky bar shows the current chapter and part, and a route map at the top links every part and lab.

**Chapter 9 · Open a trained brain** loads a `flykart-brain` checkpoint (use **Download brain** in the simulator, or drop the bundled sample) and lets you:

- see its four weight blocks as heat maps, and open any neuron's card;
- feed it any sensor values and watch spikes and controls, or sweep one sensor at a time for response curves;
- drive it on the simulator's *own* physics, sensors and 18-term reward function, poke it (shove it to an edge, drop a cone, face it backwards) and watch every reward term react;
- silence groups of neurons and see what breaks.

**Moving ions.** Lab 1.2 shows Na⁺ and K⁺ drifting in both baths and streaming through a channel only while its gate is open. Lab 2.3 runs the Hodgkin–Huxley equations with the ions drawn: each channel is a pore with gate flaps (three m gates and an h ball for sodium, four n gates for potassium) that flip at the model's rate constants, the number of ions crossing follows the computed current, TTX and TEA plug the pores, raising K⁺ outside shifts E_K, and the Na⁺/K⁺ pump runs in the background (`public/ion-labs.js`). One drawn ion stands for about 5,000 real ones per µm².

**Chapter 10 · Give the brain a body** is the guided-route writeup of the robot-scale sonar work below: five labs (the robot to scale, two cameras at different heights using the simulator's own projection, an HC-SR04 echo with its waveform, inverse-variance sensor fusion with ghost echoes and outlier gating, and the measured results with error bars read from `public/vision/robot/results.json`), in `public/body-labs.js`.

**Chapters 11–14 · the score, the wiring, the population, and a test.** Chapter 11 (loss functions, `public/loss-labs.js`) compares MSE, MAE, Huber, cross-entropy, hinge, focal loss and Gaussian NLL with a draggable-outlier fit, a margin plot, an uncertainty-band lab and a "which loss for my situation?" chooser. Chapter 12 (graph theory for ML, `public/graph-labs.js`) has a graph explorer with the small-world sweep, message passing and over-smoothing, a computation-graph backpropagation lab, and the bundled brain's 48 × 48 recurrent matrix drawn as a directed graph with a shuffled control. Chapter 13 (undesired traits, `public/evolution-labs.js`) covers pedigrees and the inbreeding coefficient, an inbreeding-depression simulator (population size, mate choice, popular sires, outcrossing, purging), a beak-trait selection lab with a founder bottleneck, and an evolutionary algorithm that loses diversity on a deceptive landscape; it uses the Darwin's-finch "Big Bird" lineage, the Florida panther and the kākāpō as real cases, with sources. Chapter 14 (`public/quiz-labs.js`) holds per-chapter quizzes and a mixed twelve-question quiz drawn from a 43-question bank; best scores are kept only in the browser's local storage. The simulators are deliberately small models, and every figure quoted in the chapter text was measured from the same code the page runs.

The lab engine is the real `src/core.ts` bundled for the browser. `npm run dev` and `npm run build` generate `public/flykart-core.js` from `src/lab.ts` (it is git-ignored) with esbuild, which ships inside Vite. `public/sample-brain.json` is a demo brain produced by:

```bash
npx vite-node scripts/make-sample-brain.ts --gens=40                     # warm start + evolution alone
npx vite-node scripts/make-sample-brain.ts --gens=40 --traffic --from=public/sample-brain.json --out=public/sample-brain.json
npx vite-node scripts/check-brain.ts public/sample-brain.json            # progress on every track, alone and with rivals
```

## Parking simulator · stage 4 of the learning journey

[`parking.html`](parking.html) adds six lessons: loose arrival, reversing out, switching bays, requested orientation, parallel parking and parking around yielding traffic/pedestrians. It uses the robot chassis/contact model, low-resolution colour FPV, HC-SR04 scan memory, actual swarm crops and 4,096–40,000 Kenyon visual cells. Choose camera-only target cues or an explicit goal compass, then guided sugar, sparse rewards or frozen evaluation. The lot has a rotatable Three.js view; the inference camera ray-renders solid block/car volumes with shaded faces and occlusion. Optional delayed sugar requires a full stop and released controls for an extra configurable interval before paying once.

Import a visual/world brain directly or explicitly adapt a staged racer parent. Evolve independent ghosts on fresh lots, rehearse earlier lessons and compare on held-out seeds before adopting. Manual sensor/action examples can seed a child. Save replay lots and browser checkpoints; exported fly + eyes and static scenes are accepted by Vision and the 3D habitat. Parking orientation judging and moving traffic do not automatically transfer to the habitat.

See [the parking guide](docs/parking-simulator.md) for the teaching sequence, input audit, file formats, test limits and proposed next steps. Existing trained assets are preserved; parking competence and physical deployment are unmeasured.

## FlyKart Vision (version 2)

[`vision.html`](vision.html) is a second app that sits next to the original and shares its simulator. **FlyKart v1 is untouched**: `index.html`, `src/main.ts` and `src/core.ts` behave exactly as before, and a test (`backward compatibility with the original FlyKart`) checks that driving a lap through the new pipeline with the "feeling" channels reproduces the original simulator tick for tick.

What changes is where the controller's 17 inputs come from. In v1 the simulator hands them over. In Vision a small camera network reads a 48×24 colour image and *estimates* them, the kart's own body supplies speed and its last commands, and (optionally) a Kenyon-cell memory adds what it learned on the previous lap. The 17 → 48 → 4 spiking controller is the same class with the same file format, so:

- **import** any `flykart-brain` checkpoint from v1 (old 9-sensor brains too) and drive it through the camera;
- **export for FlyKart v1** hands the original app a controller trained here;
- **Export vision brain** saves controller + eyes + fusion settings + lap memory in one `flykart-vision-brain` file whose embedded controller is itself a complete v1 checkpoint.

### The pipeline, and how it was built

| Step | What it does | Where |
|---|---|---|
| 1 | Evolve the controller through a noisy, biased, delayed 13-estimate interface; a candidate may not lap fewer clean tracks than the champion | `scripts/robust-evolve.ts`, `src/vision/robust.ts` |
| 2 | Software camera (perspective ground plane + upright sprites, 48×24 colour, palette/lighting/noise randomisation) with free ground-truth labels, plus randomly generated tracks | `src/vision/camera.ts`, `trackScene.ts`, `proceduralTracks.ts` |
| 3 | Train the camera network by imitation, then DAgger (the camera pipeline drives, the exact-number brain labels), plus thousands of short traffic scenes | `scripts/vision-train.ts`, `src/vision/dagger.ts`, `cnn.ts`, `train.ts` |
| 4 | Fuse *beliefs*, not actions: cues weighted by 1/variance (camera, exact "feeling" channels scaled by a fade, lap memory); compare with naive action averaging | `src/vision/fusion.ts`, `pipeline.ts` |
| 5 | Kenyon cells: sparse random place fields, 1/n running-average output synapses, only cells taught on an *earlier lap* count as remembered | `src/vision/memory.ts` |
| 6 | The same recipe in a random open world (trees, rocks, ponds, sand, mud; no road) | `src/vision/world/` |

```bash
npm run dev                         # then open /vision.html
npm run vision:controller           # step 1  (about 30 min)
npm run vision:controller-check     #         v1 brain vs robust controller across noise levels
npm run vision:train                # steps 2-3 (about 1 h on a laptop CPU)
npm run vision:world-controller     # step 6
npm run vision:world-train
npm run vision:experiments          # everything the Evidence tab shows -> public/vision/results.json
npx vite-node scripts/dump-dataset.ts --out=datasets/track --frames=20000   # a labelled dataset for any other framework
```

### What was measured

Everything below is reproduced by `npm run vision:experiments` and shown, with the full tables, in the app's **Evidence** tab. All numbers are on tracks and worlds the networks never trained on, from a 4-core laptop CPU; each driver ran each track once, so differences of a lap or two are noise.

| Question | Result |
|---|---|
| **1 · Does a controller trained for imperfect eyes lose its skill?** | No. Clean: 6/7 laps on the tracks it trained on (the v1 demo brain: 6/7), 6/8 on unseen tracks (v1: 4/8). With 0.40 noise, drifting error and 333 ms delay: 7/7 and 5/8 (v1: 2/7 and 2/8). Laps are also faster. |
| **2 · Can the camera drive alone?** | Mostly. 5/8 laps (74% progress) on unseen tracks with walls, 6/8 without walls; exact numbers: 7/8 and 5/8; blind: 0/8. The camera network explains the road geometry well (R² on held-out tracks: heading to look-ahead 0.74, edge clearance 0.80, curvature 0.59, lateral 0.51) but not everything (road angle −0.07, bend 150 px ahead 0.40). |
| **3 · Can the feeling be faded out?** | Yes. Weight 1 → 0.1 → 0.01 → 0.001 → 0 moves smoothly from the exact-number result (7/8 laps) to the camera-only result (5/8); fading it from 1 to 0 *during* a lap gave 7/8 laps. Averaging the two brains' actions (6/8) did **not** do worse here: the case where it should fail, two good ways round one obstacle, is rare in these runs. |
| **4 · Does it see traffic?** | Yes, up to roughly 100 px (R² 0.61 closeness, 0.60 ahead/behind, 0.41 side). Without road-side walls, with rivals and road objects, the camera-only kart finished 5/8 laps against 1/8 for the exact-number kart, which crashes more here; I did not establish why. One run per track; treat as suggestive. |
| **5 · Does a lap teach the kart what to expect?** | Mixed, and smaller than hoped. In good light the memory changes little (estimate error −4% on average, lap 2 faster than lap 1 on 2 of 6 tracks). When the second lap is dim and noisy, the memory lowered the estimate error on 7/8 tracks at night and let 5 tracks finish against 4, but it made dusk slightly less reliable (5 vs 6 laps) and dim laps slower (41 s vs 24 s). On the tracks the kart can drive, a memory taught on a *different* track gives estimates 3-7× worse than the right one, so it is place-specific. |
| **6 · Does the same logic drive an open world?** | Yes, roughly. Camera-only: 2.65 goals per 60 s run and 6/20 crashes, against 2.20 and 5/20 for the same spiking controller on exact numbers (blind: 0.45 and 15/20). The hand-written expert reaches 3.35 with no crashes, so in this world the spiking controller, not the eyes, is the weaker part. |

### Things that did not work, and what that taught

- **Long drives teach a camera nothing about traffic** (R² ≈ 0 after 30,000 frames): a drive contains few distinct objects. Thousands of three-frame scenes with fresh arrangements raised it to ~0.6.
- **A hard-wired colour-opponent "retina" front end and a spatial soft-argmax layer** (both in `src/vision/retina.ts` / `cnn.ts`, off by default) matched but did not beat the plain network.
- **A memory that learns "what the camera should have said" from hindsight** was worse than the camera everywhere: hindsight measures the kart's own wobble, not the road. The memory that stores the kart's *path* (position and heading at each place) and recalls it from the current pose works better.
- **Online calibration of the memory against hindsight** made it overtrust itself; its uncertainty is now measured offline against the true road.
- **Push-pull motor outputs** (left/right/forward/back instead of steer/throttle/brake/reverse), taught by imitation from the same random hidden layer, were slightly worse (13/42 vs 15/42 laps on trained tracks, 22/66 vs 28/66 on unseen).
- **The 3D claim**: the "world" is a software-rendered perspective view of a flat plane with upright objects (48×24 pixels). It exercises the same camera → estimates → controller path as a game engine would, but it has no slopes, shadows, textures or weather.
- Not done: quality-diversity / novelty search for the evolutionary stage, learned gating or mixture-of-experts fusion, surrogate-gradient training of the spiking controller, training in the browser (training is Node-only; the browser runs, imports and exports).

## FlyKart Vision at robot scale: a low camera and an HC-SR04 sonar

The **Sensor head** menu in `vision.html` switches the kart to the scale of a real robot: 26 × 17 cm, wheels 11.5 cm apart, and the camera and an ultrasonic ranger both mounted 6.5 cm above the floor. One simulator pixel is taken to be 1.1 cm, so the 24 × 14 px kart is about 26 × 15 cm and its top speed (90 px/s) about 1 m/s. The kart's handling is still the original FlyKart's; nothing claims the real robot drives the same way. The original kart profile (camera 16 cm up, no sonar) is unchanged and its bundled files keep working.

**The sonar is a basic HC-SR04, not an idealised distance reading** (`src/vision/sonar.ts`, `robot.ts`): a roughly 15° beam that returns the *nearest* echo from 2 cm to 4 m, one ping about every 66 ms, range noise that grows with distance, quantisation, a per-run speed-of-sound error, rare ghost echoes, weak echoes from thin, small, far or slanted targets, and no echo at all from things lower than about 1.6 cm (paint, kerbs, oil, ponds). It hears cones, barriers, other karts, trees, rocks and walls. It knows how far, not which way. Gantries over the gates are raised on this profile so the beam passes underneath.

**How it is used**

- The controller reads two more inputs (how close the echo is, how strong it was): 17 → **19 inputs** → 48 → 4. `widenBrain` adds them with zero weights, so a v1 brain widened this way drives exactly as before until evolution gives them a job; **Export for FlyKart v1** drops them (`narrowBrain`), and the original app refuses a 19-input file with an explanation instead of misbehaving.
- The **camera network also takes the echo** as extra inputs beside the speed and last commands, so it learns to combine what it sees with what it hears.
- Training uses the sonar throughout: the controller is evolved first through synthetic noise (including episodes where the camera misses every vehicle, so the sonar is sometimes the only warning), then by driving whole episodes through the real robot camera network by day and by night; the camera networks are trained by DAgger at 6.5 cm with the sonar in the loop; the open-world pair is trained the same way.
- A hand-wired braking reflex was tried first and was worse: a robot that stops in front of a cone keeps touching it (67 collisions against 40 with the sonar off). Starting the sonar weights at zero and letting evolution decide worked better.
- Ocelli (the fly's three simple eyes) are not modelled.

```bash
npm run robot:controller             # sonar controller through synthetic noise (about 40 min)
npm run robot:train                  # camera network at 6.5 cm, sonar as an input
npm run robot:controller-camera      # evolve the controller driving through that camera network
npm run robot:world-controller; npm run robot:world-train; npm run robot:world-controller-camera
npm run robot:experiments            # -> public/vision/robot/results.json, shown in the Evidence tab
npm run robot:camera                 # a sheet of what the 6.5 cm camera sees
```

**What was measured** (held-out tracks and worlds, 16 episodes per row, so a lap or two or a few collisions is noise):

| Question | Result |
|---|---|
| Does the sonar get in the way on an empty road or hurt on flat hazards? | No: 12/16 laps with it, 12/16 without it (empty road); the same with oil slicks, which it cannot hear. |
| Does it reduce collisions in daylight traffic? | **No.** The same brain with its sonar silenced: 12/16 laps, 40.8 s mean lap, 61 collisions; with the sonar on: 11/16 laps, 31.1 s, 90 collisions. It drives through traffic faster, not more carefully. |
| At night? | Laps 8/16 with against 9/16 without, quicker (30.6 s against 36.8 s), collisions 61 against 66. Evolving through the real camera is what made the difference between 0–1 and 8–9 night laps. |
| Does the echo make the camera network more accurate? | **Not measurably.** Same teacher and data, with and without the echo as an input: traffic closeness R² 0.81 against 0.80, obstacle 0.41 against 0.43. Its value here is that the whole stack is trained with the sonar in the loop. From 6.5 cm the road geometry is harder to read than from 16 cm (curvature R² roughly 0 to 0.4 against 0.59) while traffic is easier (closeness 0.8). |
| Open world | Camera + sonar 3.44 goals per run and 6/16 crashes against 2.88 and 7/16 camera only. |

## FlyKart Evolve: overnight breeding for the real robot

`evolve.html` (and `npm run evolve` for the command line) breeds one brain through eight stages for hours (six searches, then driver school and living in one place), unattended, and keeps a record of every
hill it climbs. It is a new part of the project: the racer, Vision and the 3D habitat keep working, and they can all open what it produces.

**The task, as the real robot has it.** One 19-input brain (17 sensor inputs + the HC-SR04's echo closeness and a validity bit) drives 4 outputs. There is
**no compass**: the flag's bearing and apparent size come only from the 48 x 24 camera picture (a pink-colour detector), zero when it is not in view,
hidden behind something, or smaller than two pixels. The clearance sectors are what the camera could make out (twigs and chair legs vanish with range; the
sonar still hears them). Speed is the brain's own commanded speed (the ESP32 has no encoders). Position, goal distance and score are never inputs.

### What was added

| Part | Where | What it does |
|---|---|---|
| Real props | `src/evolve/props.ts` | Tables with aprons and splayed legs, sofas on feet the robot can drive under, chairs with stretchers, round tables with a cross foot, X-legged ironing stands, tripod lamps, trees with forked low branches, fallen limbs with twigs, boulders of stacked slabs at angles, kerbs, bollards, benches, fences, steps. Every piece has a true footprint and height, so collision, sonar, camera and 3D agree. |
| Habitats | `src/evolve/habitats.ts` | Lawn (grass, mud, sand, paved path, pond), pavement beside a road (slabs, tarmac, kerb with dropped crossings, grass verge, tree grates), flat (light-brown parquet, dark-grey tile, rug, partition walls with doorways). 7 x 7 m, the habitat's footprint. |
| Oriented solids | `src/vision/world/objects.ts`, `world.ts` | The open world's contact and ray tests now take boxes of any heading; new floors (asphalt, pavement, parquet, tile, carpet) with their own grip and drag. Old scenes are unchanged. |
| Reality gap | `src/evolve/reality.ts`, `PlantSpec` in `world.ts` | Per trial: motor dead zone, motor lag, unequal sides, battery sag, command latency, camera frame rate and dropped frames, estimate noise and delay, a noisier and ghostlier HC-SR04, exposure that changes how far the flag can be seen. Severity 0 is the ideal simulator, 1 a typical cheap robot, 2 a bad day. Ranges are plausible engineering values, not measurements. |
| Engine | `src/evolve/engine.ts` | Stages, replay of earlier stages (against forgetting), plateau detection, local-maximum archive, tournaments, brain growth. Deterministic from the run seed; resumable. |
| Headless runners | `scripts/evolve-overnight.ts`, `src/evolve/app.ts` | Command line (worker threads, keeps Windows awake, STOP file, resumes) and browser page (Web Workers, IndexedDB saves, wake lock). |
| 3D | `src/evolve/part-mesh.ts`, `src/robot/habitat-bridge.ts` | The same parts as Three.js meshes, in the Evolve page and in the robot habitat (choose "Evolved flat / lawn / pavement" in the habitat list). |

### How the evolution works

1. **Stages.** 1 empty lawn, 2 light clutter, 3 lawn and pavement with branches and kerbs, 4 a flat, 5 everywhere with the real robot's flaws and no speed sensor, 6 a bad day.
   Each stage starts from the previous stage's winner and replays 30 % earlier-stage trials each generation, so a skill that is not exercised is still scored.
2. **A climb** is ordinary evolution: 20 candidates, tested on the same fresh trials (common random numbers), best few bred by mutation and neuron-wise crossover,
   exact elites kept. Parents with a >50 % crash rate or visible twitching are removed from the breeding pool ("eugenics"); a partner is chosen for the skills the first parent lacks.
3. **Plateau = local maximum.** The leader sits a fresh exam every few generations. When a three-exam moving average stops rising for `patience` exams the climb is declared
   finished. The leaders of that climb then meet again on trials none was picked on (the winner's-curse guard) and the best is filed as **L1, L2, ...** with its traits and
   behaviour descriptor.
4. **Looking in other directions.** The next climb starts differently: a *kick* (heavy mutation of the best), a *crossbreed* of the two best maxima, an *ancestor* restart from the
   stage's start under another emphasis (search harder, careful, fast, no jitter), *growth* (+8 neurons that start with no influence) or *scouts* (unrelated brains).
5. **Tournament.** After `branchesPerStage` maxima, all of them (and the stage's starting brain) are compared on unseen trials with earlier stages mixed in; the winner is the global
   maximum of that stage and seeds the next. Losers stay in the archive.
6. **Headless.** Nothing is drawn while it runs. "Watch" shows the progress chart, the 3D map (generations, local maxima as flags), the archive and a replay of any maximum;
   "Headless" goes back to counting.

### Breeding with some eugenics, and its limits

* **Genetic screening** (`src/evolve/screen.ts`). Before a candidate may breed it takes three tiny tests of known failure modes: *wall* (facing a fence 66 px away, must slow or turn),
  *circle* (20 s in an empty field with the flag out of sight, must cover ground and not spin in one patch) and *stuck* (a dead-end pocket). Failing *wall* or *circle* keeps a brain out of the pool while
  a clean one exists; *stuck* is reported only, because no brain bred so far gets out of the pocket (the bundled brain, two evolved ones and a random one all fail it).
* **Inbreeding guard.** Each candidate carries its last few ancestors; mates with more than half their ancestry in common are avoided while any other partner exists, and about one in ten
  offspring is a cross with a local maximum from another climb of the same stage (gene flow). The generation record shows the pool's mean kinship.
* **Trait-complementary mating**: the partner is chosen for the skills the first parent lacks (search, safety, speed, smoothness).
* **Limits.** Selection that is too hard is how the earlier runs became one family circling a hill. The screens are cheap and crude: thresholds were set by looking at six brains, not
  tuned on a long run, and a brain can pass them and still be poor. Treat them as a guard against known defects, not as a measure of quality.

### Long-run helpers (all on by default, each can be switched off)

| Helper | What it does | Switch |
|---|---|---|
| Hard-example mining | Trials the leader failed are kept (up to 40) and 30 % of each battery is drawn from them until the leader solves a trial twice. | `--hard-share=0` |
| Dead-end pockets | 15 % of trials from stage 2 on start inside a three-walled pocket facing the closed end, so reversing out is trained rather than hoped for. | `--pocket-share=0` |
| Racing and extra trials | After half a battery only candidates that are clearly worse than the front-runner on the same trials (paired difference, one standard error) stop; when the top three are within one standard error they get half a battery more. | `--no-extra-trials`, `--two-phase=false` |
| Behaviour archive | The best brain per cell of (speed, straightness, turning, ground covered), three bins each, is kept for the stage and used as an outbreeding donor, so parents that behave differently from the leader keep arriving. | `--no-qd` |
| Lifetime learning | At the end of a climb the best brain's readout is nudged toward its own successful trials (delta rule). The polished copy is only a candidate in the confirmation round and is adopted only if it wins on unseen trials. | `--no-polish` |
| Sensor outages | From severity 1.2, a trial may have a few seconds with the sonar silent or the camera frozen. Milder realities are drawn exactly as before. | (severity) |
| Measured flaws | `--reality=measured.json` with `{"deadband":[lo,hi],"tau":[lo,hi],"camEvery":[3,6]}` replaces the plausible ranges for the motor dead zone, motor time constant (s) and camera frame interval (ticks). | `--reality=` |

None of these has been run for a full night yet. The mechanics are tested (draws unchanged when a helper is off, the pocket is closed ahead and open behind, the polish only moves
the readout, resume is exact); whether each one pays for its trials is something a long run has to show, and the generation record (`hard`, `qdCells`, `extra`) is there to look at.

### Reviewing the approach: what the first runs show, and what the fly lab learned

**What the runs show.** Share of flags found on fresh trials (`npm run evolve:baselines` measures the scripted drivers; the evolved numbers are the first run's stage winners on 20 trials each, so about 10 points either way):

| Stage | turn until the flag shows, then go | hand-written expert (Vision lab) | scripted explorer | evolved winner |
|---|---|---|---|---|
| 1 empty lawn | 65 % | 53 % | 80 % | **90 %** |
| 2 light clutter | 29 % | 30 % | 57 % | 35 % (52 % in the second run) |
| 3 branches, kerbs | 16 % | 19 % | 43 % | 10 % |
| 4 a flat | 31 % | 35 % | 54 % | 33 % |
| 5 real-robot flaws | 20 % | 19 % | 25 % | 17 % |
| 6 a bad day | 9 % | 9 % | 13 % | 7 % |

Evolution learned stage 1 well, and after that did about what a five-line driver does, and at stages 3, 5 and 6 worse than it. More neurons, more generations or more careful gating are not the missing ingredient. Two properties of the task explain most of it. (1) At 48 x 24 pixels the flag is reliably detectable only within about 1.3 m (3 pixels at 1.1 m, 1 pixel at 2 m) in a 7 m arena, so most starts have the flag out of sight and the task is a *search*. (That is why the task is a search; it is not what limits the drivers: with 3.3 times the detector resolution, a 160 x 120 picture, the visual brain, the stage-4 winner and the scripted explorer found the same share of flags, 36 %, 36 % and 50 % against 33 %, 43 % and 53 % at the normal resolution, not because seeing further does not matter but because they then failed to reach the flags they saw from afar; see "Where the flags are lost" below. On the later stages the larger part of what went wrong was a robot that did not move, see the section on the stuck check.) (2) A reactive brain has no short-term memory, and the scripted explorer wins by having three: it keeps heading for a second toward a flag that just left the picture, it commits to a 25-tick back-out when pinned instead of dithering, and (in open ground) it prefers ground it has not covered yet (80 % against 68 % without that map at stage 1; in clutter the map did not help, because dead reckoning from commands drifts). The scripted explorer is not an upper bound; it shows the stages allow at least that much.

**What the face and maze guides (nomsams.github.io/flyfy) did differently, and how it maps here.**

| Lesson from the fly lab | What it says about Evolve |
|---|---|
| Most of the gain came from engineered structure (eye layout, contrast filter, a position belief, a map), measured one step at a time on a ladder; evolving the eye, the mood chemical and the learning rule did not clearly beat the plain versions. | Evolving everything from random weights is the least efficient way to get a search strategy. Measure each added piece against the baselines above. |
| One pass with a teacher gave 99 %; three passes, 54 % (the memory filled up and everything looked familiar). | Teach once from a good driver, then refine; do not just train longer. |
| A swarm of flies with different views, summed by a simple vote, beat one fly by about 7 points; a learned judge overfit and did worse than the plain vote. Mistake correlation fell from 0.62 to 0.40 when views differed, which is why voting helped. | Specialists (per habitat, per good or bad day) combined by a plain confidence vote would stop one brain from overwriting itself, which is the forgetting problem, without a learned judge. |
| New flies trained on the photos the swarm gets wrong (boosting) gave 66-69 %, but each run was good to about 2 points. | Worth trying, as hard-example mining for new members; expect a small, noisy gain. |
| A contrast filter plus averaging 16 frames took fog from 3 % to 88 % and night from 10 % to 93 %, with no training in bad weather. | The "bad day" stage should be met by conditioning the inputs (gain control, averaging) and not by evolving through noise. |
| A memory made at one height failed at another; one memory per height fixed it. | One specialist per regime, chosen by what the robot is looking at. |
| Invented recovery behaviours (climbing when unsure, casting when lost) made things worse or never fired. | Be careful with hand-made recovery tricks; the explorer's fixed back-out is the exception that is measured to help (it is also what the delayed pain asks for). |
| 20-40 trials per setting is good to 7-10 points; differences under 10 are hints. | Evolve's exams use 12 trials (about 12 points of noise) and act on gains of 2 points. Most plateau decisions at the later stages are therefore partly noise. The retention check had the same flaw (8 trials, 17 points of noise, it failed a brain that kept 63 % when 64 % was required) and now uses 16 trials and a half-standard-error allowance. |

**What this suggested, in order, and what became of it** (status in the next section).

1. *A short-term memory the brain can use.* Give the controller the three things the explorer has (a remembered flag bearing and how old it is, how new the ground ahead is in each direction, and whether it is mid back-out) as extra inputs, and teach it once from the scripted explorer before any evolution. This changes the 19-input contract that every brain file shares, which is why it needs a decision.
2. *A swarm with a plain vote.* Specialists made from the stage winners (and from separate runs), each acting on what it was trained on, combined by confidence; a Kenyon-style familiarity code per specialist to say how well it knows the current situation.
3. *New members trained on what the swarm fails*, with the weight on a failed trial capped at 4 times, and credit for the gain they add to the swarm.
4. *Input conditioning* for the bad-day stage.

### Short-term memory in front of the brain, goals and time limits, and what was tried and not kept

The review's first step was built without touching the 19-input format: the memories are *conditioning of what the brain senses* (`sense-memory.ts`), like the fly lab's contrast filter, so every brain file and every page still works. Three pieces, each measured separately on the first run's stage winners (24 fresh trials each on stages 2-5, mean share of flags found; the brains were not retrained):

| Condition | Mean flags found | |
|---|---|---|
| Raw senses | 23 % | |
| Remembered flag (it stays in view, at the bearing it has now, for 2 s after it leaves the picture) | 30 % | the main gain |
| Back-out reflex when pinned (reverse 24 ticks, steering away) | 26 % | and stuck time falls from 3-10 s a trial to 0.5-2 s |
| Remembered flag + reflex | **35 %** | on by default (anywhere from 25 to 150 ticks of memory gave 34-37 %) |
| Map of ground already covered (inhibition of return) | 21 % | **worse**: off by default (it is what the scripted explorer uses in open ground; these brains were not trained with it and dead reckoning drifts in clutter) |
| Everything together | 27 % | |

On the brains already in the repository, which were never evolved in Evolve (20 fresh trials per stage, raw senses against the default memory; "stuck" is seconds pinned per trial):

| Stage | visual explorer (`assets/flykart-visual.json`) | bundled world controller |
|---|---|---|
| 1 empty lawn | 25 % -> **60 %** (stuck 2.2 s -> 0.1 s) | 30 % -> 45 % |
| 2 light clutter | 38 % -> 48 % (4.6 s -> 1.8 s) | 30 % -> 48 % |
| 3 branches, kerbs | 23 % -> 43 % (10.5 s -> 3.6 s) | 23 % -> 28 % |
| 4 a flat | 18 % -> **41 %** | 8 % -> **43 %** |
| 5 real-robot flaws | 20 % -> 25 % | 20 % -> 17 % |
| 6 a bad day | 5 % -> 10 % | 8 % -> 8 % |

So a run that starts from either of them starts from about 45-60 % on stage 1 instead of 25-30 %. The engine tests and the browser check's fixtures now start from the visual explorer too (`test-brain.ts`), not from a random network.

With the longer time limits below, the same six winners find 92 / 50 / 21 / 50 / 40 / 10 % on the six stages, against 88 / 33 / 19 / 31 / 19 / 8 % on the raw senses. A brain evolved with the memory on needs it on the robot: the flag memory and the reflex are a few dozen lines and belong in the ESP32 firmware next to the brain (switch off with `--no-memory` or the page's setting).

**Goals and time.** The default goals to move on are now 95 / 85 / 75 / 70 / 65 / 55 % of flags (they were 85 / 75 / 65 / 60 / 55 / 45), and every stage's time limit is 30 % longer (1,450 / 1,950 / 2,200 / 2,450 / 2,750 / 3,000 ticks, 48 s to 100 s of driving), because the winners use most of the old limit on the cluttered stages. For calibration, the scripted explorer finds 93 / 61 / 43 / 56 / 25 / 13 % on the new limits, so the later goals are above what any driver here reaches yet: a run will stop at the first stage it cannot master, say so, and wait. Lower the goal in the curriculum list to what you accept, or rerun.

**Tried, measured, and not made the default.**

| Idea | Result |
|---|---|
| Swarm of the stage winners with a plain vote (`npm run evolve:swarm -- file1.json file2.json`) | 38-39 % of flags over six stages against 41 % for the best single brain: no gain, because the winners are descendants of one another and make the same mistakes. Worth trying on brains from independent runs. |
| Breeding winners of different stages with each other (24 children of 6 pairs, scored on stages 1-5) | Children averaged 44 % against 47 % for their parents; crossing in the stage-1 winner hurt (35 %); the best child (stage 4 x stage 5) scored 58 % against 51 %, which is within the noise of choosing the best of four on 8 trials per stage. Kept as a few extra candidates: the winners of the two latest earlier stages are now gene donors, and the usual trials accept or reject their children. |
| Map of covered ground | Worse, see above. |
| Frame averaging of the clearance estimates (the fly lab's fix for night and fog), on top of the memory, stages 2-6 | No gain: 28-33 % of flags with it against 34 % without, at every setting from 0.3 to 0.85 (maybe a few points better at stage 6, within the noise). The option exists (`smoothing`) and is off. The part of that fix that does apply, bridging frames the camera misses, is what the remembered flag already does. |
| Teaching a brain once from the scripted explorer, on the ticks where they disagree (learning from mistakes only, as in the fly lab), by training the output weights with the delta rule | A failure. Starting from the stage-4 winner (40 % of flags on stages 2-5): after one round 2 %, after the second 39 %, then 32 % and 30 %. 82-99 % of ticks disagreed with the teacher by more than a third, so the evolved hidden neurons do not give a readout that can copy the explorer. Imitation would need the hidden layer trained as well (there is no gradient through the spikes here); not built. |

**The page.** *Rerun this stage* now works while a run is going: the run pauses after the current generation, the stage is rewound, and the run carries on (before, it refused with a message that the next generation's status line overwrote within a second, which made it look as if going back was impossible in headless mode). Messages from your actions now stay on the status line for nine seconds.

### A stuck check, dead-zone compensation, a captain and a driver, and bigger exams

The review found that the evolved brains search worse than a five-line scripted driver, and the memories above closed part of the gap. Looking at *why trials on the later stages end* closed more. Every trial now records how it ended (`endedBy`: goals, crash, timeout, idle, pinned, stall).

**The finding.** On stages 5 and 6 (the real-robot flaws) 20 to 24 of 24 trials of every driver, the scripted explorer included, end with the robot sitting still for ten seconds ("idle") or pinned against something for eight. Giving the stage a measured speed instead of the commanded one lifts the scripted explorer from 17 % to 49 % of flags on stage 5 and from 18 % to 33 % on stage 6 and takes idle plus pinned from 23 of 24 down to 2. The dead zone, the motor lag, the power and the drag, taken away one at a time, change little. The reason is that the real robot has no encoders: its "speed" input is its own command, so a robot jammed against a table leg still reports 40 px/s, and the back-out reflex (which fires when speed is low) never fires. The earlier stages hand the brain a measured speed, which is why this only showed from stage 5.

Two additions to the front end (`sense-memory.ts`) deal with it, both on by default and both switched off with the memory:

* **A stuck check.** Driving at a blocked front for 10 ticks (a third of a second) is taken to mean the robot is wedged, and its reported speed is 0 from then on, for the brain, the reflex and the dead reckoning, until the front clears. It is never used when the speed is measured. Perception alone cannot tell a moving robot from a wedged one: the change between two frames of the (noisy) clearance estimates had the same spread in both (median 1.0 moving, 0.85 stuck), and a blocked front is a true stuck only half the time. As a trigger for a reflex that costs half a second of reversing when wrong, half is enough: idle plus pinned fell from 20-24 of 24 to 1-6 for 8, 10 and 15 ticks alike.
* **Dead-zone compensation.** What remained was a robot in open ground not moving at all: the brain's pedal was below the motor's dead zone (4 to 26 % duty on these stages), so nothing happened. Motor firmware handles this by measuring the lowest duty that turns the wheels and lifting every pedal above a hair out of the dead zone (`dead + (1 - dead) x pedal`). Here the simulator's dead zone is used as the calibrated value. On a real robot that needs a one-off spin-up test at start; nothing in this repository does that test yet.

Measured on fresh trials (24 per stage, same trials for every row, mean share of flags over the six stages; a gain of 3 points or less is noise):

| Driver | Raw senses + memory as before | + stuck check | + stuck check and dead-zone compensation (default) |
|---|---|---|---|
| Repository visual brain | 32.5 % | 32.3 % | **38.8 %** (stage 5: 19 -> 26 %, stage 6: 7 -> 21 %) |
| Run 1 stage-4 winner | 41.2 % | 40.5 % | 42.7 % |
| Scripted explorer | 51.6 % | 55.3 % | **57.3 %** (stage 5: 17 -> 38 %) |

So the stuck check alone helps the scripted explorer, which was waiting on its own speed reading, and the dead-zone lift is what helps the brains, whose pedals are gentle. Stage 5 and 6 remain hard: the visual brain finds 26 % and 21 %.

**A captain and a driver** (`captain.ts`). The tank has two crew. The driver is the evolved spiking brain, unchanged: it steers round what the camera and the sonar show, keeps its speed sensible, and drives at a flag it can see. The captain decides where to go when no flag is in sight, which a reactive brain cannot do because it needs memory. It sees the same camera estimates, keeps a dead-reckoned map of ground covered, the last place a flag was seen (turned into a position from its bearing and size) and the places that turned out to be dead ends (where the robot had to back out, or where a heading went nowhere for 1.5 s), and speaks to the driver through the two inputs it already has for a flag: a bearing and a size. Real flags are never overruled; the driver then sees the real thing. The captain is a heuristic with four numbers (size of the pull, ticks of commitment to a heading, weight of uncovered ground against open ground, ticks a lost flag is still steered to), so every brain file works with it unchanged and it can be told apart from the brain in a run. Switch it off with `--no-captain` or the page's checkbox.

Measured on trials it was not tuned on (24 per stage, the same trials with and without; mean share of flags over the six stages):

| Driver | No captain | Captain | |
|---|---|---|---|
| Repository visual brain | 33.8 % | **45.6 %** | stage 2: 27 -> 56 %, stage 4: 52 -> 65 %, stage 6: 15 -> 25 % |
| Bundled world controller | 33.8 % | **44.8 %** | stage 2: 33 -> 65 %, stage 4: 46 -> 65 % |
| Run 1 stage-4 winner | 44.8 % | 47.7 % | within the noise |
| Run 1 stage-6 winner | 46.1 % | 47.2 % | within the noise; stage 4 and 5 slightly worse |

The captain helps a driver that has no search of its own by about 11 points, and helps the evolved winners by 1 to 3 points, which is nothing one can distinguish from luck: they have already learned a search that does what the captain does, and the captain's headings sometimes disagree with theirs. Varying the captain's numbers one at a time on the visual brain (16 trials a stage; none 41.7 %, defaults 43.6 %) gave 40.5 to 45.0 %, all within the noise, so the defaults are not tuned and the plain truth is that nothing is known about which values are good. `npm run evolve:captain -- brain.json --stages=2,3,4` tunes the four numbers for a given driver by coordinate search on the same trials for every candidate and then checks the result on trials the search did not see, keeping it only if it is not worse there (`captain-tune.ts`).

**Driver school.** A driver that is to follow a captain needs to be good at following a bearing round obstacles, and the task gives it that only when a flag happens to be in view. So a share of the current stage's training trials (`guidedShare`, 25 %; `--guided-share`) is run as driver school: the flag's true direction is handed over as a captain would, about 4 degrees off, with a size that grows as the flag nears, whatever the camera shows. The signal is dense (a target on every tick). Exams are never guided, so what is reported is what the driver does with the camera and the captain. **This is built and its mechanics are tested, but no run has measured whether it helps.** A fair test is two equal runs, with and without, on several seeds; one run per arm on this laptop is within the noise of a stage's exam.

**Bigger exams.** The default exams were too small for the decisions made on them: with half the trials succeeding, an exam of 12 has a standard error of 14 points, 16 of 12 points, 24 of 10, 32 of 9, 48 of 7. The profiles now use exams of 24 (sparse), 32 (standard) and 48 (thorough), and tournaments of 40, 60 and 80 trials (they were 12/16/24 and 24/36/48). Every exam costs about twice what it did. Whether that changes where a run ends up has not been measured; it removes the kind of false stop seen in the second run, where one exam read the retention of stage 1 as 63 % against 64 %.

**A yardstick in the log.** `public/evolve-baselines.json` (`npm run evolve:baselines`) is now measured behind the same front end, and also holds the repository's visual brain alone and with the captain. The Evolve log appends "scripted explorer N% (+x)" to every local maximum and tournament, and the page shows the same beside each stage. It is a yardstick only: it does not gate anything, and the stage goals are unchanged.

| Share of flags, 24 fresh trials (seeds 9100+), all behind the front end | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| Turn-and-go | 83 | 67 | 31 | 44 | 33 | 14 |
| Hand-written expert | 67 | 60 | 35 | 54 | 38 | 19 |
| Scripted explorer | **96** | **79** | **46** | **65** | 37 | 20 |
| Repository visual brain | 54 | 54 | 33 | 44 | 26 | 19 |
| ... with the captain | 42 | 50 | **46** | 63 | 33 | 11 |
| Goal to move on | 95 | 85 | 75 | 70 | 65 | 55 |

One stage-sized row is within about 10 points of luck, so only the large differences mean anything: the scripted explorer finds 96 and 79 % on stages 1 and 2 and the goals ask for 95 and 85, but on stages 3, 5 and 6 the goals (75, 65, 55 %) are far above what the scripted explorer finds (46, 37, 20 %). Nothing here changes the goals; it means a brain that does as well as the scripted explorer will still stall on those three stages, and that the goals were set from what seemed reasonable, not from what any driver has reached.

### Where the flags are lost, and what would change it (the problem, measured)

Evolving the brain harder had stopped paying, so the task itself was taken apart. **The problem:** a robot with a 104-degree, 48 x 24 camera (nine clearance estimates out to 2.4 m, the flag's bearing and size when it is in view and not hidden), a sonar and its own pedal commands must reach two or three flags in a 7 m habitat within 48 to 100 s, with no map, no position and no compass. Reaching a flag needs three things in a row: **detecting** it, **getting to it** round whatever is in the way, and **not getting stuck** on the way. The stuck part was fixed above. The other two were measured with an *oracle ladder*: drivers that each remove one difficulty with knowledge the robot does not have (`npm run evolve:oracle`, `npm run evolve:guided`; stages 2-6, 16 trials a stage, the same trials for every row).

| Driver | Mean share of flags, stages 2-6 | Flags never seen / seen but not reached (of about 200) |
|---|---|---|
| Knows the floor and every flag, plans a shortest path | **92 %** (100 / 97 / 91 / 94 / 79) | 12 / 5 |
| Knows the floor and its pose, not the flags: covers ground the camera has not seen, then plans to a flag it sees | 53 % | 83 / 10 |
| ... the same with a 3.3 times sharper flag detector | **76 %** | 34 / 11 |
| Handed the true bearing of the nearest flag every tick, no planning (driver school) | visual brain 70 %, bundled 66 %, run-1 winner 54 %, scripted explorer 55 %, turn-and-go 52 % | |
| Scripted explorer, own senses | 55 % | 73 / 20 |
| Evolved brains, own senses (with or without the captain) | 36-47 % | 72-87 / 28-56 |

What it says:

1. **The stages are solvable.** With the flags known, 92 % are reached in time, with this drivetrain and its flaws. Time limits and motors are not the problem.
2. **Seeing is the first ceiling.** Even with a perfect map and pose, covering the habitat with this camera never sees 40 % of the flags. Search theory says why: the chance of finding a target by search is about 1 - exp(-W L / A) (Koopman), where W is the width the sensor sweeps, L the path driven and A the area. W grows with how far away the flag is detectable (about 1.3 m), so detection range is the master lever. A detector 3.3 times sharper (a pink-blob detector on the ESP32-CAM's 160 x 120 frame, where the clearance network keeps its 48 x 24) lifts the covering oracle from 53 to 76 %. A taller pole makes things worse (the low, down-pitched camera loses it) and seeing through clutter helps less than range does. The earlier conclusion that resolution "changed nothing" was wrong in its reading: the drivers then saw twice as many flags but did not reach them (never seen 73 -> 40, seen but not reached 20 -> 54 for the scripted explorer), because of the second ceiling.
3. **Getting there is the second ceiling.** Handed the exact bearing every tick, reactive drivers reach only 52-70 %, against 92 % for a driver that plans: a bearing that points into a sofa leads into the sofa. This is the classic local-minimum problem of reactive navigation, and no reflex fixes it; it needs a map and a plan. The evolved brains also take 10-12 s from first sight to arrival against 4-6 s for the scripted drivers.
4. **The robot does not know where it is.** Dead reckoning from the robot's own commands is off by 24 degrees and 1.2 m after 30 s on stage 2, and by 67 degrees and 3.3 m on stage 5 (median of 12 trials). Any memory of places (covered ground, where the flag was) is worthless after 10 to 20 s, which is why the covered-ground map made brains worse.
5. **Learning more cannot fix 2 or 3.** They are limits of what the robot senses and remembers, not of what the brain has learned. That is why every improvement to the breeding gave little.

**A first test of the remedy** (the prototype of what is now `src/evolve/map-captain.ts`): a captain that builds an occupancy map from the robot's own clearance estimates, keeps a map of ground already searched, and plans a shortest path to the flag it knows about, or else to the nearest ground not yet searched, handing the driver the bearing of a point 40 px along the path, so the driver only steers toward something directly reachable. The driver is the repository's visual brain, unchanged (stages 2-6, 16 trials a stage):

| | 48 x 24 flag detector | 3.3 x detector |
|---|---|---|
| Visual brain, no map captain | 40 % | 45 % |
| + map captain, true pose | 46 % | 53 % |
| + map captain, gyro heading (about 3 degrees a minute of drift) and the speed input | 50 % | **57 %** (59 % without the stall cutoff) |
| + map captain, today's dead reckoning | 42 % | 51 % |
| Scripted explorer, no map captain | 50 % | 50 % |

So the far detector and the map captain together take the brain from 40 to 57 %, past the scripted explorer for the first time. A prototype, not a finished part: many of its trials still end on the stall rule or the time limit, it is 20 points below the covering oracle (76 %), and how much the gyro matters is not settled (true pose did no better than the gyro, within the noise of 80 trials).

**Things that were tried and did not help:** a Bug-style detour in the heuristic captain (go round on the more open side until the way clears): no change. Teaching the brain to imitate the scripted explorer by DAgger with an evolved imitation loss (the explorer labels every tick the brain drives; 48 trials, 80,000 ticks): the loss fell, the driving got worse (44 -> 45 -> 32 -> 30 -> 33 %). This brain cannot be bent into the teacher by mutation.

**What the published work says, and the plan it suggests.**

* *Modular beats end-to-end for real robots.* Gervet et al. (2023, "Navigating to objects in the real world") compared classical, modular and end-to-end object-goal navigation in six real homes: the modular system (a map, a frontier-based search, a planner, learned perception) reached 90 %; end-to-end policies dropped from 77 % in simulation to 23 % on the robot. The same split fits here: the captain maps and plans, the evolved brain drives.
* *Exploration by frontiers.* Yamauchi (1997) sends the robot to the nearest boundary between known-free and unknown space; the map captain does the same with "not yet searched by the flag detector" in place of "unknown".
* *Insects navigate with a compass and an odometer.* The central-complex model of Stone et al. (2017) integrates a polarised-light compass heading with optic-flow speed; desert ants run their systematic search loops centred on where their path integrator says the nest is (Wehner and Srinivasan, 1981). The robot's equivalent of the sky compass is a gyro (it gives turn rate, not north); a few-euro MEMS gyro would make the remembered flag and the map hold for minutes rather than seconds.
* *If the driver is to be learned better, use gradients.* Spiking networks with adaptive thresholds have working memory and can be trained with backpropagation through time (Bellec et al. 2018, LSNN); population-coded spiking actors trained with deep RL match ordinary networks on continuous control (PopSAN, Tang et al. 2020). A privileged teacher distilled into a sensor-only student (Learning by Cheating, Chen et al. 2019) is the standard way to make a dense learning signal, but only when the teacher acts on what the student can know.
* *Evolution needs more trials per decision, not more ideas.* Evolution strategies scale by running many noisy evaluations in parallel with common random numbers and mirrored sampling (Salimans et al. 2017); this laptop runs one worker.

The plan that follows: (1) put the far flag detector in every stage (`flagDetectScale`, a firmware change on the robot); (2) turn the map captain into a part of Evolve with tests and the page switch, and let it be the captain; (3) breed the brain as the driver of short waypoints (driver school), which is the part a reactive brain can be good at; (4) add a gyro to the robot and to the reality model; (5) only then decide whether the driver needs gradient training.

### Living in one place: the robot that may take its time (towards 90 %)

**How Evolve trains today.** Every training trial is a freshly generated habitat (a new seed for the layout and the flags), and a "life" is one visit of 48 to 100 s to a place the robot has never seen. Only the exams reuse a fixed set of places, and nothing is carried from one trial to the next. That is the hardest version of the task: a first visit, against the clock.

**The other version.** A robot that lives in one place (a flat, a garden), starts every trial from its dock as a forager starts from its nest, may keep what it learned, and is not in a hurry. The question becomes: given enough time, does it always find the flag, and does it get faster?

**The mathematics.** Treat the flag's position as a probability map b(c) over the floor cells c. A look from pose x that does not show the flag lowers every cell it covered by the detection probability: b(c) <- b(c) (1 - p(x, c)) / (1 - sum p b), and raises everything else (negative information, the method that found the wreck of Air France 447 in a week after two years of searching; Stone et al. 2014). Three conditions make the search *complete*, meaning the chance of finding the flag tends to 1 as time grows: (1) every cell where a flag can stand can be seen from somewhere the robot can reach; (2) the robot never stops for good (stuck, pinned, wedged); (3) its belief about where it is stays consistent with where it is. With those, the chance of not having found the flag after a search of length L falls roughly as exp(-W L / A) (Koopman), and because detection is imperfect, ground already searched keeps a little probability and must be searched again rather than written off. Where to look next: the place with the most probability seen per second of travel. For a static target and no travel between looks, the classical optimal rule is to look next where p q / t is highest (prior times detection chance over the time a look costs; Blackwell); with travel it becomes a ratio heuristic. Learning in one place enters the same equations: places where flags were found before raise the prior b(c) ("sugar"), places where the robot got hurt raise the cost of crossing them ("pain"), and familiarity is a map that makes (3) hold.

**Measured** (`npm run evolve:lifelong`; 9 habitats of stages 3-5, the same dock, one flag per trial at one of three favourite spots of that habitat, 5 minutes per trial, the 3.3x flag detector; 27-54 trials per cell, so about +-9 points):

| Within 5 minutes | Brain + map captain | Brain alone | Scripted explorer |
|---|---|---|---|
| As it is | 63-70 % | 61-70 % | 80-81 % |
| + an escape turn when backing out fails | 74 % | 67 % | 59 % |
| + a ground optical-flow sensor (true speed) | 78 % | 70 % | 81 % |
| + both | 78 % | **78 %** | 70 % |
| Covering oracle (perfect map and pose), 2-3 flags, 5 minutes | | | 82 % (its misses: mostly pinned or in a pond, only one ran out of time) |

Keeping the map between trials ("familiarity") and checking the places where flags were found before ("sugar") made no difference here: 63-67 % against 70 %, though sugar found more flags in the first 30 s (24 % against 17 %). The reason showed in the traces: with a long clock the trials were not lost to search but to the robot *stopping* (7 of 27 trials of the brain with the map captain): wedged in a tight spot with the flag behind it (the brain steers but gives no throttle, and a kart cannot turn on the spot), or sitting still in open ground while its speed input, which only echoes the command, says it is doing 30 px/s, which also sends the dead reckoning and the map off into nowhere. An escape (a multi-point turn after a failed back-out; `escape` in the sense memory, off by default) and a sensor for real motion fix most of that. Re-searching ground once everything has been looked at is in the map captain (one look is not proof).

**Reaching 90 % in one place.** The steps after that, each measured on the same 12 habitats of stages 3-5 (3 trials each, one flag at one of three spots, 5 minutes a trial, the 3.3x flag detector; 36 trials a row, so about +-6 points):

| Brain behind the map captain, within 5 minutes | Found | How the misses ended |
|---|---|---|
| Optical-flow speed + escape turn (previous step, 9 of these habitats, 27 trials) | 78 % | 4 timeouts, 2 pinned |
| + water reflex (back out when the camera's surface estimate says water) | 83 % | 4 timeouts, 2 pinned |
| + Bayesian search (a probability map lowered by every look that shows nothing; next goal = most probability seen per pixel of travel) | 86 % | 3 idle, 2 timeouts |
| Same, a scripted explorer as the driver | 72 % | 7 into a pond |
| Same, the five-line turn-and-go driver | 81 % | 6 into a pond |
| Same, **the brain after driver school** (`brains/driver-school-1.json`) | **92 %** | 3 timeouts, nothing stopped or crashed |
| Confirmation on 12 habitats nothing was tuned on: driver-school brain | **100 %** (36 of 36, median 37-57 s) | |
| ... the brain it came from | 86 % (31 of 36) | 3 timeouts, 2 pinned |

The remaining loss was the *driver*. On waypoint courses (a planned path through clutter cut into waypoints 48 px apart, the next waypoint handed over every tick as the captain does) the repository's visual brain scored 0.46, the turn-and-go driver 0.77 and the scripted explorer 0.87. **Driver school** (`npm run evolve:driver-school`) breeds the brain on exactly those courses, a dense signal (every waypoint counts, and the time), with an OpenAI-style evolution strategy: mirrored pairs of weight perturbations drive the same courses, fitnesses are ranked, and the weights move along the rank-weighted average of all perturbations, so the noise of a few trials averages out instead of being selected for. Keeping the best of ten mutants each generation, the older way, wandered (0.46 -> 0.46 -> 0.42 -> 0.48 over 75 generations). The strategy did not climb steadily either (0.54 at generation 10, 0.45-0.53 afterwards), and the brain kept is the best of eight checkpoints on 24 held-out courses, so its course score is optimistic. Its real test is the table above, in habitats it never saw: it is the one driver that neither stopped nor drove into water. On the ordinary first-visit stages without a captain it does as before (40 % against 38 %).

Notes, so the number is not read for more than it is:
* None of the 92 % and 100 % runs kept anything between trials: a fresh map every trial. Learning the place (keeping the map, checking the sugar spots) made the first minute faster but did not raise the 5-minute total with three trials per place.
* The optical-flow sensor is simulated as the true speed, the gyro as 3 degrees a minute of drift, the flag detector at 3.3 times the resolution. A real PMW3901 is noisier; none of the three exists on the robot yet.
* These runs used prototypes in `scripts/`; the parts are now in Evolve (next section), and the numbers were checked again on them.
* The water reflex is now on by default in the front end (neutral on the training stages: 38.3 % against 38.5 %). The escape turn stays off by default: it costs 7 points on the short training stages, where each 4-second turn is time the trial does not have. Reporting a waypoint behind the robot at the edge of the camera's view (`EDGE=1`; the brain has never seen a flag further round than +-52 degrees and freezes) cured most freezes but slowed the turning, a wash (83 % against 86 %).

**The road beyond, in order** (written before the steps above; 1 and 3 are now done in the prototype):
1. **Never stop for good.** Pinned, wedged, idle and ponds are now the main losses with time to spare, for every driver, the oracle included. A ground optical-flow sensor (a PMW3901-type mouse sensor, some 10-20 euros, as drones use; the bee's odometer is optic flow too) gives true speed, so the robot knows when it is not moving; a bumper switch tells it when it has touched something; the escape turn gets it out.
2. **Know where you are.** A gyro for heading plus optical flow for distance is real odometry (insect path integration: a compass and optic-flow speed, Stone et al. 2017). Starting every trial from the dock resets it, the way an ant's path integrator resets at the nest. With a familiar map, Monte Carlo localization (a particle filter matching the nine clearance readings and the sonar to the map; Dellaert et al. 1999) keeps the pose on the map for minutes; this is the condition (3) above.
3. **Search as Bayesian search.** Replace "nearest ground not yet searched" by the probability map above, with negative information and the p q / t rule, and with re-search built in instead of bolted on.
4. **Learn the place.** Familiarization before the first flag (the learning walks of ants and bees, Zeil; "first return, then explore", Go-Explore, Ecoffet et al. 2021: keep an archive of places reached, return to the most promising, explore from there). Sugar as the prior of the probability map, pain as the cost of crossing a cell (a Beta-Bernoulli estimate per cell of how often crossing it ended in a collision or a pin). These are the right places for sugar and pain: they are slow, place-bound facts that a map stores well and a reactive brain cannot.
5. **Let the brain learn while it lives, and breed the learning.** For the driver, a three-factor rule on the spiking network's readout: a synapse that was active just before an action keeps a decaying eligibility trace, and a dopamine-like signal (+ for sugar: a flag reached, the distance to the waypoint falling; - for pain: a collision, a pin) turns the traces into weight changes. Eligibility traces are how a reward that comes seconds after the action still reaches the synapses that caused it (Izhikevich 2007, the distal-reward problem). Evolution then breeds the learning rule (rates, trace lengths, how much pain counts) rather than only the weights, as Najarro and Risi (2020) did with evolved Hebbian rules: a brain that is born good at learning is bred, not one born knowing a single place (the Baldwin effect). In the fly, this is the mushroom body: Kenyon cells as a sparse code of the current view and place, dopamine neurons for reward and punishment, and output neurons whose synapses learn approach or avoid; the same circuit has been shown to learn visual routes (Ardin et al. 2016).

Of these, 1 and 3 are built (next section); 2 in part (a gyro on the upgraded robot; no localization against a familiar map yet); 4 and 5 are not.

### The captain, the upgraded robot, driver school and lives are now parts of Evolve

What the experiments above found is now built into Evolve itself, so a run breeds against it.

| Part | Where | What it is |
|---|---|---|
| Map captain | `src/evolve/map-captain.ts`, page **Captain** setting, `--captain=map` | Occupancy map from the clearance estimates, Bayesian search (or `frontier`), shortest paths, a waypoint 40 px along the path handed to the driver through the flag inputs; optional `keepMap` and `sugar` for a robot that lives in one place. It sits in the sense memory, like the heuristic captain, and takes over from it. |
| Upgraded robot | `RobotKit` in `src/evolve/reality.ts`, page **Robot** setting, `--kit=upgraded` | The 160 x 120 flag detector (3.3 times the range), a gyro (the sense memory takes its heading from it) and an optical-flow sensor (true speed, 6 % noise). The robot as built is the default. Parts list and things to check before buying: `docs/robot-upgrades.md`. |
| Pixel flag detector | `src/evolve/flag-detector.ts` (tested), C version in `docs/robot-upgrades.md` | The pink-blob detector the upgraded robot would run on its 160 x 120 frame, reporting bearing and size on the brain's 48 x 24 scale. The simulation models it geometrically; this is the reference for the firmware (the C is not compiled or tested on the ESP32). |
| **Stage 7 · Driver school** | `kind: "school"` in `STAGES`, `src/evolve/courses.ts` | Waypoint courses with the next waypoint's bearing handed over every tick. Success is the share of waypoints reached within 3 s each. Goal 60 %: on fresh courses the scripted explorer reaches 88 %, the turn-and-go driver 66 %, the hand-written expert 55 %, the driver-school brain 48 %, the visual brain 43 %. |
| **Stage 8 · Living in one place** | `kind: "life"` in `STAGES`, `src/evolve/life.ts` | A trial of this stage is a life: three trials from the same dock, one flag each (at one of three favourite spots), five minutes each, with the upgraded robot (or the run's own robot when the run chooses lean or upgraded), the map captain keeping its map, and the escape turn when the robot measures its speed. Success is the share of flags found. Goal 90 %. |

The two new stages come after the six search stages, so a run saved before keeps its stage numbers, and an older run resumed today carries on into them. Every stage still has to be mastered before the next, and earlier stages are still rehearsed. The engine ran both new stages end to end (climbs, exams, tournaments, through to the end of the run) with tiny settings; a full run on them has not been made. A life costs up to fifteen minutes of simulated driving, so stage 8 is slow: expect an exam on it to take minutes. The baselines (`npm run evolve:baselines`) now cover stage 7 and skip lives unless asked (`-- 24 --life`). They now run through the same case runner as the brains, which draws each trial's robot flaws differently from before, so the scripted explorer's row moved within the noise of 24 trials (now 92 / 67 / 38 / 63 / 53 / 19 % on stages 1-6, 88 % on stage 7).

The scripts use the same parts now: `npm run evolve:lifelong` (living in one place; `KIT=base` for the robot as built, `SEARCH=frontier`, `ESCAPE=0`, `EDGE=1`, `SEEDBASE=`, `STAGES=`, `SCHOOLED=`), `npm run evolve:first-visit` (a first visit with a long clock), `npm run evolve:driver-school` (the evolution-strategy driver school on the same courses as stage 7; `--kit=upgraded`). Ported to the real modules, the confirmation run reproduces: on the 12 confirmation habitats the driver-school brain behind the map captain found 92 % of the flags within 5 minutes (the prototype 100 %; the flow sensor now has its 6 % noise and the flags are drawn differently), the visual brain behind it 83 %, the visual brain alone 75 %.

**First visits with time** (`npm run evolve:first-visit -- 12 5`; stages 2-6, two or three flags, a place never seen before, 5 minutes, 12 trials a stage):

| | Stage 2 | 3 | 4 | 5 | 6 | Mean |
|---|---|---|---|---|---|---|
| Visual brain, robot as built, no captain | 73 % | 63 % | 75 % | 61 % | 39 % | 62 % |
| Visual brain + map captain, upgraded robot | 92 % | 83 % | 83 % | 79 % | 49 % | 77 % |
| **Driver-school brain + map captain, upgraded robot** | 88 % | 96 % | 96 % | 75 % | 51 % | **81 %** |
| Scripted explorer, upgraded robot | 83 % | 71 % | 96 % | 82 % | 61 % | 79 % |

So with time, the full setup finds about four flags in five on a first visit, and nearly all on the middle stages; stage 6 (a bad day: flat battery, low light, crowded rooms, three flags) stays at about half, and there the trials mostly run out of time (13 of the 60 schooled trials). That is the next thing to look at.

### The lean robot, and the brains in the 3D habitat

**The lean robot** (`LEAN_KIT`; Evolve's **Robot · Lean ESP32-CAM**, `--kit=lean`; the 3D habitat's **Set up lean robot**) is everything above for a robot that adds nothing: the ESP32-CAM's camera at QQVGA (160 x 120 RGB565, one step above the OV2640's smallest frame; the pink-blob detector reads it, the clearance network reads a 48 x 24 copy), and the HC-SR04. **No gyro, no optical-flow sensor and no collision sensor**: its speed and position come from its motor commands, and the sonar is all it has for what is close. The map captain uses 16 px cells so its maps fit in the ESP32's own RAM. Pinout, the camera's field of view, the memory and time budget (about 220 KB and a few milliseconds a frame, counted from the code) and the escape state machine's diagram are in `docs/robot-upgrades.md`.

Measured on FlyKart Evolve's trials (first visits to stages 2-6 with five minutes, 12 trials a stage; living in one place as above, 36 trials; the driver-school brain behind the map captain). The lean robot started with a bumper switch; the table shows how that went and what replaced it:

| Lean robot | First visits, stages 2 / 3 / 4 / 5 / 6 | Mean | Living in one place |
|---|---|---|---|
| Collision sensor as a back-out at every bump, with the escape turn | 88 / 69 / 92 / 18 / 8 % | 55 % | 61 % |
| Collision sensor as "the robot is not moving" for a tick, no escape turn | 92 / 79 / 96 / 63 / 28 % | 71 % | 69 % |
| Bumper switch read as "touching anything", back out after half a second | 79 / 46 / 75 / 63 / 10 % | 54 % | 39 % |
| No collision sensor at all | 79 / 88 / 96 / 72 / 40 % | 75 % | |
| Front bumper switch: pressed at the nose for half a second while driving, back out | 79 / 88 / 96 / 81 / 40 % | 77 % | 75 % |
| **Camera and sonar only, the plain back-out (the lean robot now)** | 79 / 88 / 96 / 72 / 40 % | **75 %** | **75 %** |
| Upgraded robot (+ gyro + optical flow), for comparison | 88 / 96 / 96 / 75 / 51 % | 81 % | 92 % |

**The sonar as the bumper, and a state machine that remembers the last turn.** The next idea was to take the bumper out and let the sonar do its job (the HC-SR04 cannot hear closer than 2 cm, so pushing against a wall sounds like a close echo and then silence), and to back out by an escape state machine that tracks which way the robot was turning: DRIVE, BACK with the nose swinging away from the side it was turning toward (or toward the open side when something is in front), then a VEER (the mission input nudged to that side for a second, so the brain steers out itself); the sonar press, the camera's blocked front and water ahead trigger it (`src/evolve/escape.ts`, tested; Evolve's checkbox, `--smart-escape`, the 3D panel's **Escape** with a live state diagram). Measured on stages 5 and 6, where the lean robot gets stuck (24 trials per stage, except the second row, 12):

| Lean robot, camera and sonar | Stage 5 / 6 | Mean | Ended pinned |
|---|---|---|---|
| Plain back-out (default) | 74 / 37 % | **55 %** | 9 |
| State machine, first version (a forward arc of its own after backing, escalating on repeats) | 29 / 15 % (12 trials) | 22 % | 16 of 24 |
| State machine with the veer and the escalation | 61 / 19 % | 40 % | 22 |
| ... without the veer | 74 / 23 % | 49 % | 18 |
| ... escalation removed, no veer | 69 / 30 % | 49 % | 11 |
| ... escalation removed, with the veer | 69 / 24 % | 47 % | 10 |
| Living in one place (36 trials) | plain 75 % | state machine 64 % | |

The state machine does not help: it is level with the plain back-out at best and worse in most variants, so it is off by default. What the runs showed: (1) the arc of its own that the first version drove after backing out went straight back into the obstacle (it took the wheel from the brain and the captain), so the machine now only nudges the mission input; (2) "try the other side on a repeat" sent the robot toward the obstacle when something was in front, and was removed; (3) nearly every trigger was the camera's blocked front, where the side is the open-heading hint, so the memory of the last turn almost never decided anything; (4) a robot caught by its flank, after a turn, with nothing in front, shows nothing to the camera or the sonar (which look ahead), and a robot without a speed measurement cannot tell that it is not moving, so no trigger fires for the very case the memory was made for. For that case the robot needs to sense its own motion (the optical-flow sensor is what fixes it: 63-70 % to 78-86 % in the earlier runs), not a smarter reflex.

Without a speed measurement, every reflex that backs out on a contact is a risk: a graze sends the robot back into the next thing, and on stages 5-6 most of those trials ended pinned. The escape turn is therefore only used on a robot that measures its speed, and the bumper reacts only to a lasting press at the nose. The lean robot ends up four points below the upgraded one on first visits and seventeen below it when living in one place, where its command odometry is what loses (the map and the remembered flag drift). With 8 px map cells instead of 16 it did between 1 point worse and 5 points better (within the noise), so the smaller map costs little.

**The brains in the 3D habitat.** The robot habitat (`robot.html`) has a new motor source, **Evolve brain · Evolve front end + captain**, and an **Evolve brain test** panel: the robot (as built, lean, upgraded), the captain (map, heuristic, none), the perception (below), the repository's Evolve brains (`public/evolve-brains/`), **Build Evolve habitat + flags** (any habitat, seed, clutter and number of flags, built exactly as Evolve's trials build it), **Set up lean robot**, a status line, and a cyan ball and ring for the captain's next waypoint and goal. Evolve's **Watch** panel has **Open in 3D robot habitat**: the watched trial (brain, habitat, start, flags, robot, captain) is handed over and rebuilt there. The pilot (`src/robot/evolve-pilot.ts`) is Evolve's own front end and flag detector on the 3D camera, so a brain drives there as it was bred.

Things that did not match between Evolve and the 3D habitat, found by driving brains there, and what was done:

| Mismatch | Fixed |
|---|---|
| The 3D flag cue had another scale (bearing = pixel centroid x 0.18, strength = pixel share x 12) | Evolve's pink-blob detector on the 3D camera's 160 x 120 frame, Evolve's bearing and size |
| The 3D camera was 66 degrees wide; Evolve, and the 3D habitat's own clearance network, are 104 | The lean preset sets 104; the docs say the real robot needs a wide-angle module |
| The 3D target was an 8 cm pink cube on the floor; Evolve's flag is a #ff3399 pennant 31-51 cm up a pole | Evolve flags are drawn as a pink sleeve on a pole (a flat pennant vanished edge-on: 0 pixels from the side) |
| The 3D page always built Evolve habitats at clutter 0.55 | The builder takes the trial's clutter, seed, start and flags |
| Evolve's kart is a 9 cm disc, the 3D robot 26 x 17 cm: a start clear for the kart can overlap a shelf | The nearest clear pose within 60 cm |
| The default program was the drive check, which ignores the brain | The Evolve source runs the "04 · Fly brain" sketch |
| The 3D page folds the sonar into the front clearance sector and blends its own visual memory in | Not for Evolve brains: they get the inputs they were bred on |
| Evolve's kart turns the other way round when it reverses, the 3D robot (skid steer: yaw is the wheel-speed difference) does not: the same reverse-and-steer command turns the kart by -0.48 rad and the robot by +0.88 rad | The pilot flips the steering while reversing (`kartToSkidSteer`), so a brain's own reverse and the reflex swing the way they were bred to |
| The map captain could mark an obstacle in the robot's own cell and seal itself in | No obstacle within 16 px of the robot, and the cells round it are cleared if it ever has nowhere to go |

**Not fixed: the clearance network.** The 3D habitat's clearance network was trained on 36,000 frames of the Vision lab's own software camera and worlds; on the 3D renders of Evolve's flats it reads parquet and walls as obstacles all round (0.8-1.1 in every sector with the sonar reading 91 cm clear). Evolve never used it (it models the estimates as the true geometry plus noise). So the test panel's **Perception** defaults to **simulated estimates, as Evolve** (the habitat's true clearance plus noise); **camera network** shows the gap. Retraining the network on 3D renders is the next step for the 3D habitat, and on a real robot the same question applies to real camera images.

In the 3D flat (stage-4 trial, seed 5, lean robot, map captain, simulated perception) the brain handed over from Evolve found both flags in 175 s without touching anything; in another flat (seed 3), where the robot first got stuck against a low shelf, the bumper switch got it out and it found one of the two flags in 320 s.

### What the controller senses in Evolve (and what it does not)

The 19 inputs of the brain are: the pink flag's bearing and apparent size, **only when the 48 x 24 camera picture shows it** (0 and 0 otherwise); nine camera-estimated clearance sectors and the surface ahead; its own commanded speed and last two pedals (no encoders); two derived hints (the most open heading, a suggested speed); and the HC-SR04 echo's closeness and strength, which is silent on a bad day. There is **no compass, no flag position or distance, no pose, and no collision or vibration input**: bumping and getting stuck only cost points afterwards (impact pain, the overseer, delayed pain), they are not something the brain feels. So the robot searches by what it sees and hears and steers to the flag once it sees it; a short-term memory in front of the brain (next section) keeps the flag in view for two seconds after it leaves the picture, which it does inside about 65 px for a 50 cm flag. Adding a collision input, or a memory of the last bearing, would change the 19-input contract that every brain file and page shares; it is deliberately not done yet.

### Not forgetting: rehearsal, retention and sparse new layers

Your first run lost most of what it learned: the tournaments reported 25-33 % retention of earlier stages at stages 4 and 5. Three things now work against that, each taken from how animals keep skills:

| Idea from biology | What it is here |
|---|---|
| **Rehearsal, as in sleep replay** | Each exam also tries the leader on 3 fresh trials of every earlier stage. A stage whose result has fallen below what it must keep gets most of the rehearsal: the share of training trials drawn from earlier stages rises from 30 % towards 70 %, and the most-forgotten stage is picked about sixteen times as often as one that is fine. |
| **Consolidation as a condition** | A stage counts as mastered only if its winner finds at least `--retain` (default 80 %) of what each earlier stage's winner found (measured against the goal or the result it left with, whichever is lower) on 8 fresh trials per earlier stage. A brain that reaches the new goal but has forgotten an old stage does not move on: the log says which stage it forgot and by how much, and the run keeps climbing with that stage rehearsed. If it cannot do both, the run stops and says so. |
| **Sparse coding, as in the mushroom body** | Half of every new layer's neurons (`--kenyon`, default 0.5) are Kenyon-style: each listens to 4 inputs with a mix of signs, hears nothing from the older neurons, and sits below threshold unless its pattern is present, so it fires on about 2 % of ticks. Dense new neurons, which every layer used to be made of, fire on 6-8 %. |

The Kenyon-style claim was measured, not assumed (`retention.test.ts`, on recorded stage-1 trial inputs, with random output weights standing in for "the new layer has learned something"): old-stage actions moved by 0.056 on average with dense new neurons, 0.032 with half Kenyon-style, 0.018 with all Kenyon-style (and about 0.001 at a firing rate so low the neurons would never be used). Whether that turns into better *retention in a real run* is something a night will have to show; it is the reason for the default of one half, which keeps some dense capacity to learn with.

What this is **not**: the brain has no fast within-trial memory (a Kenyon-cell memory that learns during a trial, as in the Vision lab's room memory, would need new inputs or a learning rule inside the controller; see the note on inputs above). The Kenyon-style neurons are structure, not learning.

### Breeding like a stock breeder

| Practice | In the engine |
|---|---|
| **Estimated breeding value** | Parents are ranked by a value that combines the brain's own score, its parents' values (the pedigree, half weight) and how the offspring it has already sired scored against their generation (up to twice that weight), instead of by one noisy score. A parent that scores well by luck, whose children do not, is demoted; an average one that keeps siring good children is promoted. This is a simple index, not a full BLUP: the weights are choices. |
| **Culling** | Unchanged: screened-out and defective candidates, lines that mostly reverse, hug walls or sit stuck (the tidy trait) and lines that crash do not breed while better parents exist. |
| **Outcrossing and line breeding** | Unchanged: relatedness is tracked so close relatives are not mated while others exist, and gene flow brings in brains from other local maxima and behaviour cells. |
| **Lifetime learning handed on** | Unchanged: at the end of each climb the best brain is polished on its own successful trials and takes part in the confirmation round, and it is adopted only if it wins there. Handing learned changes on to children (Lamarckian inheritance) is not what happens in nature; here it is allowed only when it measurably helps. |

### More neurons: when, and how

New capacity comes in two ways, both function-preserving (the new neurons start with no influence): a layer of 8 at the start of each stage from stage 3, with the older layers made less plastic, and a "grow" climb in the rotation. New: when a stage has stopped improving, the run tries one growth climb before it gives up, with a fresh window of patience, since adding capacity is the one thing that cannot have been tried yet. The cap is now 128 neurons (160 for the thorough profile): your first run hit 80 and could not grow at stage 6. The cost is small (a 128-neuron brain is about 19,000 multiply-adds per 33 ms tick and 76 KB of weights). In that first run growth did not help (the grown brains averaged 20 points against 25 for the same climbs at the old size), which is why it is not done at every plateau: size is rarely the bottleneck; the search and the curriculum are.

### Mastering each stage before the next, and keeping only the best maxima

A one-hour-forty run of the earlier engine (1,080 generations) showed the problem plainly: stage 2 was still climbing (21 % of flags found on early exams, 40 % on late ones, best 50 %) when the engine moved on after five climbs, and every later stage inherited a brain that had not learned the one before. Now:

| What | How it works |
|---|---|
| Mastery gate | A stage ends only when its winner finds the stage's goal share of flags on fresh trials. Until then the climbs go on, each from a different direction (kick, crossbreed, ancestor, grow). |
| Stopping instead of drifting on | After 40 climbs, or 8 in a row without a better tournament result (by more than 2 points), the run stops and says so on the page and in the log. Nothing is carried to the next stage. |
| What you can then do | **Carry on** with 6 more climbs; **lower the goal** in the curriculum list and carry on (a goal lowered to what was already reached moves on at once); **move on anyway** with the stage's best brain; or **rerun** the stage. |
| Rerun with a higher goal | Each stage has a goal box and a "Rerun this stage" button (and the selected maximum has "Rerun stage N from this brain"). The stage is climbed again from its best brain, or from the chosen one, with the goal shown. The results of that stage and of later ones are dropped and rebuilt from the new winner. |
| Top maxima only | Only the best `--keep-per-stage` (default 3, at most 5) local maxima of each stage are kept, ranked by tournament score, else exam score; weaker ones are retired as new ones are found, so the table, the map and the breeding pool stay small. The stage winner is never retired. |
| Sorting and filtering | The archive table sorts by any column; a stage filter on the table and on the 3D map shows one stage at a time (the map's axes stay fitted to the whole run, so it does not jump). |

The older rule (a couple more climbs, then on regardless) is still there as "Move on even when a stage's goal is not reached" on the page and `--advance-anyway` in the runner. The runner's new switches: `--keep-per-stage`, `--max-climbs`, `--stage-stall`, and, to answer a stop by running the same command again, `--more-climbs=6`, `--goals=2:60,3:50`, `--move-on`, `--rerun-stage=2 [--rerun-from=L7]`. A stage stopping is a result in itself: it means the goal, the curriculum step or the search needs a look, not more of the same night.

### Starting from several brains

The page and the runner both take any number of founders, not one. Every founder is scored as it is in the first
generation; the best leads, the others stay in the breeding pool as mates and as gene donors, so everything trained so
far can be combined instead of choosing one.

| Where | How |
|---|---|
| Page | Tick the bundled brain and/or the repository's Visual explorer brain, and add any number of files from the computer (several at once, or more later; each can be removed). A file that is not a usable brain is listed with the reason. |
| Runner | `--from=bundled,visual,my-brains/,other.json`: files, folders of `.json` files, and the words `bundled` and `visual`. One path behaves as before. |

Brains can also come from GitHub, without downloading anything first: paste a link to one file (a github.com "blob" link, a raw link, or the short form `owner/repo/path/brain.json`) or to a folder of them (the `.json` files in it are listed, each with an Add button), or press "Browse this repository's brains" to look through the `assets/`, `public/vision/robot/` and `brains/` folders of the repository the page was served from. Only public repositories are read, with plain requests to `raw.githubusercontent.com` and `api.github.com`; the anonymous API allows about 60 listings an hour, and a link straight to a file does not use it. The runner takes the same links in `--from` (`--from=bundled,https://github.com/owner/repo/blob/main/brain.json`). To keep a trained brain where others can import it, commit its download to the repository, for instance into a `brains/` folder.

Accepted files: Evolve downloads, original and Vision brain files, repository checkpoints and bare networks. A 17-input brain gets the two sonar inputs appended at zero weight (so it behaves as it did until evolution finds a use for them); a brain trained for the race track is accepted with a warning, because its inputs mean different things in the open world. Different sizes are fine: smaller brains are grown with inert neurons to the size of the biggest, which does not change what they do. Identical brains are kept once, and at most 12 founders are used so the first population is not all founders. The first one listed leads until the exams say otherwise.

### The overseer, and delayed pain

Three things a good score can hide are watched in every trial and charged for, with the numbers in the exam record and in the page's Overseer readout:

| Question | Yardstick | Effect |
|---|---|---|
| Does it drive backwards most of the time? | Share of ticks reversing | A linear cost always; a further cost from 25 % of the time, full at 60 %; and above 50 % the flags it found count for half, in the score and in the "flags found" share the stages are judged by. |
| Does it drive along walls and furniture? | Moving with less than 6 px (6.6 cm) of free space beside the body, more than 8 % of the time, not counting the last 45 px before a flag | A cost that grows from 8 % to 48 % of the trial. |
| Does it get stuck and stay stuck? (delayed pain) | Touching something without leaving a 14 px circle | Nothing for 1.5 s, so a quick back-out is free; then the pain grows with the square of the time stuck (6 s more is one unit, capped at 1.5 per event and 3 per trial). The trial ends after 8 s stuck. Freeing itself after at least a second is counted as a recovery. |

The pain is delayed in two senses: it is charged when the pin ends rather than at contact, and it escalates the longer the robot stays, so a robot that gets out is barely touched and one that sits there loses a great deal. Impact pain from the world is unchanged and still small for a slow shove, which is why this was needed. A fifth trait, `tidy`, summarises all three for the breeder: lines that mostly reverse, hug walls or sit pinned (tidy below 0.15) do not breed while there are better parents. The "careful" and "no jitter, no reversing" emphases weigh these costs more. Runs saved before this change resume, but their scores were earned under a different objective and are not comparable with new ones.

The weights (backwards 40, wall 18, pin 30 against 100 for reaching the flags) are choices, not measurements; `BASE_OBJECTIVE` in `objective.ts` is the one place to change them.

### Walls that meet flush

Three 3D builds had open corners where one wall stopped at the centre line of the wall it met, leaving the outer corner square empty: the open-world scene (also 2 px short at the end of every side, because the half-width 316 is not a multiple of the 30 px pieces), the robot habitat's room (a 4.5 cm notch at each corner) and the Evolve 3D view. Each side now overlaps the next by the wall's thickness, and `corners.test.ts` checks every point along and across the walls. The apartment's second partition used to start at the first one's centre line even when that fell inside the doorway, leaving its end hanging in the air; it now starts on solid wall. Apartments for the same seed therefore differ from earlier runs in roughly one case in four.

### Why not just 48 neurons? Layered brains, built afterwards

48 is not a limit of the engine (8 to 512 neurons work, `maxHidden` defaults to 80 in the sparse profile). It is what the racer's inspector, Vision's 48-dot display and the
habitat's brain panel were written for, so a bigger brain is refused there with a message and `best-brain-48.json` is offered instead. (In the habitat's hardware panel the brain runs in the browser and
the ESP32 only streams sensors and receives motor commands, so a larger brain does not need larger firmware.)

The brain is built in **layers, oldest first**, like a mammal's: from the third stage on, every stage adds a layer of 8 neurons on top of the winner (`layerPerStage`, `layerFromStage`).
Two rules make it a hierarchy (`src/evolve/layers.ts`):

1. A neuron listens to its own layer and older ones, never newer ones, so an older layer stays a complete little brain that the newer one rides on.
2. Each layer has a plasticity: when a layer is added the older ones are made stiffer (`protect`, 0.25 each time), so a mutation moves an old neuron a quarter as far and learning the next
   skill does not overwrite the last. The new layer is free and starts with no influence, so the brain drives exactly as before until it earns something.

It is still one ordinary 19 → N → 4 spiking network and a normal brain file; the layers are a plan the engine enforces while breeding (tested: the core cannot hear a new layer,
a mating cannot break that, a layer at plasticity 0 does not move at all). A "grow" climb inside a stage adds a layer the same way. Whether layers beat one flat brain is not settled by any run so far.

### Resource-sparse mode (the default)

`--profile=sparse` (also the page's "Resources" selector) runs one worker at low priority with about 60 % duty, 12 candidates, 4 trials per generation, exams of 24, a 3-degree echo beam and layers
capped at 128 neurons, so the laptop stays usable and cool. `standard` and `thorough` use more of the machine; any single flag (`--workers`, `--duty`, `--pop`, ...) overrides the profile.

### Using it

```bash
npm run dev                         # then open /evolve.html, press Start
npm run evolve -- --name=night1 --hours=8     # headless, writes runs/night1/*; run it again to resume
npm run evolve -- --name=night2 --from=my-brain.json --last-stage=3 --workers=3
```

`runs/<name>/best-brain.json` is a plain `flykart-brain` file (19 inputs) that Vision and the habitat import; `best-brain-48.json` keeps the 48 most influential neurons if the
brain was grown. The Evolve page can follow a command-line run by polling `runs/<name>/progress.json`.

Laptops sleep. The command-line runner asks Windows to keep the system awake (`--allow-sleep` to opt out); the browser page uses a screen wake lock and a held Web Lock, which only
work while the tab is open and visible. Working time is counted from generation to generation, so a night asleep does not spend the budget.

### Measured, and what it does not show

* **Speed.** The neuron update now runs on typed arrays and visits only the neurons that spiked: 21 -> 9 microseconds per tick, with bit-identical results (checked against a checksum of 15 trials).
  The echo model prunes targets that cannot be nearest and reuses its buffers; a whole trial went from about 145 to about 90 microseconds per tick (JavaScript, one core, noisy machine), the echo
  model being the largest remaining cost. WebAssembly was not tried: it would need a toolchain and would not reproduce JavaScript's `atan2`/`exp` bit for bit.
  About 0.1-0.3 s of one core per 1500-tick trial in the fast model; a generation of 20 candidates x 6 trials takes roughly 2 s on 3 workers at stage 1 and more in cluttered stages.
* **Fast model versus the renderer.** The fast sensors (analytic flag cue, clearance with a visibility filter) were calibrated against the real software camera and `FlagDiscovery`
  on 280 poses: they agree on visible / not visible for 85 % of poses (the rest are 1-3-pixel blobs at the edge of detection, which alias differently), bearing error 0.011 pi (about 2 degrees, one pixel),
  mean size error -0.002. The calibration is `scripts/evolve-calibrate.ts`; rerun it after any camera or flag change.
* **A flag that is 50 cm tall leaves the 48 x 24 picture when the robot is within about 65 px (70 cm)**, because the lens is 6.5 cm up and tilted 7 degrees. So the last stretch of every approach is
  blind, and the brain has to carry the bearing in its recurrent state. A pink marker lying on the floor, or a lower flag, would be easier; this is a property of the setup, not of the brain.
* **Winner's curse is real.** With one fixed 16-trial exam, the "best" brain of a climb scored 20-25 points higher on its own exam than on fresh trials (standard error about 9 points). The
  current design uses a new set of trials for every exam and a confirmation round; the numbers in the table of local maxima are the confirmed ones.
* **Nothing here is hardware-validated.** The reality-gap ranges are not measurements of your robot. Run the gauntlet panel, then a supervised low-speed trial, before believing a number.

### How big should the brain be, and how many Kenyon cells?

* **Controller neurons.** 48 hidden neurons cost 3,400 multiply-adds per 33 ms tick and 13.5 KB of weights: nothing for an ESP32. The limit is the search, not the chip. The engine can
  add neurons that start with no influence (`growBrain`, function preserving, tested) when a climb stalls and keeps them only if they win; the archive records each maximum's size, and the page prints the
  comparison between grown and same-size climbs once both exist. No run so far was long enough to say that 48 is too few; treat any size claim as a measurement of that run only.
* **Kenyon cells (the robot's visual memory, `src/robot/memory.ts`).** `npx vite-node scripts/kenyon-sweep.ts` taught the memory four routes (about 1,100 observations over the flat, a lawn and a street), then asked it
  from poses a few pixels off and a different brightness. On that much material, **512 cells at 0.5-1 % activity did as well as 40,000**: it answered 73-81 % of the time and cut the clearance error by about 40 % against
  answering with the route average, while roughly 15 % of its answers were worse than that average. More cells did not help and cost linearly more (a 40,000-cell observation is about 100x a 512-cell one in this
  JavaScript); denser codes (2-5 %) were slightly worse. The sweep does not test many *places* at once, which is what a bigger bank is for; with more rooms than this, re-run it. Data: `public/vision/robot/kenyon-sweep.json`.


## Run locally

### Three.js robot habitat

Open [`robot.html`](robot.html) with `npm run dev` for a metre-scale 3D robot lab. It uses the supplied 26 × 17 cm four-wheel chassis, 11.5 cm axle spacing, 65 mm tyres and 6.5 cm sensor height. The default profile is ESP32-CAM → L298N, with the UNO/shield omitted.

- Import existing FlyKart or Vision brains; their real spiking weights drive the simulated motor pairs. Track/world input meanings remain distinct.
- View the 160 × 120 RGB565-style camera capture, the actual reduced image sent to the vision network, sonar cone and pulse duration, neuron spikes and motor PWM.
- Add and edit walls, rooms, tables, chairs, rocks, low stones, bushes, trees and water. Furniture has separate legs/tops and height-aware collision for driving underneath.
- Change chassis, motor, camera, sonar and pin connections in **Components & wiring**. Invalid camera/SD/pin/level-shift configurations inhibit motors.
- Edit and run a bounded Arduino-style sketch. Virtual GPIO writes actually change motion; download/import `.ino` files. This is a small numeric interpreter, not a full C++ compiler or ESP32 emulator.
- Sparse Kenyon-inspired visual associations recall previous observations. The separate sonar map defaults to the actual simulated pose, so its marker stops at blocked contact. **Map pose → Command estimate** exposes wheel-command drift for diagnostics. Neither map nor true pose enters neural inputs. Export/import the full lab to preserve brains, eyes, geometry, wiring, sketch and memory.

**Load a brain** directly below the 3D view keeps file/paste import and export visible after loading. Its **Browser brains** drawer offers browser saves and selectable repository checkpoints. **Connect SW-420 · one click** enables the simulated vibration switch, assigns a free input and synchronizes the sketch. With the default ESP32-CAM wiring this uses GPIO33; physical firmware export still requires confirmed access to its modified status-LED pad. Motor, camera, sonar and UART connections are retained.

Sonar history preserves occupied evidence when an echo disappears or a noisy farther echo crosses an earlier wall. Dark cells mean unknown space, not detected doorways. Older unlabeled command maps reset their scan history once when displayed; learned visual cells remain intact. `node scripts/robot-browser-checks.mjs` includes `robot-contact-map-ui-check` for sustained blocked motion, reference selection/migration, quick wiring and repeated brain loading, without physical hardware.

The lower **Robot workbench** groups tasks, senses, controller training, experiments, calibration, console and real hardware into separate workspaces. Search reveals individual controls, including those inside folded sections; inline help explains key parameters. The active-job bar can stop simulation or cancel a training/research/calibration job from any workspace. Switching workspaces preserves existing controls and their state. **All tools** restores the full layout (also available at `robot.html?tools=all`); the view preference persists locally.

The bundled eyes were trained in the older software renderer; 3D transfer is experimental and has no measured navigation guarantee. Downloaded sketches require physical camera/brain adapters before deployment. See [`public/docs/robot-habitat.html`](public/docs/robot-habitat.html) for the proposed GPIO profile, verified hardware references, assumptions and model limits. The default profile is not an inferred reconstruction of the attached photographs.

`npm run robot:ui-check` verifies camera pixels, code-driven movement, editing/undo, wiring inhibition, brain imports, full lab round-trips and mobile layout against the running dev server. It uses isolated headless Edge on Windows and Playwright Chromium elsewhere; screenshots go to `.cache/`.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite.

Camera/sonar display layers, selectable final ghost comparisons, portable view and memory settings, and shared simulation motion judges are described in [Inspecting and transferring a trained fly](docs/observer-parity.md). View changes follow across labs; you choose when to load a different brain.

## Test and build

```bash
npm test
npm run build
```

The project uses relative Vite asset paths, so the built `dist` directory works on a GitHub Pages project URL as well as on a custom domain. The included GitHub Actions workflow runs the tests and build before deploying Pages.

## GitHub Pages troubleshooting

This repository is configured with **Pages → Build and deployment → Source → GitHub Actions**. If you fork it, select that same source. The workflow publishes `dist`; the repository-root `index.html` is source code and intentionally points at `src/main.ts`, which GitHub Pages cannot execute directly. The deployed app shows a startup screen while its bundle loads and reports a clear error if the page is stale or serving the source tree instead of the Vite artifact.

## Training modes

- **Train visually** runs one candidate at a time in the canvas. The cars are the actual candidates being evaluated, and the neural activity panel shows live spikes.
- **Headless train** runs the same deterministic evaluator without rendering each step. It yields periodically so the browser stays responsive and updates the generation/best-fitness counters.
- **Start race** deploys the best network found so far against heuristic bot racers.
- **Evolve 5+ brains** races the configured population simultaneously (32 is now the initial-learning default). Every genome starts from the same scoring origin, decisions are computed from one frozen pre-tick state, and population index cannot gift free progress. **Independent evolution** gives each candidate an isolated copy of the same seeded world.
- **Save brain / Download brain** remain available during every training mode. The current incumbent is auto-persisted after each generation, and checkpoints include generation, fitness, and validated network weights.
- **Track set** defaults to the original Grand loop. It also supports Switchback, Zigzag, the rounded Hairpin, Oval sprint, Sharp turn, **Deep hairpin · 200° turn**, **Chicane · S bends**, **Corkscrew · hooked line**, **Mountain pass · switch turns**, **Tight corners · technical**, or **Generalist · all tracks**.
- The selected track shows live route diagnostics—length, corner count, hard-turn count, sharpest local turn, cumulative turn sweep, and shortest segment—so a training run's geometry and difficulty are visible before starting. The sweep catches long smooth hairpins that local vertex angles under-report.
- **Adaptive time limit** can extend an improving candidate up to six times (configurable in the UI) using linear windows: 1,500 → 3,000 → 4,500 → 6,000 ticks by default. With the progress watchdog enabled, reward alone cannot buy extra time: a candidate must also meet the configured route-progress rate.
- **Ruthless progress watchdog** evaluates checkpoint-valid novel coverage in configurable windows and eliminates candidates after the chosen number of sub-threshold windows. Simultaneous evolution also uses successive halving to remove the clearly slower half when their pace is far behind the leader. Reversing and replaying the same section cannot satisfy the watchdog.
- **Staged presets** provide Initial learning (clean isolated track), Progressive (hazard curriculum and moderate physics variation), and Master fine-tune (all tracks, traffic, mixed hazards, and robust four-seed evaluation). Applying a preset deliberately leaves watchdog settings untouched.
- **Robust evaluation** keeps paired training seeds fixed for five-generation cohorts before rotating, supports 1–4 seeds per route, combines mean performance with the worst quartile, and randomizes grip/engine/steering response. A separate fixed-suite validation champion is checked every five generations and can never be replaced by a regression.
- **Heuristic warm start** distills the reliable built-in driver into the spiking network's action readout before evolution starts. Evolution still owns the deployed controller and can improve beyond the teacher.
- **Reward shaping** labels every weight as positive or negative, shows a live per-tick chip breakdown, and includes close-traffic proximity risk before contact. Checkpoint gate count is configurable from 2 to 64.
- **Random road objects** add deterministic stalled cars to the road so avoidance can be trained before introducing moving traffic.
- **Plateau exploration** now starts at 10% mutation with 0.16 amplitude, waits eight generations in the initial preset, and caps both controls at 35%. Plateau bursts restart only a 10% explorer tail; the breeding incumbent, validation champion, and runner-up can remain exact elites.
- **Selection order** prioritizes completion rate, ordered checkpoints, worst-case coverage, and safety before applying the configurable progress/reward tie-break. Progress can mean novel route coverage or progress per lap-time budget. Incomplete attempts are charged the whole lap budget, so crashing early cannot look artificially fast.
- **Progressive hazards** optionally ramps stalled road objects from a light first generation to the configured count, giving the controller a simple-to-hard curriculum.
- **Evolution trend plot** separates the non-regressing fixed-suite validation champion from the exploratory training winner. The upper panel uses a local reward scale; the lower panel uses a fixed 0–100% scale for coverage and mutation rate. Red shading marks plateau/exploration periods, and purple shows bounded mutation pressure.
- **Compact brain family tree** keeps named snapshots for recent generations. Each node shows its reward, route coverage, status, and parent names; green nodes are retained incumbents, amber nodes are evaluated candidates, and purple nodes are random plateau immigrants. Click a node to inspect it, use it for the next race without changing the evolution incumbent, or download that exact network with lineage metadata.
- **Track-specific incumbents** prevent a high score from one track blocking learning on another. Each track/generalist context gets its own in-session brain and fitness baseline, while a previous brain is still used as a warm start. The UI marks a context as **NEW ROUTE** until it has produced a local generation and shows which tracks have been trained. Racing a trained context deploys that context's brain instead of falling back to the demo controller.

The evolutionary trainer reevaluates its breeding incumbent as candidate 1 under the same paired seed cohort as every challenger. The next generation keeps that incumbent exactly, protects additional validation/runner-up elites when available, uses mostly local mutation with controlled crossover slots, and reserves random restarts for a small explorer tail. The deployed and saved controller is the separate validation champion, not whichever candidate happened to win the latest noisy training generation.

If lap progress stalls, mutation rate and mutation magnitude rise above their defaults; after the configurable plateau patience window, a search burst adds random immigrants and larger scout mutations. The version-2 spiking controller has 17 sensors: multiple curvature horizons, checkpoint direction, route-relative traffic direction and closing speed, prior controls, and hazard context. Older 9-input checkpoints are migrated by preserving their original input weights and initializing the new channels neutrally. Spike-rate readouts eliminate the old half-throttle/half-brake neutral state. Reward is potential-based for new coverage and also penalizes control jitter, conflicting pedals, and excessive spiking. Explicit high-energy/off-track crash states make the crash penalty functional. Finished race bots clear the racing lane into a finish area instead of remaining stacked on the line.

## Suggested milestones

1. Establish baseline race dynamics and controller telemetry.
2. Add randomized tracks, hazards, and robust evaluation seeds.
3. Export/import network weights and training logs.
4. Add a Python/Colab trainer with the browser as a visual replay client.
5. Compare heuristic, dense neural, spiking, and connectome-constrained controllers.

The race uses a fixed simulation timestep even when the display frame rate changes. Fitness is based on forward track progress, speed, off-track time, and collisions; it is not a cumulative rendering-frame counter.

The robot journey now offers component target tracking with legacy-head compatibility, paired seeded room challenges (layout, distractors, lighting, grip, delay and ablations), sensor-contract export, and measured motion traces with optional real encoder-adapter feedback. See `public/docs/robot-lifecycle.html` for units, limitations and the training sequence. Full fly inference runs on the USB host; the onboard 30-channel student is a separate distilled controller.

`node scripts/robot-browser-checks.mjs` starts its own Vite server on port 5185 and runs all robot browser checks sequentially. Set `ROBOT_CHECK_PORT` to choose another port or `ROBOT_BROWSER_CHECKS=robot-advanced-ui-check` for one check. CI runs serial unit tests, a build and these browser checks on pushes and pull requests; Pages deploys only from main/master.

Both racing labs have **Multi-lap survival**: 2, 3 or 5 ordered laps in one continuous episode. Controller state, traffic and elapsed time continue across the finish line; completion requires every requested lap. Evaluation budgets scale with lap count and route coverage is normalized for selection. Speed-sensitive collision pain uses relative closing speed before contact impulses, with a small cost for gentle bumps. Original single-lap and fixed-cost physics remain the defaults for legacy callers.

FlyKart Vision's **Training & sensor experiments** panel evolves controller offspring behind frozen camera weights. The sensor-only trainer excludes exact track geometry, mission coordinates and pose-indexed lap memory from neural inputs; rewards and impact costs select candidates externally. Two training seeds and two separate paired validation seeds compare the final offspring with its parent. Reports include the selected brain, eyes and full experiment context; the validation is a small simulation check, not evidence of real-world safety. Bundled Claude-trained assets are preserved.

The panel supports low-resolution RGB, explicit camera grain/brightness, spatial and temporal filters, and one/three/five virtual eye views. Virtual views share one camera image and are correlated; their disagreement increases uncertainty. Cropped track views change apparent geometry, so they need held-out testing rather than an assumed accuracy benefit. Camera board-width FOV estimation, sonar range fitting and manual mount/yaw/tilt/lobe settings are exported with the brain. The HC-SR04 chart records only fresh pings, including explicit no-echo marks, and shows sample age/paused status. The simulation remains about 15 Hz; accelerated playback changes wall-clock frequency. No echo is not zero range or a confirmed crash. The copyable console records each fresh ping and training decisions.

The habitat has scene undo/redo, including object/robot moves, rotation, floor colour and objectives. Racing labs have settings undo/redo. Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y work outside editable text, which keeps native editor undo. These histories do not rewind neural learning or real hardware motion.


The robot habitat places scene tools directly below the 3D viewport and the raw camera, fly input and room-memory instruments beside it. The optional SW-420 vibration module is disabled by default. Components & wiring exposes active polarity, virtual sensitivity, bounce lockout and event hold. A test shake, cable crossing, impact or mounting-dependent motor chatter can generate a digital event; DO is not impact force and does not prove collision. Use the new SW-420 visual head to train with vibration in the optional impact slots (recipe `robot-task35-sw420-v3`); older heads retain their original semantics. Logs and episode replays retain raw DO, held event, validity and count. The USB bridge captures edges by interrupt and reports `VIB deviceMilliseconds rawLevel eventCount heldEvent` before each camera frame, preserving short events between transmissions.

The direct USB build consumes the normal ESP32-CAM spare header pins. SW-420 DO defaults to disconnected: simulation is available, but hardware export requires a real assignment. GPIO33 is offered only as an explicitly acknowledged modified status-LED solder-pad connection with the LED isolated; it is not an exposed spare header. UART1/3, camera and PSRAM conflicts are rejected. Power the module at **3.3 V** on ESP32 with shared GND, and verify the polarity and physical potentiometer threshold on the actual module. Reference: [Seeed SW-420 documentation](https://wiki.seeedstudio.com/Grove-Vibration_Sensor_SW-420/) and [AI-Thinker ESP32-CAM schematic](https://docs.ai-thinker.com/_media/esp32/docs/esp32_cam_sch.pdf). The 30-input onboard compact student does not have a vibration channel; use the USB host for vibration-aware tasks. No physical collision/transfer result is claimed.

### Imported targets, hunger and saved runs

The 3D **Tasks & skills → Target studio** accepts PNG/JPEG/WebP photos as upright image cards and static, self-contained GLB 2.0 models up to 2 MB. GLBs need embedded textures, no Draco/Meshopt compression, and at most 64 meshes / 100,000 vertices. Set measured dimensions; model collision and sonar use separate height-aware mesh bounding boxes, an approximation that can overestimate curved shapes. Static models are rendered with their imported materials. Images do not reconstruct 3D geometry.

Teach positive object crops and negative/background crops from files or by dragging a rectangle on the camera preview. The small `patch-rgb-edge60-v1` matcher scans image patches at multiple sizes and aspects; its RGB/edge similarity is not a recognition probability. It cannot promise arbitrary semantic object recognition. Capture more poses and lighting conditions, inspect the boxes, and validate the task on unseen rooms. Applying a new target creates a versioned visual task head (`robot-task35-appearance-v4`); existing blue-colour brains retain their recipes.

**Prepare hungry foraging head** creates `robot-task35-energy-v5`. Slots 32/33 carry internal hunger and charging contact, replacing light. Simulated energy drains with idle time and motor effort. A robot stopped within the pod's front contact tolerance must hold contact before charging. Reward is the change in squared energy deficit: replenishment gives positive reward, depletion gives a cost, and charge/drain cycles cannot farm net reward. Satiation requires actual replenishment. This is an engineering energy model inspired by homeostatic reinforcement learning ([Keramati & Gutkin, eLife 2014](https://elifesciences.org/articles/04811)), not a biological fly hunger simulation. Demonstration imitation and offspring evolution support this head; frozen held-out task tests receive no reward/position channels. The 30-input compact student lacks learned appearance and energy state, so appearance- and energy-head episodes are excluded from its distillation samples. Full hungry inference remains on the USB host and requires measured `ENERGY deviceMilliseconds fraction charging` telemetry from a separately implemented battery/charger adapter; the stock firmware cannot measure or charge a battery.

The optional **independent forward guard** filters motor PWM after the sketch using only fresh sonar and a speed-based braking envelope. Its settings and wheel/power speed model are included in the bridge configuration checksum. Firmware runs sonar acquisition and guard/watchdog independently of camera/UART transmission. `TIMING frameId cameraCompleteMs sonarSampleMs transmitStartMs` and `RANGE sampleMs cm count` preserve acquisition/delivery distinctions. A missing echo remains unknown. Forward sonar cannot cover side/reverse collisions or invisible surfaces; defaults leave the guard off for fair comparisons with existing brains.

**Console & noise → Sensor timing** reports cadence, observation age, missing samples and sample gaps; device and host clocks are not assumed synchronized. **Experiments & replay → Training-run library** stores up to 12 portable checkpoints in IndexedDB with full lab state, learned targets, recipes, evidence and retained episodes. Export checkpoints to preserve them outside this browser. Restore remains paused. Failure replays do not drive motors. Promotion requires successful frozen neural evidence in two named rooms and is a review marker, not physical validation.

### Browser brain journey: Racer → Vision → 3D

Use **Save browser brain**, then open the next lab and choose **Load browser brain**. The source selector can load the Racer, Vision or 3D checkpoint independently; saving offspring does not replace the other stages. These saves use IndexedDB, with a localStorage fallback, and are shared only on the same site address in the same browser. Existing v1 localStorage checkpoints remain readable. Export JSON to move between browsers or devices.

Racer checkpoints now contain a versioned `trainingRecipe`: all reward and penalty weights, continuous lap target, contact-pain mode, checkpoint count, road recovery walls, physics variation and obstacle configuration. Vision restores this recipe; live episodes and camera-only offspring selection use the transferred weights. The lower experiment panel lets you edit the rewards. **Add sonar inputs** preserves the original 17-input circuit and adds two zero-weight inputs; select the Robot sensor head first, then train offspring to learn those connections. Export for v1 removes those two inputs explicitly.

The 3D lab imports the primary controller rather than silently selecting the spare world controller bundled in some Vision files. Use **Adapt racer to room + sonar** in Tasks to create room offspring; the original circuit stays in the journey lineage. The full racing scoring recipe remains in exports. Since rooms have no race gates or centreline, default racing units map to habitat units: contact = collision / 10, new sugar = finish / 30, trail checkpoint = checkpoint / 50, capped to the habitat control limits. Both the mapping and editable room rewards are shown. Full 3D browser saves and Export fly + eyes also retain room objectives, learned memory, task networks and lineage. Sensor/reward scores remain external training labels rather than privileged neural inputs. Hardware transfer is still unmeasured.

Both racer pages offer **Tall walls (44 cm)** and **Bushes (31 cm)** as road-object types. The camera renders their heights; sonar targets use the same heights and footprints. Tall walls collide as oriented rectangles and bushes as circles, and remain fixed when bumped. Bush echoes approximate solid foliage; these are not measured real-bush acoustics. The original mixed-hazard preset remains unchanged.

Regression checks: `src/training-transfer.test.ts` and `scripts/robot-transfer-ui-check.mjs` cover scoring contracts, legacy/storage fallbacks, parent preservation, sonar targets, physical contact, the cross-page browser journey, reloads and narrow screens.

Checkpoint imports validate eyes, camera geometry, fusion and Kenyon memory before replacing an active brain. Corrupt browser records are skipped, and invalid saves cannot replace a valid checkpoint. Vision keeps the last active driving domain when opening Evidence or How, so saving there preserves the selected room or race brain. Bare world-eye files install into Open world. Room brains cannot be relabelled as v1 racers.

The serial regression waits for receipt of a newly timestamped ENERGY packet before re-arming after a stale-data stop. Displayed energy percentages can remain unchanged while telemetry is stale; the test also exercises recovery without periodic ENERGY packets and prints serial/status diagnostics if arming fails.

Changing scene settings pauses the rebuilt simulation. Custom checkpoint counts apply to placement, displayed gates, controller bearings and lap-memory partitions. Manual sonar refreshes retain the current simulation timestamp. Camera offspring adoption restores its evaluated setup and uses its captured parent generation, including repeated adoption. `src/bug-sweep.test.ts` and `scripts/robot-sweep-ui-check.mjs` exercise these cases; the default browser runner includes the sweep, portable import and cross-page transfer checks.


### Ghost practice in Vision and Open world

Vision’s camera-controller evolution now evaluates visible ghost cohorts in independent copies of each seed. Ghosts never obstruct each other. Choose 1×, 4×, 16× or maximum CPU-limited training speed. The controller evolves behind frozen camera weights; this does not retrain the CNN. Camera-only track trials exclude privileged road labels and pose-indexed lap memory. Track Kenyon capacity is editable from 64 to 64,000 cells; changing capacity clears that memory.

Open world adds a clear practice field, map previews and versioned scene JSON import/export (with the paste/file fallback), plus fixed-goal reverse practice. “Place flag behind current robot” keeps the current scene and pose and searches for a clear reverse corridor without deleting objects. Goal training uses camera estimates, enabled physical sensor channels, body feedback and an **explicit simulated goal-bearing/distance cue**. A physical deployment needs an equivalent localization source; a forward camera cannot see a flag behind it. Optional reverse demonstrations teach only one child’s motor readout using those observations; the parent still competes unchanged.

Default goal scoring is 80% arrival speed / 20% fewer contacts, adjustable from 0 to 100% contact weight. Arrival earns 1000 plus a weighted remaining-time/safety bonus; failed trials receive partial-progress credit and contact/crash costs, with no early-death speed bonus. Each generation evaluates two fresh random target trials shared by every ghost, plus at most one failed-trial replay. Failure retries are selectable from 0 to 2 (default 1); even a permanently failed trial is dropped after that limit. Every Evolve click uses a fresh run seed. Evolution ignores saved live-scene dot coordinates while retaining explicitly imported room geometry; procedural scenes also sample new seeded layouts. Two independent held-out target trials are reported before adoption. Imported-scene validation measures new targets/headings/lighting rather than new layouts. Run seed, trial seeds, initial poses, exact targets and retry counts are exported in the report and target coordinates appear in the copyable console. A report may show no improvement; small tests are not hardware or deployment evidence.

Open world can recall sparse visual signatures with 512–20,000 Kenyon cells. Each ghost starts with fresh memory, and portable brain files carry visual memory and room training settings. This memory recalls camera-estimated clearance rather than privileged geometry; it is not a complete spatial map. Larger capacity costs CPU time.

Both 2D sensor views now include bounded sonar scan memory with perspective/top-down views, scanned-approach cells, uncertain echo bands, a latest-beam overlay and independent visibility/clear/export controls. Repeated echo evidence strengthens remembered cells; no echo means unknown. The map does not measure height: elevated return markers are illustrative. Scan memory is separate from visual Kenyon recall and is included in portable Vision brain exports. These diagnostics use simulator pose and do not become neural inputs. The nominal display cone is 15° full width, matching the 3D default; calibrated sensitivity changes its display width, while the existing measured soft-lobe sensor model remains intact. Driving history appears by default in Open world and the 3D habitat and can be hidden or cleared. It is excluded from camera observations. Teleports do not paint lines across the habitat.

The supplied `assets/flykart-brain-racer.json` is preserved byte-for-byte and published at `public/checkpoints/flykart-brain-racer.json`. Vision and the 3D habitat have an explicit load button. Its generation, weights and scoring recipe are retained. Use camera-controller adaptation in Vision’s Track tab, then **Adapt selected racer to room** in Open world or the existing **Tasks → Adapt racer to room** workflow in 3D; track and room input meanings are different.

**Evolve room ghosts** sits directly below **Train camera controller offspring** in the shared right sidebar. Switching tabs moves the same controls, preserving their values. Each training action opens its own simulation: racetrack for camera training, Open world for room ghosts. Room exercise and target placement controls remain below the training modules in Open world.

`robot-target-curriculum-ui-check` loads the repository visual checkpoint, evolves four generations against eight fresh target sets, checks bounded failure retries and independent validation, then trains another run with a fresh seed. It also preserves parent weights, explicitly imported geometry and saved live-scene dots, and checks the shared sidebar on mobile.

`robot-ghost-ui-check` covers checkpoint preservation, both ghost trainers, reverse demonstrations, held-out reports, configurable memory, scene/brain round trips, sonar logs, map previews, trails and mobile layout. It uses isolated browser state and no physical hardware.

Vision has an always-visible **Brain files** toolbar in both Track and Open world, including after an import. Import again to replace a brain, or copy complete export JSON with a manual-copy fallback when clipboard access is unavailable. Exports preserve the selected sensor profile, both domain controllers, eyes, room seed/map/driver/style, goal preset, Kenyon capacity, trail preference, enabled sensors and scan memory. Older checkpoint formats still load; invalid scene/goal combinations are rejected before replacing active controllers.

**Goal dots** offers nearby practice, distant journeys, broad random placement and two simultaneous dots. Shuffle changes the reproducible seed (procedural geometry regenerates; imported geometry stays fixed). Both flags appear in the camera scene. Two-dot ghost trials require both arrivals, in either order, before awarding the speed/contact arrival bonus; collecting just one counts as partial progress. Reverse practice uses its single clear rear goal and overrides the dot preset. The compass exercises still use explicit simulated goal localization; exploration below has a different pixel-only target contract.

`robot-vision-tools-ui-check` checks repeated imports in both tabs, both-controller checkpoint round trips, room setting restoration, camera-visible target pairs, diagnostic scan persistence and view controls, invalid-import preservation, clipboard export and mobile layout.


**Explore & find** in Vision → Open world → Exercise places a single pink flag outside the starting camera FOV and removes the simulated goal compass. This is not a pheromone trail. A fixed colour-component detector observes the same filtered / low-resolution central RGB view as the fly’s eyes; the frozen obstacle CNN is not a learned target recognizer. Two consecutive fresh camera frames confirm discovery. Neural slots 0/1 become pixel bearing / π and apparent size (not true distance), both zero while unseen. Occlusion, tiny flag size, colour distortion and camera noise can prevent detection. The observer’s world/sonar maps and hidden target coordinates are excluded from neural inputs.

Choose **First confirmed sighting** (default) or **See it, then reach it**. All successful searches outrank failures; successful ghosts rank by time, with contacts only a tiny tie-break. Failed runs gain at most 1.28 points for distinct coarse RGB views, no hidden-distance/progress reward; this is a weak exploration heuristic, not proof of coverage. Evolution uses independent ghost worlds, common seeds and fresh memory, then evaluates parent and offspring on two held-out trials. Reports include actual sightings/wins and make unsuccessful held-out searches explicit. Existing compass-trained controllers must evolve for the new input meanings. Exploration overrides a two-dot preset with one random target. Brain files preserve the exercise/winning condition; the 3D import notes its differing target adapter and calls for retraining before physical deployment.

`robot-discovery-ui-check` verifies exploration setup, actual rendered-pixel sightings, fair ghost cohorts, objective/report/brain round trips, invalid-import preservation and mobile controls. Unit tests guard against calling truth/mission/pose sources and compare identical pixel inputs with different hidden target positions. No physical hardware used.

Reverse training now defaults to mixed forward/reverse rehearsal with a held-out forward retention gate. The 3D lab adds optional sensor-history recovery assistance, corner demonstrations and a labelled roam/low-charge/scent/contact-charge/roam simulation cycle. Neural tests exclude live support; physical feeding is not implemented. See [recovery and feeding](docs/recovery-and-feeding.md) for the controls, observation boundaries and limits.

Open world adds seeded living-room, workshop and bedroom clutter, adjustable furniture clearance, passable centres between legs, pushable shoes and drive-over floor hazards. Impact pain now scores closing speed and object response separately from raw contact count; each ghost has an isolated scene. Visual recall supports 40,000 Kenyon cells, and perception ensembles support nine crops in Vision and 3D. The shared Browser brains shelf loads `assets/flykart-brain-racer.json` directly in every page, preserving the project racer and restoring its original track in Racer. See [clutter training and the next improvements](public/docs/2d-clutter.html) for model limits and proposals drawn from the Flyfy face and maze guides. No new navigation accuracy or hardware-transfer result is claimed.


Scene files now preserve room geometry, robot pose and exact target positions; Open world also saves its exercise. The 3D scene-only controls retain the controller and wiring and support Undo. Full lab export remains available. These are replay setups, not mid-episode neural snapshots. Both racers offer a compact generalist map checklist with All / Hard corners shortcuts and equal evaluation weight per selected route; selected maps travel with checkpoints. V1 keeps separate score/provenance contexts for each subset. Vision holds out seeds on every chosen map (not unseen maps).

The 3D sensor rail is wider, fits all three screens beside the habitat, and expands camera, fly eye or sonar memory into a larger live view. Surface presets can change direct sonar return strength and angular response per 3D object or across a 2D scene. Original scenes retain the original model. Coefficients are illustrative, not hardware calibration; multi-bounce reflections are not traced. See [surface model and scene/curriculum controls](public/docs/sonar-surfaces.html). The scene/curriculum browser check exercises actual two-map evolution in both racers, cross-page curriculum transfer, exact target replay, material persistence and 3D scene undo without replacing the brain.

### Vision runtime and target checks

Vision v2 now exposes **CPU & preview** above both domains: Full preview, Low CPU (at most 5 display frames/s), and Headless preview. The latter freezes display canvases until **Refresh views once**, while retaining the camera frames needed by inference, physical sonar ticks, physics and learning. Reduced modes yield more CPU time in live runs, ghost evolution and coaching; maximum training may take longer. The preference is browser-local and does not modify exported brain weights or sensor settings.

**Load repository brain** explicitly selects the bundled GitHub checkpoint from `assets/flykart-brain-racer.json`, distinct from browser saves and uploaded files. Scan panels now explain missing sonar / disabled sonar / no echoes / paused scanning, offer direct sonar activation, and show remembered ping and cell counts. Unknown no-echo space stays unknown.

Open world separates placement from **Targets per trial** (1–6 or seeded random count). Random placement samples the usable floor and rejects water and blocked locations; all ghosts share the seed and target set. Scene saves and brain setup retain the count and exact dot positions. Saved positions replay until changed or shuffled; visual search and reverse practice generate one target. If continuous foraging collects a flag but no next target fits, it stops with an explanation instead of throwing out of the animation loop.

`node scripts/robot-vision-runtime-ui-check.mjs` covers mapped sonar, repository weights, rendering-free live scans, refresh, variable target counts and portable scene replay, target arrival/restart, low-CPU evolution/cancel and mobile controls. No physical robot was used.

Visual search also exposes **Require arrival inside the yellow area** with a 4.4–26.4 cm robot-centre radius. Seeing the flag cannot win reach mode while outside that ring. Scene/setup saves retain the same radius rendered in both the map and RGB camera. **Visual stall detection** is an optional, off-by-default camera/command diagnostic shared by Track and Open world. Its binary bit and bounded exponential training pain use no pose, true-speed or collision labels; existing 17/19-input neural contracts stay intact. Copyable logs and portable experiment settings retain it. See [stall detection, limits and hardware recommendations](public/docs/stall-detection.html).

### Continuing visual searches and repository checkpoints

In Open world, live continuation is on by default: **Keep exploring · new flag after success** for visual search, or **Keep navigating · new dots after collection** for compass navigation. Success generates fresh positions from the current robot pose, avoids the last eight target locations, retains the brain/memory/trajectory and starts a new time budget. Random 1–6 target counts are drawn again each navigation round. A completed run resumes this same session instead of replaying the original seeded points. Visual search uses one active flag, including when an imported scene contains two saved dots; its first saved location is retained, then later searches generate fresh locations. The generated initial target starts outside the camera FOV; later targets may already be visible. With **Require arrival inside the yellow area**, seeing them still cannot complete the search. Turn continuation off for a single target set; starting again then explicitly replays the saved scene. Reverse practice and ghost evolution remain bounded trials. Collected flags and rings disappear from the camera and map, and the map caption shows the current target round and active count.

The repository checkpoint menu offers `assets/flykart-brain-racer.json` and `assets/flykart-visual.json`. The visual checkpoint includes its saved world controller, camera network, objective and setup; its original bytes are also available at `checkpoints/flykart-visual.json`. Visual JSON loads on demand. Repository choices are separate from browser saves and uploaded files. Racer v1 disables the world checkpoint option; Vision and 3D accept it through their existing domain-aware importers. Loading a file does not train or rewrite its source weights.

The **What reaches the brain · input audit** panel distinguishes visual search from compass navigation. Explore & find uses a fixed pink-colour detector for image bearing/apparent size, a CNN for obstacle/surface estimates, calculated steering/speed hints, body feedback and enabled sonar. It is not an end-to-end pixel-only policy: speed is simulated feedback and would need a hardware sensor/estimator. Hidden target positions, ground-truth surroundings, contact/reward labels and diagnostic maps do not enter that search controller. Regression checks poison compass/truth/pose queries and vary hidden coordinates and scoring labels while verifying identical inputs/actions with the repository visual brain.
