/*
 * FireGuard Nexus - Arduino Uno Exhibition Sketch
 * Matches Science Exhibition Circuit Diagram:
 *   - DHT11 or DHT22 Temperature & Humidity Sensor:
 *       VCC  -> 5V rail
 *       GND  -> GND rail
 *       DATA -> Digital Pin 2 (D2)  [add 10k pull-up between DATA and 5V if bare sensor]
 *   - MQ-2 Smoke / Gas Detector:
 *       VCC    -> 5V rail
 *       GND    -> GND rail
 *       ANALOG -> Analog Pin A0
 *   - Optional Anemometer (Wind Speed Sensor) on A1 (set HAS_WIND_SENSOR true if connected)
 *   - USB Data Link -> Laptop (Serial 9600 baud, sends 1 JSON line every 2 seconds)
 *
 * Required Library (Arduino IDE -> Library Manager):
 *   "DHT sensor library" by Adafruit + "Adafruit Unified Sensor"
 */

#include <DHT.h>

#define DHTPIN 2
#define DHTTYPE DHT11       // Change to DHT22 if using a white DHT22 sensor
#define MQ2_PIN A0
#define WIND_PIN A1
#define ALERT_LED_PIN 13

#define HAS_WIND_SENSOR false
#define SMOKE_LED_THRESHOLD 350
#define TEMP_LED_THRESHOLD 35.0

DHT dht(DHTPIN, DHTTYPE);

void setup() {
  Serial.begin(9600);
  pinMode(ALERT_LED_PIN, OUTPUT);
  digitalWrite(ALERT_LED_PIN, LOW);
  dht.begin();
}

void loop() {
  float humidity = dht.readHumidity();
  float tempC = dht.readTemperature();
  int smokeRaw = analogRead(MQ2_PIN);
  bool dhtOk = !(isnan(humidity) || isnan(tempC));

  float windSpeedMs = 0.0;
  if (HAS_WIND_SENSOR) {
    int windRaw = analogRead(WIND_PIN);
    windSpeedMs = (windRaw / 1023.0) * 15.0;  // Map 0-5V anemometer/pot to 0-15 m/s
  }

  // Turn on onboard LED on pin 13 if valid local sensors detect smoke/heat spike
  if (smokeRaw >= SMOKE_LED_THRESHOLD || (dhtOk && tempC >= TEMP_LED_THRESHOLD)) {
    digitalWrite(ALERT_LED_PIN, HIGH);
  } else {
    digitalWrite(ALERT_LED_PIN, LOW);
  }

  // Emit single-line JSON over USB Serial to Laptop FastAPI bridge (never emit fake fallback numbers on DHT failure)
  Serial.print("{\"device_id\":\"arduino-uno-exhibition\",");
  Serial.print("\"dht_ok\":");
  Serial.print(dhtOk ? "true" : "false");
  if (dhtOk) {
    Serial.print(",\"temperature_c\":");
    Serial.print(tempC, 1);
    Serial.print(",\"humidity_pct\":");
    Serial.print(humidity, 1);
  } else {
    Serial.print(",\"temperature_c\":null,\"humidity_pct\":null");
  }
  Serial.print(",\"smoke_raw\":");
  Serial.print(smokeRaw);
  if (HAS_WIND_SENSOR) {
    Serial.print(",\"wind_speed_ms\":");
    Serial.print(windSpeedMs, 1);
  }
  Serial.println("}");

  delay(2000);
}
