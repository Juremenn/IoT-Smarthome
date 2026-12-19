#include "terminal_ui.h"

#include <Arduino.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#include "app_network.h"
#include "config.h"
#include "door.h"
#include "lamp.h"
#include "oled.h"
#include "sensors.h"

namespace {

// Hierarki Warna ANSI Semantik (Industrial Engineering Telemetry)
constexpr const char *ANSI_RESET     = "\x1b[0m";
constexpr const char *ANSI_GRAY      = "\x1b[90m";
constexpr const char *ANSI_WHITE     = "\x1b[37m";
constexpr const char *ANSI_BWHITE    = "\x1b[1;37m";
constexpr const char *ANSI_GREEN     = "\x1b[92m";
constexpr const char *ANSI_CYAN      = "\x1b[96m";
constexpr const char *ANSI_YELLOW    = "\x1b[93m";
constexpr const char *ANSI_BRED      = "\x1b[1;91m";
constexpr const char *ANSI_ALERT_BG  = "\x1b[1;41;97m";

// Layout tetap 78 kolom x 16 baris: pas di panel Terminal VS Code tanpa scrollback
constexpr int TUI_WIDTH = 78;
constexpr int COL_PIN = 19;
constexpr int COL_STATUS = 30;
constexpr int COL_DETAIL = 47;
constexpr int BAR_WIDTH = 12;

constexpr int LOG_CAP = 4;
constexpr int LOG_MSG_LEN = 59;  // 58 char + NUL (18 + 58 = 76 <= 78)
constexpr unsigned long REDRAW_MS = 500;
constexpr unsigned long EVENT_MIN_MS = 100;

struct LogEntry {
  uint32_t uptimeSec;
  TerminalTag tag;
  char msg[LOG_MSG_LEN];
};

// Buffer statis tunggal di BSS: nol fragmentasi heap (zero String)
char frameBuf[3072];
LogEntry logRing[LOG_CAP];
int logCount = 0;
int logHead = 0;
unsigned long lastRedraw = 0;
bool screenInitialized = false;
bool logDirty = true;

// Writer ringan berbasis snprintf yang melacak kolom tampak (visCol_)
// Tanpa \x1b[G agar tidak pernah menyisakan karakter lama di tengah baris.
class FrameWriter {
 public:
  FrameWriter(char *buf, size_t cap) : buf_(buf), cap_(cap), pos_(0), visCol_(0) {
    if (cap_ > 0) buf_[0] = '\0';
  }

  void appendAnsi(const char *esc) {
    if (!esc || pos_ + 1 >= cap_) return;
    size_t n = strlen(esc);
    size_t avail = cap_ - 1 - pos_;
    if (n > avail) n = avail;
    memcpy(buf_ + pos_, esc, n);
    pos_ += n;
    buf_[pos_] = '\0';
  }

  void appendText(const char *s) {
    if (!s || pos_ + 1 >= cap_) return;
    size_t n = strlen(s);
    size_t avail = cap_ - 1 - pos_;
    if (n > avail) n = avail;
    memcpy(buf_ + pos_, s, n);
    pos_ += n;
    visCol_ += (int)n;
    buf_[pos_] = '\0';
  }

  void appendRepeat(char ch, int count) {
    if (count <= 0 || pos_ + 1 >= cap_) return;
    size_t n = (size_t)count;
    size_t avail = cap_ - 1 - pos_;
    if (n > avail) n = avail;
    memset(buf_ + pos_, ch, n);
    pos_ += n;
    visCol_ += (int)n;
    buf_[pos_] = '\0';
  }

  void appendTextf(const char *fmt, ...) {
    if (pos_ + 1 >= cap_) return;
    va_list args;
    va_start(args, fmt);
    int written = vsnprintf(buf_ + pos_, cap_ - pos_, fmt, args);
    va_end(args);
    if (written <= 0) return;
    size_t adv = (size_t)written;
    size_t avail = cap_ - 1 - pos_;
    size_t actual = (adv < avail) ? adv : avail;
    pos_ += actual;
    visCol_ += (int)actual;
  }

  void padToCol(int targetCol1Based) {
    int targetVis = targetCol1Based - 1;
    if (targetVis > visCol_) {
      appendRepeat(' ', targetVis - visCol_);
    } else if (visCol_ > 0) {
      appendRepeat(' ', 1);
    }
  }

  void endLine(bool withNewline = true) {
    appendAnsi(ANSI_RESET);
    if (visCol_ < TUI_WIDTH) {
      appendRepeat(' ', TUI_WIDTH - visCol_);
    }
    appendAnsi("\x1b[K");
    if (withNewline) {
      appendAnsi("\r\n");
    }
    visCol_ = 0;
  }

  const char *data() const { return buf_; }
  size_t len() const { return pos_; }

 private:
  char *buf_;
  size_t cap_;
  size_t pos_;
  int visCol_;
};

void formatUptime(uint32_t sec, char *out, size_t n) {
  uint32_t h = (sec / 3600U) % 100U;
  uint32_t m = (sec % 3600U) / 60U;
  uint32_t s = sec % 60U;
  snprintf(out, n, "%02lu:%02lu:%02lu",
           (unsigned long)h, (unsigned long)m, (unsigned long)s);
}

void sanitizeAscii(char *s) {
  for (char *p = s; *p != '\0'; ++p) {
    unsigned char c = (unsigned char)*p;
    if (c < 0x20 || c > 0x7E) *p = ' ';
  }
}

void buildAsciiBar(float ratio, int width, char *out, size_t outSize) {
  if (outSize == 0) return;
  if (ratio < 0.0f) ratio = 0.0f;
  if (ratio > 1.0f) ratio = 1.0f;
  int maxW = (int)outSize - 1;
  if (width > maxW) width = maxW;
  int filled = (int)(ratio * (float)width + 0.5f);
  for (int i = 0; i < width; ++i) {
    out[i] = (i < filled) ? '#' : '.';
  }
  out[width] = '\0';
}

const char *tagLabel(TerminalTag tag) {
  switch (tag) {
    case TerminalTag::Door: return "[DOOR]";
    case TerminalTag::Us:   return "[US]  ";
    case TerminalTag::Fire: return "[FIRE]";
    case TerminalTag::Sys:
    default:                return "[SYS] ";
  }
}

const char *tagColor(TerminalTag tag) {
  switch (tag) {
    case TerminalTag::Door: return ANSI_YELLOW;
    case TerminalTag::Us:   return ANSI_CYAN;
    case TerminalTag::Fire: return ANSI_BRED;
    case TerminalTag::Sys:
    default:                return ANSI_GREEN;
  }
}

void appendRule(FrameWriter &w, char ch) {
  w.appendAnsi(ANSI_GRAY);
  w.appendRepeat(ch, TUI_WIDTH);
  w.endLine(true);
}

void renderHeader(FrameWriter &w, unsigned long now) {
  char upBuf[12];
  formatUptime((uint32_t)(now / 1000UL), upBuf, sizeof(upBuf));

  // Baris 1: Judul kiri, Uptime rata kanan (kolom 64..78 = 15 char)
  w.appendAnsi(ANSI_BWHITE);
  w.appendText("RUMAH JOGLO // SMART HOME IOT");
  w.appendAnsi(ANSI_RESET);
  w.padToCol(TUI_WIDTH - 15 + 1);
  w.appendAnsi(ANSI_GRAY);
  w.appendText("UPTIME ");
  w.appendAnsi(ANSI_BWHITE);
  w.appendText(upBuf);
  w.endLine(true);

  // Baris 2: Hardware/IP kiri, Mode + SSID rata kanan
  const char *ip = networkIp().c_str();
  w.appendAnsi(ANSI_GRAY);
  w.appendText("ESP32 | ");
  w.appendAnsi(ANSI_CYAN);
  w.appendTextf("http://%s", ip);
  w.appendAnsi(ANSI_RESET);

  const char *modeLabel = networkIsAccessPoint() ? "AP" : "STA";
  const char *ssidLabel = networkIsAccessPoint() ? cfg::AP_SSID : cfg::WIFI_SSID;
  int netLen = (int)strlen(modeLabel) + 1 + (int)strlen(ssidLabel);
  int apCol = TUI_WIDTH - netLen + 1;
  if (apCol < 42) apCol = 42;
  w.padToCol(apCol);
  w.appendAnsi(ANSI_GRAY);
  w.appendTextf("%s ", modeLabel);
  w.appendAnsi(ANSI_WHITE);
  w.appendText(ssidLabel);
  w.endLine(true);

  appendRule(w, '=');
}

void renderRowPrefix(FrameWriter &w, const char *name, const char *pin) {
  w.appendAnsi(ANSI_WHITE);
  w.appendTextf("%-16.16s", name);
  w.appendAnsi(ANSI_RESET);
  w.padToCol(COL_PIN);
  w.appendAnsi(ANSI_GRAY);
  w.appendTextf("%-9.9s", pin);
  w.appendAnsi(ANSI_RESET);
  w.padToCol(COL_STATUS);
}

void renderTelemetryTable(FrameWriter &w) {
  // Header tabel
  w.appendAnsi(ANSI_GRAY);
  w.appendText("SENSOR/AKTUATOR");
  w.padToCol(COL_PIN);
  w.appendText("PIN");
  w.padToCol(COL_STATUS);
  w.appendText("STATUS");
  w.padToCol(COL_DETAIL);
  w.appendText("DETAIL / VISUAL");
  w.endLine(true);

  appendRule(w, '-');

  // 1. Pintu Utama (Servo D13)
  DoorPhase dp = doorPhase();
  float frac = doorOpenFraction();
  int pct = (int)(frac * 100.0f + 0.5f);
  char doorBar[BAR_WIDTH + 1];
  buildAsciiBar(frac, BAR_WIDTH, doorBar, sizeof(doorBar));

  const char *doorColor = ANSI_BWHITE;
  const char *doorLabel = "TERTUTUP";
  const char *barColor = ANSI_GREEN;
  if (doorIsEvacuating()) {
    doorColor = ANSI_ALERT_BG;
    doorLabel = "[EVAKUASI API]";
    barColor = ANSI_BRED;
  } else if (dp == DoorPhase::Opening) {
    doorColor = ANSI_YELLOW;
    doorLabel = "MEMBUKA...";
    barColor = ANSI_YELLOW;
  } else if (dp == DoorPhase::Closing) {
    doorColor = ANSI_CYAN;
    doorLabel = "MENUTUP...";
    barColor = ANSI_CYAN;
  } else if (dp == DoorPhase::Open) {
    doorColor = ANSI_GREEN;
    doorLabel = doorIsAutoCycle() ? "TERBUKA (AUTO)" : "TERBUKA MANUAL";
    barColor = ANSI_GREEN;
  }

  renderRowPrefix(w, "Pintu Utama", "D13");
  w.appendAnsi(doorColor);
  w.appendTextf("%-15.15s", doorLabel);
  w.appendAnsi(ANSI_RESET);
  w.padToCol(COL_DETAIL);
  w.appendAnsi(ANSI_GRAY);
  w.appendText("[");
  w.appendAnsi(barColor);
  w.appendText(doorBar);
  w.appendAnsi(ANSI_GRAY);
  w.appendText("] ");
  w.appendAnsi(ANSI_BWHITE);
  w.appendTextf("%3d%%", pct);
  w.endLine(true);

  // 2. Lampu LED (2 Lampu: D18, D19)
  bool l1 = lampIsOn(0);
  bool l2 = lampIsOn(1);
  int onCount = (l1 ? 1 : 0) + (l2 ? 1 : 0);
  char lampStatus[16];
  snprintf(lampStatus, sizeof(lampStatus), "%d/%d NYALA", onCount, cfg::LAMP_COUNT);

  renderRowPrefix(w, "Lampu LED", "D18/D19");
  w.appendAnsi(onCount > 0 ? ANSI_YELLOW : ANSI_GRAY);
  w.appendTextf("%-15.15s", lampStatus);
  w.appendAnsi(ANSI_RESET);
  w.padToCol(COL_DETAIL);
  w.appendAnsi(ANSI_GRAY);
  w.appendText("L1:");
  w.appendAnsi(l1 ? ANSI_YELLOW : ANSI_GRAY);
  w.appendText(l1 ? "ON " : "OFF");
  w.appendAnsi(ANSI_GRAY);
  w.appendText("  L2:");
  w.appendAnsi(l2 ? ANSI_YELLOW : ANSI_GRAY);
  w.appendText(l2 ? "ON" : "OFF");
  w.endLine(true);

  // 3. Sensor Api (D34)
  bool fire = flameDetected();
  renderRowPrefix(w, "Sensor Api", "D34");
  w.appendAnsi(fire ? ANSI_ALERT_BG : ANSI_GREEN);
  w.appendTextf("%-15.15s", fire ? "[BAHAYA: API!]" : "AMAN");
  w.appendAnsi(ANSI_RESET);
  w.padToCol(COL_DETAIL);
  w.appendAnsi(ANSI_GRAY);
  w.appendTextf("Raw:%d  %s", flameRaw(), flameActiveHigh() ? "Active-HIGH" : "Active-LOW");
  w.endLine(true);

  // 4. Ultrasonik (HC-SR04 D25/D26)
  int dist = ultrasonicDistance();
  bool nearObj = (dist > 0 && dist <= cfg::MAX_DISTANCE_CM);
  char usPin[16];
  snprintf(usPin, sizeof(usPin), "D%d/D%d", ultrasonicTrigPin(), ultrasonicEchoPin());

  char distText[16];
  if (dist > 0) {
    snprintf(distText, sizeof(distText), "%3d cm", dist);
  } else {
    snprintf(distText, sizeof(distText), " -- cm");
  }

  float distRatio = (dist > 0) ? (1.0f - (float)min(dist, 60) / 60.0f) : 0.0f;
  char distBar[BAR_WIDTH + 1];
  buildAsciiBar(distRatio, BAR_WIDTH, distBar, sizeof(distBar));

  renderRowPrefix(w, "Ultrasonik", usPin);
  w.appendAnsi(nearObj ? ANSI_YELLOW : ANSI_CYAN);
  w.appendTextf("%-15.15s", distText);
  w.appendAnsi(ANSI_RESET);
  w.padToCol(COL_DETAIL);
  w.appendAnsi(ANSI_GRAY);
  w.appendText("[");
  w.appendAnsi(nearObj ? ANSI_YELLOW : ANSI_CYAN);
  w.appendText(distBar);
  w.appendAnsi(ANSI_GRAY);
  w.appendText("] ");
  if (nearObj) {
    w.appendAnsi(ANSI_YELLOW);
    w.appendTextf("PICU <=%dcm", cfg::MAX_DISTANCE_CM);
  } else {
    w.appendAnsi(ANSI_GRAY);
    w.appendText((dist > 0) ? "Standby" : "Luar jangkau");
  }
  w.endLine(true);

  // 5. Suhu & Kelembaban (DHT11 D27)
  char dhtVal[20];
  const char *dhtColor = ANSI_YELLOW;
  const char *dhtDetail = "DHT11 Menunggu...";
  if (dhtIsValid()) {
    snprintf(dhtVal, sizeof(dhtVal), "%4.1f C / %2.0f%%", dhtTemperature(), dhtHumidity());
    dhtColor = ANSI_GREEN;
    dhtDetail = dhtIsCalibrated() ? "DHT11 OK (CAL)" : "DHT11 OK";
  } else {
    snprintf(dhtVal, sizeof(dhtVal), "--.- C / --%%");
    dhtColor = ANSI_YELLOW;
    dhtDetail = dhtStatusMessage();
  }

  renderRowPrefix(w, "Suhu & Lembab", "D27");
  w.appendAnsi(dhtColor);
  w.appendTextf("%-15.15s", dhtVal);
  w.appendAnsi(ANSI_RESET);
  w.padToCol(COL_DETAIL);
  w.appendAnsi(ANSI_GRAY);
  w.appendTextf("%.30s", dhtDetail);
  w.endLine(true);

  // 6. Layar OLED (SSD1306 I2C D21/D22)
  bool oledOk = oledIsActive();
  char oledPin[12];
  if (oledOk) {
    snprintf(oledPin, sizeof(oledPin), "I2C 0x%02X", oledAddress());
  } else {
    snprintf(oledPin, sizeof(oledPin), "I2C --");
  }

  renderRowPrefix(w, "Layar OLED", oledPin);
  w.appendAnsi(oledOk ? ANSI_GREEN : ANSI_BRED);
  w.appendTextf("%-15.15s", oledOk ? "AKTIF" : "OFFLINE");
  w.appendAnsi(ANSI_RESET);
  w.padToCol(COL_DETAIL);
  w.appendAnsi(ANSI_GRAY);
  w.appendTextf("SSD1306 D%d/D%d", cfg::PIN_SDA, cfg::PIN_SCL);
  w.endLine(true);
}

void renderEventLog(FrameWriter &w) {
  // Baris pemisah terpadu agar total tinggi frame tepat 16 baris
  w.appendAnsi(ANSI_GRAY);
  w.appendText("---- ");
  w.appendAnsi(ANSI_BWHITE);
  w.appendTextf("EVENT LOG (%d TERAKHIR)", LOG_CAP);
  w.appendAnsi(ANSI_GRAY);
  w.appendText(" ");
  w.appendRepeat('-', 49);
  w.endLine(true);

  for (int i = 0; i < LOG_CAP; ++i) {
    if (i < logCount) {
      int idx = (logHead - logCount + i + LOG_CAP) % LOG_CAP;
      const LogEntry &e = logRing[idx];
      char ts[12];
      formatUptime(e.uptimeSec, ts, sizeof(ts));
      w.appendAnsi(ANSI_GRAY);
      w.appendTextf("[%s] ", ts);
      w.appendAnsi(tagColor(e.tag));
      w.appendText(tagLabel(e.tag));
      w.appendAnsi(ANSI_WHITE);
      w.appendTextf(" %.58s", e.msg);
    } else {
      w.appendAnsi(ANSI_GRAY);
      w.appendText("[--:--:--] [---]  -");
    }
    bool isLastLine = (i == LOG_CAP - 1);
    w.endLine(!isLastLine);
  }
  // Bersihkan sisa baris di bawah frame tanpa mendorong scrollback
  w.appendAnsi("\x1b[J");
}

void pushLogEntry(TerminalTag tag, const char *fmt, va_list args) {
  LogEntry &slot = logRing[logHead];
  slot.uptimeSec = (uint32_t)(millis() / 1000UL);
  slot.tag = tag;
  vsnprintf(slot.msg, sizeof(slot.msg), fmt, args);
  sanitizeAscii(slot.msg);

  logHead = (logHead + 1) % LOG_CAP;
  if (logCount < LOG_CAP) logCount++;
  logDirty = true;
}

void renderFrame(unsigned long now) {
  // Cek cepat sebelum menyusun frame agar Core 1 tidak buang CPU saat TX UART masih penuh
  if ((size_t)Serial.availableForWrite() < 2048) return;

  FrameWriter w(frameBuf, sizeof(frameBuf));

  // Gunakan alternate screen buffer (idempoten) agar header tidak pernah menumpuk di scrollback
  if (!screenInitialized) {
    w.appendAnsi("\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H");
  } else {
    w.appendAnsi("\x1b[?1049h\x1b[?25l\x1b[H");
  }

  renderHeader(w, now);
  renderTelemetryTable(w);
  renderEventLog(w);

  // Guard non-blocking: kirim hanya jika ruang TX UART mencukupi seluruh frame
  if ((size_t)Serial.availableForWrite() < w.len()) return;

  Serial.write((const uint8_t *)w.data(), w.len());
  screenInitialized = true;
  lastRedraw = now;
  logDirty = false;
}

}  // namespace

void terminalBegin() {
  Serial.setTxBufferSize(3072);
  Serial.begin(115200);
  screenInitialized = false;
  lastRedraw = 0;
  logCount = 0;
  logHead = 0;
  logDirty = true;
  terminalLogTag(TerminalTag::Sys, "Sistem siap - AP %s", cfg::AP_SSID);
}

void terminalLog(const char *fmt, ...) {
  va_list args;
  va_start(args, fmt);
  pushLogEntry(TerminalTag::Sys, fmt, args);
  va_end(args);
}

void terminalLogTag(TerminalTag tag, const char *fmt, ...) {
  va_list args;
  va_start(args, fmt);
  pushLogEntry(tag, fmt, args);
  va_end(args);
}

void terminalUpdate(unsigned long now) {
  unsigned long elapsed = now - lastRedraw;
  bool periodicDue = (elapsed >= REDRAW_MS);
  bool eventDue = (logDirty && elapsed >= EVENT_MIN_MS);
  if (!periodicDue && !eventDue) return;
  renderFrame(now);
}
