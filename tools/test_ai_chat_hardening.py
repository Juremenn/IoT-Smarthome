#!/usr/bin/env python3
"""
Regression suite for /api/ai/chat crash/hang isolation, timeouts,
Kirana Dewi local fallback, markdown JSON cleaning, and /api/status resilience.
"""

import http.cookiejar
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent


def make_opener():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar)), jar


def req_json(opener, url, method="GET", body=None, headers=None, timeout=15):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with opener.open(req, timeout=timeout) as res:
            raw = res.read().decode("utf-8")
            return res.status, json.loads(raw)
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8")
        return err.code, json.loads(raw)


def wait_for_server(base_url):
    for _ in range(40):
        try:
            with urllib.request.urlopen(base_url + "/remote", timeout=1) as res:
                if res.status == 200:
                    return
        except Exception:
            time.sleep(0.1)
    raise RuntimeError(f"Server did not start at {base_url}")


class FakeGeminiHandler(BaseHTTPRequestHandler):
    mode = "markdown_ok"

    def log_message(self, format, *args):
        return

    def do_GET(self):
        if FakeGeminiHandler.mode == "hang":
            time.sleep(14)
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"models": []}).encode("utf-8"))

    def do_POST(self):
        mode = FakeGeminiHandler.mode
        if mode == "hang":
            time.sleep(14)
            try:
                self.send_response(504)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":{"message":"upstream timeout"}}')
            except OSError:
                pass
            return
        if mode == "invalid_key":
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"error":{"code":400,"message":"API key not valid. Please pass a valid API key."}}')
            return
        if mode == "markdown_ok":
            fenced = '```json\n{\n  "reply": "Sugeng rawuh, pintu Rumah Joglo sudah saya buka penuh.",\n  "action": "open"\n}\n```'
            payload = {
                "candidates": [
                    {"content": {"parts": [{"text": fenced}]}}
                ]
            }
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(payload).encode("utf-8"))
            return


def start_fake_gemini():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), FakeGeminiHandler)
    srv.daemon_threads = True
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


def run_php_chat_request(php_bin, state_dir, env_overrides, body_dict, admin_token="adm_test_tok"):
    sessions_file = Path(state_dir) / "admin_sessions.json"
    sessions_file.write_text(json.dumps({admin_token: time.time() + 3600}), encoding="utf-8")
    telemetry_file = Path(state_dir) / "telemetry.json"
    telemetry_file.write_text(
        json.dumps({"door": "TERTUTUP", "flame": False, "distance": 24, "temp": 28.4, "humidity": 64.0, "tempValid": True}),
        encoding="utf-8",
    )

    runner_code = (
        '$_SERVER["REQUEST_URI"] = "/api/ai/chat"; '
        '$_SERVER["REQUEST_METHOD"] = "POST"; '
        f'$_COOKIE["admin_session"] = "{admin_token}"; '
        f'require {json.dumps(str(ROOT_DIR / "server" / "api.php"))};'
    )
    env = os.environ.copy()
    env["JOGLO_STATE_DIR"] = str(state_dir)
    env["JOGLO_PHP_STDIN_BODY"] = json.dumps(body_dict)
    env.update(env_overrides)

    t0 = time.monotonic()
    proc = subprocess.run(
        [php_bin, "-r", runner_code],
        input=json.dumps(body_dict).encode("utf-8"),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
        timeout=20,
    )
    elapsed = time.monotonic() - t0
    stdout_txt = proc.stdout.decode("utf-8", errors="replace").strip()
    stderr_txt = proc.stderr.decode("utf-8", errors="replace").strip()
    assert proc.returncode == 0, f"PHP exited {proc.returncode}: stdout={stdout_txt!r} stderr={stderr_txt!r}"
    return json.loads(stdout_txt), stderr_txt, elapsed


def test_dev_server_isolation_and_fallbacks(fake_gemini_url, tmp_dir):
    port = 18094
    base = f"http://127.0.0.1:{port}"

    failing_tts = Path(tmp_dir) / "fail_tts.py"
    failing_tts.write_text(
        "import sys\nsys.stderr.write('edge-tts mock error: binary missing\\n')\nsys.exit(2)\n",
        encoding="utf-8",
    )
    hanging_tts = Path(tmp_dir) / "hang_tts.py"
    hanging_tts.write_text(
        "import time, sys\ntime.sleep(12)\nsys.exit(0)\n",
        encoding="utf-8",
    )

    # 1) Server with invalid Gemini key + failing TTS: fallback brain + audio=None + repeated open_2s
    FakeGeminiHandler.mode = "invalid_key"
    env = os.environ.copy()
    env["ADMIN_PIN"] = "202607"
    env["GEMINI_MOCK_MODE"] = "0"
    env["GEMINI_API_KEY"] = "INVALID_KEY_FOR_TEST"
    env["GEMINI_API_BASE_URL"] = fake_gemini_url
    env["DISABLE_EDGE_TTS"] = "0"
    env["EDGE_TTS_SYNTH_SCRIPT"] = str(failing_tts)

    proc = subprocess.Popen(
        [sys.executable, str(ROOT_DIR / "tools" / "dev_server.py"), str(port)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
    )
    try:
        wait_for_server(base)
        admin, _ = make_opener()
        st, _ = req_json(admin, base + "/api/admin/login", "POST", {"pin": "202607"})
        assert st == 200

        # Repeated open_2s within 2s must not crash with Thread.cancel() AttributeError
        st1, r1 = req_json(admin, base + "/api/ai/chat", "POST", {"message": "Buka sebentar"})
        assert st1 == 200 and r1.get("ok") is True, f"Unexpected r1: {r1}"
        assert r1.get("fallback") is True, f"Expected fallback=True on invalid key, got: {r1}"
        assert r1.get("action") == "open_2s" and r1.get("actionExecuted") is True
        assert "audio" in r1 and r1["audio"] is None

        st2, r2 = req_json(admin, base + "/api/ai/chat", "POST", {"message": "Buka sebentar lagi"})
        assert st2 == 200 and r2.get("ok") is True and r2.get("action") == "open_2s"

        st3, r3 = req_json(admin, base + "/api/ai/chat", "POST", {"message": "Buka pintu"})
        assert st3 == 200 and r3.get("fallback") is True and r3.get("action") == "open"
        assert r3["status"]["door"] == "TERBUKA"

        st4, r4 = req_json(admin, base + "/api/ai/chat", "POST", {"message": "Tutup pintu"})
        assert st4 == 200 and r4.get("fallback") is True and r4.get("action") == "close"
        assert r4["status"]["door"] == "TERTUTUP"

        # 2) Markdown ```json ... ``` response from Gemini must parse cleanly with fallback=False
        FakeGeminiHandler.mode = "markdown_ok"
        st5, r5 = req_json(admin, base + "/api/ai/chat", "POST", {"message": "Tolong bukakan pintu"})
        assert st5 == 200 and r5.get("ok") is True, f"Markdown JSON parse failed: {r5}"
        assert r5.get("fallback") is False, f"Expected live Gemini parse (fallback=False), got: {r5}"
        assert r5.get("action") == "open" and "Sugeng rawuh" in r5.get("reply", "")
        assert r5.get("audio") is None

        # 3) Hung Gemini upstream (14s) must abort <= 8.8s AND /api/status must never fail concurrently
        FakeGeminiHandler.mode = "hang"
        poll_errors = []
        poll_latencies = []
        stop_polling = threading.Event()

        def poll_worker():
            poll_opener, _ = make_opener()
            while not stop_polling.is_set():
                t_p = time.monotonic()
                try:
                    code, data = req_json(poll_opener, base + "/api/status", "GET", timeout=2.0)
                    poll_latencies.append(time.monotonic() - t_p)
                    if code != 200 or "door" not in data:
                        poll_errors.append(f"HTTP {code}")
                except Exception as exc:
                    poll_errors.append(str(exc))
                time.sleep(0.15)

        poller = threading.Thread(target=poll_worker, daemon=True)
        poller.start()
        t0 = time.monotonic()
        st6, r6 = req_json(admin, base + "/api/ai/chat", "POST", {"message": "Tutup pintu"}, timeout=13)
        chat_elapsed = time.monotonic() - t0
        stop_polling.set()
        poller.join(timeout=2)

        assert st6 == 200 and r6.get("ok") is True and r6.get("fallback") is True
        assert r6.get("action") == "close"
        assert chat_elapsed <= 8.9, f"Gemini timeout exceeded 8s budget: {chat_elapsed:.2f}s"
        assert not poll_errors, f"/api/status failed during Gemini hang: {poll_errors}"
        assert len(poll_latencies) >= 5 and max(poll_latencies) < 0.8, f"Slow /api/status: {max(poll_latencies):.2f}s"
    finally:
        proc.terminate()
        _, stderr_bytes = proc.communicate(timeout=5)

    stderr_log = stderr_bytes.decode("utf-8", errors="replace")
    assert "400" in stderr_log or "API key" in stderr_log, f"Missing Gemini diagnostic log in stderr: {stderr_log!r}"
    assert "edge-tts" in stderr_log.lower(), f"Missing edge-tts diagnostic log in stderr: {stderr_log!r}"

    # 4) Hung edge-tts (12s) must abort <= 6.8s and return 200 OK with audio=None
    FakeGeminiHandler.mode = "markdown_ok"
    env["EDGE_TTS_SYNTH_SCRIPT"] = str(hanging_tts)
    proc2 = subprocess.Popen(
        [sys.executable, str(ROOT_DIR / "tools" / "dev_server.py"), str(port)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
    )
    try:
        wait_for_server(base)
        admin2, _ = make_opener()
        req_json(admin2, base + "/api/admin/login", "POST", {"pin": "202607"})
        t0 = time.monotonic()
        st7, r7 = req_json(admin2, base + "/api/ai/chat", "POST", {"message": "Buka pintu"}, timeout=12)
        tts_elapsed = time.monotonic() - t0
        assert st7 == 200 and r7.get("ok") is True and r7.get("audio") is None
        assert tts_elapsed <= 7.2, f"edge-tts timeout exceeded 6s budget: {tts_elapsed:.2f}s"
    finally:
        proc2.terminate()
        proc2.communicate(timeout=5)

    print(" [PASS] Python dev_server isolation, 8s/6s timeouts, fallbacks, diagnostics & /api/status resilience")


def test_php_backend(fake_gemini_url, tmp_dir):
    php_bin = "php"
    chk = subprocess.run([php_bin, "-l", str(ROOT_DIR / "server" / "api.php")], capture_output=True, text=True)
    assert chk.returncode == 0, f"PHP syntax error: {chk.stdout} {chk.stderr}"

    state_dir = Path(tmp_dir) / "php_state"
    state_dir.mkdir(parents=True, exist_ok=True)
    failing_tts = Path(tmp_dir) / "php_fail_tts.py"
    failing_tts.write_text(
        "import sys\nsys.stderr.write('php edge-tts test failure\\n')\nsys.exit(2)\n",
        encoding="utf-8",
    )
    hanging_tts = Path(tmp_dir) / "php_hang_tts.py"
    hanging_tts.write_text("import time\ntime.sleep(12)\n", encoding="utf-8")

    # 1) Invalid key -> 200 OK fallback=True + diagnostic stderr + door command written
    FakeGeminiHandler.mode = "invalid_key"
    res1, err1, _ = run_php_chat_request(
        php_bin,
        state_dir,
        {
            "GEMINI_API_KEY": "AIzaInvalidTestKey000",
            "GEMINI_API_BASE_URL": fake_gemini_url,
            "EDGE_TTS_SYNTH_SCRIPT": str(failing_tts),
        },
        {"message": "Buka pintu sekarang"},
    )
    assert res1.get("ok") is True and res1.get("fallback") is True, f"PHP fallback failed: {res1}"
    assert res1.get("action") == "open" and res1.get("audio") is None
    assert (state_dir / "cmd.txt").read_text(encoding="utf-8") == "open"
    assert "400" in err1 or "API key" in err1, f"Missing PHP Gemini diagnostic stderr: {err1!r}"
    assert "edge-tts" in err1.lower(), f"Missing PHP edge-tts diagnostic stderr: {err1!r}"

    # 2) Markdown ```json ... ``` cleaning
    FakeGeminiHandler.mode = "markdown_ok"
    res2, _, _ = run_php_chat_request(
        php_bin,
        state_dir,
        {
            "GEMINI_API_KEY": "AIzaValidMockKey12345",
            "GEMINI_API_BASE_URL": fake_gemini_url,
            "EDGE_TTS_SYNTH_SCRIPT": str(failing_tts),
        },
        {"message": "Halo Kirana"},
    )
    assert res2.get("ok") is True and res2.get("fallback") is False, f"PHP markdown parse failed: {res2}"
    assert res2.get("action") == "open" and "Sugeng rawuh" in res2.get("reply", "")

    # 3) Hung Gemini (14s) -> <= 8.9s timeout + fallback=True
    FakeGeminiHandler.mode = "hang"
    res3, _, elapsed3 = run_php_chat_request(
        php_bin,
        state_dir,
        {
            "GEMINI_API_KEY": "AIzaValidMockKey12345",
            "GEMINI_API_BASE_URL": fake_gemini_url,
            "DISABLE_EDGE_TTS": "1",
        },
        {"message": "Buka sebentar"},
    )
    assert res3.get("ok") is True and res3.get("fallback") is True and res3.get("action") == "open_2s"
    assert elapsed3 <= 8.9, f"PHP Gemini timeout exceeded 8s budget: {elapsed3:.2f}s"

    # 4) Hung edge-tts (12s) -> <= 7.2s timeout + audio=None
    FakeGeminiHandler.mode = "markdown_ok"
    res4, _, elapsed4 = run_php_chat_request(
        php_bin,
        state_dir,
        {
            "GEMINI_API_KEY": "AIzaValidMockKey12345",
            "GEMINI_API_BASE_URL": fake_gemini_url,
            "EDGE_TTS_SYNTH_SCRIPT": str(hanging_tts),
        },
        {"message": "Buka pintu"},
    )
    assert res4.get("ok") is True and res4.get("audio") is None
    assert elapsed4 <= 7.2, f"PHP edge-tts timeout exceeded 6s budget: {elapsed4:.2f}s"

    print(" [PASS] PHP api.php isolation, 8s/6s timeouts, markdown JSON cleaning & fallbacks")


def test_frontend_contracts():
    for js_name in ("app.js", "remote.js", "voice.js"):
        chk = subprocess.run(["node", "--check", str(ROOT_DIR / "web_src" / js_name)], capture_output=True, text=True)
        assert chk.returncode == 0, f"JS syntax error in {js_name}: {chk.stderr}"

    app_js = (ROOT_DIR / "web_src" / "app.js").read_text(encoding="utf-8")
    remote_js = (ROOT_DIR / "web_src" / "remote.js").read_text(encoding="utf-8")
    style_css = (ROOT_DIR / "web_src" / "style.css").read_text(encoding="utf-8")
    remote_css = (ROOT_DIR / "web_src" / "remote.css").read_text(encoding="utf-8")

    # Ensure /api/status never uses setInterval
    assert not re.search(r"setInterval\s*\([^)]*poll", app_js, re.I), "app.js must not use setInterval for polling"
    assert not re.search(r"setInterval\s*\([^)]*poll", remote_js, re.I), "remote.js must not use setInterval for polling"

    # Ensure remote.js uses AbortController for /api/status polling
    assert "pollController" in remote_js and "AbortController" in remote_js, "remote.js missing AbortController for polling"

    # Ensure 3000ms (3s) auto-reset for error state & toast in both app.js and remote.js
    assert "3000" in app_js and "Koneksi AI terganggu" in app_js
    assert "3000" in remote_js and "Koneksi AI terganggu" in remote_js

    # Ensure .voice-toast is positioned at top (never bottom over QR card / bottom-nav)
    for css_name, css_text in (("style.css", style_css), ("remote.css", remote_css)):
        m = re.search(r"\.voice-toast\s*\{([^}]+)\}", css_text)
        assert m, f".voice-toast block missing in {css_name}"
        block = m.group(1)
        assert "top:" in block and "bottom:" not in block, f".voice-toast in {css_name} still anchored to bottom: {block}"

    print(" [PASS] Frontend sequential polling, 3s error auto-reset, and top toast positioning verified")


def main():
    gemini_srv, gemini_url = start_fake_gemini()
    try:
        with tempfile.TemporaryDirectory() as tmp_dir:
            test_dev_server_isolation_and_fallbacks(gemini_url, tmp_dir)
            test_php_backend(gemini_url, tmp_dir)
            test_frontend_contracts()
        print("\nALL AI CHAT & STATUS POLLING HARDENING TESTS PASSED!")
    finally:
        gemini_srv.shutdown()


if __name__ == "__main__":
    main()
