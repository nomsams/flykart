// Sensor hub for the BMI160 and the forward laser (DYP-R01CW, the I2C version), on a second 3.3 V board.
// Compiles for a generic ESP32 (esp32 core 3.3.4); NOT TESTED ON HARDWARE. Written from the datasheets for an ESP32 or RP2040 board with the Arduino core
// (it uses Serial.printf with decimals, which the small AVR boards do not have).
//
// Wiring: both sensors on SDA and SCL with 3-10 k pull-ups to 3.3 V (skip them if the BMI160 board already has its own).
//   Laser: red 3.3 V, black GND, yellow (printed RX) = SCL, green (printed TX) = SDA. Swapping red and black destroys it.
//   BMI160: VIN, GND, SCL, SDA (CS to 3.3 V if the board has it; SAO low = address 0x68, high = 0x69).
//
// Prints 30 lines a second at 115200 baud:   S <ms> <yaw rad/s> <acceleration g> <distance mm, or -1>
// Yaw is positive when the robot turns RIGHT. Check by turning it by hand; if it reads negative, change YAW_SIGN.
#include <Wire.h>

const uint8_t IMU = 0x68, LASER = 0x74;
const float YAW_SIGN = -1.0f;  // chip flat, components up: its Z axis counts left turns as positive

void put(uint8_t address, uint8_t reg, uint8_t value) {
  Wire.beginTransmission(address); Wire.write(reg); Wire.write(value); Wire.endTransmission();
}
bool get(uint8_t address, uint8_t reg, uint8_t *into, uint8_t count) {
  Wire.beginTransmission(address); Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(address, count) != count) return false;
  for (uint8_t i = 0; i < count; i++) into[i] = Wire.read();
  return true;
}

uint32_t lastLine = 0, triggeredAt = 0;
int distanceMm = -1;
bool waiting = false;

void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.setClock(100000);  // the laser's limit
  delay(900);             // the laser needs up to 800 ms after power-on
  uint8_t id = 0;
  if (!get(IMU, 0x00, &id, 1) || id != 0xD1) Serial.println("LOG no BMI160 at 0x68");
  put(IMU, 0x7E, 0xB6); delay(100);  // reset
  put(IMU, 0x7E, 0x11); delay(50);   // accelerometer on
  put(IMU, 0x7E, 0x15); delay(100);  // gyro on
  put(IMU, 0x43, 0x02);              // gyro +-500 degrees/s (65.6 counts per degree/s)
  put(IMU, 0x41, 0x05);              // accelerometer +-4 g (8192 counts per g)
}

void loop() {
  uint32_t now = millis();
  // The laser: ask, wait at least 40 ms without blocking, read.
  if (!waiting) { put(LASER, 0x10, 0xBD); triggeredAt = now; waiting = true; }
  else if (now - triggeredAt >= 45) {
    uint8_t d[2];
    if (get(LASER, 0x02, d, 2)) {
      uint16_t mm = (uint16_t(d[0]) << 8) | d[1];
      distanceMm = (mm == 0xFFFF || mm < 20 || mm > 4000) ? -1 : int(mm);
    } else distanceMm = -1;
    waiting = false;
  }
  if (now - lastLine < 33) return;
  lastLine = now;
  uint8_t g[2], a[6];
  if (!get(IMU, 0x10, g, 2) || !get(IMU, 0x12, a, 6)) { Serial.println("LOG IMU read failed"); return; }
  int16_t gz = int16_t(uint16_t(g[1]) << 8 | g[0]);
  float ax = int16_t(uint16_t(a[1]) << 8 | a[0]) / 8192.0f, ay = int16_t(uint16_t(a[3]) << 8 | a[2]) / 8192.0f, az = int16_t(uint16_t(a[5]) << 8 | a[4]) / 8192.0f;
  float yaw = YAW_SIGN * gz / 65.6f * 0.0174533f;
  Serial.printf("S %lu %.4f %.2f %d\n", (unsigned long)now, yaw, sqrtf(ax * ax + ay * ay + az * az), distanceMm);
}
