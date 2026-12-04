#!/usr/bin/env python3
"""
Security, RBAC, Rate-Limiter, Guest Cooldown & XSS Verification Suite
for Smart Home Rumah Joglo.
"""

import http.cookiejar
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def make_opener():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(
        NoRedirectHandler(),
        urllib.request.HTTPCookieProcessor(jar),
    ), jar


def req_json(opener, base, method, path, body=None, headers=None):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    r = urllib.request.Request(base + path, data=data, headers=hdrs, method=method)
    try:
        with opener.open(r, timeout=4) as res:
            raw = res.read().decode("utf-8")
            ct = res.headers.get("Content-Type", "")
            return res.status, res.headers, (json.loads(raw) if "application/json" in ct else raw)
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8")
        ct = err.headers.get("Content-Type", "")
        return err.code, err.headers, (json.loads(raw) if "application/json" in ct else raw)


def wait_for_port(base):
    for _ in range(30):
        try:
            with urllib.request.urlopen(base + "/remote", timeout=1) as res:
                if res.status == 200:
                    return
        except Exception:
            time.sleep(0.15)
    raise RuntimeError("Ephemeral dev_server failed to start")


def main():
    port = 18089
    base = f"http://127.0.0.1:{port}"
    env = os.environ.copy()
    env["ADMIN_PIN"] = "202607"
    env["GEMINI_MOCK_MODE"] = "1"
    env["DISABLE_EDGE_TTS"] = "1"
    proc = subprocess.Popen(
        [sys.executable, "tools/dev_server.py", str(port)],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        env=env,
    )

    try:
        wait_for_port(base)
        anon_opener, _ = make_opener()
        admin_opener, admin_jar = make_opener()
        guest_opener, _ = make_opener()

        # 1. Anti-Static Leak & 302 Auto-Redirect on / and /index.html
        for root_path in ("/", "/index.html"):
            st, hdrs, body = req_json(anon_opener, base, "GET", root_path)
            assert st == 302, f"Expected 302 on unauthenticated {root_path}, got {st}"
            assert hdrs.get("Location") == "/remote", f"Expected redirect to /remote, got {hdrs.get('Location')}"
        print(" [PASS] Unauthenticated GET / & /index.html redirect 302 -> /remote")

        # 2. Public pages & login UI load 200
        for pub in ("/remote", "/stand-login", "/stand-login.css", "/stand-login.js", "/qr.js", "/voice.js", "/remote.css", "/remote.js", "/style.css", "/app.js"):
            st, _, _ = req_json(anon_opener, base, "GET", pub)
            assert st == 200, f"Expected 200 for {pub}, got {st}"
        print(" [PASS] Public /remote, /stand-login & static assets return HTTP 200")

        # 3. Anonymous callers blocked (403) on protected endpoints
        for method, ep in [
            ("GET", "/api/door?action=auto"),
            ("GET", "/api/door?action=set_mode&mode=0"),
            ("GET", "/api/lamp?action=on"),
            ("GET", "/api/flame?toggle_logic=1"),
            ("GET", "/api/calibrate?temp_offset=1"),
            ("POST", "/api/guest/revoke"),
            ("POST", "/api/guest/disconnect"),
            ("DELETE", "/api/guest/session"),
            ("POST", "/api/simulator/update"),
            ("POST", "/api/ai/chat"),
        ]:
            st, _, err = req_json(anon_opener, base, method, ep, {} if method == "POST" else None)
            assert st == 403, f"Expected 403 for anonymous {method} {ep}, got {st}"
        print(" [PASS] All protected & door endpoints reject anonymous access with 403")

        # 4. Guest start + XSS sanitization + RBAC isolation + 2s cooldown
        st, _, err_xss = req_json(guest_opener, base, "POST", "/api/guest/start", {"name": "<script></script>"})
        assert st == 400
        st, _, g_start = req_json(guest_opener, base, "POST", "/api/guest/start", {"name": "<b>Raka</b> <script>"})
        assert st == 200 and g_start["name"] == "Raka", f"Unexpected sanitized guest name: {g_start}"
        g_token = g_start["token"]

        # Guest cannot hit admin endpoints (403)
        st, _, _ = req_json(guest_opener, base, "GET", "/api/flame?toggle_logic=1", headers={"X-Guest-Token": g_token})
        assert st == 403
        st, _, _ = req_json(guest_opener, base, "POST", "/api/guest/revoke", {}, headers={"X-Guest-Token": g_token})
        assert st == 403

        # Guest CAN control door & hits 2s cooldown (429), and AI chat enforces same cooldown
        st, _, _ = req_json(guest_opener, base, "GET", "/api/door?action=auto", headers={"X-Guest-Token": g_token})
        assert st == 200
        st, _, cool = req_json(guest_opener, base, "GET", "/api/door?action=open", headers={"X-Guest-Token": g_token})
        assert st == 429 and cool["error"] == "cooldown"
        st, _, ai_q = req_json(guest_opener, base, "POST", "/api/ai/chat", {"message": "Berapa suhu sekarang?"}, headers={"X-Guest-Token": g_token})
        assert st == 200 and ai_q["ok"] is True and ai_q["action"] == "none" and "28.4" in ai_q["reply"]
        st, _, ai_cool = req_json(guest_opener, base, "POST", "/api/ai/chat", {"message": "Buka pintu sekarang"}, headers={"X-Guest-Token": g_token})
        assert st == 429 and ai_cool["error"] == "cooldown"
        print(" [PASS] Guest XSS sanitized, admin endpoints 403 for guest, door & AI chat cooldown 429")

        # 5. Admin Login sets HttpOnly SameSite=Lax Max-Age=43200 cookie & unlocks / and admin APIs
        st, hdrs, login_ok = req_json(admin_opener, base, "POST", "/api/admin/login", {"pin": "202607"})
        assert st == 200 and login_ok["ok"] is True
        set_cookie = hdrs.get("Set-Cookie", "")
        assert "admin_session=" in set_cookie and "HttpOnly" in set_cookie and "SameSite=Lax" in set_cookie and "Max-Age=43200" in set_cookie

        st, _, dash_html = req_json(admin_opener, base, "GET", "/")
        assert st == 200 and "Rumah Joglo" in dash_html and "btnAdminLock" in dash_html

        # Logged-in admin /stand-login redirects to /
        st, hdrs, _ = req_json(admin_opener, base, "GET", "/stand-login")
        assert st == 302 and hdrs.get("Location") == "/"

        # Logged-in admin CAN toggle flame logic, control 2 lamps, use AI chat door action & revoke guest session
        st, _, _ = req_json(admin_opener, base, "GET", "/api/flame?toggle_logic=1")
        assert st == 200
        st, _, ai_open = req_json(admin_opener, base, "POST", "/api/ai/chat", {"message": "Tolong buka pintu"})
        assert st == 200 and ai_open["ok"] is True and ai_open["action"] == "open" and ai_open["actionExecuted"] is True
        assert ai_open["status"]["door"] == "TERBUKA"
        st, _, ai_close = req_json(admin_opener, base, "POST", "/api/ai/chat", {"message": "Tutup pintunya ya"})
        assert st == 200 and ai_close["action"] == "close" and ai_close["status"]["door"] == "TERTUTUP"
        st, _, l2 = req_json(admin_opener, base, "GET", "/api/lamp?id=2&action=on")
        assert st == 200 and l2["lamps"] == [False, True] and l2["lampMask"] == 2
        assert l2["lampPins"] == [18, 19]
        st, _, lamp_all_on = req_json(admin_opener, base, "GET", "/api/lamp?action=on")
        assert st == 200 and lamp_all_on["lamp"] is True and lamp_all_on["lampMask"] == 3
        st, _, lamp_off = req_json(admin_opener, base, "GET", "/api/lamp?action=off")
        assert st == 200 and lamp_off["lamp"] is False and lamp_off["lampMask"] == 0
        st, _, rev = req_json(admin_opener, base, "POST", "/api/guest/revoke", {})
        assert st == 200 and rev["guest"]["active"] is False

        # Revoked guest is immediately denied (403)
        st, _, _ = req_json(guest_opener, base, "GET", "/api/door?action=open", headers={"X-Guest-Token": g_token})
        assert st == 403
        print(" [PASS] Admin PIN login cookie flags verified, RBAC passed, guest revoke -> 403")

        # 6. Admin Logout clears cookie & invalidates session on server
        st, hdrs, _ = req_json(admin_opener, base, "POST", "/api/admin/logout", {})
        assert st == 200 and "Max-Age=0" in hdrs.get("Set-Cookie", "")
        st, hdrs, _ = req_json(admin_opener, base, "GET", "/")
        assert st == 302 and hdrs.get("Location") == "/remote"
        print(" [PASS] Admin logout invalidates server session and clears cookie")

        # 7. Rate limiter blocks 6th wrong PIN attempt within 60s with 429
        rl_opener, _ = make_opener()
        for attempt in range(5):
            st, _, _ = req_json(rl_opener, base, "POST", "/api/admin/login", {"pin": "000000"})
            assert st == 401, f"Attempt {attempt+1} expected 401, got {st}"
        st, _, blocked = req_json(rl_opener, base, "POST", "/api/admin/login", {"pin": "202607"})
        assert st == 429 and blocked["error"] == "rate_limited"
        print(" [PASS] Login rate limiter triggers 429 after 5 failed attempts")

        print("\nALL SECURITY, RBAC, RATE-LIMITER & HARDENING TESTS PASSED!")
    finally:
        proc.terminate()
        proc.wait(timeout=5)


if __name__ == "__main__":
    main()
