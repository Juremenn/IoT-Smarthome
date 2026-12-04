#include "telemetry_client.h"

#include <HTTPClient.h>
#include <WiFi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <stdio.h>
#include <string.h>

#include "app_network.h"
#include "automation.h"
#include "config.h"
#include "door.h"
#include "lamp.h"
#include "oled.h"
#include "sensors.h"
#include "terminal_ui.h"

namespace {
portMUX_TYPE cmdMux = portMUX_INITIALIZER_UNLOCKED;
char pendingCmd[24] = "";
TaskHandle_t telemetryTaskHandle = nullptr;

void queueServerCommand(const String &body) {
  int idx = body.indexOf("\"cmd\":\"");
  if (idx < 0) return;
  int start = idx + 7;
  int end = body.indexOf('"', start);
  if (end <= start) return;

  String cmd = body.substring(start, end);
  if (cmd.length() == 0 || cmd.length() >= sizeof(pendingCmd)) return;

  portENTER_CRITICAL(&cmdMux);
  snprintf(pendingCmd, sizeof(pendingCmd), "%s", cmd.c_str());
  portEXIT_CRITICAL(&cmdMux);
}

void telemetryTaskFn(void * /*param*/) {
  char payload[640];
  bool lastSendOk = false;
  WiFiClient client;
  HTTPClient http;
  http.setReuse(true);
  http.setConnectTimeout(cfg::TELEMETRY_TIMEOUT_MS);
  http.setTimeout(cfg::TELEMETRY_TIMEOUT_MS);

  for (;;) {
    bool didImmediate = false;
    if (!networkIsAccessPoint() && WiFi.status() == WL_CONNECTED && cfg::TELEMETRY_URL[0] != '\0') {
      bool oled = oledIsActive();
      char oledAddr[8];
      if (oled) {
        snprintf(oledAddr, sizeof(oledAddr), "0x%02X", oledAddress());
      } else {
        snprintf(oledAddr, sizeof(oledAddr), "none");
      }

      snprintf(
          payload, sizeof(payload),
          "{\"flame\":%s,\"flameRaw\":%d,\"flameActiveHigh\":%s,"
          "\"door\":\"%s\",\"doorTriggerMode\":%d,"
          "\"oled\":%s,\"oledAddress\":\"%s\","
          "\"trigPin\":%d,\"echoPin\":%d,\"distance\":%d,\"maxDistance\":%d,"
          "\"temp\":%.1f,\"humidity\":%.1f,\"tempValid\":%s,\"dhtStatus\":\"%s\","
          "\"dhtCalibrated\":%s,\"tempOffset\":%.1f,\"humOffset\":%.1f,"
          "\"lamp\":%s,\"lampMask\":%u,"
          "\"lamps\":[%s,%s,%s,%s,%s,%s],\"lampPins\":[18,19,23,32,33,4],"
          "\"rawEcho\":%ld,\"ip\":\"%s\",\"uptime\":%lu}",
          flameDetected() ? "true" : "false", flameRaw(), flameActiveHigh() ? "true" : "false",
          doorStatusText(), triggerMode(),
          oled ? "true" : "false", oledAddr,
          ultrasonicTrigPin(), ultrasonicEchoPin(), ultrasonicDistance(), cfg::MAX_DISTANCE_CM,
          dhtTemperature(), dhtHumidity(), dhtIsValid() ? "true" : "false", dhtStatusMessage(),
          dhtIsCalibrated() ? "true" : "false", dhtTempOffset(), dhtHumOffset(),
          lampAnyOn() ? "true" : "false", static_cast<unsigned int>(lampMask()),
          lampIsOn(0) ? "true" : "false", lampIsOn(1) ? "true" : "false",
          lampIsOn(2) ? "true" : "false", lampIsOn(3) ? "true" : "false",
          lampIsOn(4) ? "true" : "false", lampIsOn(5) ? "true" : "false",
          ultrasonicLastEcho(), networkIp().c_str(), millis() / 1000UL);

      if (http.begin(client, cfg::TELEMETRY_URL)) {
        http.addHeader("Content-Type", "application/json");
        int code = http.POST(reinterpret_cast<uint8_t *>(payload), strlen(payload));
        bool ok = (code >= 200 && code < 300);
        if (ok) {
          const String &resp = http.getString();
          queueServerCommand(resp);
          if (resp.indexOf("\"cmd\":\"") >= 0) {
            didImmediate = true;
          }
        }
        if (ok != lastSendOk) {
          lastSendOk = ok;
          terminalLog("Telemetri server %s (HTTP %d)", ok ? "terhubung" : "gagal", code);
        }
        http.end();
      }
    }

    // Jika baru menerima perintah, tunggu sebentar (30 ms) agar Core 1 mengeksekusinya
    // lalu langsung kirim balik status terbaru tanpa jeda.
    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(didImmediate ? 30 : cfg::TELEMETRY_INTERVAL_MS));
  }
}
}  // namespace

void telemetryBegin() {
  if (cfg::TELEMETRY_URL[0] == '\0') return;
  xTaskCreatePinnedToCore(telemetryTaskFn, "telemetryTask", 4096, nullptr, 1, &telemetryTaskHandle, 0);
}

void telemetryNotify() {
  if (telemetryTaskHandle != nullptr) {
    xTaskNotifyGive(telemetryTaskHandle);
  }
}

void telemetryHandle() {
  char cmd[24] = "";
  portENTER_CRITICAL(&cmdMux);
  if (pendingCmd[0] != '\0') {
    snprintf(cmd, sizeof(cmd), "%s", pendingCmd);
    pendingCmd[0] = '\0';
  }
  portEXIT_CRITICAL(&cmdMux);

  if (cmd[0] == '\0') return;

  terminalLog("Perintah server: %s", cmd);
  if (strcmp(cmd, "auto") == 0) {
    doorStartCycle();
  } else if (strcmp(cmd, "open") == 0) {
    doorOpenManual();
  } else if (strcmp(cmd, "close") == 0) {
    doorCloseManual();
  } else if (strcmp(cmd, "toggle_flame") == 0) {
    flameToggleLogic();
  } else if (strncmp(cmd, "lamp_", 5) == 0) {
    const char *sub = cmd + 5;
    if (sub[0] >= '1' && sub[0] <= '6' && sub[1] == '_') {
      int idx = sub[0] - '1';
      const char *act = sub + 2;
      if (strcmp(act, "on") == 0) lampSet(idx, true);
      else if (strcmp(act, "off") == 0) lampSet(idx, false);
      else if (strcmp(act, "toggle") == 0) lampToggle(idx);
    } else if (strcmp(sub, "on") == 0) {
      lampSetAll(true);
    } else if (strcmp(sub, "off") == 0) {
      lampSetAll(false);
    } else if (strcmp(sub, "toggle") == 0) {
      lampToggleAll();
    }
  } else if (strcmp(cmd, "mode_0") == 0) {
    setTriggerMode(MODE_MANUAL);
  } else if (strcmp(cmd, "mode_3") == 0) {
    setTriggerMode(MODE_ULTRASONIC);
  }
  telemetryNotify();
}
