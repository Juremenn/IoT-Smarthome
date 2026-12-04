#pragma once
#include <stdint.h>

void lampBegin();
void lampSet(int index, bool on);
void lampToggle(int index);
void lampSetAll(bool on);
void lampToggleAll();

bool lampIsOn(int index);
bool lampAnyOn();
uint8_t lampMask();
int lampPin(int index);
