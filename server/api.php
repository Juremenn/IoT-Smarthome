<?php
header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store, no-cache, must-revalidate");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, X-Guest-Token");

if (($_SERVER["REQUEST_METHOD"] ?? "GET") === "OPTIONS") {
    http_response_code(200);
    exit;
}

const GUEST_DURATION_SEC = 300;
const GUEST_COOLDOWN_SEC = 2.0;
const GUEST_MAX_NAME_LEN = 20;

$tFile = "/tmp/telemetry.json";
$cFile = "/tmp/cmd.txt";
$gFile = "/tmp/guest_session.json";
$uri = parse_url($_SERVER["REQUEST_URI"] ?? "", PHP_URL_PATH) ?: "";

function sendJson($statusCode, $payload) {
    http_response_code($statusCode);
    echo json_encode($payload);
    exit;
}

function readTelemetry($tFile) {
    clearstatcache(true, $tFile);
    $data = [];
    $espConnected = false;
    $lastSeenSec = null;

    if (file_exists($tFile)) {
        $raw = @file_get_contents($tFile);
        $decoded = $raw ? json_decode($raw, true) : null;
        if (is_array($decoded)) {
            $data = $decoded;
        }
        $mtime = @filemtime($tFile);
        if ($mtime !== false) {
            $lastSeenSec = max(0, time() - $mtime);
            $espConnected = ($lastSeenSec <= 5);
        }
    }

    $data["espConnected"] = $espConnected;
    $data["lastSeenSec"] = $lastSeenSec;
    return $data;
}

function withGuestLock($gFile, $callback) {
    $fp = @fopen($gFile, "c+");
    if (!$fp) {
        sendJson(500, ["ok" => false, "error" => "storage_error"]);
    }
    flock($fp, LOCK_EX);
    rewind($fp);
    $raw = stream_get_contents($fp);
    $session = ($raw !== false && trim($raw) !== "") ? json_decode($raw, true) : null;
    if (!is_array($session)) {
        $session = null;
    }

    $now = microtime(true);
    if ($session !== null && $now >= floatval($session["expiresAt"] ?? 0)) {
        $session = null;
    }

    $result = $callback($session, $now);
    $newSession = array_key_exists("session", $result) ? $result["session"] : $session;
    if ($newSession === null) {
        rewind($fp);
        ftruncate($fp, 0);
    } else {
        rewind($fp);
        ftruncate($fp, 0);
        fwrite($fp, json_encode($newSession));
    }
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    return $result;
}

function extractGuestToken() {
    if (!empty($_SERVER["HTTP_X_GUEST_TOKEN"])) {
        return trim((string)$_SERVER["HTTP_X_GUEST_TOKEN"]);
    }
    if (isset($_GET["guestToken"])) {
        return trim((string)$_GET["guestToken"]);
    }
    return null;
}

if (strpos($uri, "/api/guest/start") !== false && ($_SERVER["REQUEST_METHOD"] ?? "GET") === "POST") {
    $rawBody = file_get_contents("php://input");
    $json = $rawBody ? json_decode($rawBody, true) : [];
    $rawName = is_array($json) ? ($json["name"] ?? "") : "";
    $name = trim(preg_replace('/\s+/', ' ', (string)$rawName));
    $len = function_exists("mb_strlen") ? mb_strlen($name, "UTF-8") : strlen($name);

    if ($name === "" || $len > GUEST_MAX_NAME_LEN) {
        sendJson(400, ["ok" => false, "error" => "invalid_name", "message" => "Nama wajib diisi (maksimal 20 karakter)."]);
    }

    $res = withGuestLock($gFile, function ($session, $now) use ($name) {
        if ($session !== null) {
            $rem = max(0, (int)ceil(floatval($session["expiresAt"]) - $now));
            return [
                "status" => 409,
                "payload" => [
                    "ok" => false,
                    "error" => "busy",
                    "activeGuest" => (string)$session["name"],
                    "remainingSec" => $rem,
                ],
                "session" => $session,
            ];
        }

        $token = bin2hex(random_bytes(16));
        $expiresAt = $now + GUEST_DURATION_SEC;
        $newSession = [
            "token" => $token,
            "name" => $name,
            "startedAt" => $now,
            "expiresAt" => $expiresAt,
            "lastCmdAt" => 0.0,
        ];
        return [
            "status" => 200,
            "payload" => [
                "ok" => true,
                "token" => $token,
                "name" => $name,
                "remainingSec" => GUEST_DURATION_SEC,
                "expiresAt" => (int)$expiresAt,
            ],
            "session" => $newSession,
        ];
    });
    sendJson($res["status"], $res["payload"]);
}

$method = $_SERVER["REQUEST_METHOD"] ?? "GET";
$isRevokeRequest = (
    ($method === "POST" && (strpos($uri, "/api/guest/disconnect") !== false || strpos($uri, "/api/guest/revoke") !== false)) ||
    ($method === "DELETE" && strpos($uri, "/api/guest/session") !== false)
);

if ($isRevokeRequest) {
    withGuestLock($gFile, function () {
        return ["session" => null];
    });
    sendJson(200, ["ok" => true, "guest" => ["active" => false, "name" => "", "remainingSec" => 0]]);
}

$guestToken = extractGuestToken();
$wroteCmd = false;

if (strpos($uri, "/api/door") !== false && isset($_GET["action"])) {
    $act = $_GET["action"];
    $isVoice = (($_GET["voice"] ?? "") === "1");
    $telemetryNow = readTelemetry($tFile);
    $flameActive = !empty($telemetryNow["flame"]);

    if ($guestToken !== null) {
        $check = withGuestLock($gFile, function ($session, $now) use ($guestToken, $flameActive) {
            if ($session === null || $guestToken === "" || !hash_equals((string)$session["token"], $guestToken)) {
                return [
                    "status" => 401,
                    "payload" => ["ok" => false, "error" => "expired", "message" => "Sesi kendali kamu sudah berakhir."],
                    "session" => $session,
                ];
            }
            if ($flameActive) {
                return [
                    "status" => 409,
                    "payload" => ["ok" => false, "error" => "fire_active", "message" => "Bahaya api terdeteksi! Pintu evakuasi terbuka penuh."],
                    "session" => $session,
                ];
            }
            $elapsed = $now - floatval($session["lastCmdAt"] ?? 0.0);
            if ($elapsed < GUEST_COOLDOWN_SEC) {
                return [
                    "status" => 429,
                    "payload" => [
                        "ok" => false,
                        "error" => "cooldown",
                        "retryAfterSec" => round(GUEST_COOLDOWN_SEC - $elapsed, 1),
                        "message" => "Tunggu sebentar (jeda servo 2 detik).",
                    ],
                    "session" => $session,
                ];
            }
            $session["lastCmdAt"] = $now;
            return ["status" => 200, "payload" => null, "session" => $session];
        });

        if ($check["payload"] !== null) {
            sendJson($check["status"], $check["payload"]);
        }
    } elseif ($isVoice && $flameActive) {
        sendJson(409, ["ok" => false, "error" => "fire_active", "message" => "Bahaya api aktif! Pintu evakuasi terbuka penuh."]);
    }

    if (in_array($act, ["auto", "open", "close"], true)) {
        file_put_contents($cFile, $act);
        $wroteCmd = true;
    } elseif ($act === "set_mode" && isset($_GET["mode"])) {
        file_put_contents($cFile, "mode_" . intval($_GET["mode"]));
        $wroteCmd = true;
    }
} elseif (strpos($uri, "/api/flame") !== false && isset($_GET["toggle_logic"])) {
    file_put_contents($cFile, "toggle_flame");
    $wroteCmd = true;
}

if ($wroteCmd) {
    $prevMtime = file_exists($tFile) ? filemtime($tFile) : 0;
    $deadline = microtime(true) + 0.65;
    while (microtime(true) < $deadline) {
        usleep(40000);
        clearstatcache(true, $cFile);
        clearstatcache(true, $tFile);
        if (!file_exists($cFile) && file_exists($tFile) && filemtime($tFile) > $prevMtime) {
            break;
        }
    }
}

$data = readTelemetry($tFile);
$guestInfo = withGuestLock($gFile, function ($session, $now) use ($guestToken) {
    if ($session === null) {
        $summary = ["active" => false, "name" => "", "remainingSec" => 0];
        $auth = ($guestToken !== null) ? false : null;
        return ["summary" => $summary, "auth" => $auth, "session" => null];
    }
    $rem = max(0, (int)ceil(floatval($session["expiresAt"]) - $now));
    $summary = ["active" => true, "name" => (string)$session["name"], "remainingSec" => $rem];
    $auth = ($guestToken !== null) ? ($guestToken !== "" && hash_equals((string)$session["token"], $guestToken)) : null;
    return ["summary" => $summary, "auth" => $auth, "session" => $session];
});

$data["guest"] = $guestInfo["summary"];
if ($guestInfo["auth"] !== null) {
    $data["guestAuthorized"] = $guestInfo["auth"];
}

echo json_encode($data);
