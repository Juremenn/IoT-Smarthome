#include "app_network.h"

#include <WiFi.h>
#include <esp_wifi.h>

#include "config.h"
#include "oled.h"
#include "terminal_ui.h"

namespace {
String ip = "192.168.4.1";
uint32_t lastStaIpRaw = 0;
bool apMode = true;
bool staConfigured = false;
unsigned long lastReconnectCheck = 0;

void startAccessPoint(bool keepSta) {
  WiFi.mode(keepSta ? WIFI_AP_STA : WIFI_AP);
  WiFi.setSleep(false);
  esp_wifi_set_bandwidth(WIFI_IF_AP, WIFI_BW_HT20);
  esp_wifi_set_protocol(WIFI_IF_AP, WIFI_PROTOCOL_11B | WIFI_PROTOCOL_11G | WIFI_PROTOCOL_11N);
  WiFi.softAP(cfg::AP_SSID, nullptr, 1, 0, 4);
  WiFi.setTxPower(WIFI_POWER_19_5dBm);
  ip = WiFi.softAPIP().toString();
  apMode = true;
  terminalLog("WiFi AP aktif: http://%s (19.5dBm)", ip.c_str());
}

bool hasValidCredentials() {
  return cfg::WIFI_SSID[0] != '\0' && strcmp(cfg::WIFI_SSID, "NAMA_WIFI_KAMU") != 0;
}
} // namespace

void networkBegin() {
  staConfigured = hasValidCredentials();

  if (!staConfigured) {
    oledShowBoot("Mode AP Mandiri...");
    terminalLog("WIFI_SSID belum diisi, memakai Mode AP");
    startAccessPoint(false);
    return;
  }

  oledShowBoot("Menghubungkan WiFi...");
  terminalLog("Menghubungkan ke WiFi: %s", cfg::WIFI_SSID);

  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.disconnect(true);
  delay(100);
  WiFi.setSleep(false);
  WiFi.setMinSecurity(WIFI_AUTH_WPA_PSK);
  WiFi.setTxPower(WIFI_POWER_19_5dBm);
  WiFi.setAutoReconnect(true);
  WiFi.begin(cfg::WIFI_SSID, cfg::WIFI_PASS);

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - start) < cfg::WIFI_CONNECT_TIMEOUT_MS) {
    delay(250);
  }

  if (WiFi.status() == WL_CONNECTED) {
    IPAddress local = WiFi.localIP();
    lastStaIpRaw = static_cast<uint32_t>(local);
    ip = local.toString();
    apMode = false;
    terminalLog("WiFi STA terhubung: http://%s", ip.c_str());
  } else {
    wl_status_t st = WiFi.status();
    terminalLog("WiFi STA gagal (status=%d), scan 2.4GHz...", static_cast<int>(st));
    int n = WiFi.scanNetworks(false, false, false, 300);
    bool found = false;
    for (int i = 0; i < n; ++i) {
      if (WiFi.SSID(i) == cfg::WIFI_SSID) {
        found = true;
        terminalLog("SSID '%s' ditemukan (ch=%d, %ddBm) -> retry di latar",
                    cfg::WIFI_SSID, WiFi.channel(i), WiFi.RSSI(i));
        break;
      }
    }
    if (!found) {
      terminalLog("SSID '%s' TIDAK ada (terlihat %d WiFi):", cfg::WIFI_SSID, n);
      int limit = n < 4 ? n : 4;
      for (int i = 0; i < limit; ++i) {
        terminalLog(" - '%s' (%ddBm)", WiFi.SSID(i).c_str(), WiFi.RSSI(i));
      }
    }
    WiFi.scanDelete();
    startAccessPoint(true);
    WiFi.begin(cfg::WIFI_SSID, cfg::WIFI_PASS);
  }
}

void networkMaintain(unsigned long now) {
  if (!staConfigured) return;

  if (WiFi.status() == WL_CONNECTED) {
    IPAddress local = WiFi.localIP();
    uint32_t raw = static_cast<uint32_t>(local);
    if (raw != 0 && (apMode || raw != lastStaIpRaw)) {
      lastStaIpRaw = raw;
      ip = local.toString();
      apMode = false;
      terminalLog("WiFi STA terhubung: http://%s", ip.c_str());
    }
    return;
  }

  if (now - lastReconnectCheck < cfg::WIFI_RECONNECT_MS) return;
  lastReconnectCheck = now;

  terminalLog("Mencoba ulang WiFi: %s...", cfg::WIFI_SSID);
  WiFi.disconnect(false);
  WiFi.begin(cfg::WIFI_SSID, cfg::WIFI_PASS);
}

const String &networkIp() { return ip; }
bool networkIsAccessPoint() { return apMode; }
