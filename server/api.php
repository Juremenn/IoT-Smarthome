<?php
@ini_set("display_errors", "0");
@ini_set("log_errors", "1");

const GUEST_DURATION_SEC = 300;
const GUEST_COOLDOWN_SEC = 2.0;
const GUEST_MAX_NAME_LEN = 20;
const ADMIN_SESSION_TTL_SEC = 43200;
const LOGIN_RATE_LIMIT_MAX = 5;
const LOGIN_RATE_WINDOW_SEC = 60.0;
const GEMINI_TIMEOUT_SEC = 8.0;
const EDGE_TTS_TIMEOUT_SEC = 6.0;

$GLOBALS["jogloResponseSent"] = false;
$GLOBALS["jogloInAiChat"] = false;
$GLOBALS["jogloAiFallbackMsg"] = "Sugeng rawuh di Rumah Joglo. Silakan ucapkan buka pintu, tutup pintu, atau buka sebentar.";

function logKiranaDiag($component, $message) {
    $line = "[" . date("H:i:s") . "][KiranaAI][" . $component . "] " . $message;
    if (defined("STDERR") && is_resource(STDERR)) {
        @fwrite(STDERR, $line . PHP_EOL);
    } else {
        @error_log($line);
    }
}

register_shutdown_function(function () {
    if (empty($GLOBALS["jogloInAiChat"]) || !empty($GLOBALS["jogloResponseSent"])) {
        return;
    }
    $err = error_get_last();
    $fatalTypes = [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR];
    if (is_array($err) && in_array($err["type"] ?? 0, $fatalTypes, true)) {
        logKiranaDiag("FatalShutdown", ($err["message"] ?? "fatal") . " at " . ($err["file"] ?? "?") . ":" . ($err["line"] ?? 0));
        if (!headers_sent()) {
            header("Content-Type: application/json; charset=utf-8");
            header("Cache-Control: no-store, no-cache, must-revalidate");
            header("Access-Control-Allow-Origin: *");
            http_response_code(200);
        }
        echo json_encode([
            "ok" => true,
            "fallback" => true,
            "fallbackReason" => "php_fatal_shutdown",
            "reply" => (string)$GLOBALS["jogloAiFallbackMsg"],
            "action" => "none",
            "actionExecuted" => false,
            "actionBlockedReason" => null,
            "audio" => null,
            "audioDataUri" => null,
            "ttsOk" => false,
        ], JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    }
});

$envPin = getenv("ADMIN_PIN");
define("ADMIN_PIN", ($envPin !== false && $envPin !== "") ? $envPin : "202607");

$envStateDir = getenv("JOGLO_STATE_DIR");
if ($envStateDir !== false && trim($envStateDir) !== "") {
    $stateDir = rtrim(trim($envStateDir), "/\\");
} elseif (is_dir("/tmp") && is_writable("/tmp")) {
    $stateDir = "/tmp";
} else {
    $stateDir = rtrim(sys_get_temp_dir(), "/\\");
}

$tFile = $stateDir . "/telemetry.json";
$cFile = $stateDir . "/cmd.txt";
$gFile = $stateDir . "/guest_session.json";
$aFile = $stateDir . "/admin_sessions.json";
$rFile = $stateDir . "/admin_rate_limit.json";
$mCacheFile = $stateDir . "/gemini_active_model.txt";

$uri = parse_url($_SERVER["REQUEST_URI"] ?? "", PHP_URL_PATH) ?: "/";
$method = $_SERVER["REQUEST_METHOD"] ?? "GET";

function readRequestBodyRaw() {
    $raw = @file_get_contents("php://input");
    if (($raw === false || $raw === "") && getenv("JOGLO_PHP_STDIN_BODY") !== false) {
        return (string)getenv("JOGLO_PHP_STDIN_BODY");
    }
    return is_string($raw) ? $raw : "";
}

function sendCorsHeaders() {
    if (headers_sent()) {
        return;
    }
    header("Access-Control-Allow-Origin: *");
    header("Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS");
    header("Access-Control-Allow-Headers: Content-Type, X-Guest-Token");
}

function sendJson($statusCode, $payload) {
    $GLOBALS["jogloResponseSent"] = true;
    if (!headers_sent()) {
        header("Content-Type: application/json; charset=utf-8");
        header("Cache-Control: no-store, no-cache, must-revalidate");
        sendCorsHeaders();
        http_response_code($statusCode);
    }
    $encoded = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    echo ($encoded !== false) ? $encoded : '{"ok":false,"error":"encode_error","message":"Gagal memformat respons JSON."}';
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
            $espConnected = ($lastSeenSec <= 5);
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

function loadDotEnvConfig() {
    static $cached = null;
    if ($cached !== null) {
        return $cached;
    }
    $cached = [];
    $candidates = [
        __DIR__ . "/.env",
        dirname(__DIR__) . "/.env",
        "/etc/joglo/.env",
    ];
    foreach ($candidates as $path) {
        if (!is_file($path) || !is_readable($path)) {
            continue;
        }
        $lines = @file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if (!is_array($lines)) {
            continue;
        }
        foreach ($lines as $line) {
            $trim = trim($line);
            if ($trim === "" || $trim[0] === "#") {
                continue;
            }
            $eq = strpos($trim, "=");
            if ($eq === false) {
                continue;
            }
            $k = trim(substr($trim, 0, $eq));
            $v = trim(substr($trim, $eq + 1));
            if ($v !== "" && (($v[0] === '"' && substr($v, -1) === '"') || ($v[0] === "'" && substr($v, -1) === "'"))) {
                $v = substr($v, 1, -1);
            }
            if ($k !== "" && !array_key_exists($k, $cached)) {
                $cached[$k] = $v;
            }
        }
    }
    return $cached;
}

function readConfigEnv($key, $default = "") {
    $val = getenv($key);
    if ($val !== false && trim((string)$val) !== "") {
        return trim((string)$val);
    }
    $dot = loadDotEnvConfig();
    if (isset($dot[$key]) && trim((string)$dot[$key]) !== "") {
        return trim((string)$dot[$key]);
    }
    return $default;
}

function sanitizeChatReply($raw) {
    $text = str_replace(["\u{2014}", "\u{2013}"], ", ", (string)$raw);
    $text = preg_replace('/[*_`#>-]+/', '', $text);
    $text = preg_replace('/[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]/u', '', (string)$text);
    $text = trim(preg_replace('/\s+/', ' ', (string)$text));
    return $text;
}

function buildKiranaSystemPrompt($telemetry) {
    $door = (string)($telemetry["door"] ?? "TERTUTUP");
    $flame = !empty($telemetry["flame"]) ? "BAHAYA API TERDETEKSI (evakuasi aktif)" : "Aman";
    $dist = isset($telemetry["distance"]) ? intval($telemetry["distance"]) : -1;
    $distStr = $dist > 0 ? ($dist . " cm") : "di luar jangkauan";
    $tempValid = !empty($telemetry["tempValid"]);
    $tempStr = $tempValid ? (number_format(floatval($telemetry["temp"] ?? 0), 1) . " C") : "belum terbaca";
    $humStr = $tempValid ? (number_format(floatval($telemetry["humidity"] ?? 0), 0) . "%") : "belum terbaca";
    $espStr = !empty($telemetry["espConnected"]) ? "Terhubung" : "Sedang offline";

    return "Kamu adalah Kirana Dewi, pemandu ramah dan hangat untuk Smart Home Miniatur Rumah Joglo khas Jawa Tengah. "
        . "Gunakan bahasa Indonesia yang santai, sopan, dan sesekali sentuhan halus bahasa Jawa seperti Sugeng rawuh, Monggo, atau Matur nuwun. "
        . "Kondisi sensor real-time saat ini: "
        . "Koneksi ESP32: {$espStr}; "
        . "Status Pintu Servo SG90: {$door}; "
        . "Sensor Api: {$flame}; "
        . "Jarak Ultrasonik HC-SR04: {$distStr} (otomatis buka jika <= 10 cm); "
        . "Suhu ruangan DHT11: {$tempStr}; Kelembapan udara: {$humStr}. "
        . "Aturan ketat: "
        . "1) Jawab singkat, natural, dan padat, maksimal 2 sampai 3 kalimat agar enak didengar saat dibacakan suara. "
        . "2) Dilarang menggunakan markdown, bullet, nomor daftar, tanda bintang, emoji, atau tanda em dash. "
        . "3) Jangan pernah mengarang fitur yang tidak ada. Tegaskan dengan ramah bahwa miniatur ini tidak memiliki lampu LED untuk kontrol suara; fitur utamanya adalah pintu servo SG90, sensor api evakuasi, ultrasonik, suhu dan kelembapan DHT11, serta layar OLED. "
        . "4) Kembalikan HANYA JSON valid dengan format {\"reply\":\"teks jawaban\",\"action\":\"none\"|\"open_2s\"|\"open\"|\"close\"}. "
        . "Gunakan action \"open_2s\" jika pengguna minta buka pintu sebentar atau 2 detik, \"open\" untuk buka pintu terus, \"close\" untuk tutup atau kunci pintu, dan \"none\" jika hanya mengobrol atau menanyakan kondisi sensor.";
}

function httpPostJson($url, $payload, $headers, $timeoutSec = 8.0) {
    $timeoutMs = max(250, (int)round(floatval($timeoutSec) * 1000));
    $connectMs = min(4000, $timeoutMs);
    if (function_exists("curl_init")) {
        $ch = curl_init($url);
        $opts = [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_POSTFIELDS => $payload,
        ];
        if (defined("CURLOPT_NOSIGNAL")) {
            $opts[CURLOPT_NOSIGNAL] = 1;
        }
        if (defined("CURLOPT_TIMEOUT_MS")) {
            $opts[CURLOPT_TIMEOUT_MS] = $timeoutMs;
            $opts[CURLOPT_CONNECTTIMEOUT_MS] = $connectMs;
        } else {
            $opts[CURLOPT_TIMEOUT] = max(1, (int)ceil($timeoutMs / 1000));
            $opts[CURLOPT_CONNECTTIMEOUT] = max(1, (int)ceil($connectMs / 1000));
        }
        curl_setopt_array($ch, $opts);
        $resp = curl_exec($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $errno = curl_errno($ch);
        $errMsg = $resp === false ? curl_error($ch) : "";
        curl_close($ch);
        $timedOut = ($errno === 28);
        return ["body" => $resp, "status" => $httpCode, "error" => $errMsg, "timedOut" => $timedOut];
    }

    if (!ini_get("allow_url_fopen")) {
        return ["body" => false, "status" => 0, "error" => "php-curl belum terpasang dan allow_url_fopen nonaktif", "timedOut" => false];
    }

    $secFloat = max(0.3, round($timeoutMs / 1000, 2));
    $ctx = stream_context_create([
        "http" => [
            "method" => "POST",
            "header" => implode("\r\n", $headers) . "\r\n",
            "content" => $payload,
            "timeout" => $secFloat,
            "ignore_errors" => true,
        ],
        "ssl" => [
            "verify_peer" => true,
            "verify_peer_name" => true,
        ],
    ]);
    $t0 = microtime(true);
    $fp = @fopen($url, "rb", false, $ctx);
    if (!$fp) {
        $timedOut = (microtime(true) - $t0) >= ($secFloat - 0.15);
        $lastErr = error_get_last();
        $errDetail = is_array($lastErr) && !empty($lastErr["message"]) ? $lastErr["message"] : "stream_http_failed";
        return ["body" => false, "status" => 0, "error" => $errDetail, "timedOut" => $timedOut];
    }
    stream_set_timeout($fp, max(1, (int)ceil($secFloat)));
    $meta = stream_get_meta_data($fp);
    $resp = stream_get_contents($fp);
    $metaAfter = stream_get_meta_data($fp);
    fclose($fp);
    $httpCode = 0;
    $hdrList = $meta["wrapper_data"] ?? [];
    if (is_array($hdrList)) {
        foreach ($hdrList as $hdr) {
            if (is_string($hdr) && preg_match('/^HTTP\/\S+\s+(\d{3})/i', $hdr, $m)) {
                $httpCode = (int)$m[1];
            }
        }
    }
    $timedOut = !empty($metaAfter["timed_out"]);
    return [
        "body" => $resp,
        "status" => $httpCode,
        "error" => ($timedOut ? "stream_timeout" : ($resp === false ? "stream_read_failed" : "")),
        "timedOut" => $timedOut,
    ];
}

function maskApiKeyHint($apiKey) {
    $len = strlen($apiKey);
    if ($len === 0) {
        return "empty";
    }
    $prefixOk = (strpos($apiKey, "AIza") === 0) ? "true" : "false";
    $masked = $len >= 8 ? (substr($apiKey, 0, 4) . "..." . substr($apiKey, -3)) : "***";
    return "{$masked} (len={$len}, AIzaPrefix={$prefixOk})";
}

function cleanGeminiJsonText($rawText) {
    $text = trim((string)$rawText);
    if ($text === "") {
        return "";
    }
    if (preg_match('/```(?:json)?\s*([\s\S]*?)\s*```/i', $text, $m)) {
        $text = trim($m[1]);
    } else {
        $text = preg_replace('/^```(?:json)?\s*/i', '', $text);
        $text = preg_replace('/\s*```$/', '', (string)$text);
    }
    return trim((string)$text);
}

function parseGeminiKiranaJson($rawText) {
    try {
        $cleaned = cleanGeminiJsonText($rawText);
        if ($cleaned === "") {
            return null;
        }
        $decoded = json_decode($cleaned, true);
        if (is_array($decoded)) {
            return $decoded;
        }
        $firstBrace = strpos($cleaned, "{");
        $lastBrace = strrpos($cleaned, "}");
        if ($firstBrace !== false && $lastBrace !== false && $lastBrace > $firstBrace) {
            $sub = substr($cleaned, $firstBrace, $lastBrace - $firstBrace + 1);
            $decodedSub = json_decode($sub, true);
            if (is_array($decodedSub)) {
                return $decodedSub;
            }
        }
        logKiranaDiag("JSONParse", "Gagal decode JSON Gemini (" . json_last_error_msg() . "): " . substr($cleaned, 0, 180));
    } catch (\Throwable $e) {
        logKiranaDiag("JSONParse", "Exception decode JSON: " . $e->getMessage());
    }
    return null;
}

function matchKiranaFallbackIntent($userMessage, $telemetry, $isFallback = true, $fallbackReason = "local_intent") {
    $lower = function_exists("mb_strtolower") ? mb_strtolower((string)$userMessage, "UTF-8") : strtolower((string)$userMessage);
    $clean = preg_replace('/[^\p{L}\p{N}\s]/u', ' ', $lower);
    $clean = trim(preg_replace('/\s+/', ' ', (string)$clean));

    $flameActive = !empty($telemetry["flame"]);
    $doorState = (string)($telemetry["door"] ?? "TERTUTUP");
    $tempValid = !empty($telemetry["tempValid"]);
    $tempVal = isset($telemetry["temp"]) ? floatval($telemetry["temp"]) : 28.4;
    $humVal = isset($telemetry["humidity"]) ? floatval($telemetry["humidity"]) : 64.0;
    $distVal = isset($telemetry["distance"]) ? intval($telemetry["distance"]) : -1;

    if (preg_match('/\b(sebentar|bentar|sesaat|otomatis|auto)\b|2\s*detik|dua\s*detik|keluar\s*masuk/u', $clean)) {
        $reply = $flameActive
            ? "Peringatan, sensor api sedang aktif sehingga pintu evakuasi Rumah Joglo tetap terbuka penuh."
            : "Monggo, pintu Rumah Joglo saya buka selama 2 detik lalu menutup otomatis ya.";
        return ["ok" => true, "reply" => $reply, "action" => "open_2s", "fallback" => $isFallback, "fallbackReason" => $fallbackReason];
    }

    if (preg_match('/\b(tutup|tutupin|tutupkan|tutuplah|rapat|rapatkan|kunci|kunciin|kuncilah|close)\b/u', $clean)) {
        $reply = $flameActive
            ? "Maaf, bahaya api sedang aktif sehingga pintu evakuasi tidak boleh ditutup."
            : "Baik, pintu Rumah Joglo sudah saya tutup rapat. Matur nuwun.";
        return ["ok" => true, "reply" => $reply, "action" => "close", "fallback" => $isFallback, "fallbackReason" => $fallbackReason];
    }

    if (preg_match('/\b(buka|bukain|bukakan|bukalah|terbuka|open)\b/u', $clean)) {
        $reply = $flameActive
            ? "Pintu evakuasi Rumah Joglo memang sudah terbuka penuh karena sensor api aktif."
            : "Sugeng rawuh, pintu Rumah Joglo saya buka penuh sekarang.";
        return ["ok" => true, "reply" => $reply, "action" => "open", "fallback" => $isFallback, "fallbackReason" => $fallbackReason];
    }

    if (strpos($clean, "lampu") !== false) {
        return [
            "ok" => true,
            "reply" => "Maaf, kontrol suara Kirana Dewi khusus untuk pintu servo SG90. Untuk menyalakan lampu LED silakan tekan tombol kartu Lampu ya.",
            "action" => "none",
            "fallback" => $isFallback,
            "fallbackReason" => $fallbackReason,
        ];
    }

    if (preg_match('/\b(suhu|panas|dingin|lembab|kelembapan|kelembaban|dht|udara)\b/u', $clean)) {
        if ($tempValid) {
            $tempFmt = number_format($tempVal, 1);
            $humFmt = number_format($humVal, 0);
            $fireWord = $flameActive ? "darurat" : "aman";
            $reply = "Sugeng rawuh! Suhu di dalam Rumah Joglo saat ini {$tempFmt} derajat Celsius dengan kelembapan {$humFmt} persen dan sensor api {$fireWord}.";
        } else {
            $reply = "Sensor suhu DHT11 Rumah Joglo sedang membaca ulang data, sementara sistem keamanan pintu tetap siaga.";
        }
        return ["ok" => true, "reply" => $reply, "action" => "none", "fallback" => $isFallback, "fallbackReason" => $fallbackReason];
    }

    if (preg_match('/\b(jarak|ultrasonik|dekat)\b/u', $clean)) {
        $distTxt = $distVal > 0 ? "{$distVal} sentimeter" : "di luar jangkauan";
        return [
            "ok" => true,
            "reply" => "Jarak sensor ultrasonik Rumah Joglo saat ini {$distTxt}. Dekatkan tangan maksimal 10 sentimeter agar pintu membuka otomatis.",
            "action" => "none",
            "fallback" => $isFallback,
            "fallbackReason" => $fallbackReason,
        ];
    }

    if (preg_match('/\b(api|kebakaran|darurat|asap)\b/u', $clean)) {
        $reply = $flameActive
            ? "Peringatan! Sensor api mendeteksi nyala api dan pintu evakuasi sedang dibuka penuh."
            : "Kondisi sensor api Rumah Joglo saat ini aman terkendali.";
        return ["ok" => true, "reply" => $reply, "action" => "none", "fallback" => $isFallback, "fallbackReason" => $fallbackReason];
    }

    $doorHuman = ($doorState !== "TERTUTUP") ? "terbuka" : "tertutup";
    $tempFmt = number_format($tempVal, 1);
    return [
        "ok" => true,
        "reply" => "Sugeng rawuh di Rumah Joglo! Saat ini pintu sedang {$doorHuman} dan suhu ruangan {$tempFmt} derajat Celsius. Silakan ucapkan buka pintu, tutup pintu, atau buka sebentar.",
        "action" => "none",
        "fallback" => $isFallback,
        "fallbackReason" => $fallbackReason,
    ];
}

function callGeminiKirana($userMessage, $telemetry, $cacheFile) {
    if (readConfigEnv("GEMINI_MOCK_MODE", "") === "1") {
        return matchKiranaFallbackIntent($userMessage, $telemetry, false, null);
    }

    $apiKey = readConfigEnv("GEMINI_API_KEY", "");
    if ($apiKey === "" || $apiKey === "your_gemini_api_key_here") {
        logKiranaDiag("Gemini", "GEMINI_API_KEY belum diatur di .env; beralih ke local intent matcher Kirana Dewi.");
        return ["ok" => false, "error" => "ai_not_configured"];
    }

    if (strpos($apiKey, "AIza") !== 0) {
        logKiranaDiag("Gemini", "Peringatan format GEMINI_API_KEY tidak lazim: " . maskApiKeyHint($apiKey));
    }

    $cachedModel = "";
    if (is_string($cacheFile) && $cacheFile !== "" && is_file($cacheFile) && (time() - @filemtime($cacheFile)) < 3600) {
        $cachedModel = trim((string)@file_get_contents($cacheFile));
    }

    $primaryModel = readConfigEnv("GEMINI_MODEL", "gemini-2.5-flash");
    if ($primaryModel === "gemini-3.8-flash" || $primaryModel === "gemini-3.5-flash") {
        $primaryModel = "gemini-2.5-flash";
    }

    $baseUrl = rtrim(readConfigEnv("GEMINI_API_BASE_URL", "https://generativelanguage.googleapis.com"), "/");
    $candidates = array_values(array_unique(array_filter([
        $cachedModel,
        $primaryModel,
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
    ])));
    $models = array_slice($candidates, 0, 2);
    $systemPrompt = buildKiranaSystemPrompt($telemetry);
    $deadline = microtime(true) + GEMINI_TIMEOUT_SEC;
    $lastReason = "gemini_failed";

    foreach ($models as $model) {
        $remaining = $deadline - microtime(true);
        if ($remaining <= 0.25) {
            logKiranaDiag("Gemini", "Batas waktu total " . GEMINI_TIMEOUT_SEC . "s habis sebelum model={$model}.");
            $lastReason = "gemini_timeout";
            break;
        }

        $genConfig = [
            "temperature" => 0.6,
            "maxOutputTokens" => 320,
            "responseMimeType" => "application/json",
            "responseSchema" => [
                "type" => "OBJECT",
                "properties" => [
                    "reply" => ["type" => "STRING"],
                    "action" => [
                        "type" => "STRING",
                        "enum" => ["none", "open_2s", "open", "close"],
                    ],
                ],
                "required" => ["reply", "action"],
            ],
        ];
        if (strpos($model, "2.5") !== false) {
            $genConfig["thinkingConfig"] = ["thinkingBudget" => 0];
        }

        $payload = json_encode([
            "system_instruction" => [
                "parts" => [["text" => $systemPrompt]],
            ],
            "contents" => [
                [
                    "role" => "user",
                    "parts" => [["text" => $userMessage]],
                ],
            ],
            "generationConfig" => $genConfig,
        ], JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);

        $url = $baseUrl . "/v1beta/models/" . rawurlencode($model) . ":generateContent";
        $t0 = microtime(true);
        $res = httpPostJson($url, $payload, [
            "Content-Type: application/json",
            "x-goog-api-key: " . $apiKey,
        ], $remaining);
        $elapsedMs = (int)round((microtime(true) - $t0) * 1000);

        $resp = $res["body"];
        $httpCode = (int)($res["status"] ?? 0);
        $errMsg = (string)($res["error"] ?? "");
        $timedOut = !empty($res["timedOut"]);

        if ($timedOut) {
            logKiranaDiag("Gemini", "Timeout setelah {$elapsedMs} ms pada model={$model} (batas " . GEMINI_TIMEOUT_SEC . "s).");
            $lastReason = "gemini_timeout";
            break;
        }

        if ($resp === false || $httpCode < 200 || $httpCode >= 300) {
            $bodySnippet = is_string($resp) ? trim(preg_replace('/\s+/', ' ', substr($resp, 0, 260))) : "";
            logKiranaDiag(
                "Gemini",
                "Gagal HTTP {$httpCode} model={$model} ({$elapsedMs} ms) key=" . maskApiKeyHint($apiKey) . " err=\"{$errMsg}\" body=\"{$bodySnippet}\""
            );
            if ($cachedModel !== "" && $model === $cachedModel && is_string($cacheFile) && $cacheFile !== "") {
                @unlink($cacheFile);
            }
            $lastReason = $httpCode > 0 ? "http_{$httpCode}" : "network_error";
            if (in_array($httpCode, [400, 401, 403], true) && stripos($bodySnippet, "API key") !== false) {
                break;
            }
            if (in_array($httpCode, [404, 503], true) && ($deadline - microtime(true)) > 1.0) {
                continue;
            }
            break;
        }

        $decoded = json_decode((string)$resp, true);
        $parts = $decoded["candidates"][0]["content"]["parts"] ?? [];
        $rawText = "";
        if (is_array($parts)) {
            foreach ($parts as $part) {
                if (!empty($part["thought"])) {
                    continue;
                }
                if (isset($part["text"]) && is_string($part["text"]) && trim($part["text"]) !== "") {
                    $rawText = $part["text"];
                    break;
                }
            }
        }

        $parsed = parseGeminiKiranaJson($rawText);
        if (is_array($parsed) && isset($parsed["reply"])) {
            $reply = sanitizeChatReply($parsed["reply"]);
            $action = strtolower(trim((string)($parsed["action"] ?? "none")));
            if (!in_array($action, ["none", "open_2s", "open", "close"], true)) {
                $action = "none";
            }
            if ($reply !== "") {
                if (is_string($cacheFile) && $cacheFile !== "") {
                    @file_put_contents($cacheFile, $model);
                }
                return ["ok" => true, "reply" => $reply, "action" => $action, "fallback" => false, "model" => $model];
            }
        }

        logKiranaDiag("Gemini", "Respons model={$model} tidak memuat reply JSON valid: " . substr($rawText, 0, 180));
        $lastReason = "empty_reply";
        break;
    }

    return ["ok" => false, "error" => $lastReason];
}

function forceKillProcess($proc) {
    if (!is_resource($proc)) {
        return;
    }
    $st = @proc_get_status($proc);
    if (is_array($st) && !empty($st["running"])) {
        $pid = intval($st["pid"] ?? 0);
        if (DIRECTORY_SEPARATOR === "\\" && $pid > 0 && function_exists("exec")) {
            @exec("taskkill /F /T /PID {$pid} >NUL 2>&1");
        }
        @proc_terminate($proc, 9);
    }
}

function synthesizeEdgeTtsDataUri($text) {
    $clean = trim((string)$text);
    if ($clean === "" || readConfigEnv("DISABLE_EDGE_TTS", "") === "1") {
        return null;
    }
    if (!function_exists("proc_open")) {
        logKiranaDiag("edge-tts", "Fungsi proc_open dinonaktifkan di php.ini; mengembalikan audio=null.");
        return null;
    }

    $customScript = readConfigEnv("EDGE_TTS_SYNTH_SCRIPT", "");
    $scriptCandidates = $customScript !== ""
        ? [$customScript]
        : [
            __DIR__ . "/edge_tts_synth.py",
            __DIR__ . "/tools/edge_tts_synth.py",
            dirname(__DIR__) . "/tools/edge_tts_synth.py",
        ];
    $scriptPath = null;
    foreach ($scriptCandidates as $cand) {
        if (is_file($cand)) {
            $scriptPath = $cand;
            break;
        }
    }
    if ($scriptPath === null) {
        logKiranaDiag("edge-tts", "Skrip edge_tts_synth.py tidak ditemukan; mengembalikan audio=null.");
        return null;
    }

    $voice = readConfigEnv("EDGE_TTS_VOICE", "id-ID-GadisNeural");
    $rate = readConfigEnv("EDGE_TTS_RATE", "+5%");
    $customPy = readConfigEnv("EDGE_TTS_PYTHON", "");
    if ($customPy !== "") {
        $pyBins = [$customPy];
    } else {
        $pyBins = DIRECTORY_SEPARATOR === "\\" ? ["python", "python3"] : ["python3", "python"];
    }

    $deadline = microtime(true) + EDGE_TTS_TIMEOUT_SEC;

    foreach ($pyBins as $py) {
        if (microtime(true) >= $deadline) {
            break;
        }
        $cmd = [$py, $scriptPath, $voice, $rate];
        $descriptors = [
            0 => ["pipe", "r"],
            1 => ["pipe", "w"],
            2 => ["pipe", "w"],
        ];
        $t0 = microtime(true);
        $proc = @proc_open($cmd, $descriptors, $pipes);
        if (!is_resource($proc)) {
            continue;
        }

        stream_set_blocking($pipes[0], false);
        @fwrite($pipes[0], $clean);
        @fclose($pipes[0]);
        stream_set_blocking($pipes[1], false);
        stream_set_blocking($pipes[2], false);

        $stdout = "";
        $stderr = "";
        $timedOut = false;

        while (true) {
            $remSec = $deadline - microtime(true);
            if ($remSec <= 0) {
                $timedOut = true;
                break;
            }
            $readStreams = [];
            if (!feof($pipes[1])) {
                $readStreams[] = $pipes[1];
            }
            if (!feof($pipes[2])) {
                $readStreams[] = $pipes[2];
            }
            if (!empty($readStreams)) {
                $w = null;
                $e = null;
                $waitUs = min(100000, max(5000, (int)round($remSec * 1000000)));
                @stream_select($readStreams, $w, $e, 0, $waitUs);
                foreach ($readStreams as $rs) {
                    $chunk = @fread($rs, 16384);
                    if ($chunk !== false && $chunk !== "") {
                        if ($rs === $pipes[1]) {
                            $stdout .= $chunk;
                        } else {
                            $stderr .= $chunk;
                        }
                    }
                }
            } else {
                usleep(20000);
            }

            $status = @proc_get_status($proc);
            if (!is_array($status) || empty($status["running"])) {
                $restOut = @stream_get_contents($pipes[1]);
                if (is_string($restOut) && $restOut !== "") {
                    $stdout .= $restOut;
                }
                $restErr = @stream_get_contents($pipes[2]);
                if (is_string($restErr) && $restErr !== "") {
                    $stderr .= $restErr;
                }
                break;
            }
        }

        if ($timedOut) {
            forceKillProcess($proc);
        }
        @fclose($pipes[1]);
        @fclose($pipes[2]);
        $exitCode = @proc_close($proc);
        $elapsedMs = (int)round((microtime(true) - $t0) * 1000);

        if ($timedOut) {
            logKiranaDiag("edge-tts", "Timeout > " . EDGE_TTS_TIMEOUT_SEC . "s ({$elapsedMs} ms) pada {$py}; mengembalikan audio=null.");
            return null;
        }

        $b64 = trim($stdout);
        if ($exitCode === 0 && $b64 !== "") {
            return "data:audio/mpeg;base64," . $b64;
        }

        $errSnippet = trim(preg_replace('/\s+/', ' ', substr($stderr, 0, 260)));
        if ($exitCode === 127 || $exitCode === 9009 || stripos($errSnippet, "not found") !== false || stripos($errSnippet, "not recognized") !== false) {
            logKiranaDiag("edge-tts", "Runtime {$py} tidak ditemukan (exit={$exitCode}): {$errSnippet}");
            continue;
        }

        logKiranaDiag("edge-tts", "Gagal generate audio dengan {$py} (exit={$exitCode}, {$elapsedMs} ms): " . ($errSnippet !== "" ? $errSnippet : "stdout kosong"));
        return null;
    }

    logKiranaDiag("edge-tts", "Tidak ada runtime Python/edge-tts yang berhasil; mengembalikan audio=null.");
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
    $rawBody = readRequestBodyRaw();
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
    $rawBody = readRequestBodyRaw();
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

// 3.5 AI Interactive Chat Endpoint (Gemini + Edge-TTS)
if ($method === "POST" && strpos($uri, "/api/ai/chat") !== false) {
    $GLOBALS["jogloInAiChat"] = true;
    @set_time_limit(20);
    $userMsg = "";
    try {
        $isAdminChat = isAdminValid($aFile);
        $guestTokenChat = extractGuestToken($isAdminChat);

        if (!$isAdminChat) {
            $authCheck = withGuestLock($gFile, function ($session) use ($guestTokenChat) {
                $ok = ($session !== null && $guestTokenChat && hash_equals((string)$session["token"], $guestTokenChat));
                return ["ok" => $ok, "session" => $session];
            });
            if (empty($authCheck["ok"])) {
                sendJson(403, ["ok" => false, "error" => "forbidden", "message" => "Sesi kendali kamu sudah berakhir atau tidak sah."]);
            }
        }

        $rawBody = readRequestBodyRaw();
        $json = $rawBody !== "" ? json_decode($rawBody, true) : [];
        $rawMsg = is_array($json) ? ($json["message"] ?? "") : "";
        $userMsg = trim(preg_replace('/\s+/', ' ', strip_tags((string)$rawMsg)));
        if ($userMsg === "") {
            sendJson(400, ["ok" => false, "error" => "empty_message", "message" => "Pesan suara tidak boleh kosong."]);
        }
        if (function_exists("mb_substr")) {
            $userMsg = mb_substr($userMsg, 0, 300, "UTF-8");
        } else {
            $userMsg = substr($userMsg, 0, 300);
        }

        $telemetryNow = readTelemetry($tFile);
        $preFallback = matchKiranaFallbackIntent($userMsg, $telemetryNow, true, "php_fatal_shutdown");
        $GLOBALS["jogloAiFallbackMsg"] = $preFallback["reply"];

        // Stage 1: Isolated Gemini Brain Call (<= 8s) + Automatic Local Intent Fallback
        $ai = null;
        try {
            $ai = callGeminiKirana($userMsg, $telemetryNow, $mCacheFile);
        } catch (\Throwable $gemEx) {
            logKiranaDiag("GeminiBoundary", "Exception callGeminiKirana: " . $gemEx->getMessage());
            $ai = ["ok" => false, "error" => "gemini_exception"];
        }

        $isFallback = false;
        $fallbackReason = null;
        if (!is_array($ai) || empty($ai["ok"])) {
            $fallbackReason = is_array($ai) && !empty($ai["error"]) ? (string)$ai["error"] : "gemini_unavailable";
            $ai = matchKiranaFallbackIntent($userMsg, $telemetryNow, true, $fallbackReason);
            $isFallback = true;
        } else {
            $isFallback = !empty($ai["fallback"]);
            $fallbackReason = $ai["fallbackReason"] ?? null;
        }

        $reply = sanitizeChatReply($ai["reply"] ?? "");
        if ($reply === "") {
            $reply = "Sugeng rawuh di Rumah Joglo. Silakan ucapkan buka pintu, tutup pintu, atau buka sebentar.";
        }
        $action = strtolower(trim((string)($ai["action"] ?? "none")));
        if (!in_array($action, ["none", "open_2s", "open", "close"], true)) {
            $action = "none";
        }

        // Stage 2: Isolated Hardware Door Dispatch
        $actionExecuted = false;
        $actionBlockedReason = null;
        $flameActive = !empty($telemetryNow["flame"]);

        $cmdMap = ["open_2s" => "auto", "open" => "open", "close" => "close"];
        if (isset($cmdMap[$action])) {
            if ($flameActive) {
                $actionBlockedReason = "fire_active";
            } elseif (!$isAdminChat) {
                $cool = withGuestLock($gFile, function ($session, $now) use ($guestTokenChat) {
                    if ($session === null || !$guestTokenChat || !hash_equals((string)$session["token"], $guestTokenChat)) {
                        return ["status" => 403, "session" => $session];
                    }
                    $elapsed = $now - floatval($session["lastCmdAt"] ?? 0.0);
                    if ($elapsed < GUEST_COOLDOWN_SEC) {
                        return [
                            "status" => 429,
                            "retryAfterSec" => round(GUEST_COOLDOWN_SEC - $elapsed, 1),
                            "session" => $session,
                        ];
                    }
                    $session["lastCmdAt"] = $now;
                    return ["status" => 200, "session" => $session];
                });
                if ($cool["status"] === 403) {
                    sendJson(403, ["ok" => false, "error" => "forbidden", "message" => "Sesi kendali kamu sudah berakhir atau tidak sah."]);
                } elseif ($cool["status"] === 429) {
                    $retry = $cool["retryAfterSec"] ?? 2.0;
                    sendJson(429, [
                        "ok" => false,
                        "error" => "cooldown",
                        "retryAfterSec" => $retry,
                        "message" => "Tunggu sebentar (jeda {$retry} detik).",
                    ]);
                }
                if (@file_put_contents($cFile, $cmdMap[$action]) !== false) {
                    $actionExecuted = true;
                } else {
                    logKiranaDiag("DoorAction", "Gagal menulis perintah ke {$cFile}");
                    $actionBlockedReason = "storage_error";
                }
            } else {
                if (@file_put_contents($cFile, $cmdMap[$action]) !== false) {
                    $actionExecuted = true;
                } else {
                    logKiranaDiag("DoorAction", "Gagal menulis perintah ke {$cFile}");
                    $actionBlockedReason = "storage_error";
                }
            }
        }

        if ($actionExecuted) {
            $prevMtime = file_exists($tFile) ? @filemtime($tFile) : 0;
            $deadlineAck = microtime(true) + 0.35;
            while (microtime(true) < $deadlineAck) {
                usleep(35000);
                clearstatcache(true, $cFile);
                clearstatcache(true, $tFile);
                if (!file_exists($cFile) && file_exists($tFile) && @filemtime($tFile) > $prevMtime) {
                    break;
                }
            }
        }

        // Stage 3: Isolated Non-Blocking edge-tts Generation (<= 6s)
        $audioDataUri = null;
        try {
            $audioDataUri = synthesizeEdgeTtsDataUri($reply);
        } catch (\Throwable $ttsEx) {
            logKiranaDiag("edge-tts", "Exception synthesizeEdgeTtsDataUri: " . $ttsEx->getMessage());
            $audioDataUri = null;
        }

        $latestStatus = readTelemetry($tFile);
        sendJson(200, [
            "ok" => true,
            "fallback" => $isFallback,
            "fallbackReason" => $fallbackReason,
            "reply" => $reply,
            "action" => $action,
            "actionExecuted" => $actionExecuted,
            "actionBlockedReason" => $actionBlockedReason,
            "audio" => $audioDataUri,
            "audioDataUri" => $audioDataUri,
            "ttsOk" => ($audioDataUri !== null),
            "status" => $latestStatus,
        ]);
    } catch (\Throwable $e) {
        logKiranaDiag("ChatFatalBoundary", "Fallback darurat /api/ai/chat: " . $e->getMessage());
        $safeTelemetry = readTelemetry($tFile);
        $fb = matchKiranaFallbackIntent($userMsg, $safeTelemetry, true, "server_exception");
        sendJson(200, [
            "ok" => true,
            "fallback" => true,
            "fallbackReason" => "server_exception",
            "reply" => $fb["reply"],
            "action" => "none",
            "actionExecuted" => false,
            "actionBlockedReason" => null,
            "audio" => null,
            "audioDataUri" => null,
            "ttsOk" => false,
            "status" => $safeTelemetry,
        ]);
    }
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
        file_put_contents($cFile, $act);
        $wroteCmd = true;
    } elseif ($act === "set_mode" && isset($_GET["mode"])) {
        file_put_contents($cFile, "mode_" . intval($_GET["mode"]));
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
            file_put_contents($cFile, "lamp_{$lampId}_{$act}");
        } else {
            file_put_contents($cFile, "lamp_" . $act);
        }
        $wroteCmd = true;
    }
} elseif (strpos($uri, "/api/flame") !== false && isset($_GET["toggle_logic"])) {
    requireAdmin($aFile);
    file_put_contents($cFile, "toggle_flame");
    $wroteCmd = true;
} elseif (strpos($uri, "/api/calibrate") !== false) {
    requireAdmin($aFile);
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

sendJson(200, $data);
