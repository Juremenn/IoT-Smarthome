#!/usr/bin/env python3
"""
Local Mock Server & ESP32 Hardware Simulator
Smart Home Miniatur Rumah Joglo

Menyajikan dashboard terproteksi dari server/views/dashboard.php, halaman /stand-login,
halaman /remote untuk tamu 5 menit, dan API dengan RBAC + Rate Limiter + Cooldown.
"""

import os
import re
import sys
import json
import math
import time
import secrets
import threading
import urllib.error
import urllib.request
from http.cookies import SimpleCookie
from urllib.parse import urlparse, parse_qs, quote
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR / "tools") not in sys.path:
    sys.path.insert(0, str(BASE_DIR / "tools"))
try:
    from edge_tts_synth import synthesize_mp3_base64
except Exception:
    synthesize_mp3_base64 = None
WEB_SRC_DIR = BASE_DIR / "web_src"
ADMIN_VIEW_PATH = BASE_DIR / "server" / "views" / "dashboard.php"

GUEST_DURATION_SEC = 300
GUEST_COOLDOWN_SEC = 2.0
GUEST_MAX_NAME_LEN = 20

ADMIN_SESSION_TTL_SEC = 43200
ADMIN_PIN = os.environ.get("ADMIN_PIN") or "202607"
LOGIN_RATE_LIMIT_MAX = 5
LOGIN_RATE_WINDOW_SEC = 60.0

STATIC_TEXT_ASSETS = {
    "/remote": ("remote.html", "text/html; charset=utf-8"),
    "/remote.html": ("remote.html", "text/html; charset=utf-8"),
    "/stand-login.css": ("stand-login.css", "text/css; charset=utf-8"),
    "/stand-login.js": ("stand-login.js", "application/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/remote.css": ("remote.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
    "/remote.js": ("remote.js", "application/javascript; charset=utf-8"),
    "/qr.js": ("qr.js", "application/javascript; charset=utf-8"),
    "/voice.js": ("voice.js", "application/javascript; charset=utf-8"),
}


def load_dotenv_dict():
    env_map = {}
    env_file = BASE_DIR / ".env"
    if not env_file.is_file():
        return env_map
    try:
        for raw_line in env_file.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip()
            if len(v) >= 2 and ((v[0] == '"' and v[-1] == '"') or (v[0] == "'" and v[-1] == "'")):
                v = v[1:-1]
            if k:
                env_map[k] = v
    except Exception:
        pass
    return env_map


def read_config_env(key, default=""):
    val = os.environ.get(key)
    if val is not None and str(val).strip() != "":
        return str(val).strip()
    dot = load_dotenv_dict()
    if key in dot and dot[key].strip() != "":
        return dot[key].strip()
    return default


def sanitize_chat_reply(raw):
    text = str(raw or "").replace("\u2014", ", ").replace("\u2013", ", ")
    text = re.sub(r"[*_`#>-]+", "", text)
    text = re.sub(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]", "", text)
    return " ".join(text.split()).strip()


def build_kirana_system_prompt(telemetry):
    door = telemetry.get("door", "TERTUTUP")
    flame = "BAHAYA API TERDETEKSI (evakuasi aktif)" if telemetry.get("flame") else "Aman"
    dist = int(telemetry.get("distance", -1))
    dist_str = f"{dist} cm" if dist > 0 else "di luar jangkauan"
    temp_valid = bool(telemetry.get("tempValid"))
    temp_str = f"{float(telemetry.get('temp', 0)):.1f} C" if temp_valid else "belum terbaca"
    hum_str = f"{float(telemetry.get('humidity', 0)):.0f}%" if temp_valid else "belum terbaca"

    return (
        "Kamu adalah Kirana Dewi, pemandu ramah dan hangat untuk Smart Home Miniatur Rumah Joglo khas Jawa Tengah. "
        "Gunakan bahasa Indonesia yang santai, sopan, dan sesekali sentuhan halus bahasa Jawa seperti Sugeng rawuh, Monggo, atau Matur nuwun. "
        f"Kondisi sensor real-time saat ini: Status Pintu Servo SG90: {door}; Sensor Api: {flame}; "
        f"Jarak Ultrasonik HC-SR04: {dist_str} (otomatis buka jika <= 10 cm); Suhu ruangan DHT11: {temp_str}; Kelembapan udara: {hum_str}. "
        "Aturan ketat: "
        "1) Jawab singkat, natural, dan padat, maksimal 2 sampai 3 kalimat agar enak didengar saat dibacakan suara. "
        "2) Dilarang menggunakan markdown, bullet, nomor daftar, tanda bintang, emoji, atau tanda em dash. "
        "3) Jangan pernah mengarang fitur yang tidak ada. Tegaskan dengan ramah bahwa miniatur ini tidak memiliki lampu LED untuk kontrol suara; "
        "fitur utamanya adalah pintu servo SG90, sensor api evakuasi, ultrasonik, suhu dan kelembapan DHT11, serta layar OLED. "
        '4) Kembalikan HANYA JSON valid dengan format {"reply":"teks jawaban","action":"none"|"open_2s"|"open"|"close"}. '
        'Gunakan action "open_2s" jika pengguna minta buka pintu sebentar atau 2 detik, "open" untuk buka pintu terus, '
        '"close" untuk tutup atau kunci pintu, dan "none" jika hanya mengobrol atau menanyakan kondisi sensor.'
    )


def call_gemini_kirana(user_message, telemetry):
    if read_config_env("GEMINI_MOCK_MODE", "") == "1":
        low = user_message.lower()
        if any(w in low for w in ("sebentar", "2 detik", "dua detik")):
            return {"ok": True, "reply": "Monggo, pintu Rumah Joglo saya buka selama 2 detik ya.", "action": "open_2s"}
        if any(w in low for w in ("tutup", "kunci")):
            return {"ok": True, "reply": "Baik, pintu Rumah Joglo sudah saya tutup rapat. Matur nuwun.", "action": "close"}
        if "buka" in low:
            return {"ok": True, "reply": "Sugeng rawuh, pintu Rumah Joglo saya buka penuh sekarang.", "action": "open"}
        if "lampu" in low:
            return {"ok": True, "reply": "Maaf, kontrol suara Rumah Joglo khusus untuk pintu servo SG90 dan belum memiliki kontrol lampu LED.", "action": "none"}
        temp_val = telemetry.get("temp", 28.4)
        hum_val = telemetry.get("humidity", 64.0)
        return {
            "ok": True,
            "reply": f"Sugeng rawuh! Suhu di dalam Rumah Joglo saat ini {temp_val:.1f} derajat Celsius dengan kelembapan {hum_val:.0f} persen dan sensor api aman.",
            "action": "none",
        }

    api_key = read_config_env("GEMINI_API_KEY", "")
    if not api_key or api_key == "your_gemini_api_key_here":
        return {"ok": False, "status": 200, "error": "ai_not_configured", "message": "GEMINI_API_KEY belum diatur di file .env server."}

    primary_model = read_config_env("GEMINI_MODEL", "gemini-2.5-flash")
    models = []
    for m in (primary_model, "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"):
        if m not in models:
            models.append(m)

    last_http = 0
    for model in models:
        gen_cfg = {
            "temperature": 0.6,
            "maxOutputTokens": 512,
            "responseMimeType": "application/json",
            "responseSchema": {
                "type": "OBJECT",
                "properties": {
                    "reply": {"type": "STRING"},
                    "action": {"type": "STRING", "enum": ["none", "open_2s", "open", "close"]},
                },
                "required": ["reply", "action"],
            },
        }
        if "2.5" in model:
            gen_cfg["thinkingConfig"] = {"thinkingBudget": 0}
        req_body = json.dumps({
            "system_instruction": {"parts": [{"text": build_kirana_system_prompt(telemetry)}]},
            "contents": [{"role": "user", "parts": [{"text": user_message}]}],
            "generationConfig": gen_cfg,
        }).encode("utf-8")

        url = f"https://generativelanguage.googleapis.com/v1beta/models/{quote(model, safe='')}:generateContent"
        req = urllib.request.Request(
            url,
            data=req_body,
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                last_http = resp.status
                raw_resp = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            last_http = err.code
            if err.code == 404 or (err.code == 400 and "2.5" in model):
                continue
            break
        except Exception:
            break

        raw_text = ""
        try:
            parts = raw_resp["candidates"][0]["content"]["parts"]
            for part in parts:
                if part.get("thought"):
                    continue
                if isinstance(part.get("text"), str) and part["text"].strip():
                    raw_text = part["text"]
                    break
        except Exception:
            raw_text = ""

        parsed = None
        if isinstance(raw_text, str) and raw_text.strip():
            try:
                parsed = json.loads(raw_text)
            except Exception:
                match = re.search(r"\{.*\}", raw_text, flags=re.S)
                if match:
                    try:
                        parsed = json.loads(match.group(0))
                    except Exception:
                        parsed = None

        if isinstance(parsed, dict) and parsed.get("reply"):
            reply = sanitize_chat_reply(parsed["reply"])
            action = str(parsed.get("action", "none")).strip().lower()
            if action not in ("none", "open_2s", "open", "close"):
                action = "none"
            if reply:
                return {"ok": True, "reply": reply, "action": action}
        break

    return {
        "ok": False,
        "status": 200,
        "error": "gemini_failed",
        "message": f"Kirana Dewi gagal menghubungi Gemini (HTTP {last_http}).",
    }


def sanitize_guest_name(raw_name):
    text = re.sub(r"<[^>]*>", "", str(raw_name or ""))
    text = re.sub(r"[\x00-\x1f\x7f<>\"'`;]", "", text)
    return " ".join(text.split()).strip()


def load_admin_dashboard_html():
    raw = ADMIN_VIEW_PATH.read_text(encoding="utf-8")
    return re.sub(r"^<\?php.*?\?>\s*", "", raw, count=1, flags=re.S)


class SmartHomeState:
    def __init__(self):
        self.lock = threading.Lock()
        self.start_time = time.time()

        # Pintu & Servo (D13)
        self.door = "TERTUTUP"  # TERTUTUP, AUTO_CYCLE, TERBUKA, EVAKUASI
        self.doorTriggerMode = 3  # 0: Manual (Standby / Kontrol Web), 3: Ultrasonik
        self.auto_cycle_timer = None

        # Sensor Api (D34)
        self.flame = False
        self.flameRaw = 0
        self.flameActiveHigh = True

        # Sensor Ultrasonik (D25/D26)
        self.trigPin = 25
        self.echoPin = 26
        self.distance = 25
        self.maxDistance = 10
        self.rawEcho = 1450

        # DHT11
        self.temp = 28.4
        self.humidity = 64.0
        self.tempOffset = 0.0
        self.humOffset = 0.0
        self.tempValid = True
        self.dhtStatus = "OK"

        # Display & Sistem
        self.oled = True
        self.oledAddress = "0x3C"
        self.lamps = [False] * 2
        self.lampPins = [18, 19]
        self.ip = "127.0.0.1:8080 (Sim)"

        # Security State
        self.guest_session = None
        self.admin_sessions = {}
        self.login_failures = {}

    def _prune_security_locked(self, now=None):
        ts = time.time() if now is None else now
        if self.guest_session and ts >= self.guest_session["expiresAt"]:
            self.guest_session = None
        expired_admins = [tok for tok, exp in self.admin_sessions.items() if ts >= exp]
        for tok in expired_admins:
            del self.admin_sessions[tok]

    def is_admin_valid(self, token):
        if not token:
            return False
        with self.lock:
            now = time.time()
            self._prune_security_locked(now)
            for stored, exp in self.admin_sessions.items():
                if secrets.compare_digest(token, stored) and now < exp:
                    return True
            return False

    def login_admin(self, raw_pin, client_ip):
        pin = str(raw_pin or "").strip()
        with self.lock:
            now = time.time()
            self._prune_security_locked(now)
            recent = [t for t in self.login_failures.get(client_ip, []) if now - t < LOGIN_RATE_WINDOW_SEC]
            self.login_failures[client_ip] = recent
            if len(recent) >= LOGIN_RATE_LIMIT_MAX:
                oldest = recent[0]
                retry_after = max(1, int(math.ceil(LOGIN_RATE_WINDOW_SEC - (now - oldest))))
                return 429, None, {
                    "ok": False,
                    "error": "rate_limited",
                    "retryAfterSec": retry_after,
                    "message": f"Terlalu banyak percobaan PIN gagal. Coba lagi dalam {retry_after} detik.",
                }

            if not pin or not secrets.compare_digest(pin, ADMIN_PIN):
                recent.append(now)
                self.login_failures[client_ip] = recent
                return 401, None, {
                    "ok": False,
                    "error": "invalid_pin",
                    "message": "PIN salah. Periksa kembali PIN penjaga stand.",
                }

            self.login_failures.pop(client_ip, None)
            token = secrets.token_hex(32)
            self.admin_sessions[token] = now + ADMIN_SESSION_TTL_SEC
            return 200, token, {"ok": True, "redirect": "/"}

    def logout_admin(self, token):
        with self.lock:
            if token:
                for stored in list(self.admin_sessions.keys()):
                    if secrets.compare_digest(token, stored):
                        del self.admin_sessions[stored]
        return 200, {"ok": True, "redirect": "/stand-login"}

    def _guest_summary_locked(self, guest_token=None, now=None):
        ts = time.time() if now is None else now
        self._prune_security_locked(ts)
        if not self.guest_session:
            summary = {"active": False, "name": "", "remainingSec": 0}
            if guest_token is not None:
                return summary, False
            return summary, None

        rem = max(0, int(math.ceil(self.guest_session["expiresAt"] - ts)))
        summary = {
            "active": True,
            "name": self.guest_session["name"],
            "remainingSec": rem,
        }
        if guest_token is not None:
            return summary, bool(guest_token and secrets.compare_digest(guest_token, self.guest_session["token"]))
        return summary, None

    def start_guest(self, raw_name):
        name = sanitize_guest_name(raw_name)
        if not name or len(name) > GUEST_MAX_NAME_LEN:
            return 400, None, {"ok": False, "error": "invalid_name", "message": "Nama wajib diisi (maksimal 20 karakter tanpa tag HTML)."}

        with self.lock:
            now = time.time()
            self._prune_security_locked(now)
            if self.guest_session:
                rem = max(0, int(math.ceil(self.guest_session["expiresAt"] - now)))
                return 409, None, {
                    "ok": False,
                    "error": "busy",
                    "activeGuest": self.guest_session["name"],
                    "remainingSec": rem,
                }

            token = secrets.token_hex(16)
            expires_at = now + GUEST_DURATION_SEC
            self.guest_session = {
                "token": token,
                "name": name,
                "startedAt": now,
                "expiresAt": expires_at,
                "lastCmdAt": 0.0,
            }
            return 200, token, {
                "ok": True,
                "token": token,
                "name": name,
                "remainingSec": GUEST_DURATION_SEC,
                "expiresAt": int(expires_at),
            }

    def disconnect_guest(self):
        with self.lock:
            self.guest_session = None
        return 200, {"ok": True, "guest": {"active": False, "name": "", "remainingSec": 0}}

    def validate_guest_action(self, token, check_fire=True):
        with self.lock:
            now = time.time()
            self._prune_security_locked(now)
            if not self.guest_session or not token or not secrets.compare_digest(token, self.guest_session["token"]):
                return 403, {"ok": False, "error": "forbidden", "message": "Sesi kendali kamu sudah berakhir atau tidak sah."}
            if check_fire and self.flame:
                return 409, {"ok": False, "error": "fire_active", "message": "Bahaya api terdeteksi! Pintu evakuasi terbuka penuh."}
            elapsed = now - self.guest_session["lastCmdAt"]
            if elapsed < GUEST_COOLDOWN_SEC:
                retry_sec = round(GUEST_COOLDOWN_SEC - elapsed, 1)
                return 429, {
                    "ok": False,
                    "error": "cooldown",
                    "retryAfterSec": retry_sec,
                    "message": f"Tunggu sebentar (jeda {retry_sec} detik).",
                }
            self.guest_session["lastCmdAt"] = now
            return 200, None

    def trigger_auto_door(self):
        if self.door == "EVAKUASI":
            return
        self.door = "AUTO_CYCLE"
        if self.auto_cycle_timer and self.auto_cycle_timer.is_alive():
            self.auto_cycle_timer.cancel()

        def close_door():
            time.sleep(2.0)
            with self.lock:
                if self.door == "AUTO_CYCLE":
                    self.door = "TERTUTUP"

        self.auto_cycle_timer = threading.Thread(target=close_door, daemon=True)
        self.auto_cycle_timer.start()

    def update_automation(self):
        if self.flame:
            self.door = "EVAKUASI"
        elif self.door == "EVAKUASI" and not self.flame:
            self.door = "TERTUTUP"

        if self.doorTriggerMode == 3 and (0 < self.distance <= self.maxDistance):
            if self.door == "TERTUTUP":
                self.trigger_auto_door()

    def to_dict(self, guest_token=None):
        with self.lock:
            self.update_automation()
            uptime_sec = int(time.time() - self.start_time)
            guest_summary, guest_authorized = self._guest_summary_locked(guest_token=guest_token)

            payload = {
                "flame": bool(self.flame),
                "flameRaw": int(self.flameRaw),
                "flameActiveHigh": bool(self.flameActiveHigh),
                "door": str(self.door),
                "doorTriggerMode": int(self.doorTriggerMode),
                "oled": bool(self.oled),
                "oledAddress": str(self.oledAddress),
                "trigPin": int(self.trigPin),
                "echoPin": int(self.echoPin),
                "distance": int(self.distance),
                "maxDistance": int(self.maxDistance),
                "temp": round(float(self.temp + self.tempOffset), 1),
                "humidity": round(max(0.0, min(100.0, float(self.humidity + self.humOffset))), 1),
                "tempValid": bool(self.tempValid),
                "dhtStatus": str(self.dhtStatus),
                "dhtCalibrated": bool(abs(self.tempOffset) > 0.001 or abs(self.humOffset) > 0.001),
                "tempOffset": round(float(self.tempOffset), 1),
                "humOffset": round(float(self.humOffset), 1),
                "lamp": any(self.lamps),
                "lampMask": sum((1 << i) for i, v in enumerate(self.lamps) if v),
                "lamps": list(self.lamps),
                "lampPins": list(self.lampPins),
                "rawEcho": int(self.rawEcho),
                "ip": str(self.ip),
                "uptime": uptime_sec,
                "guest": guest_summary,
            }
            if guest_authorized is not None:
                payload["guestAuthorized"] = guest_authorized
            return payload


state = SmartHomeState()


class MockServerHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        if args and "GET /api/status" in str(args[0]):
            return
        super().log_message(format, *args)

    def send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Guest-Token")

    def get_cookie(self, name):
        raw_cookie = self.headers.get("Cookie", "")
        if not raw_cookie:
            return None
        jar = SimpleCookie()
        try:
            jar.load(raw_cookie)
        except Exception:
            return None
        morsel = jar.get(name)
        return morsel.value.strip() if morsel else None

    def extract_guest_token(self, query):
        hdr = self.headers.get("X-Guest-Token")
        if hdr:
            return hdr.strip()
        vals = query.get("guestToken") or []
        if vals:
            return vals[0].strip()
        return self.get_cookie("guest_token")

    def require_admin(self):
        admin_tok = self.get_cookie("admin_session")
        if state.is_admin_valid(admin_tok):
            return True
        self.send_json(
            {"ok": False, "error": "forbidden", "message": "Akses ditolak. Login penjaga stand diperlukan."},
            status_code=403,
        )
        return False

    def send_redirect(self, location):
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_cors_headers()
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)
        admin_tok = self.get_cookie("admin_session")
        is_admin = state.is_admin_valid(admin_tok)

        # 1. Protected Admin Dashboard (Never served statically without auth)
        if path in ("/", "/index.html"):
            if not is_admin:
                self.send_redirect("/remote")
                return
            if not ADMIN_VIEW_PATH.exists():
                self.send_error(404, "server/views/dashboard.php not found")
                return
            html = load_admin_dashboard_html()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.end_headers()
            self.wfile.write(html.encode("utf-8"))
            return

        # 2. Admin Stand Login Route
        if path in ("/stand-login", "/stand-login.html"):
            if is_admin:
                self.send_redirect("/")
                return
            login_file = WEB_SRC_DIR / "stand-login.html"
            if not login_file.exists():
                self.send_error(404, "web_src/stand-login.html not found")
                return
            content = login_file.read_text(encoding="utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.end_headers()
            self.wfile.write(content.encode("utf-8"))
            return

        # 3. Public Static Web Assets & /remote
        if path in STATIC_TEXT_ASSETS:
            filename, content_type = STATIC_TEXT_ASSETS[path]
            target_file = WEB_SRC_DIR / filename
            if not target_file.exists():
                self.send_error(404, f"web_src/{filename} not found")
                return
            content = target_file.read_text(encoding="utf-8")
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(content.encode("utf-8"))
            return

        elif path in ("/alarm.mp3", "/welcome.mp3", "/tour-1.mp3", "/tour-2.mp3", "/tour-3.mp3", "/tour-4.mp3", "/tour-5.mp3", "/tour-6.mp3"):
            mp3_file = WEB_SRC_DIR / path.lstrip("/")
            data = mp3_file.read_bytes() if mp3_file.exists() else b""
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(data)
            return

        elif path in ("/joglo.png", "/guide-female.png", "/guide-male.png", "/guide-body.png", "/guide-arm.png"):
            img_file = WEB_SRC_DIR / path.lstrip("/")
            data = img_file.read_bytes() if img_file.exists() else b""
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(data)
            return

        # 4. Telemetry & RBAC REST APIs
        elif path == "/api/status":
            hdr_or_q = self.headers.get("X-Guest-Token") or (query.get("guestToken") or [None])[0]
            guest_token = hdr_or_q.strip() if hdr_or_q else (None if is_admin else self.get_cookie("guest_token"))
            self.send_json(state.to_dict(guest_token=guest_token))
            return

        elif path == "/api/door":
            action = query.get("action", [""])[0]
            is_voice = query.get("voice", [""])[0] == "1"

            if action == "set_mode":
                if not self.require_admin():
                    return
                with state.lock:
                    mode = query.get("mode", [""])[0]
                    if mode.isdigit():
                        state.doorTriggerMode = int(mode)
                self.send_json(state.to_dict())
                return

            if is_admin:
                if is_voice:
                    with state.lock:
                        if state.flame:
                            self.send_json(
                                {"ok": False, "error": "fire_active", "message": "Bahaya api aktif! Pintu evakuasi terbuka penuh."},
                                status_code=409,
                            )
                            return
                with state.lock:
                    if action == "auto":
                        state.trigger_auto_door()
                    elif action == "open":
                        state.door = "TERBUKA"
                    elif action == "close":
                        state.door = "TERTUTUP"
                self.send_json(state.to_dict())
                return

            # Require valid unexpired active guest session + 2s cooldown
            guest_token = self.extract_guest_token(query)
            status_code, err_payload = state.validate_guest_action(guest_token, check_fire=True)
            if err_payload is not None:
                self.send_json(err_payload, status_code=status_code)
                return

            with state.lock:
                if action == "auto":
                    state.trigger_auto_door()
                elif action == "open":
                    state.door = "TERBUKA"
                elif action == "close":
                    state.door = "TERTUTUP"
            self.send_json(state.to_dict(guest_token=guest_token))
            return

        elif path == "/api/lamp":
            action = query.get("action", ["toggle"])[0]
            lamp_id_raw = query.get("id", [""])[0]
            guest_token = None
            if not is_admin:
                guest_token = self.extract_guest_token(query)
                status_code, err_payload = state.validate_guest_action(guest_token, check_fire=False)
                if err_payload is not None:
                    self.send_json(err_payload, status_code=status_code)
                    return

            with state.lock:
                idx = int(lamp_id_raw) - 1 if lamp_id_raw.isdigit() else -1
                if 0 <= idx < len(state.lamps):
                    if action == "on":
                        state.lamps[idx] = True
                    elif action == "off":
                        state.lamps[idx] = False
                    else:
                        state.lamps[idx] = not state.lamps[idx]
                else:
                    if action == "on":
                        state.lamps = [True] * len(state.lamps)
                    elif action == "off":
                        state.lamps = [False] * len(state.lamps)
                    else:
                        next_all = not any(state.lamps)
                        state.lamps = [next_all] * len(state.lamps)
            self.send_json(state.to_dict(guest_token=guest_token))
            return

        elif path == "/api/flame":
            if not self.require_admin():
                return
            with state.lock:
                if "toggle_logic" in query:
                    state.flameActiveHigh = not state.flameActiveHigh
            self.send_json(state.to_dict())
            return

        elif path == "/api/calibrate":
            if not self.require_admin():
                return
            with state.lock:
                if "reset" in query:
                    state.tempOffset = 0.0
                    state.humOffset = 0.0
                else:
                    if "temp_offset" in query:
                        try:
                            state.tempOffset = max(-30.0, min(30.0, float(query["temp_offset"][0])))
                        except ValueError:
                            pass
                    if "hum_offset" in query:
                        try:
                            state.humOffset = max(-50.0, min(50.0, float(query["hum_offset"][0])))
                        except ValueError:
                            pass
            self.send_json(state.to_dict())
            return

        self.send_error(404, "Not Found")

    def do_POST(self):
        parsed = urlparse(self.path)
        content_length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_length).decode("utf-8") if content_length > 0 else ""
        try:
            data = json.loads(body) if body else {}
        except Exception:
            data = {}

        if parsed.path == "/api/admin/login":
            client_ip = self.client_address[0]
            status_code, admin_tok, payload = state.login_admin(data.get("pin", ""), client_ip)
            extra_headers = []
            if admin_tok:
                extra_headers.append(
                    ("Set-Cookie", f"admin_session={admin_tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age={ADMIN_SESSION_TTL_SEC}")
                )
            self.send_json(payload, status_code=status_code, extra_headers=extra_headers)
            return

        if parsed.path == "/api/admin/logout":
            admin_tok = self.get_cookie("admin_session")
            status_code, payload = state.logout_admin(admin_tok)
            self.send_json(
                payload,
                status_code=status_code,
                extra_headers=[("Set-Cookie", "admin_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")],
            )
            return

        if parsed.path == "/api/guest/start":
            status_code, guest_tok, payload = state.start_guest(data.get("name", ""))
            extra_headers = []
            if guest_tok:
                extra_headers.append(
                    ("Set-Cookie", f"guest_token={guest_tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age={GUEST_DURATION_SEC}")
                )
            self.send_json(payload, status_code=status_code, extra_headers=extra_headers)
            return

        if parsed.path in ("/api/guest/disconnect", "/api/guest/revoke"):
            if not self.require_admin():
                return
            status_code, payload = state.disconnect_guest()
            self.send_json(
                payload,
                status_code=status_code,
                extra_headers=[("Set-Cookie", "guest_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")],
            )
            return

        if parsed.path == "/api/ai/chat":
            admin_tok = self.get_cookie("admin_session")
            is_admin = state.is_admin_valid(admin_tok)
            guest_token = None
            if not is_admin:
                guest_token = self.extract_guest_token(parse_qs(parsed.query))
                with state.lock:
                    state._prune_security_locked()
                    guest_ok = bool(
                        state.guest_session
                        and guest_token
                        and secrets.compare_digest(guest_token, state.guest_session["token"])
                    )
                if not guest_ok:
                    self.send_json(
                        {"ok": False, "error": "forbidden", "message": "Sesi kendali kamu sudah berakhir atau tidak sah."},
                        status_code=403,
                    )
                    return

            raw_msg = str(data.get("message", ""))
            user_msg = " ".join(re.sub(r"<[^>]*>", "", raw_msg).split()).strip()[:300]
            if not user_msg:
                self.send_json(
                    {"ok": False, "error": "empty_message", "message": "Pesan suara tidak boleh kosong."},
                    status_code=400,
                )
                return

            telemetry_now = state.to_dict(guest_token=guest_token)
            ai = call_gemini_kirana(user_msg, telemetry_now)
            if not ai.get("ok"):
                self.send_json(
                    {"ok": False, "error": ai.get("error", "ai_error"), "message": ai.get("message", "Gagal menghubungi Kirana Dewi.")},
                    status_code=int(ai.get("status", 502)),
                )
                return

            reply = ai["reply"]
            action = ai["action"]
            action_executed = False
            action_blocked_reason = None

            if action in ("open_2s", "open", "close"):
                if telemetry_now.get("flame"):
                    action_blocked_reason = "fire_active"
                else:
                    if not is_admin:
                        st_code, err_payload = state.validate_guest_action(guest_token, check_fire=True)
                        if err_payload is not None:
                            self.send_json(err_payload, status_code=st_code)
                            return
                    with state.lock:
                        if action == "open_2s":
                            state.trigger_auto_door()
                        elif action == "open":
                            state.door = "TERBUKA"
                        elif action == "close":
                            state.door = "TERTUTUP"
                    action_executed = True

            audio_data_uri = None
            if synthesize_mp3_base64 is not None and read_config_env("DISABLE_EDGE_TTS", "") != "1":
                voice_name = read_config_env("EDGE_TTS_VOICE", "id-ID-GadisNeural")
                voice_rate = read_config_env("EDGE_TTS_RATE", "+5%")
                b64_mp3 = synthesize_mp3_base64(reply, voice=voice_name, rate=voice_rate, timeout_sec=9.0)
                if b64_mp3:
                    audio_data_uri = f"data:audio/mpeg;base64,{b64_mp3}"

            latest_status = state.to_dict(guest_token=guest_token)
            self.send_json({
                "ok": True,
                "reply": reply,
                "action": action,
                "actionExecuted": action_executed,
                "actionBlockedReason": action_blocked_reason,
                "audioDataUri": audio_data_uri,
                "ttsOk": audio_data_uri is not None,
                "status": latest_status,
            })
            return

        if parsed.path == "/api/simulator/update":
            if not self.require_admin():
                return
            with state.lock:
                if "temp" in data:
                    state.temp = float(data["temp"])
                if "humidity" in data:
                    state.humidity = float(data["humidity"])
                if "distance" in data:
                    state.distance = int(data["distance"])
                if "flame" in data:
                    state.flame = bool(data["flame"])
                    state.flameRaw = 1 if state.flame else 0
                if "doorTriggerMode" in data:
                    mode_val = int(data["doorTriggerMode"])
                    if mode_val in (0, 3):
                        state.doorTriggerMode = mode_val

            self.send_json(state.to_dict())
            return

        self.send_error(404, "Not Found")

    def do_DELETE(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/guest/session":
            if not self.require_admin():
                return
            status_code, payload = state.disconnect_guest()
            self.send_json(
                payload,
                status_code=status_code,
                extra_headers=[("Set-Cookie", "guest_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")],
            )
            return
        self.send_error(404, "Not Found")

    def send_json(self, data, status_code=200, extra_headers=None):
        payload = json.dumps(data)
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_cors_headers()
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(payload.encode("utf-8"))


def run_server(port=8080):
    server_address = ("", port)
    httpd = ThreadingHTTPServer(server_address, MockServerHandler)
    print("\n" + "=" * 58)
    print("  SMART HOME MINIATUR RUMAH JOGLO - HARDENED DEV SERVER")
    print(f"  Dashboard (Auth): http://localhost:{port}/")
    print(f"  Stand Login:      http://localhost:{port}/stand-login")
    print(f"  Guest Remote:     http://localhost:{port}/remote")
    print("=" * 58 + "\n")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[STOP] Server dev dimatikan.")
        httpd.server_close()


if __name__ == "__main__":
    port = 8080
    if len(sys.argv) > 1 and sys.argv[1].isdigit():
        port = int(sys.argv[1])
    run_server(port)
