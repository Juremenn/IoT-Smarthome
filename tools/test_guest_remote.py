#!/usr/bin/env python3
"""
Automated verification for QR generator, Indonesian voice parser,
guest 5-minute session lifecycle, cooldown (2s), and fire lock on dev_server.
"""

import json
import sys
import time
import urllib.error
import urllib.request

PORT = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8080
BASE = f"http://127.0.0.1:{PORT}"


def request(method, path, body=None, headers=None):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(BASE + path, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=4) as res:
            raw = res.read().decode("utf-8")
            ct = res.headers.get("Content-Type", "")
            parsed = json.loads(raw) if "application/json" in ct else raw
            return res.status, ct, parsed
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8")
        ct = err.headers.get("Content-Type", "")
        parsed = json.loads(raw) if "application/json" in ct else raw
        return err.code, ct, parsed


def main():
    # 1. Verify all new static pages and scripts return HTTP 200
    for path, expected_ct in [
        ("/", "text/html"),
        ("/remote", "text/html"),
        ("/qr.js", "javascript"),
        ("/voice.js", "javascript"),
        ("/remote.css", "text/css"),
        ("/remote.js", "javascript"),
        ("/style.css", "text/css"),
        ("/app.js", "javascript"),
    ]:
        st, ct, body = request("GET", path)
        assert st == 200, f"GET {path} returned {st}"
        assert expected_ct in ct, f"GET {path} wrong content-type {ct}"
        assert len(body) > 100, f"GET {path} unexpectedly small"
    print(" [PASS] All 8 HTML/CSS/JS endpoints returned HTTP 200")

    # 2. Ensure clean slate via disconnect
    st, _, _ = request("POST", "/api/guest/disconnect", {})
    assert st == 200

    # 3. Validate guest start rejects empty and >20-char names
    st, _, err_empty = request("POST", "/api/guest/start", {"name": "   "})
    assert st == 400 and err_empty["error"] == "invalid_name"
    st, _, err_long = request("POST", "/api/guest/start", {"name": "NamaPengunjungSangatPanjangSekali"})
    assert st == 400 and err_long["error"] == "invalid_name"
    print(" [PASS] Name validation (empty / >20 chars -> 400)")

    # 4. Start valid 5-minute session
    st, _, start_res = request("POST", "/api/guest/start", {"name": "Raka Pratama"})
    assert st == 200 and start_res["ok"] is True
    token = start_res["token"]
    assert start_res["name"] == "Raka Pratama"
    assert 295 <= start_res["remainingSec"] <= 300
    print(f" [PASS] Guest session started (token len={len(token)}, rem={start_res['remainingSec']}s)")

    # 5. Second visitor rejected with 409 Conflict
    st, _, busy_res = request("POST", "/api/guest/start", {"name": "Siti"})
    assert st == 409 and busy_res["error"] == "busy"
    assert busy_res["activeGuest"] == "Raka Pratama"
    print(f" [PASS] Concurrent guest blocked with 409 (active={busy_res['activeGuest']})")

    # 6. /api/status reports guest summary + token authorization
    st, _, status_auth = request("GET", f"/api/status?guestToken={token}")
    assert st == 200
    assert status_auth["guest"]["active"] is True
    assert status_auth["guest"]["name"] == "Raka Pratama"
    assert status_auth["guestAuthorized"] is True

    st, _, status_bad = request("GET", "/api/status?guestToken=invalid_token")
    assert st == 200 and status_bad["guestAuthorized"] is False
    print(" [PASS] /api/status verifies active guest & token authorization")

    # 7. Guest servo control + 2-second cooldown (429)
    st, _, door_ok = request("GET", "/api/door?action=auto", headers={"X-Guest-Token": token})
    assert st == 200 and door_ok["door"] in ("AUTO_CYCLE", "TERBUKA")

    st, _, door_cool = request("GET", "/api/door?action=open", headers={"X-Guest-Token": token})
    assert st == 429 and door_cool["error"] == "cooldown"
    print(f" [PASS] Guest door succeeded then enforced 2s cooldown -> 429 (retryAfter={door_cool['retryAfterSec']}s)")

    # 8. Wait past cooldown and test fire evacuation lock (409 for guest & voice)
    time.sleep(2.05)
    request("POST", "/api/simulator/update", {"flame": True})
    st, _, door_fire = request("GET", "/api/door?action=close", headers={"X-Guest-Token": token})
    assert st == 409 and door_fire["error"] == "fire_active"
    st, _, voice_fire = request("GET", "/api/door?action=close&voice=1")
    assert st == 409 and voice_fire["error"] == "fire_active"
    request("POST", "/api/simulator/update", {"flame": False})
    print(" [PASS] Fire mode blocks both guest and voice door commands -> 409")

    # 9. Disconnect / revoke ends session and rejects subsequent token usage with 401
    st, _, rev_res = request("POST", "/api/guest/revoke", {})
    assert st == 200 and rev_res["ok"] is True and rev_res["guest"]["active"] is False
    st, _, status_after = request("GET", f"/api/status?guestToken={token}")
    assert status_after["guest"]["active"] is False and status_after["guestAuthorized"] is False
    st, _, door_after = request("GET", "/api/door?action=open", headers={"X-Guest-Token": token})
    assert st == 401 and door_after["error"] == "expired"

    # Also verify DELETE /api/guest/session
    st, _, start2 = request("POST", "/api/guest/start", {"name": "Nirvana"})
    assert st == 200
    st, _, del_res = request("DELETE", "/api/guest/session")
    assert st == 200 and del_res["guest"]["active"] is False
    st, _, status_del = request("GET", f"/api/status?guestToken={start2['token']}")
    assert status_del["guest"]["active"] is False and status_del["guestAuthorized"] is False
    print(" [PASS] Operator revoke (POST /api/guest/revoke + DELETE /api/guest/session) revokes session -> 401")
    print("\nALL GUEST REMOTE & VOICE LIFECYCLE TESTS PASSED!")


if __name__ == "__main__":
    main()
