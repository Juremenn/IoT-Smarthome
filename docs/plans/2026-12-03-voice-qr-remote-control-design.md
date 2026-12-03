# Design: Voice Command, QR Remote Access, and 5-Minute Guest Session (/remote)

Date: 2026-12-03
Status: Approved
Dials: ENERGY 2 / RHYTHM 2 / MOTION 2

## 1. Understanding Summary

- **What is being built:**
  1. Two-column interactive card grid at the bottom of the main Rumah Joglo dashboard (`/`):
     - **Left column (Kontrol Suara):** Clean iOS/Siri-inspired microphone control using Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`, `lang = 'id-ID'`), animated terracotta equalizer bars while listening, flexible Indonesian transcript parsing (`buka`, `tutup`, `sebentar` / `2 detik` / `auto`), clickable example chips, transcript preview, and Kirana Dewi reaction toast feedback.
     - **Right column (Kendali dari HP):** Crisp offline SVG QR Code linking to `${window.location.origin}/remote`, title *"Kendalikan dari HP"*, subtitle *"Scan QR, masukkan nama, dan coba langsung selama 5 menit."*, plus a live active-guest indicator badge with remaining time (`MM:SS` in `tabular-nums`) and an operator **"Putuskan"** button.
  2. Mobile-first guest remote page (`/remote` served via `web_src/remote.html`):
     - **Stage 1 (Entry Form):** Joglo squircle icon, *"Sugeng Rawuh!"*, required name input (`maxlength="20"`), primary CTA **"Mulai Kendali (5 Menit)"** calling `POST /api/guest/start`. Handles active session conflict (`409`) cleanly with current holder name and remaining seconds.
     - **Stage 2 (Active Control):** Header `"Halo, [Nama]"` with live `MM:SS` pill (amber warning state under 60s), thumb-friendly servo controls (**Buka 2 Detik**, **Buka Terus**, **Tutup**), real-time distance & flame telemetry, and conditional Voice Control shown only when `window.isSecureContext` and `SpeechRecognition` are available.
     - **Stage 3 (Expired / Disconnected):** Smooth transition at `00:00` or on `401`/`403` to *"Waktu Sesi Habis - Terima kasih sudah mencoba Rumah Joglo, [Nama]!"* with all servo controls disabled.
  3. Backend session management across both local Python (`tools/dev_server.py`) and production VPS Apache2 PHP (`server/api.php` + `server/iot-api.conf`).
- **Explicit Non-Goals:** No changes to `server/telemetry.php` ESP32 polling protocol, no SQL database, no ESP32 flash AP packaging for `/remote` or guest session APIs.

## 2. Assumptions & Non-Functional Requirements

- **Traffic & Concurrency:** Small exhibition/stand load (1 active controller + occasional queued visitors); existing 700-1000ms telemetry polling cleanly carries guest status without extra WebSockets.
- **Security & Safety:**
  - Fire danger (`flame === true`) blocks voice commands and guest `/remote` servo commands (`409`) so the evacuation door remains fully open.
  - Guest `/remote` commands require a valid session token (`X-Guest-Token` header or `guestToken` parameter), checked against server timestamps (`300s` expiry) and a `2s` per-command servo cooldown (`429`).
  - Operator actions directly from `/` without `guestToken` remain permitted alongside or independent of guests, plus explicit **"Putuskan"** control.
  - Guest names are trimmed, capped at 20 chars, and rendered solely with `textContent` to prevent XSS.
- **Reliability & Offline Readiness:** QR rendering runs 100% client-side in pure JS/SVG (`web_src/qr.js`) with zero external CDN dependencies.
- **Visual Direction (`/antislop`):** Clean, bright iOS minimalist (`#F5F5F7` canvas, `#FFFFFF` cards, `rgba(0,0,0,0.06)` border, Poppins exclusively, `tabular-nums` for timers/IP, terracotta `#A84A28` reserved for active voice/brand accent).

## 3. Decision Log

| Topic | Decision | Alternatives Considered | Rationale |
|-------|----------|------------------------|-----------|
| Backend Target | Support both `tools/dev_server.py` (in-memory) and `server/api.php` (`/tmp/guest_session.json` + `flock`) + `server/iot-api.conf` | Python local only; PHP only | Ensures stand demo works identically on laptop simulator and VPS (`32.236.238.28`) without drift. |
| Active Guest Conflict | Reject new guest with `409 Conflict` showing holder name & remaining seconds | Auto-overwrite previous guest | Prevents visitors from kicking each other mid-demo; stand guard retains **"Putuskan"** override. |
| Frontend & QR Architecture | Separate lightweight `web_src/remote.html` + offline pure-JS SVG generator `web_src/qr.js` | Single-page hash route + CDN library; Server-side PHP QR | Zero CDN failure risk at events, crisp retina SVG, and minimal mobile payload for `/remote`. |

## 4. Architecture & Data Flow

### Backend API Contract
- `POST /api/guest/start`
  - Body JSON: `{ "name": "..." }` (trimmed, 1-20 chars; `400` if invalid).
  - Active session check: if `expiresAt > now`, returns `409` `{ ok: false, error: "busy", activeGuest, remainingSec }`.
  - On success: generates random 32-char hex token, stores `{ token, name, startedAt, expiresAt: now + 300, lastCmdAt: 0 }`, returns `200` `{ ok: true, token, name, remainingSec: 300, expiresAt }`.
- `POST /api/guest/disconnect`
  - Clears active session immediately; returns `200` `{ ok: true }`.
- `GET /api/status`
  - Always includes `guest: { active: bool, name: string, remainingSec: int }`.
  - If `guestToken` (`?guestToken=` or `X-Guest-Token`) is sent, adds `guestAuthorized: bool` (`true` only when matching active, unexpired session).
- `GET /api/door?action=auto|open|close`
  - If request includes `guestToken` (from `/remote`):
    - Reject `401` `{ error: "expired" }` if token is missing/mismatched/expired.
    - Reject `409` `{ error: "fire_active" }` if `flame === true`.
    - Reject `429` `{ error: "cooldown", retryAfterSec }` if `now - lastCmdAt < 2.0`.
    - On allowed action: updates `lastCmdAt = now` and executes servo command.
  - Voice commands on `/` share `flame` lock check in client (`409`/warning feedback if fire active).
- **Routing (`server/iot-api.conf` & `dev_server.py`):**
  - Serve `/remote` -> `remote.html`
  - Route `/api/guest/start` and `/api/guest/disconnect` -> `api.php` (Apache) / `MockServerHandler` (Python)

### Verification Plan
1. Unit-verify `qr.js` QR matrix generation against sample URLs (scannability/module validation via Node + Python test).
2. Run automated API lifecycle tests against `tools/dev_server.py` covering `start (200) -> duplicate start (409) -> guest door (200) -> rapid door cooldown (429) -> disconnect (200) -> old token rejected (401)`.
3. Verify `node --check` on all JS files, `php -l` if PHP CLI exists, CSS brace balance, zero em dashes (`R-02`), WCAG AA contrast (`R-25`), and HTTP `200` responses for `/`, `/remote`, `/qr.js`, `/remote.js`, `/remote.css`.
