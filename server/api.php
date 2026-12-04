<?php
const GUEST_DURATION_SEC = 300;
const GUEST_COOLDOWN_SEC = 2.0;
const GUEST_MAX_NAME_LEN = 20;
const ADMIN_SESSION_TTL_SEC = 43200;
const LOGIN_RATE_LIMIT_MAX = 5;
const LOGIN_RATE_WINDOW_SEC = 60.0;

$envPin = getenv("ADMIN_PIN");
define("ADMIN_PIN", ($envPin !== false && $envPin !== "") ? $envPin : "202607");

$tFile = "/tmp/telemetry.json";
$cFile = "/tmp/cmd.txt";
$gFile = "/tmp/guest_session.json";
$aFile = "/tmp/admin_sessions.json";
$rFile = "/tmp/admin_rate_limit.json";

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

function httpPostJson($url, $payload, $headers, $timeoutSec = 12) {
    if (function_exists("curl_init")) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => $timeoutSec,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_POSTFIELDS => $payload,
        ]);
        $resp = curl_exec($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $errMsg = $resp === false ? curl_error($ch) : "";
        curl_close($ch);
        return ["body" => $resp, "status" => $httpCode, "error" => $errMsg];
    }

    if (!ini_get("allow_url_fopen")) {
        return ["body" => false, "status" => 0, "error" => "php-curl belum terpasang dan allow_url_fopen nonaktif"];
    }

    $ctx = stream_context_create([
        "http" => [
            "method" => "POST",
            "header" => implode("\r\n", $headers) . "\r\n",
            "content" => $payload,
            "timeout" => $timeoutSec,
            "ignore_errors" => true,
        ],
        "ssl" => [
            "verify_peer" => true,
            "verify_peer_name" => true,
        ],
    ]);
    $fp = @fopen($url, "rb", false, $ctx);
    if (!$fp) {
        $lastErr = error_get_last();
        $errDetail = is_array($lastErr) && !empty($lastErr["message"]) ? $lastErr["message"] : "stream_http_failed";
        return ["body" => false, "status" => 0, "error" => $errDetail];
    }
    $meta = stream_get_meta_data($fp);
    $resp = stream_get_contents($fp);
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
    return ["body" => $resp, "status" => $httpCode, "error" => ($resp === false ? "stream_read_failed" : "")];
}

function httpGetJson($url, $headers, $timeoutSec = 8) {
    if (function_exists("curl_init")) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => $timeoutSec,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_HTTPHEADER => $headers,
        ]);
        $resp = curl_exec($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        return ["body" => $resp, "status" => $httpCode];
    }
    if (!ini_get("allow_url_fopen")) {
        return ["body" => false, "status" => 0];
    }
    $ctx = stream_context_create([
        "http" => [
            "method" => "GET",
            "header" => implode("\r\n", $headers) . "\r\n",
            "timeout" => $timeoutSec,
            "ignore_errors" => true,
        ],
    ]);
    $fp = @fopen($url, "rb", false, $ctx);
    if (!$fp) {
        return ["body" => false, "status" => 0];
    }
    $meta = stream_get_meta_data($fp);
    $resp = stream_get_contents($fp);
    fclose($fp);
    $httpCode = 0;
    foreach (($meta["wrapper_data"] ?? []) as $hdr) {
        if (is_string($hdr) && preg_match('/^HTTP\/\S+\s+(\d{3})/i', $hdr, $m)) {
            $httpCode = (int)$m[1];
        }
    }
    return ["body" => $resp, "status" => $httpCode];
}

function discoverGeminiFlashModels($apiKey) {
    $res = httpGetJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100", [
        "x-goog-api-key: " . $apiKey,
    ], 10);
    if ($res["body"] === false || $res["status"] < 200 || $res["status"] >= 300) {
        return [];
    }
    $data = json_decode((string)$res["body"], true);
    $list = $data["models"] ?? [];
    if (!is_array($list)) {
        return [];
    }
    $preferred = [];
    $others = [];
    foreach ($list as $item) {
        $name = (string)($item["name"] ?? "");
        $methods = $item["supportedGenerationMethods"] ?? [];
        if (strpos($name, "models/") === 0) {
            $name = substr($name, 7);
        }
        if ($name === "" || !is_array($methods) || !in_array("generateContent", $methods, true)) {
            continue;
        }
        $low = strtolower($name);
        if (strpos($low, "gemini") === false || strpos($low, "flash") === false) {
            continue;
        }
        if (preg_match('/(image|tts|audio|embedding|robotics|computer-use|live|native|thinking|exp|001|002|2\.0)/i', $low)) {
            continue;
        }
        if (strpos($low, "lite") !== false) {
            $others[] = $name;
        } else {
            $preferred[] = $name;
        }
    }
    rsort($preferred, SORT_NATURAL);
    rsort($others, SORT_NATURAL);
    return array_slice(array_values(array_unique(array_merge($preferred, $others))), 0, 6);
}

function callGeminiKirana($userMessage, $telemetry) {
    $apiKey = readConfigEnv("GEMINI_API_KEY", "");
    if ($apiKey === "" || $apiKey === "your_gemini_api_key_here") {
        return ["ok" => false, "status" => 200, "error" => "ai_not_configured", "message" => "GEMINI_API_KEY belum diatur di file /var/www/html/.env."];
    }

    $cacheFile = "/tmp/gemini_active_model.txt";
    $cachedModel = "";
    if (is_file($cacheFile) && (time() - @filemtime($cacheFile)) < 3600) {
        $cachedModel = trim((string)@file_get_contents($cacheFile));
    }

    $primaryModel = readConfigEnv("GEMINI_MODEL", "");
    $discoveredModels = [];
    if ($cachedModel === "") {
        $discoveredModels = discoverGeminiFlashModels($apiKey);
    }

    $queue = array_values(array_unique(array_filter(array_merge(
        [$cachedModel],
        $discoveredModels,
        [$primaryModel, "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-flash-latest"]
    ))));
    $systemPrompt = buildKiranaSystemPrompt($telemetry);

    $lastHttp = 0;
    $lastDetail = "";
    $tried = [];
    $didRetryDiscover = !empty($discoveredModels);

    while (!empty($queue)) {
        $model = array_shift($queue);
        if ($model === "" || isset($tried[$model])) {
            continue;
        }
        $tried[$model] = true;

        $useThinkingZero = (strpos($model, "2.5") !== false);
        for ($attempt = 0; $attempt < 2; $attempt++) {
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
            if ($useThinkingZero && $attempt === 0) {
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

            $url = "https://generativelanguage.googleapis.com/v1beta/models/" . rawurlencode($model) . ":generateContent";
            $res = httpPostJson($url, $payload, [
                "Content-Type: application/json",
                "x-goog-api-key: " . $apiKey,
            ], 20);

            $resp = $res["body"];
            $httpCode = (int)$res["status"];
            $lastHttp = $httpCode;
            $lastDetail = (string)($res["error"] ?? "");

            if ($resp === false || $httpCode === 404 || $httpCode === 429 || $httpCode === 503) {
                if (is_string($resp) && $resp !== "") {
                    $errJson = json_decode($resp, true);
                    if (is_array($errJson) && !empty($errJson["error"]["message"])) {
                        $lastDetail = (string)$errJson["error"]["message"];
                    }
                }
                if ($cachedModel !== "" && $model === $cachedModel) {
                    @unlink($cacheFile);
                }
                if (!$didRetryDiscover) {
                    $didRetryDiscover = true;
                    foreach (discoverGeminiFlashModels($apiKey) as $dm) {
                        if (!isset($tried[$dm])) {
                            $queue[] = $dm;
                        }
                    }
                }
                break;
            }

            if ($httpCode < 200 || $httpCode >= 300) {
                $errJson = json_decode((string)$resp, true);
                if (is_array($errJson) && !empty($errJson["error"]["message"])) {
                    $lastDetail = (string)$errJson["error"]["message"];
                }
                if (stripos($lastDetail, "API key") !== false) {
                    $queue = [];
                    break;
                }
                if ($httpCode === 400 && $useThinkingZero && $attempt === 0) {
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
            $parsed = is_string($rawText) ? json_decode($rawText, true) : null;
            if (!is_array($parsed) && is_string($rawText) && preg_match('/\{.*\}/s', $rawText, $m)) {
                $parsed = json_decode($m[0], true);
            }
            if (is_array($parsed) && isset($parsed["reply"])) {
                $reply = sanitizeChatReply($parsed["reply"]);
                $action = strtolower(trim((string)($parsed["action"] ?? "none")));
                if (!in_array($action, ["none", "open_2s", "open", "close"], true)) {
                    $action = "none";
                }
                if ($reply !== "") {
                    @file_put_contents($cacheFile, $model);
                    return ["ok" => true, "reply" => $reply, "action" => $action, "model" => $model];
                }
            }
            break;
        }
    }

    $shortDetail = trim(preg_replace('/\s+/', ' ', substr($lastDetail, 0, 140)));
    if (stripos($shortDetail, "API key") !== false) {
        $msg = "API Key Gemini di /var/www/html/.env tidak valid.";
    } elseif ($lastHttp === 429) {
        $msg = "Kuota Gemini API sedang penuh (HTTP 429), coba beberapa saat lagi.";
    } elseif ($shortDetail !== "") {
        $msg = "Gemini error (HTTP {$lastHttp}): {$shortDetail}";
    } else {
        $msg = "Kirana Dewi gagal menghubungi Gemini (HTTP {$lastHttp}).";
    }
    return [
        "ok" => false,
        "status" => 200,
        "error" => "gemini_failed",
        "upstreamStatus" => $lastHttp,
        "message" => $msg,
    ];
}

function synthesizeEdgeTtsDataUri($text) {
    $clean = trim((string)$text);
    if ($clean === "") {
        return null;
    }
    $scriptCandidates = [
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
        return null;
    }

    $voice = readConfigEnv("EDGE_TTS_VOICE", "id-ID-GadisNeural");
    $rate = readConfigEnv("EDGE_TTS_RATE", "+5%");
    $pyBins = DIRECTORY_SEPARATOR === "\\" ? ["python", "python3"] : ["python3", "python"];

    foreach ($pyBins as $py) {
        $cmd = [$py, $scriptPath, $voice, $rate];
        $descriptors = [
            0 => ["pipe", "r"],
            1 => ["pipe", "w"],
            2 => ["pipe", "w"],
        ];
        $proc = @proc_open($cmd, $descriptors, $pipes);
        if (!is_resource($proc)) {
            continue;
        }
        fwrite($pipes[0], $clean);
        fclose($pipes[0]);
        stream_set_blocking($pipes[1], false);
        stream_set_blocking($pipes[2], false);

        $stdout = "";
        $deadline = microtime(true) + 7.0;
        while (microtime(true) < $deadline) {
            $chunk = fread($pipes[1], 16384);
            if ($chunk !== false && $chunk !== "") {
                $stdout .= $chunk;
            }
            @fread($pipes[2], 8192);
            $status = proc_get_status($proc);
            if (!$status["running"]) {
                $rest = stream_get_contents($pipes[1]);
                if ($rest !== false) {
                    $stdout .= $rest;
                }
                break;
            }
            usleep(30000);
        }
        $finalStatus = proc_get_status($proc);
        if ($finalStatus["running"]) {
            @proc_terminate($proc);
        }
        fclose($pipes[1]);
        fclose($pipes[2]);
        $exitCode = proc_close($proc);
        $b64 = trim($stdout);
        if ($exitCode === 0 && $b64 !== "") {
            return "data:audio/mpeg;base64," . $b64;
        }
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

// 3.5 AI Interactive Chat Endpoint (Gemini + Edge-TTS)
if ($method === "POST" && strpos($uri, "/api/ai/chat") !== false) {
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

        $rawBody = file_get_contents("php://input");
        $json = $rawBody ? json_decode($rawBody, true) : [];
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
        $ai = callGeminiKirana($userMsg, $telemetryNow);
        if (empty($ai["ok"])) {
            sendJson(200, [
                "ok" => false,
                "error" => (string)($ai["error"] ?? "ai_error"),
                "upstreamStatus" => intval($ai["upstreamStatus"] ?? 0),
                "message" => (string)($ai["message"] ?? "Gagal menghubungi Kirana Dewi."),
            ]);
        }

        $reply = (string)$ai["reply"];
        $action = (string)$ai["action"];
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
                file_put_contents($cFile, $cmdMap[$action]);
                $actionExecuted = true;
            } else {
                file_put_contents($cFile, $cmdMap[$action]);
                $actionExecuted = true;
            }
        }

        if ($actionExecuted) {
            $prevMtime = file_exists($tFile) ? filemtime($tFile) : 0;
            $deadline = microtime(true) + 0.55;
            while (microtime(true) < $deadline) {
                usleep(40000);
                clearstatcache(true, $cFile);
                clearstatcache(true, $tFile);
                if (!file_exists($cFile) && file_exists($tFile) && filemtime($tFile) > $prevMtime) {
                    break;
                }
            }
        }

        $audioDataUri = synthesizeEdgeTtsDataUri($reply);
        $latestStatus = readTelemetry($tFile);
        sendJson(200, [
            "ok" => true,
            "reply" => $reply,
            "action" => $action,
            "actionExecuted" => $actionExecuted,
            "actionBlockedReason" => $actionBlockedReason,
            "audioDataUri" => $audioDataUri,
            "ttsOk" => ($audioDataUri !== null),
            "status" => $latestStatus,
        ]);
    } catch (\Throwable $e) {
        sendJson(200, [
            "ok" => false,
            "error" => "server_exception",
            "message" => "Server AI mengalami gangguan: " . $e->getMessage(),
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
