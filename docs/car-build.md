# Building the car: charging bay, planner and what is still missing

Everything here is from the simulator. **Nothing has run on a real car.** The sensors and wiring are in
[robot-upgrades.md](robot-upgrades.md) ("Laser and gyro") and in the 3D habitat's **Pinout & wires** view.

## What the simulator assumes about your car

Change these if the real one differs, then re-run the tests and scripts named below.

| Assumption | Value | Where |
|---|---|---|
| Length x width | 26 x 17 cm | `HALF_LENGTH`, `HALF_WIDTH` in `src/evolve/dock-sim.ts`; `CAR_CHASSIS` in `src/vision/world/world.ts` |
| Top speed | 33 cm/s (a guess) | `CAR_CHASSIS.vmax` |
| Drive | left and right wheels separately; it can spin on the spot | `CAR_CHASSIS` |
| Camera and laser | 12 cm ahead of the centre, facing forward | `DOCK_GEOMETRY` in `src/evolve/dock.ts` |

The motors' dead zone, strength, side pull and the gyro's zero are not assumed: the calibration routine measures them
(`calibrate` in `src/evolve/body.ts`).

## Which brain to put on the car

**Use the room brain**, copied to `brains/car-room9.json` (48 neurons). On new simulated trials the four candidates could not
be told apart at driving, and it did best on the drive to the charging bay.

| Brain | Flags, usual bodies (480 runs) | Flags, odd and changing bodies (240) | Reached the bay spot, then docked (60) |
|---|---|---|---|
| **Room brain** | 71 % | 61 % | **53, then 52** |
| Visual racer from the repo | 69 % | 60 % | 45, then 43 |
| Visual racer after a night of training | 71 % | 62 % | 50, then 48 |
| The three brains grafted (144 neurons) | 72 % | 61 % | 47, then 45 |

To watch it drive: open the 3D habitat, **Import brain…** and pick that file, press **Build Evolve habitat + flags**, choose the
**Car** robot and the **Map captain**, then run.

* Differences in flags are within about 3-5 points of chance. The spin-to-face rule below was tuned with the room brain, which
  favours it in the last column.
* **Getting stuck for good was rare:** a run ending wedged happened in 0-1 % of runs for all four, with no crashes. Each run
  still spent 3-7 seconds of up to 100 stuck at some point, and touched things 1-2 times.
* The weakest case is searching a forest with no direction to go: just over half the flags.

**The night's training (23:48 to 06:10) did not give a better brain.** Four branches were trained with an evolution strategy.
Three never beat their own starting point; the racer improved on the trials used to pick it, and about 2 points on new ones,
which is within chance. `runs/car/night1/best.json` is the graft before any training. A likely reason, not tested: each of the
16 variants in a step was scored on only 8 runs, too few to see small improvements. The captain used when nothing is in
sight was the map captain, which beat the others by a few points.

## Charging mode: reversing into the bay

The car has nothing that looks backwards, so it watches the room in front while it reverses (`src/evolve/dock.ts`):

* **how far in:** the laser's distance to a wall opposite the bay,
* **how far to the side:** where a marker card on that wall appears in the camera picture,
* **how crooked:** the gyro, compared with the wall's direction, which the car finds by swinging the laser across it.

### Build the bay like this

* **Inside width 25 cm** (4 cm free on each side of a 17 cm car). Straight sides about 22 cm long, then opening out over the last
  10 cm to a **39 cm mouth**. A stop across the back.
* **Sides and stop lower than the laser and the camera** (under about 4 cm).
* **A flat, pale wall facing the bay, 75-90 cm from the parked car's centre** and about 1.5 m wide (the simulator used 1.8 m).
* **A pink card on that wall at camera height**, roughly opposite the bay, about 10 x 10 cm. Where exactly does not matter: it is
  learned. The simulator treats it as a point seen to about 1 degree; reading it from real frames is not built (the flag detector
  in `src/evolve/flag-detector.ts` finds that pink).

### Teach it once

Calibrate the car first. Then put it in the bay by hand, nose out, and run `teachDock`. It reads the wall and card, drives 40 cm
straight out, reads them again and swings. That gives the camera's aim error, the card's offset and the angle of the wall, so
none of them has to be measured or mounted precisely.

### How well it works (simulated, 150 bays each, a different body each time)

"Docked" means within 3 cm front to back, inside the sides, and within 7 degrees of straight.

| Bay | Docked | Never touched a side |
|---|---|---|
| 2.5 cm free each side, 5 cm flare | 146 / 150 | 94 |
| **4 cm free, 7 cm flare (recommended)** | **150 / 150** | **126** |
| 5 cm free, 9 cm flare | 150 / 150 | 138 |
| 4 cm, bodies far from the usual | 146 / 150 | 119 |
| 4 cm, wall 6 degrees off and card 10 cm aside | 149 / 150 | 128 |
| 4 cm, wall at 75 cm | 146 / 150 | 131 |
| 4 cm, wall at 120 cm | 142 / 150 | 96 |

It takes about 23 seconds. The bay's sides do real work: the car ends about 2 cm to one side on average, and it brushes a side in
roughly one docking of six. Round the ends of the sides, or make them of something that gives. Before it reports "docked" it
checks that the wall and card look as they did when taught; with something left in the bay it reports failure instead.

**The tail is blind.** A person's foot or a cable behind the car is not seen. A microswitch on the back bumper would cover this;
it is not in the simulation or the code.

## The planner

The planner says where to go; the brain gets there and avoids what is in the way (`mission` inputs: bearing and strength). For
charging, the place to name is about 45 cm in front of the parked position. `scripts/car-mission.ts` runs the whole chain.

**Spin to face a new waypoint.** The trained brains barely steer toward a place given only as a direction: one drove for ten
seconds with the target 90 to 110 degrees to its side. A small rule fixes this (`face` / `PLANNER_FACE` in
`src/evolve/sense-memory.ts`): spin to face the waypoint when it is new, or after 6 s without getting nearer, and **only while
nothing is close**.

| Room brain, simulated | Without | With |
|---|---|---|
| Reached the spot in front of the bay (nearly empty room, 60 runs) | 39 | **53** |
| Then docked | 38 of 39 | **52 of 53** |
| Waypoints among obstacles, forest / rooms (288 runs) | 64 % / 90 % | 64 % / 91 % |

The condition matters: spinning back every time, obstacles or not, cut waypoints reached among obstacles from 78 % to 71 %.

**The planner has to route round walls.** The brain avoids what is in front of it; it does not find its way round a long wall to
something behind it.

**The car cannot keep track of where it is on its own for long.** With only the gyro, motors and laser its position error is
about 15 cm after 10 s, 30 cm after 30 s and 65-70 cm after a minute (`scripts/car-planner.ts`). Steering by that
estimate it reached 58 % of waypoints, against 75 % when told the true direction. A planner that names places on a map needs to see
the car from outside, for example a webcam above the floor on the same computer. That is not built. A camera on the car looking at the ceiling is another way: see below.

## What the later tests showed (11 December)

The long version, with pictures and widgets, is [the car guide](../public/car-guide.html) (`npm run dev`, then
`/car-guide.html`). Room brain, paired runs on the same simulated trials; about ±3 points is chance at 480 runs.

**Sensors** (`scripts/car-sensors.ts`, `scripts/car-swap.ts`):

| Flags reached | Ordinary trials | A bad day (noisier camera and sonar, weaker motors) |
|---|---|---|
| Everything | 69 % | 50 % |
| Brain deaf to the sonar | 68 % | 46 % |
| No laser | 71 % | 45 % |
| No laser and no gyro | **40 %** | **23 %** |
| Laser fed into the sonar's input instead | 70 % | 46 % |

* Keep the gyro. Keep the sonar and laser: each is worth a few points only when the camera is poor, which a real one may be.
* The laser cannot simply take the sonar's place.
* Near-contacts are spread round the body (front 33 %, left 28 %, back 21 %, right 18 %). Nothing looks backwards.
* Knowing its true position did not help it find flags (68 %); it only helps with named places.

**Memory** (`scripts/car-tricks.ts`, `scripts/car-longterm.ts`): the one memory that clearly matters is its own last moves,
used to back out (trapped 4.8 % without, 0.6 % with). Keeping the map, or the map and where flags stood, between drives from
the same dock gained nothing measurable.

**Position drift** (`scripts/car-drift.ts`) comes mostly from the car overestimating distance (it thinks it went 112 % of what
it did), less from the gyro. Measure speed on your own floor.

**Tricks on the brain:** a mirror-image twin, a three-brain vote, split views, a centring reflex, removing the "about to be
stuck" activity, and cutting or boosting single neurons gave nothing that survived new trials. Tuning 23 gains did, barely:
+3.1 ± 2.5 points (`runs/car/tricks/knobs.json`).

**Route memory** (`scripts/car-route-memory.ts`, drawn camera pictures, a point rather than the car): the maze fly's
Kenyon-cell memory followed a taught route to its end in 8 of 12 flats on an unchanged day, 4-7 of 12 with noise, poor light
or moved things, and 2 of 12 with no camera. Promising for finding the charger, not proven.

**A second camera looking up** (`scripts/car-ceiling.ts`). Ceiling as described: bare concrete, seams about 120 cm apart
all running one way, lamps, doorway tops, light changing with the time of day. 96 simulated flats, from a known start:

| Steering by | Typical position error | Named places reached (±7) |
|---|---|---|
| Wheels and gyro | 30 cm | 72 % |
| Seams only | 15 cm (4 across, 13 along) | 79 % |
| Seams, lamps and doorways | 9-10 cm | 86 % |
| Kenyon-cell memory, map learned in one drive | 17 cm | 80 % |
| Kenyon-cell memory, exact map | 9 cm | 76 % |
| Told its exact position | 0 | 82 % |

It keeps track from a known start; put down somewhere unknown it did not find itself (12 % within 30 cm after a minute).
The ceiling was drawn from a description, not photographed: check that the real camera can see the seams first. Nothing of
this is built for the real car.

**Slow links, the gyro, small brains, stacked tricks** (`scripts/car-more.ts`, results in `runs/car/more.txt`; 480 paired
drives per line, 720 for the stack):

| Change | Flags reached | Against the plain car |
|---|---|---|
| Wheel commands 0.1 s late | 66 % | -3.2 ± 3.3 |
| 0.2 s late | 59 % | -10.1 ± 3.4 |
| 0.4 s late (knocks 1.4 → 4.7 a drive) | 52 % | -16.6 ± 3.6 |
| 0.2 s late at 60 % throttle | 60 % | -8.9 ± 3.3 |
| Camera picture every 0.1 s / 0.2 s | 71 % / 64 % | +2.3 ± 2.2 / -5.0 ± 3.1 |
| Gyro only feels knocks (no turn measurement) | 41 % | -27.5 ± 3.7 |
| Felt knock: mark on map / stand 0.3 s / back off 0.4 s | 70 / 69 / 68 % | +0.7 / +0.6 / -0.5 (each ± 2) |
| Weights in 8 / 6 / 4 / 3 bits | 69 / 68 / 67 / 71 % | no loss visible |
| Weakest 50 / 75 / 90 % of connections cut | 60 / 64 / 57 % | -9.1 / -4.7 / -12.1 (± 3.5) |
| 32 / 24 / 16 / 8 of 48 neurons kept | 67 / 70 / 67 / 63 % | -2.1 / +1.6 / -1.5 / -6.4 (± 3) |
| Knobs tuned; plus zoomed flies / mirror twin / vote / 8 px map (720 drives) | 69; 70 / 71 / 68 / 70 % | +2.1; +2.7 / +3.8 / +1.3 / +3.3 (± 2.7) |

* Keep the loop under about 0.1 s: run the brain on the ESP32-CAM, not over WiFi. Slowing down does not make up for lag.
* The gyro is worth having as a turn meter. Reacting to a felt knock gained nothing in the simulator, though a BMI160 is still
  useful for logging knocks on the real car.
* Weights stored in 3 bits lose nothing (the whole brain is under 1.5 KB). Cutting connections by size hurts. Half the neurons can go
  (the ones that fire least and are heard least); no retraining was tried.
* Stacking the tricks gains about 3 to 4 points at most, at the edge of what 720 drives can see.
* Two slow tests (`stages-new.test.ts` "stamps the robot kit", 83 s; `retention.test.ts` "does not move on", 236 s) exceed
  the default test timeout on this laptop. They pass when given one: `npx vitest run src/evolve/retention.test.ts src/evolve/stages-new.test.ts --testTimeout=900000`.

## Improvements and brain size (12 December, about 7 hours of simulator time)

All simulated, nothing on a real car. Scripts: `scripts/car-improve.ts`, `car-scale.ts`, `car-final.ts`; tables in `runs/car/improve.txt`, `runs/car/scale/*.txt`, `runs/car/final.txt`.

**Improvements.** Eighteen ideas were screened one at a time on 480 drives, the survivors confirmed on 720 new drives, and three stacks tried on 720 more
that none of them was picked on (so the stack numbers are not flattered by selection). The plain room brain scores 67-69 % of flags.

* Best single ideas on the confirming drives: mirror-image twin +3.6 ±2.5, camera at 10 frames a second +2.8 ±1.7, three zoomed views +2.4 ±2.5,
  stuck check after 0.5 s +2.4 ±2.2. Tuning the 23 volume knobs (+1.0 ±2.6) and the finer map (+0.3 ±2.5) shrank to nothing, so those earlier "noise" gains were noise.
* Clear losers: dropping half the neurons (-3.6 ±3.0), a faster stuck check (-6.4 ±3.1 when screened), the escape state machine, steering smoothing, looking ahead, bee centring.
* Stacking: mirror + 10 fps camera + 0.5 s stuck check reached 74 % against 67 %: **+7.2 ±2.5**. Adding zoom and knobs did not help further (+7.0).
  The pieces add up roughly as their sums, so there is no hidden synergy; nothing here is a big jump.
* Caution: the 10 fps camera is a hardware assumption (the simulator normally varies the frame rate from 5 to 10 a second). Without it the stack is worth less. Run on a car whose camera really manages 10 frames a second, or the gain is not yours.
* On a bad day (noisier camera and sonar, weak lopsided motors that change mid-drive) the same stack goes from 40 % to 52 %: **+11.5 ±3.8**.

**Brain size.** Evolving large brains from scratch was out of reach on this laptop. Instead random fixed spiking neurons learned only a readout by copying a teacher
(then corrected while driving themselves). Such a copy cannot beat its teacher; the question is how big it must be to catch up.

**Superseded: these sizes were fitted with a weak readout penalty; see "The size threshold was a fitting artefact" below for the corrected result.**

| Neurons | copy of the room brain (teacher 69 %) | copy of the stack (teacher 73 %) |
|---|---|---|
| 48 | 58 % | 51 % |
| 96 | 61 % | - |
| 192 | 67 % | 62-63 % |
| 384 | 71 % | 70-72 % |
| 768 | 70 % | 62 % (one of two runs: 27 %, a calibration failure) |
| 1536 | 60 % (reverse-output scaling hit its floor; probably a bad fit, not proof) | - |

* **(Corrected below.)** These sizes were fitted with a very weak readout penalty (see "The size threshold was a fitting artefact"). With a proper penalty the "4 to 8 times the neurons" threshold disappears: 48 neurons already copy the stack.
* Head to head on the final drives, usual task: room brain 68 %, small stack 72 % (+4.3 ±2.5), 384 neurons with the room brain's skills and the stack's wrappers 71 %, 384 neurons that copied the stack 67 %.
* Hard task: room brain 40 %, small stack 52 %, 384 neurons with wrappers 53 % (+12.5 ±3.6), 384 copies of the stack 51 %. The big brain was not measurably better than the small one with the same tricks.
* Not tested: whether a big brain would do better if it could be evolved or trained end to end instead of copied. The study can only say the 48-neuron brain is not the limit for copying; it cannot say big brains are no better.

## Where the 384 result led

All simulated. Scripts: `car-tune.ts`, `car-ood.ts`, `car-compass.ts`, `car-long.ts`; tables in `runs/car/tune/`, `ood.txt`, `compass.txt`, `long.txt`, `scale/stack768*.txt`.

* **Tuning the 384 brain by driving** (evolution strategies on its 1536 output numbers, 12 generations of 8 pairs x 20 drives): nothing. +1.4 ±2.5 on usual drives, -1.3 ±3.2 on the hard ones. Each generation's score swings between 0.50 and 0.70 because the drives differ, so with 20 drives per candidate the signal is below the noise.
* **16 more generations under the long rules** (200 s drives, no stall call-off, 8 pairs x 24 drives, starting from the generation-12 brain; `runs/car/tune/tune384long.txt`): still nothing. Exam against the start brain: usual -1.9 ±3.8 (86 % to 84 %), hard +1.3 ±6.2 (67 % to 68 %; the exam used a third of the earlier drive count, so the intervals are wide). 28 generations in all and no sign of progress, so tuning the readout of these neurons by evolution strategies with this noise level does not work.
* **Places it was not trained on** (lawns and pavements, 240 drives): room brain 76 %, small stack 83 %, 384 copy of the stack 80 %, tuned 384 79 %, 192 copy 69 %, 48 copy 51 %, 768 copy 30 % (21.7 % trapped). The 384 copy generalises as well as the 48-neuron teacher did; the 768 copy does not.
* **The data explanation for 768 failed**, and the real cause was found: 4x the data (194k moments, 99 % wheel fit) still gave 61 % (-12.3 ±3.1). The readout was being overfitted: the penalty was picked by how well it predicted the teacher's wheel on held-out moments, which always chose the weakest of the five options (1e-5), and a readout that predicts the wheel best open-loop is not the one that drives best.
* **The size threshold was a fitting artefact.** Same student, stronger readout penalty (relative to the data matrix's trace), copying the stack (teacher 73 %, 480 drives; `runs/car/scale/stackL2.txt`, `stack768l*.txt`, `stack1536l1e-2.txt`): 48 neurons 72 % (-0.9 ±3.2), 192 neurons 73 % (-0.2 ±3.0), 384 neurons 74 % (+0.8 ±2.9), 768 neurons 74-75 % (+1.4 to +2.1 ±3.0, penalties 1e-3, 1e-2, 1e-1), 1536 neurons 73 % (+0.6 ±2.9). Every size matches its teacher; none beats it. A fixed random 48-neuron layer plus a well-regularised readout is enough to copy this teacher, so the size curve in the table above measured the penalty, not the brain size. The same holds copying the room brain (teacher 69 %, `runs/car/scale/roomL2.txt`): 48 neurons 70 % (+0.7 ±3.1), 384 neurons 73 % (+3.8 ±3.1), 1536 neurons 71 % (+2.6 ±3.1). The +3.8 is about two intervals wide and one of three comparisons, so it is a hint that a regularised copy may slightly beat its teacher, not a finding. Whether bigger brains do better when trained end to end is still untested. The research that pointed here: ridge penalties are normally chosen by cross-validation, and the open-loop error is not the closed-loop score.
* **A bare compass direction** ("that way", no distance): a perfect compass +8.1 ±4.6, a noisy off-true compass with a drifting gyro +8.5 to +9.0, 40 % jammed +5.0 to +5.6, all against 66 % for exploring with no hint. Exact bearing and distance is +15.6 ±4.6. Raw, gyro-only and fused cannot be told apart at these settings; the errors used were mild (jam windows about 8 s). **Harsh errors** (`car-compass.ts --strong`, `runs/car/compass-strong.txt`, 240 drives, the stack, 66 % exploring with no hint): a compass about 57 degrees off with noise 0.25 a tick and a gyro drifting 0.002 rad a tick gives +1.0 ±5.0 (trusting it), +0.8 ±4.3 (gyro only) and +0.0 ±4.6 (gyro with the compass checked against it); the same jammed 70 % of the time +1.5, +1.5 and +2.7 (all ±4.7 to 5.0); a compass pointing almost backwards (3 rad off, jammed 40 %) -3.5 ±4.8, -0.6 ±4.9 and -2.5 ±4.6. So the hint's gain (+5 to +9 with mild errors) is gone once the bias is about 1 rad, and even a backwards compass does not cost a significant amount, because the hint only biases the map search and the brain still avoids and finds what it sees. Using a compass is safe; using one that is badly calibrated is pointless. The fused (gyro-checked) mode did not help or hurt at any setting. The hint works as a direction prior in the map search, not as a flag position: the first version planted a phantom flag and scored -26 to -34.
* **Lawns and pavements with the proper readout penalty** (240 drives; room brain 76 %): 48 neurons 79 %, 192 neurons 83 %, 384 neurons 85 %, 768 neurons 85 %, 1536 neurons 81 % (+2.5 to +8.5 ±4, against the room brain). The earlier 30 % at 768 was the weak-penalty artefact. The ordering is inside the intervals; there is no sign that bigger is better here either.
* **Stronger recurrence** (3 times the strength, 12 links a neuron instead of 6): 384 neurons 73 % (+0.0 ±3.0), 1536 neurons 75 % (+2.0 ±3.0) against the 73 % teacher, the same as without. The firing rate stayed at 17 to 18 %, so those links did not change much of what the neurons do; this does not show whether a net with real memory would help.
* **Is the benchmark measuring the wrong thing?** Partly. The 100 s limit costs about 18 points: the small stack finds 77 % in 100 s with the old rules and 95 % in 300 s without the stall call-off (the call-off alone costs about 2). The ranking between cars did not change, so earlier comparisons stand, but absolute scores are low because of the time limit. Final flags saturate with time, so speed to the flags (share found by 20, 50, 100 s) tells cars apart better than the final share. Longer flag memory (60 s), short-term map memory of 10 s, never forgetting looked-at places, and frontier search each gave 0 to -2 points at 300 s. Memory across trials gave nothing earlier.
* **Next threshold.** Not neurons: with the penalty fixed, copy quality is flat from 48 to 1536. What limits the car is its teacher (the hand-built stack around the evolved 48-neuron brain) and the sensing it is given. Candidates for a real jump: a different sort of input memory (the net sees only the current frame; membrane decay about 7 ticks), a teacher that can see more than the student, or training end to end.

**Roles, as the idea was put.** What this simulator can do is: a driver (the brain), a commander that sets the objective and the direction (the map captain plus compass hint), and a critic that notices stuck, circling or lost and overrides (the stuck check and escape logic). A turret and a loader have no job in a flag-finding task. For a pre-defined path, the planner and the docking code are the nearest thing to a "follow a route, then act" mode (not tested as a route-following task); exploring is the default; compass mode is the direction prior above. None of the roles has been tried as separate brains talking to each other; today they are one brain plus hand-written helpers.

## Camera speed and the stack

The 10 frames a second assumption does not carry the stack. With both cars on the same camera speed (240 drives, `scripts/car-fps.ts`, `runs/car/fps.txt`): 10 fps room brain 72 %, stack 74 % (+1.7 ±4.1); 7.5 fps 69 % vs 77 % (+8.8 ±4.5); 5 fps 68 % vs 71 % (+2.5 ±4.2). A slower camera costs both cars about 4 points from 10 to 5 fps, and the stack stays ahead at every speed. Web reports for the ESP32-CAM differ (about 10 fps in some projects, 5 fps at 320x240 stationary in another), so the real speed of your camera is still unmeasured.

## Are we measuring and improving the right thing?

What we want is a real car that finds the flag reliably without hurting itself. What we measure is the share of flags found in a simulated forest or flat within 100 s. The research and our own data point to these gaps:

* **Flags alone hide a price.** The small stack finds 4 points more flags than the room brain (usual drives) and 11.5 more on bad days, but it also knocks into things 2.6 times as often: 3.4 knocks a drive against 1.3, and 4.4 against 1.5 on bad days (`runs/car/final.txt`). The 384/768/1536 copies of the stack knock about as much as the stack (2.4 to 3.5). The fitness the tuner used (`worth` in `scripts/car-score.ts`) charges 0.008 a knock, so three extra knocks cost 0.024 against 0.04 for four flag points; whether that trade is wanted depends on the car, and it has not been decided. Navigation benchmarks report collisions as their own column for this reason, and one paper on discrete-action navigation says a policy should not be judged on a single measure.
* **The same drives were reused many times.** The exam drives of `car-scale.ts` (seeds 940 000 and 950 000), `car-final.ts` and `car-tune.ts` served for many comparisons, and the readout penalty that fixed the 768 brain (1e-2) was chosen after seeing exam results. That is mild adaptive reuse, not selection from hundreds of options, but it is the kind of thing the literature warns about. `scripts/car-audit.ts` re-runs the main contestants on fresh drives (seeds 8 000 000 and up) that no earlier choice saw.
* **A real test cannot see small gains.** With 30 real runs per car and about 70 % success, a 95 % interval is about ±16 points. To see a +4-point difference with 80 % power between two cars scored on different runs you need roughly 2000 runs each; a paired design (same start for both cars) needs far fewer but still hundreds. So the +3 to +8-point improvements in this document cannot be confirmed on a real car; only big effects (such as knowing the flag's distance, +15) and failures (trapped, knocking, brownout) can. Sequential tests (STEP, N-SCORE) can stop a real comparison early when the difference is large, and give finer scores than win/lose.
* **Simulator ranking can fail on a real car.** Papers on real-versus-simulated policy evaluation find that simulated success rates usually rank policies correctly when the simulator is calibrated, but agreement falls on precise or contact-heavy tasks (one benchmark: 0.96 correlation on general tasks, 0.74 across all). This simulator has not been calibrated against the ESP32 car, so every number here is a simulator ranking only.
* **Optimising a proxy harder can make the true objective worse.** The literature on proxy rewards (Goodhart's law in reinforcement learning) shows true performance rising and then falling as a proxy is optimised harder. Our 28 tuning generations found nothing, so there was nothing to over-optimise, but selecting among 18 ideas on a flag share is the same risk in a mild form; the screen/confirm/stack split on separate drives is the guard against it.
* **Three or five runs are too few.** Papers on reinforcement-learning evaluation (Henderson et al.; Colas et al.; Agarwal et al.) show that results from a handful of runs mislead, and recommend interval estimates and bootstrap intervals. We use paired intervals over 240 to 720 drives per line, which is in line with that; single-digit "quick" runs in this repository are only smoke tests.
* **The time limit and the stall rule shaped the scores** (see the long-horizon audit above): 100 s costs about 18 points, and speed to the first flag separates cars better than the final share.


**Fresh-drive audit** (`scripts/car-audit.ts`, `runs/car/audit.txt`; 200 usual and 120 bad-day drives from seeds nobody had chosen on; differences are against the room brain on the same drives):

| | usual: flags | usual: first flag by 20 / 100 s | usual: knocks | bad days: flags | bad days: knocks |
|---|---|---|---|---|---|
| room brain alone | 70 % | 59 % / 86 % | 2.0 | 50 % | 1.2 |
| hand-written explorer in the stack's wrappers | 64 % (-6.3 ±5.1) | 54 % / 80 % | 9.4 | 45 % (-4.2 ±5.4) | 9.1 |
| small stack | 74 % (+3.8 ±5.6) | 56 % / 89 % | 3.7 (+1.7 ±1.1) | 57 % (+7.9 ±5.6) | 3.1 |
| 48-neuron copy of the stack | 74 % (+3.8 ±5.2) | 52 % / 92 % | 3.6 | 53 % (+2.9 ±6.7) | 3.3 |
| 384-neuron copy | 76 % (+5.5 ±5.5) | 56 % / 89 % | 3.3 | 59 % (+9.2 ±5.4) | 3.4 |
| 1536-neuron copy | 76 % (+5.8 ±4.8) | 57 % / 89 % | 3.5 | 55 % (+5.8 ±5.2) | 4.6 |

* The stack's gain holds on fresh drives (+3.8 usual, +7.9 bad days) and the copies of every size sit with it; no size stands out. The size ordering is within the intervals.
* The evolved brain does add something: the hand-written explorer in the same wrappers scores 6 points lower and knocks 9 times a drive. The stack still knocks more than the room brain on its own (+1.7 ±1.1), so the gain in flags does cost collisions.
* First flag by 20 s is about the same for every car (52 to 59 %), so the stack's extra flags come late (by 100 s: 89 % against 86 %), not from a faster start.

## Bigger brains up to 4096 neurons, success filtering, and hybrids (15 December)

**Size, once more, with the penalty fixed (1e-2).** Copies of the stack on 36 drives x 3 rounds, exam on fresh drives, against the 73 % teacher: 384 neurons -0.7 ±2.9 (success-filtered, below), 1536 +0.6 ±3.0 (success-filtered), **1920 neurons (the fly's 40-fold expansion) 74 %, +0.8 ±3.0**, **4096 neurons 72 %, -0.5 ±3.2** (3.7 and 16.9 million multiply-adds a tick; 4096 took 75 minutes to learn against 2 for 48 neurons). On lawns and pavements nobody trained on (240 drives, room brain 76 %): 4096 neurons 80 % (+4.0 ±4.2), against 384 neurons +8.3 ±3.7, 768 +8.5 ±4.1, 1536 +5.0 ±4.0. Nothing grows with size from 48 to 4096; there is no exponential effect to find on this task. The copy equals its teacher at every size, and what limits the car is the teacher.

**Success-filtered copies** (`car-scale.ts --success=0.2`: a drive that finds no flag counts one fifth as much when the readout is fitted; the one idea tried for beating the teacher): 384 neurons 72 %, -0.7 ±2.9; 1536 neurons 73 %, +0.6 ±3.0. No gain. Single run each, so a small effect could be hidden.

**Hybrids of the stack and the room brain** (`scripts/car-hybrid.ts`, `runs/car/hybrid.txt`; 160 usual and 100 bad-day drives from seeds 9 000 000 and up, paired intervals; the `mix` driver in `car-controllers.ts` blends voices, optionally gated by how close something is ahead):

| | usual: flags | usual: knocks | bad days: flags | bad days: knocks |
|---|---|---|---|---|
| room brain alone | 68 % | 1.6 | 48 % | 1.9 |
| stack (twin + wrappers) | 77 % (+8.8 ±5.7) | 2.8 | 54 % (+6.0 ±7.4) | 2.5 |
| room brain + wrappers, no twin | 72 % | 3.2 | 54 % | 3.7 |
| room brain + twin, no wrappers | 66 % | 2.1 | 44 % | 1.5 |
| 2/3 room brain, 1/3 twin, wrappers | 74 % | 3.4 | 56 % | 3.5 |
| stack when clear, room brain alone near things, wrappers | 73 % | 3.8 | 53 % | 3.5 |
| the same gate, no wrappers | 68 % | 1.6 | 43 % | 1.3 |
| stack averaged with its 384-neuron copy | 75 % | 3.0 | 50 % | 4.0 |
| copy when clear, room brain alone near things | 69 % | 3.2 | 55 % | 4.0 |

* **The extra knocks come from the wrappers** (sense memory, map captain, stuck check): +1.6 and +1.9 knocks a drive. The twin adds about +0.5 and no flags. The flag gain also comes from the wrappers: without them the stack scores like the room brain.
* **No hybrid beat the stack on flags**; all those with wrappers sit within ±6 points of it and knock as much or more. Handing control to the room brain near things did not remove the knocks, because the wrappers keep steering the car toward places where knocks happen. The gate without wrappers is just the room brain.
* So the choice is a trade between 5 to 9 points more flags (best case) and about 1.5 more knocks a drive, not something a mix escapes. Gate thresholds (0.3 to 0.7 clearance) were not tuned, and mixing in the hand-written explorer was not tested.

### Which wrapper does what, and cutting the knocks (15 December, `scripts/car-wrappers.ts` and `car-wrappers2.ts`)

The hybrids showed that the wrappers carry both the flag gain and the extra knocks, so they were taken apart on fresh drives (first round 160 usual and 100 bad-day drives, seeds 10 000 000 and up; `runs/car/wrappers.txt`). Differences are paired against the stack on the same drives.

| Stack with a change | usual: flags | usual: knocks | bad days: flags | bad days: knocks |
|---|---|---|---|---|
| room brain alone | 72 % | 1.8 | 41 % | 2.6 |
| the stack | 78 % | 3.6 | 51 % | 4.0 |
| without the map captain | 74 % (-3.8 ±6.1) | 3.1 | 50 % | 3.1 |
| **without the stuck check** | 84 % (+5.9 ±5.5) | **19.2** | 61 % (+10.5 ±7.7) | **26.2** (trapped 8 to 14 %) |
| knock: stand still 0.3 s | 79 % | 4.6 | 52 % | 3.5 |
| knock: back off 0.4 s | 78 % (-0.3 ±4.1) | 2.3 (-1.3 ±0.9) | 50 % | 2.9 |
| knock: mark the map ahead | 78 % | 3.7 | 52 % | 4.1 |
| relaxed shield (throttle cut 0.3 x closeness squared) | 78 % | 3.1 | 56 % (+5.0 ±6.0) | 3.8 |
| strict shield (0.7) | 75 % | 2.0 (-1.6 ±1.3) | 53 % | 6.7 (+2.7 ±3.4) |
| escape state machine | 74 % | 5.5 | 56 % | 6.9 |

* The stuck check is what keeps knocks and trapping down. Without it the car finds 6 to 10 points more flags but knocks 19 to 26 times a drive (the flags are bought by pushing against things). The map captain adds about 4 flag points and 0.5 knocks.
* Backing off for 0.4 s after the accelerometer feels a knock kept the flags and cut the knocks; the strict shield cut them on usual days but not on bad days; a relaxed shield and standing still did not help consistently; the escape state machine and its sonar bumper made knocks worse.
* This fits shielded navigation papers: a strict shield cuts collisions but can freeze or misfire the robot, and a gentle one keeps success. Source: [shielded RL for mobile robot navigation under actuation uncertainty](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=7726778).

The options were picked after seeing round one, so they were re-run on drives nobody had seen (240 usual and 140 bad-day, seeds 11 000 000 and up; `runs/car/wrappers2.txt`):

| | usual: flags | usual: knocks | bad days: flags | bad days: knocks |
|---|---|---|---|---|
| room brain alone | 73 % | 1.3 | 41 % | 2.1 |
| the stack | 78 % (+5.2 ±4.6) | 3.7 | 53 % (+12.1 ±6.1) | 4.8 |
| **stack + back off after a knock** | 77 % (-1.3 ±3.6) | **2.7 (-1.0 ±0.8)** | 54 % (+0.4 ±3.5) | **2.5 (-2.4 ±1.0)** |
| stack + relaxed shield (0.3) | 79 % (+0.8 ±3.9) | 3.0 | 51 % (-2.5 ±4.9) | 3.8 |
| back off + relaxed shield | 76 % (-2.5 ±4.0) | 2.1 (-1.6 ±0.9) | 50 % (-3.2 ±5.0) | 2.4 |
| back off + middle shield (0.5) | 75 % (-3.1 ±4.4) | 1.8 (-1.9 ±0.9) | 50 % | 2.6 |
| back off + strict shield (0.7) | 75 % (-2.9 ±4.4) | **1.1 (-2.5 ±0.8)** | 51 % (-2.5 ±5.5) | 2.2 (-2.7 ±1.4) |

* **Backing off after a knock holds up.** It keeps the stack's flags (77 against 78 %, 54 against 53 %) and cuts the knocks by 1.0 (usual) and 2.4 (bad days) a drive, to about the room brain's level (+0.4 ±1.0 on bad days). It is the one change that gives the stack's flags with the room brain's care, and it costs nothing in the simulator.
* A shield on top of it cuts the knocks further (1.1 a drive, below the room brain) but costs about 3 flag points (inside the intervals, but consistent in sign). Which of the two matters more is a choice for the real car; the shield alone did not help on bad days.
* It needs the accelerometer to feel the knock (the BMI160 on hand could do it; the simulator's knock detector is assumed ideal). How a real knock reads on the car's sensor has not been measured, so this is a simulator result.

### How good must the knock detector be? (`scripts/car-knock.ts`, `car-knock2.ts`; `runs/car/knock.txt`, `knock2.txt`)

The back-off result assumes the accelerometer reports 85 % of real collisions and gives false alarms only on rough ground (0.002 x roughness a tick). Reports on bump detection with accelerometers say that spikes can be hard to tell from sensor noise, that motor and chassis vibration is the main false-alarm source, and that checking against the commanded motion helps ([Pybricks discussion on detecting collisions](https://github.com/orgs/pybricks/discussions/244), [collision detection for a mobile robot with logistic regression](https://stubber.math-inf.uni-greifswald.de/~ebner/resources/uniG/collisionDetectionICINCO.pdf), [intelligent detection of bumps in a mobile robot](https://www.researchgate.net/publication/221258018_Intelligent_Detection_of_Bumps_in_a_Mobile_Robot)). So the detector was made worse (240 usual and 140 bad-day fresh drives, seeds 12 000 000 and up; stack + back off after a knock; differences against the stack without any knock reaction):

| Detector | usual: flags | usual: knocks | bad days: flags | bad days: knocks | stuck seconds (usual / bad) |
|---|---|---|---|---|---|
| no reaction to knocks (the stack) | 76 % | 3.2 | 53 % | 4.0 | 2.9 / 8.1 |
| as modelled (85 % caught) | 75 % (-1.5 ±3.2) | 2.1 | 53 % (0.0 ±3.6) | 2.3 | 3.3 / 8.3 |
| catches 50 % | 77 % (+0.6 ±3.0) | 2.0 | 51 % (-1.8 ±3.2) | 2.9 | 3.3 / 8.2 |
| catches 25 % | 76 % (-0.4 ±2.8) | 2.6 | 51 % (-1.4 ±3.7) | 3.3 | 3.3 / 8.1 |
| 85 %, a false alarm every 3 s | 72 % (-4.6 ±4.1) | 1.5 | 41 % (-12.1 ±5.9) | 1.8 | 7.2 / 14.6 |
| 85 %, a false alarm every second | 61 % (-15.4 ±4.4) | 1.2 | 33 % (-20.4 ±6.0) | 1.2 | 11.2 / 19.8 |

* **A weak detector is fine; a jumpy one is not.** A detector that catches only a quarter of real knocks still cuts knocks (2.6 against 3.2) at the same flags. False alarms cost flags directly: one every 3 s gives up the stack's whole advantage over the room brain on bad days, one every second puts the car below the room brain (61 % against 70 %), because each false alarm is a 0.4 s reverse.
* **A gate recovers part of it** (`knockGate` in `memory`: a knock counts only if the front looks at least that blocked and the car is driving; 200 usual and 120 bad-day fresh drives, seeds 13 000 000 and up). With a false alarm every 3 s: ungated 71 % (usual) and 45 % (bad), gate 0.6 70 % and 47 %, **gate 0.8 72 % and 48 %**, stuck seconds 6.8 down to 4.4 on usual days. With a false alarm every second: gate 0.6 63 % and 34 %, gate 0.8 67 % and 37 % (ungated 61 % and 33 %). The gate with a clean detector costs nothing (73 % and 54 % at 0.6). So the gate removes some false alarms and not all: it is worth having and does not replace a quiet sensor.
* **What the real car needs:** the BMI160 mounted away from the drive motors, a threshold set from a log taken while driving freely (the false-alarm rate is the number to measure; below about one every 10 s the simulator says back-off pays), and the gate on. Not measured on hardware.

### Do the brains survive 8-bit weights? (`scripts/car-quant.ts`, `runs/car/quant.txt`)

The memory figures in this document assume the weights are stored in 8 bits (a 384-neuron brain is 157 KB that way). Each weight array was rounded to a symmetric grid with its own scale (one per output for the output weights) and the brains were run on 200 usual and 120 bad-day fresh drives (seeds 14 000 000 and up), against the same brain in floating point. The neuron arithmetic (threshold, leak, sums) stayed in floating point, so this tests the stored weights only.

| | usual: flags | bad days: flags |
|---|---|---|
| room brain, floats | 69 % | 45 % |
| 8 / 6 / 4-bit weights | 69 / 70 / 68 % | 43 / 45 / 46 % |
| 48-neuron copy, floats | 73 % | 60 % |
| 8 / 6 / 4-bit weights | 73 / 71 / 70 % | 58 / 55 / 54 % |
| 384-neuron copy, floats | 76 % | 56 % |
| 8 / 6 / 4-bit weights | 75 / 73 / 75 % | 56 / 55 / 56 % |

Every difference from floats is inside its 95 % interval (about ±4 to 6 points); the 48-neuron copy at 4 bits on bad days (-6.3 ±6.0) is the largest and the one to watch. Knocks, stuck time and trapping did not change either. So 8-bit weights cost nothing measurable, and the 4-bit rows suggest the stored weights are not what limits accuracy. This does not cover fixed-point arithmetic inside the neuron (a 16-bit membrane, integer leak) or an ESP32 running it, which have not been built.

### Does the copies' membrane leak matter? (`scripts/car-scale.ts --leak=`, `runs/car/scale/stackLeak*.txt`)

A 2025 paper reports that the leak constant matters for spiking obstacle avoidance ([On the Importance of Neural Membrane Potential Leakage](https://arxiv.org/pdf/2507.09538), read as an abstract only). The copies use a fixed leak of 0.86 (a voltage keeps 86 % of itself each tick, about 7 ticks of memory). `src/core.ts` now accepts an optional per-network `leak` (default unchanged, 76 core tests pass). Copies of the stack were retrained at other leaks, everything else as before (3 DAgger rounds of 36 drives, penalty 1e-2, same 48 check drives and exam against the 73 % teacher):

| leak | 48 neurons vs teacher | 384 neurons vs teacher | cells firing |
|---|---|---|---|
| 0 (no memory) | +0.8 ±3.2 | +0.9 ±3.0 | 50 % of ticks |
| 0.5 | -0.9 ±3.1 | +1.7 ±3.1 | 42 % |
| 0.86 (default) | -0.9 ±3.2 | +0.8 ±2.9 | 18 % |
| 0.93 | -0.8 ±3.0 | +1.8 ±2.7 | 10 % |
| 0.97 | -5.3 ±3.3 | +0.4 ±3.1 | 4-5 % |

* Leak does not matter for these copies. From 0 to 0.93 every result is inside its interval and none beats the teacher. A copy with no membrane memory at all (leak 0) does as well, so the copies are not using the voltage as a memory; the stack's wrappers already carry the memory (sense memory, map, stuck check).
* The one real effect is at leak 0.97 with 48 neurons: -5.3 ±3.3, just outside zero. Cells fire only 5 % of ticks there and the readout explains only 87 % of the teacher's wheel (92-95 % elsewhere), so too little signal gets through. The 384-neuron copy at the same leak is fine.
* This tests the copies' own leak while the teacher keeps 0.86. It does not test evolving the leak or giving each neuron its own, which is where the paper's claim could still apply.

### What the forums and papers say (15-16 December search)

Forum material on tiny spiking racers is thin; no hobby thread on small SNNs driving a track turned up. The nearest hobbyist writing is the Donkey Car / DIY Robocars community, read as search results, not studied in depth:

* Winning laps there came from simple baseline models on carefully collected data; stacked frames, LSTMs, other architectures and RL fine-tuning made little difference, and write-ups credit data quality. This matches the findings above (size 48 to 4096, success filtering and hybrids add nothing).
* A DAgger-style setup (the model drives, an expert corrects) cut interventions from 23 to 2 in one simulator project. The copies here train in the same way.
* Real-car pitfalls reported: lighting changes, lag at speed, and the same steering command giving different angles. Since the copies learn commanded values, steering repeatability is worth measuring on the real car.
* Evolved Izhikevich racing controllers exist (TORCS work). Nothing found was tested on held-out tracks, none was a spiking-network imitation learner on a small real car, and no ESP32 fixed-point leaky-neuron implementation turned up.

Sources (all read as search results or abstracts, not in full):
[Henderson et al., Deep RL that Matters](https://arxiv.org/pdf/1709.06560), [Colas et al., How Many Random Seeds?](https://arxiv.org/pdf/1806.08295), [Agarwal et al., statistical precipice](https://arxiv.org/pdf/2108.13264),
[Goodhart's law in RL (ICLR 2024)](https://proceedings.iclr.cc/paper_files/paper/2024/file/6ad68a54eaa8f9bf6ac698b02ec05048-Paper-Conference.pdf), [defining reward hacking (NeurIPS 2022)](https://proceedings.neurips.cc/paper_files/paper/2022/file/3d719fee332caa23d5038b8a90e81796-Paper-Conference.pdf),
[SIMPLER: simulated evaluation of real policies](https://arxiv.org/pdf/2405.05941), [Is your imitation policy better than mine? (STEP)](https://arxiv.org/html/2503.10966v4), [Beyond binary success (N-SCORE)](https://arxiv.org/pdf/2603.13616),
[Robot learning as an empirical science](https://arxiv.org/pdf/2409.09491), [test-set reuse and adaptive overfitting](https://arxiv.org/pdf/1905.10360), [Optimal regularization can mitigate double descent](https://arxiv.org/pdf/2003.01897),
[Dasgupta et al., the fly's hashing circuit (50 to 2000 cells)](https://www.its.caltech.edu/~jkenny/nb250c/papers/Dasgupta-2017.pdf), [learning by cheating](https://arxiv.org/pdf/1912.12294),
[forum: magnetometer near motors](https://forum.arduino.cc/t/hmc5883l-compass-outputting-things-i-do-not-understand/1143684), [self-driving RC car compass calibration](https://sites.google.com/site/wayneholder/self-driving-rc-car/calibrating-the-compass).

## Not built yet

* A program that runs calibration, driving and docking on the real car: reading the sensor board, taking camera frames, sending
  motor commands. The pieces are written as plain functions with a "one step in, one command out" shape for this.
* Finding the marker card in real frames for docking (the detector exists, the connection does not).
* The brain on the ESP32-CAM itself. It fits (about 70 KB for the camera network and 14-100 KB for a brain, against 520 KB of
  memory plus PSRAM), but the code is not written, so today a computer does the thinking.
* Running the sensor board's firmware. `firmware/sensor-hub/sensor-hub.ino` compiles for a generic ESP32 (23 % of its
  program space) but has not been run with the sensors attached.
* What the camera really sees. Training uses the true distances with noise added; a real camera in a real room will do worse, by
  an amount nobody has measured.

## Suggested order for the build

1. Wire the car as drawn, plus the sensor board. Check each sensor alone: sonar, laser, gyro, camera.
2. Write the live link (computer reads the sensors and camera, sends motor commands). Test with the wheels off the ground.
3. Run the calibration facing a wall.
4. Drive with the trained brain in an open, soft-edged space, hand near the switch.
5. Build the bay, teach it, dock.
