#include "lamp.h"

#include <Arduino.h>

#include "config.h"
#include "terminal_ui.h"

namespace {
bool lampStates[cfg::LAMP_COUNT] = {false, false, false, false, false, false};
}  // namespace

void lampBegin() {
  for (int i = 0; i < cfg::LAMP_COUNT; ++i) {
    pinMode(cfg::PIN_LAMPS[i], OUTPUT);
    lampStates[i] = false;
    digitalWrite(cfg::PIN_LAMPS[i], LOW);
  }
  terminalLogTag(TerminalTag::Sys, "6 Lampu LED siap (D18,D19,D23,D32,D33,D4)");
}

void lampSet(int index, bool on) {
  if (index < 0 || index >= cfg::LAMP_COUNT) return;
  if (lampStates[index] == on) return;
  lampStates[index] = on;
  digitalWrite(cfg::PIN_LAMPS[index], on ? HIGH : LOW);
  terminalLogTag(TerminalTag::Sys, "Lampu %d (D%d) -> %s", index + 1, cfg::PIN_LAMPS[index], on ? "NYALA" : "MATI");
}

void lampToggle(int index) {
  if (index < 0 || index >= cfg::LAMP_COUNT) return;
  lampSet(index, !lampStates[index]);
}

void lampSetAll(bool on) {
  for (int i = 0; i < cfg::LAMP_COUNT; ++i) {
    lampStates[i] = on;
    digitalWrite(cfg::PIN_LAMPS[i], on ? HIGH : LOW);
  }
  terminalLogTag(TerminalTag::Sys, "Semua lampu (1-6) -> %s", on ? "NYALA" : "MATI");
}

void lampToggleAll() { lampSetAll(!lampAnyOn()); }

bool lampIsOn(int index) {
  if (index < 0 || index >= cfg::LAMP_COUNT) return false;
  return lampStates[index];
}

bool lampAnyOn() {
  for (int i = 0; i < cfg::LAMP_COUNT; ++i) {
    if (lampStates[i]) return true;
  }
  return false;
}

uint8_t lampMask() {
  uint8_t mask = 0;
  for (int i = 0; i < cfg::LAMP_COUNT; ++i) {
    if (lampStates[i]) mask |= static_cast<uint8_t>(1U << i);
  }
  return mask;
}

int lampPin(int index) {
  if (index < 0 || index >= cfg::LAMP_COUNT) return -1;
  return cfg::PIN_LAMPS[index];
}
