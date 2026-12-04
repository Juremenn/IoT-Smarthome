#include "lamp.h"

#include <Arduino.h>

#include "config.h"
#include "terminal_ui.h"

namespace {
bool lampState = false;
}  // namespace

void lampBegin() {
  pinMode(cfg::PIN_LAMP, OUTPUT);
  lampState = false;
  digitalWrite(cfg::PIN_LAMP, LOW);
  terminalLogTag(TerminalTag::Sys, "Lampu LED siap di D%d (MATI)", cfg::PIN_LAMP);
}

void lampSet(bool on) {
  if (lampState == on) return;
  lampState = on;
  digitalWrite(cfg::PIN_LAMP, lampState ? HIGH : LOW);
  terminalLogTag(TerminalTag::Sys, "Lampu D%d -> %s", cfg::PIN_LAMP, lampState ? "MENYALA" : "MATI");
}

void lampToggle() { lampSet(!lampState); }

bool lampIsOn() { return lampState; }

int lampPin() { return cfg::PIN_LAMP; }
