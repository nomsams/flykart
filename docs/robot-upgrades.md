# Robot upgrades for FlyKart Evolve

Evolve's "upgraded" robot (`UPGRADED_KIT` in `src/evolve/reality.ts`, the page's **Robot** setting, `--kit=upgraded`) adds three
cheap parts to the ESP32-CAM robot of this repository. Each was measured in simulation to matter (README, "Where the flags are
lost" and "Living in one place"). None of them has been built or tested on the real robot yet: this page says what the simulation
assumes, so the hardware can be made to match it, or the simulation corrected to match the hardware.

| Part | What it gives | What the simulation assumes | Measured effect in simulation |
|---|---|---|---|
| Pink-blob detection on the camera's 160 x 120 frame (software only) | The flag found 3.3 times as far away | `flagDetectScale` 3.33; the size is still reported on the 48 x 24 scale | Perfect-map search ceiling 53 % -> 76 % of flags; everyone sees about twice as many flags |
| A MEMS gyro (MPU-6050, BMI160 or similar, I2C) | The heading change since the start | Random walk of 0.0016 rad per tick (about 3 degrees a minute once the bias is calibrated at rest) | Dead reckoning was off by 24-67 degrees after 30 s without it |
| An optical-flow floor sensor (PMW3901-type, SPI) | True speed over the floor, so the robot knows when it is not moving | Speed input = true speed x (1 + 6 % noise) | Ends the "sitting still and believing it is moving" failure; with the escape turn, the water reflex and the map captain, 63-70 % -> 78-86 % of flags in 5 minutes |

## The lean robot: camera and sonar only

The lean robot (`LEAN_KIT`, the Evolve page's **Robot · Lean ESP32-CAM**, `--kit=lean`, and the 3D habitat's **Set up lean robot**)
adds nothing to the ESP32-CAM robot. It keeps the camera and the HC-SR04, and asks only that the camera runs at QQVGA, one
step above the OV2640's smallest frame. The sonar is its bumper:

* **Camera: QQVGA, 160 x 120, RGB565** (38,400 bytes a frame). The pink-blob flag detector reads this frame, so the flag is found
  3.3 times as far as in the 48 x 24 frame; the clearance network reads a 48 x 24 copy shrunk from it, as before. RGB565 needs no
  JPEG decoding. A frame of 96 x 96 would be the smallest, but square, and half the width for the flag.
* **HC-SR04** as before.
* **No collision sensor.** The sonar already tells the brain what is close (inputs 17 and 18), and the camera tells the front-end
  when the way ahead is blocked. A real bumper switch (a normally open microswitch behind the front bumper, GPIO33 and GND, read with
  the internal pull-up) is an option in the 3D habitat's wiring and in Evolve's `bumper` setting, but the lean robot does not have one.
* **No gyro, no optical-flow sensor**: the robot's speed and its position come from its own motor commands, as on the robot as
  built. The older escape turn (reverse and forward three times) stays off for this robot: it needs a speed measurement.
* **Back-out reflex (the default).** When the camera's front is blocked and the robot is not moving, it reverses for 24 ticks, steering
  toward the open side the brain's input 15 points to, and hands the wheel back. Measured best on this robot.
* **Optional: an escape state machine with the sonar as the bumper, and a memory of the last turn** (`smartEscape`, the Evolve page's
  checkbox, `--smart-escape`, the 3D panel's **Escape** choice; `src/evolve/escape.ts`). It is here to compare, and it did not
  help; see below.

### The escape state machine

```mermaid
stateDiagram-v2
  [*] --> DRIVE
  DRIVE --> BACK: camera front blocked and not moving\nor water ahead\nor sonar pressed for 0.5 s while driving
  BACK --> DRIVE: 24 ticks of reverse done\n(then a veer of 30 ticks)
  state DRIVE {
    [*] --> watching
    watching: the brain drives\nsteering average kept\nsonar press counted
  }
  state BACK {
    [*] --> reversing
    reversing: reverse 0.7\nnose swings toward the side chosen below
  }
```

* **Which side.** Something in front (camera front above 0.6, or a sonar echo closer than half its range): the open-heading hint.
  Nothing in front but stuck: away from the side the robot had been turning toward (a slow average of its steering while driving
  forward; "I was turning left, so the left front corner is caught, so swing right"). The `toward` setting swings the other way.
* **Sonar as the bumper.** The HC-SR04 cannot hear closer than 2 cm, so a robot pushing against a wall hears a very close echo and
  then nothing. A close echo (under about 15 cm), or silence after one until a farther echo comes, while the robot drives forward,
  is a press; held for half a second it triggers the back-out. A graze or open-space silence does not.
* **Veer.** After the back-out, for a second the brain's mission input is a waypoint at the edge of its view on the escape side, so
  the brain itself steers out round whatever it sees. (A first version drove its own forward arc and went straight back into the
  obstacle.) `escalate` (the second try goes to the other side, the third is longer) is off: it sent the robot toward the obstacle.
* **Kart and robot reverse differently.** Evolve's kart turns the other way round when it reverses; the 3D robot (skid steer: yaw is the
  difference of the wheel speeds) turns the same way. The same reverse-and-steer command (+0.5) turns the kart by -0.48 rad and the
  3D robot by +0.88 rad. The 3D pilot flips the steering while reversing (`kartToSkidSteer`) so a brain's own reverse and the
  reflex's swing the way they were bred to.
* **What it cannot see.** A robot caught by its flank (a corner or a bush beside the body, after a turn) with nothing in front
  shows nothing to the camera or the sonar, which look ahead, and a robot without a speed measurement cannot tell that it is not
  moving. No trigger in this machine fires for that case; it only helps once something else has noticed.

* **The map captain on 16 px map cells** (17.6 cm), so its maps fit in the ESP32's own RAM.

### Pinout (AI-Thinker ESP32-CAM)

| Signal | GPIO | Notes |
|---|---|---|
| L298N IN1 / IN2 (left wheels) | 12 / 13 | ENA jumper fitted; PWM on the direction inputs. GPIO12 must not be pulled high at boot. |
| L298N IN3 / IN4 (right wheels) | 14 / 15 | ENB jumper fitted. |
| HC-SR04 TRIG | 2 | Boot strap pin: check the level at power-up. |
| HC-SR04 ECHO | 4 (through a divider: 10 k to the pin node, 15 k to GND) | 5 V echo to a 3.3 V input; GPIO4 also drives the flash LED. |
| (free) | 33 (status-LED solder pad) | The only free input left: the place for an optional bumper switch (remove the red LED or its resistor first), or for a flow or gyro board over a second microcontroller. |
| Camera | onboard ribbon | XCLK 0, SIOD 26, SIOC 27, D0-D7 5/18/19/21/36/39/34/35, VSYNC 25, HREF 23, PCLK 22, PWDN 32. |
| PSRAM | 16, 17 | Reserved on this board. |

The 3D habitat draws this as its connection map (**Pinout & wires**). It also has the optional bumper switch as its own
component, and checks it (a bumper on a pin already in use is an error; GPIO33 gives the LED-pad note).

### The camera's field of view

FlyKart Evolve, and the clearance network of the 3D habitat, assume a **104-degree** camera. The stock OV2640 lens is about 66
degrees, so the lean robot needs a wide-angle OV2640 module (they are sold with 100 to 160-degree lenses; anything other than
104 changes what the brain sees, so either fit a lens close to it or breed against the lens you have). The 3D habitat's own
default was 66 degrees, which did not match its own clearance network; its lean preset sets 104.

### Budget on the ESP32 (counted from the code, not measured on a robot)

| Part | Memory | Work |
|---|---|---|
| Camera frame, QQVGA RGB565 | 38 KB | captured by the camera driver |
| Pink-blob detector | a 19 KB mask and a fill stack | 19,200 pixel tests and one flood fill a frame |
| Clearance network (48 x 24, three 3 x 3 convolutions) | 18 k weights, 70 KB as float32 | 0.19 M multiply-adds a frame |
| Spiking brain (19 -> 48 -> 4) | 3.5 k weights, 14 KB | at most 3.4 k multiply-adds a tick; only spiking neurons are summed |
| Map captain, 16 px cells (96 x 96) | 81 KB with 8-bit occupancy and belief and 16-bit distances | a breadth-first search of 9,216 cells every third of a second |
| Map captain, 8 px cells (191 x 191) | 321 KB: needs the PSRAM | the same on four times the cells |

At a conservative 50 million multiply-adds a second (single-precision on a 240 MHz ESP32), the network and the detector take a few
milliseconds a frame, so the frame rate is set by the camera, not by the thinking. The simulation assumes 5 to 10 frames a second
(the 3D habitat 10); faster is better but has not been needed. The lean robot's parts come to about 220 KB, which should fit in the ESP32's internal RAM
(not tried); the AI-Thinker's 4 MB PSRAM is there for the camera's frame buffers and as a fallback.

### Measured (FlyKart Evolve, first visits to stages 2-6 with five minutes, 12 trials a stage; and living in one place)

See the README section "The lean robot" for the table and what each version of the bumper did.

## Laser and gyro: the "sensors" robot

`SENSOR_KIT` (the Evolve page and 3D habitat's **Laser + gyro**, `--kit=sensors`) is the lean robot plus a forward time-of-flight
laser and a BMI160. It is simulated; **none of it has run on the real robot**, and the live link from these two sensors to the
program that drives the car is not built.

### Parts

* **Laser.** The listing (a 2-400 cm "IIC TTL" waterproof module) matches the DYP-R01 family. Check which one arrived: only the
  **CW** variant is I2C (UW and TW are UART, GDW is a switch output). The simulation assumes a 19 degree beam, a reading 15 times
  a second, about 2.4 m of range on white and 1 m on black, and less in sunlight.
* **Mounting: facing FORWARD**, level, next to the sonar, about 6.5 cm above the floor and 12 cm ahead of the centre, with nothing
  of the car in its beam.
* **BMI160.** Flat and rigidly fixed, near the centre. Only the yaw rate is used, plus knocks from the accelerometer.
* **SW-420 vibration module: leave it out.** The BMI160 already feels knocks.

### Wiring: a second board

The ESP32-CAM has no free pins for an I2C bus: GPIO1/3 carry the USB serial link that brings the brain's commands, and the others
drive the motors, the sonar and the camera. (An earlier suggestion to use GPIO1/3 was wrong.) Put both sensors on a small second
3.3 V board (ESP32 or RP2040) with its own USB cable, or one wire from its TX into the ESP32-CAM's GPIO33.
`firmware/sensor-hub/sensor-hub.ino` reads both and prints one line 30 times a second; **it compiles for a generic ESP32 but has not run on hardware**.

| Laser wire | Connect to |
|---|---|
| red | 3.3 V (the I2C level follows the supply; reversing red and black destroys it) |
| black | GND |
| yellow (printed RX) | SCL |
| green (printed TX) | SDA |

SDA and SCL need 3-10 k pull-ups to 3.3 V (many BMI160 boards already carry them).

### Calibrating a car

`calibrate` in `src/evolve/body.ts` takes about half a minute. Put the car facing a pale wall about a metre away, out of direct
sun, with half a metre free on both sides. It stands still (gyro zero), raises the motor duty until it moves, drives toward the wall
and back at two duties (dead zone and speed), then arcs right and left (steering strength and side pull). It says when it failed.
It runs against the simulated car only: to run it on the real one, something has to pass its motor commands to the ESP32-CAM and
the hub's lines back, which is not written yet.

### What the software does with them

* **Laser filter.** Predicts the next reading from the car's own motion. One or two jumps (an edge, something crossing) are ignored,
  three that agree are accepted as something new. A distance changing in a way the car's motion cannot explain is a moving object:
  it is kept out of the speed estimate, and the car waits while one comes at its nose.
* **Body model.** Predicts the next turn and speed from the motor command, compares with the gyro and the laser, and corrects:
  it adjusts its estimate of this body, scales the command to suit, slows down for a while when the body stops behaving as
  learned, and backs out when it should be moving and is not.

## Things to check before buying

* **Pins.** The ESP32-CAM has few free GPIOs once the camera is running, and the SD-card pins are shared. An I2C gyro and an SPI
  flow sensor together may not fit; a second small microcontroller that reads both and sends the numbers over UART, or an
  ESP32-S3 camera board with more free pins, avoids the problem. This has not been tried.
* **Flow sensor height.** PMW3901-type sensors are made for drones and need a minimum distance to the floor (check the datasheet of
  the module you buy); on a low kart it may need a lens or a mount that raises it. Its reading in counts must be calibrated to
  speed against a measured run (the robot page's floor-mark calibration can be reused for that).
* **Gyro bias.** Calibrate the bias while the robot stands still at the dock before every trial; the simulated 3 degrees a minute
  assumes that.
* **Memory.** The map captain keeps four grids of 191 x 191 cells (occupancy, searched, belief, distances; about 0.5 MB as floats).
  That needs the ESP32-CAM's PSRAM, or 8-bit grids.

## The flag detector in C

This mirrors `src/evolve/flag-detector.ts`, which is unit-tested; the C has not been compiled for the ESP32. It expects an RGB565
frame at 160 x 120 (`PIXFORMAT_RGB565`, `FRAMESIZE_QQVGA` in esp32-camera) and writes the two numbers the brain reads.

```c
#include <stdint.h>
#include <math.h>

#define W 160
#define H 120
#define HFOV (104.0f * 3.14159265f / 180.0f)
#define MIN_PIXELS 22               /* 2 pixels at 48 x 24, scaled to 160 x 120 */

static uint8_t mask[W * H];         /* 0 not pink, 1 pink, 2 visited */
static int32_t stack_[W * H];

static int is_pink(int r, int g, int b) {  /* r, g, b in 0..255 */
  int sum = r + g + b;
  if (sum < 90) return 0;                  /* too dark to judge */
  return r * 100 > 45 * sum && g * 100 < 20 * sum && b * 100 > 20 * sum && b < r;
}

/* frame: RGB565, high byte first (check this against your camera driver: some deliver the two bytes swapped). Writes bearing (units of pi, + right) and size (48 x 24 scale).
   Returns 1 when a flag is seen, 0 otherwise (then bearing = size = 0). */
int detect_flag(const uint8_t *frame, float *bearing, float *size) {
  for (int i = 0; i < W * H; i++) {
    uint16_t p = (uint16_t)(frame[2 * i] << 8 | frame[2 * i + 1]);
    int r = ((p >> 11) & 31) * 255 / 31, g = ((p >> 5) & 63) * 255 / 63, b = (p & 31) * 255 / 31;
    mask[i] = is_pink(r, g, b);
  }
  int best = 0; long best_sum = 0;
  for (int i = 0; i < W * H; i++) {
    if (mask[i] != 1) continue;
    int top = 0, count = 0; long columns = 0;
    mask[i] = 2; stack_[top++] = i;
    while (top > 0) {
      int p = stack_[--top], x = p % W, y = p / W;
      count++; columns += x;
      if (x > 0 && mask[p - 1] == 1) { mask[p - 1] = 2; stack_[top++] = p - 1; }
      if (x < W - 1 && mask[p + 1] == 1) { mask[p + 1] = 2; stack_[top++] = p + 1; }
      if (y > 0 && mask[p - W] == 1) { mask[p - W] = 2; stack_[top++] = p - W; }
      if (y < H - 1 && mask[p + W] == 1) { mask[p + W] = 2; stack_[top++] = p + W; }
    }
    if (count > best) { best = count; best_sum = columns; }
  }
  if (best < MIN_PIXELS) { *bearing = 0; *size = 0; return 0; }
  float column = (float)best_sum / best, scale = W / 48.0f;
  float normalised = (column + 0.5f) / W * 2.0f - 1.0f;
  *bearing = atanf(normalised * tanf(HFOV / 2)) / 3.14159265f;
  float s = sqrtf(best / (scale * scale) / (48.0f * 24.0f)) * 4.0f;
  *size = s > 1.0f ? 1.0f : s;
  return 1;
}
```

The 48 x 24 frame for the clearance network stays as it is; this detector only replaces the flag inputs (0 and 1). Colour is
judged by each channel's share of the brightness, so it should hold in dim light, but the thresholds were chosen for the simulated
pennant (#ff3399) and need checking against the real pennant under the robot's camera with its white balance.

## The rest of the front end

The other parts in front of the brain (`src/evolve/sense-memory.ts`: remembered flag, back-out reflex, stuck check, dead-zone
compensation, water reflex, escape turn; and `src/evolve/map-captain.ts`) are plain arithmetic on the brain's inputs and the
gyro and flow readings, and would be ported to the firmware the same way. They are not ported yet.
