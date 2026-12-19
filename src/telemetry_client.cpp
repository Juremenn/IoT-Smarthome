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
constexpr int CMD_QUEUE_CAP = 4;
constexpr size_t CMD_MAX_LEN = 24;

portMUX_TYPE cmdMux = portMUX_INITIALIZER_UNLOCKED;
char cmdQueue[CMD_QUEUE_CAP][CMD_MAX_LEN];
int cmdHead = 0;
int cmdTail = 0;
int cmdCount = 0;
TaskHandle_t telemetryTaskHandle = nullptr;

bool queueServerCommand(const char *body) {
  if (!body) return false;
  const char *p = strstr(body, "\"cmd\":\"");
  if (!p) return false;
  p += 7;
  const char *end = strchr(p, '"');
  if (!end || end <= p) return false;

  size_t len = static_cast<size_t>(end - p);
  if (len == 0 || len >= CMD_MAX_LEN) return false;

  portENTER_CRITICAL(&cmdMux);
  if (cmdCount == CMD_QUEUE_CAP) {
    // Buang perintah terlama jika antrean penuh
    cmdHead = (cmdHead + 1) % CMD_QUEUE_CAP;
    cmdCount--;
  }
  memcpy(cmdQueue[cmdTail], p, len);
  cmdQueue[cmdTail][len] = '\0';
  cmdTail = (cmdTail + 1) % CMD_QUEUE_CAP;
  cmdCount++;
  portEXIT_CRITICAL(&cmdMux);
  return true;
}

void telemetryTaskFn(void * /*param*/) {
  char payload[640];
  bool lastSendOk = false;
  WiFiClient client;
  client.setNoDelay(true);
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
          "\"lamps\":[%s,%s],\"lampPins\":[18,19],"
          "\"rawEcho\":%ld,\"ip\":\"%s\",\"uptime\":%lu}",
          flameDetected() ? "true" : "false", flameRaw(), flameActiveHigh() ? "true" : "false",
          doorStatusText(), triggerMode(),
          oled ? "true" : "false", oledAddr,
          ultrasonicTrigPin(), ultrasonicEchoPin(), ultrasonicDistance(), cfg::MAX_DISTANCE_CM,
          dhtTemperature(), dhtHumidity(), dhtIsValid() ? "true" : "false", dhtStatusMessage(),
          dhtIsCalibrated() ? "true" : "false", dhtTempOffset(), dhtHumOffset(),
          lampAnyOn() ? "true" : "false", static_cast<unsigned int>(lampMask()),
          lampIsOn(0) ? "true" : "false", lampIsOn(1) ? "true" : "false",
          ultrasonicLastEcho(), networkIp().c_str(), millis() / 1000UL);

      if (http.begin(client, cfg::TELEMETRY_URL)) {
        http.addHeader("Content-Type", "application/json");
        int code = http.POST(reinterpret_cast<uint8_t *>(payload), strlen(payload));
        bool ok = (code >= 200 && code < 300);
        if (ok) {
          const String &resp = http.getString();
          if (queueServerCommand(resp.c_str())) {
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
  bool executedAny = false;
  for (;;) {
    char cmd[CMD_MAX_LEN] = "";
    portENTER_CRITICAL(&cmdMux);
    if (cmdCount > 0) {
      memcpy(cmd, cmdQueue[cmdHead], CMD_MAX_LEN);
      cmdHead = (cmdHead + 1) % CMD_QUEUE_CAP;
      cmdCount--;
    }
    portEXIT_CRITICAL(&cmdMux);

    if (cmd[0] == '\0') break;
    executedAny = true;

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
      if (sub[0] >= '1' && sub[0] <= '2' && sub[1] == '_') {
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
  }
  if (executedAny) {
    telemetryNotify();
  }
}
