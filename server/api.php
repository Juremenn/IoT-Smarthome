<?php
const GUEST_DURATION_SEC = 300;
const GUEST_COOLDOWN_SEC = 2.0;
const GUEST_MAX_NAME_LEN = 20;
const ADMIN_SESSION_TTL_SEC = 43200;
const LOGIN_RATE_LIMIT_MAX = 5;
const LOGIN_RATE_WINDOW_SEC = 60.0;
const ESP_OFFLINE_THRESHOLD_SEC = 30;

$envPin = getenv("ADMIN_PIN");
define("ADMIN_PIN", ($envPin !== false && $envPin !== "") ? $envPin : "000000");

$tFile = "/tmp/telemetry.json";
$seqFile = "/tmp/telemetry.seq";
$cFile = "/tmp/cmd.txt";
$gFile = "/tmp/guest_session.json";
$aFile = "/tmp/admin_sessions.json";
$rFile = "/tmp/admin_rate_limit.json";

function enqueueCommand($cFile, $cmd) {
    $fp = @fopen($cFile, "c+");
    if (!$fp) {
        return false;
    }
    if (flock($fp, LOCK_EX)) {
        fseek($fp, 0, SEEK_END);
        fwrite($fp, trim((string)$cmd) . "\n");
        fflush($fp);
        flock($fp, LOCK_UN);
    }
    fclose($fp);
    return true;
}

function readTelemetrySeq($seqFile) {
    clearstatcache(true, $seqFile);
    $v = @file_get_contents($seqFile);
    return ($v !== false) ? trim($v) : "";
}

$uri = parse_url($_SERVER["REQUEST_URI"] ?? "", PHP_URL_PATH) ?: "/";
$method = $_SERVER["REQUEST_METHOD"] ?? "GET";

function sendCorsHeaders() {
    header("Access-Control-Allow-Origin: *");
    header("Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS");
    header("Access-Control-Allow-Headers: Content-Type, X-Guest-Token");
}

function sendJson($statusCode, $payload) {
    header("Content-Type: application/json; charset=utf-8");
    header("Cache-Control: no-store, no-cache, must-revalidate");
    sendCorsHeaders();
    http_response_code($statusCode);
    echo json_encode($payload);
    exit;
}

function isHttpsRequest() {
    return (!empty($_SERVER["HTTPS"]) && $_SERVER["HTTPS"] !== "off")
        || (($_SERVER["SERVER_PORT"] ?? "") === "443");
}

function setSessionCookie($name, $value, $maxAgeSec) {
    setcookie($name, $value, [
        "expires" => $maxAgeSec > 0 ? (time() + $maxAgeSec) : (time() - 3600),
        "path" => "/",
        "httponly" => true,
        "samesite" => "Lax",
        "secure" => isHttpsRequest(),
    ]);
}

function withJsonFileLock($path, $callback) {
    $fp = @fopen($path, "c+");
    if (!$fp) {
        sendJson(500, ["ok" => false, "error" => "storage_error"]);
    }
    flock($fp, LOCK_EX);
    rewind($fp);
    $raw = stream_get_contents($fp);
    $data = ($raw !== false && trim($raw) !== "") ? json_decode($raw, true) : null;
    if (!is_array($data)) {
        $data = null;
    }

    $now = microtime(true);
    $result = $callback($data, $now);
    $hasNext = array_key_exists("next", $result);
    $next = $hasNext ? $result["next"] : $data;

    if ($next === null || (is_array($next) && empty($next))) {
        rewind($fp);
        ftruncate($fp, 0);
    } else {
        rewind($fp);
        ftruncate($fp, 0);
        fwrite($fp, json_encode($next));
    }
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    return $result;
}

function withGuestLock($gFile, $callback) {
    return withJsonFileLock($gFile, function ($session, $now) use ($callback) {
        if ($session !== null && $now >= floatval($session["expiresAt"] ?? 0)) {
            $session = null;
        }
        $res = $callback($session, $now);
        $next = array_key_exists("session", $res) ? $res["session"] : $session;
        $res["next"] = $next;
        return $res;
    });
}

function isAdminValid($aFile) {
    $token = trim((string)($_COOKIE["admin_session"] ?? ""));
    if ($token === "") {
        return false;
    }
    $check = withJsonFileLock($aFile, function ($sessions, $now) use ($token) {
        $sessions = is_array($sessions) ? $sessions : [];
        $valid = false;
        foreach ($sessions as $tok => $exp) {
            if ($now >= floatval($exp)) {
                unset($sessions[$tok]);
            } elseif (hash_equals((string)$tok, $token)) {
                $valid = true;
            }
        }
        return ["valid" => $valid, "next" => $sessions];
    });
    return !empty($check["valid"]);
}

function requireAdmin($aFile) {
    if (!isAdminValid($aFile)) {
        sendJson(403, ["ok" => false, "error" => "forbidden", "message" => "Akses ditolak. Login penjaga stand diperlukan."]);
    }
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
            $espConnected = ($lastSeenSec <= ESP_OFFLINE_THRESHOLD_SEC);
        }
    }

    $data["espConnected"] = $espConnected;
    $data["lastSeenSec"] = $lastSeenSec;
    return $data;
}

function sanitizeGuestName($raw) {
    $clean = strip_tags((string)$raw);
    $clean = preg_replace('/[\x00-\x1F\x7F<>"\'\`;]/u', '', $clean);
    $clean = trim(preg_replace('/\s+/', ' ', (string)$clean));
    return $clean;
}

function extractGuestToken($isAdmin) {
    if (!empty($_SERVER["HTTP_X_GUEST_TOKEN"])) {
        return trim((string)$_SERVER["HTTP_X_GUEST_TOKEN"]);
    }
    if (isset($_GET["guestToken"])) {
        return trim((string)$_GET["guestToken"]);
    }
    if (!$isAdmin && !empty($_COOKIE["guest_token"])) {
        return trim((string)$_COOKIE["guest_token"]);
    }
    return null;
}

if ($method === "OPTIONS") {
    sendCorsHeaders();
    http_response_code(200);
    exit;
}

// 1. Protected Admin Dashboard Page Routing (/ and /index.html)
if ($method === "GET" && ($uri === "/" || $uri === "/index.html")) {
    if (!isAdminValid($aFile)) {
        header("Cache-Control: no-store, no-cache, must-revalidate");
        header("Location: /remote", true, 302);
        exit;
    }
    $viewPath = __DIR__ . "/views/dashboard.php";
    if (!file_exists($viewPath)) {
        http_response_code(404);
        echo "Dashboard view missing";
        exit;
    }
    header("Content-Type: text/html; charset=utf-8");
    header("Cache-Control: no-store, no-cache, must-revalidate");
    define("JOGLO_AUTH_OK", true);
    require $viewPath;
    exit;
}

if ($method === "GET" && ($uri === "/stand-login" || $uri === "/stand-login.html")) {
    if (isAdminValid($aFile)) {
        header("Cache-Control: no-store, no-cache, must-revalidate");
        header("Location: /", true, 302);
        exit;
    }
    $loginPath = __DIR__ . "/stand-login.html";
    if (!file_exists($loginPath)) {
        http_response_code(404);
        echo "Login view missing";
        exit;
    }
    header("Content-Type: text/html; charset=utf-8");
    header("Cache-Control: no-store, no-cache, must-revalidate");
    readfile($loginPath);
    exit;
}

// 2. Admin Auth Endpoints
if ($method === "POST" && strpos($uri, "/api/admin/login") !== false) {
    $rawBody = file_get_contents("php://input");
    $json = $rawBody ? json_decode($rawBody, true) : [];
    $pin = is_array($json) ? trim((string)($json["pin"] ?? "")) : "";
    $ip = (string)($_SERVER["REMOTE_ADDR"] ?? "unknown");

    $rateCheck = withJsonFileLock($rFile, function ($rates, $now) use ($ip, $pin) {
        $rates = is_array($rates) ? $rates : [];
        $list = [];
        foreach (($rates[$ip] ?? []) as $ts) {
            if (($now - floatval($ts)) < LOGIN_RATE_WINDOW_SEC) {
                $list[] = floatval($ts);
            }
        }
        if (count($list) >= LOGIN_RATE_LIMIT_MAX) {
            $retryAfter = max(1, (int)ceil(LOGIN_RATE_WINDOW_SEC - ($now - $list[0])));
            $rates[$ip] = $list;
            return [
                "status" => 429,
                "payload" => [
                    "ok" => false,
                    "error" => "rate_limited",
                    "retryAfterSec" => $retryAfter,
                    "message" => "Terlalu banyak percobaan PIN gagal. Coba lagi dalam {$retryAfter} detik.",
                ],
                "next" => $rates,
            ];
        }

        if ($pin === "" || !hash_equals(ADMIN_PIN, $pin)) {
            $list[] = $now;
            $rates[$ip] = $list;
            return [
                "status" => 401,
                "payload" => ["ok" => false, "error" => "invalid_pin", "message" => "PIN salah. Periksa kembali PIN penjaga stand."],
                "next" => $rates,
            ];
        }

        unset($rates[$ip]);
        return ["status" => 200, "payload" => ["ok" => true, "redirect" => "/"], "next" => $rates];
    });

    if ($rateCheck["status"] !== 200) {
        sendJson($rateCheck["status"], $rateCheck["payload"]);
    }

    $adminToken = bin2hex(random_bytes(32));
    withJsonFileLock($aFile, function ($sessions, $now) use ($adminToken) {
        $sessions = is_array($sessions) ? $sessions : [];
        foreach ($sessions as $tok => $exp) {
            if ($now >= floatval($exp)) {
                unset($sessions[$tok]);
            }
        }
        $sessions[$adminToken] = $now + ADMIN_SESSION_TTL_SEC;
        return ["next" => $sessions];
    });
    setSessionCookie("admin_session", $adminToken, ADMIN_SESSION_TTL_SEC);
    sendJson(200, ["ok" => true, "redirect" => "/"]);
}

if ($method === "POST" && strpos($uri, "/api/admin/logout") !== false) {
    $token = trim((string)($_COOKIE["admin_session"] ?? ""));
    if ($token !== "") {
        withJsonFileLock($aFile, function ($sessions) use ($token) {
            $sessions = is_array($sessions) ? $sessions : [];
            foreach ($sessions as $tok => $_exp) {
                if (hash_equals((string)$tok, $token)) {
                    unset($sessions[$tok]);
                }
            }
            return ["next" => $sessions];
        });
    }
    setSessionCookie("admin_session", "", 0);
    sendJson(200, ["ok" => true, "redirect" => "/stand-login"]);
}

// 3. Guest Session Endpoints
if ($method === "POST" && strpos($uri, "/api/guest/start") !== false) {
    $rawBody = file_get_contents("php://input");
    $json = $rawBody ? json_decode($rawBody, true) : [];
    $rawName = is_array($json) ? ($json["name"] ?? "") : "";
    $name = sanitizeGuestName($rawName);
    $len = function_exists("mb_strlen") ? mb_strlen($name, "UTF-8") : strlen($name);

    if ($name === "" || $len > GUEST_MAX_NAME_LEN) {
        sendJson(400, ["ok" => false, "error" => "invalid_name", "message" => "Nama wajib diisi (maksimal 20 karakter tanpa tag HTML)."]);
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
            "token" => $token,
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
    if (!empty($res["token"])) {
        setSessionCookie("guest_token", $res["token"], GUEST_DURATION_SEC);
    }
    sendJson($res["status"], $res["payload"]);
}

$isRevokeRequest = (
    ($method === "POST" && (strpos($uri, "/api/guest/disconnect") !== false || strpos($uri, "/api/guest/revoke") !== false)) ||
    ($method === "DELETE" && strpos($uri, "/api/guest/session") !== false)
);

if ($isRevokeRequest) {
    requireAdmin($aFile);
    withGuestLock($gFile, function () {
        return ["session" => null];
    });
    setSessionCookie("guest_token", "", 0);
    sendJson(200, ["ok" => true, "guest" => ["active" => false, "name" => "", "remainingSec" => 0]]);
}

// 4. Hardware Control & Telemetry Endpoints (Strict RBAC)
$isAdmin = isAdminValid($aFile);
$guestToken = extractGuestToken($isAdmin);
$wroteCmd = false;

function requireGuestWithCooldown($gFile, $guestToken, $checkFire, $flameActive) {
    $check = withGuestLock($gFile, function ($session, $now) use ($guestToken, $checkFire, $flameActive) {
        if ($session === null || !$guestToken || !hash_equals((string)$session["token"], $guestToken)) {
            return [
                "status" => 403,
                "payload" => ["ok" => false, "error" => "forbidden", "message" => "Sesi kendali kamu sudah berakhir atau tidak sah."],
                "session" => $session,
            ];
        }
        if ($checkFire && $flameActive) {
            return [
                "status" => 409,
                "payload" => ["ok" => false, "error" => "fire_active", "message" => "Bahaya api terdeteksi! Pintu evakuasi terbuka penuh."],
                "session" => $session,
            ];
        }
        $elapsed = $now - floatval($session["lastCmdAt"] ?? 0.0);
        if ($elapsed < GUEST_COOLDOWN_SEC) {
            $retryAfter = round(GUEST_COOLDOWN_SEC - $elapsed, 1);
            return [
                "status" => 429,
                "payload" => [
                    "ok" => false,
                    "error" => "cooldown",
                    "retryAfterSec" => $retryAfter,
                    "message" => "Tunggu sebentar (jeda {$retryAfter} detik).",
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
}

if (strpos($uri, "/api/door") !== false && isset($_GET["action"])) {
    $act = $_GET["action"];
    $isVoice = (($_GET["voice"] ?? "") === "1");
    $telemetryNow = readTelemetry($tFile);
    $flameActive = !empty($telemetryNow["flame"]);

    if ($act === "set_mode") {
        requireAdmin($aFile);
    } elseif ($isAdmin) {
        if ($isVoice && $flameActive) {
            sendJson(409, ["ok" => false, "error" => "fire_active", "message" => "Bahaya api aktif! Pintu evakuasi terbuka penuh."]);
        }
    } else {
        requireGuestWithCooldown($gFile, $guestToken, true, $flameActive);
    }

    if (in_array($act, ["auto", "open", "close"], true)) {
        enqueueCommand($cFile, $act);
        $wroteCmd = true;
    } elseif ($act === "set_mode" && isset($_GET["mode"])) {
        enqueueCommand($cFile, "mode_" . intval($_GET["mode"]));
        $wroteCmd = true;
    }
} elseif (strpos($uri, "/api/lamp") !== false) {
    $act = $_GET["action"] ?? "toggle";
    $lampId = isset($_GET["id"]) ? intval($_GET["id"]) : 0;
    if (!$isAdmin) {
        requireGuestWithCooldown($gFile, $guestToken, false, false);
    }
    if (in_array($act, ["on", "off", "toggle"], true)) {
        if ($lampId >= 1 && $lampId <= 2) {
            enqueueCommand($cFile, "lamp_{$lampId}_{$act}");
        } else {
            enqueueCommand($cFile, "lamp_" . $act);
        }
        $wroteCmd = true;
    }
} elseif (strpos($uri, "/api/flame") !== false && isset($_GET["toggle_logic"])) {
    requireAdmin($aFile);
    enqueueCommand($cFile, "toggle_flame");
    $wroteCmd = true;
} elseif (strpos($uri, "/api/calibrate") !== false) {
    requireAdmin($aFile);
}

if ($wroteCmd) {
    $prevSeq = readTelemetrySeq($seqFile);
    $deadline = microtime(true) + 0.65;
    while (microtime(true) < $deadline) {
        usleep(10000);
        clearstatcache(true, $cFile);
        $cmdEmpty = !file_exists($cFile) || (@filesize($cFile) === 0);
        if ($cmdEmpty) {
            $curSeq = readTelemetrySeq($seqFile);
            if ($curSeq !== "" && $curSeq !== $prevSeq) {
                break;
            }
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

sendJson(200, $data);
