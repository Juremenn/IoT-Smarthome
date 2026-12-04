# Design: 4-Lamp Right-Wing LED Control (D18, D19, D17/TX2, D16/RX2)

Date: 2026-12-04
Status: Approved
Dials: ENERGY 2 / RHYTHM 2 / MOTION 2

## 1. Understanding Summary
- Simplify Rumah Joglo LED control from 6 lamps to **4 lamps** all positioned on the right wing of the DOIT ESP32 DevKit V1 expansion board:
  - Lampu 1: `D18` (GPIO 18)
  - Lampu 2: `D19` (GPIO 19)
  - Lampu 3: `D17` (`TX2`, GPIO 17)
  - Lampu 4: `D16` (`RX2`, GPIO 16)
- Provide a clean 2x2 Apple HomeKit tile grid on both `/` and `/remote`, with a live `0/4 menyala` counter, master toggle (`Nyalakan semua` / `Matikan semua`), updated Pinout tab, and Indonesian voice control for `Lampu 1-4` and `semua lampu`.
- Physical troubleshooting guide included to resolve the 1 always-on LED (plugged into `V` rail instead of `S` signal row) and 1 unlit LED (reversed LED polarity or split ground rail gap).

## 2. Decision Log
| Topic | Decision | Alternatives Considered | Rationale |
|-------|----------|------------------------|-----------|
| 4 Lamp GPIO Pins | `18, 19, 17 (TX2), 16 (RX2)` | `18, 19, 23, 4`; `18, 19, 23, 32` | Keeps all 4 lamps cleanly on the right wing with zero boot-strapping or I2C/left-wing crowding; `D18` and `D19` already verified working. |
| UI Grid Layout | 2x2 HomeKit tile grid | 1x4 vertical list | Symmetric, compact, and comfortable for thumb tapping on mobile `/remote` and desktop `/`. |

## 3. Architecture & API Contract
- **ESP32 (`include/config.h`, `src/lamp.cpp`, `src/telemetry_client.cpp`, `src/web_server.cpp`):**
  - `LAMP_COUNT = 4`, `PIN_LAMPS = {18, 19, 17, 16}`
  - Telemetry fields: `"lamp": bool`, `"lampMask": 0..15`, `"lamps": [b0, b1, b2, b3]`, `"lampPins": [18, 19, 17, 16]`
  - Commands: `lamp_1_on`..`lamp_4_toggle` + master `lamp_on` / `lamp_off` / `lamp_toggle`
- **Backend (`tools/dev_server.py`, `server/api.php`):**
  - `GET /api/lamp?id=1..4&action=on|off|toggle` and `GET /api/lamp?action=on|off|toggle` protected by `requireAdminOrGuest` + 2s guest cooldown (`429`).
- **Frontend (`dashboard.php`, `remote.html`, `style.css`, `remote.css`, `app.js`, `remote.js`, `voice.js`):**
  - 2x2 grid of 4 tiles (`Lampu 1 D18`, `Lampu 2 D19`, `Lampu 3 TX2/D17`, `Lampu 4 RX2/D16`) + `voice.js` matching `1..4` (`satu..empat`) and `semua`.
