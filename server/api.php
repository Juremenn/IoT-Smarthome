<?php
header("Content-Type: application/json");
header("Cache-Control: no-store, no-cache, must-revalidate");

$tFile = "/tmp/telemetry.json";
$cFile = "/tmp/cmd.txt";
$uri = $_SERVER["REQUEST_URI"] ?? "";
$wroteCmd = false;

if (strpos($uri, "/api/door") !== false && isset($_GET["action"])) {
    $act = $_GET["action"];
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

// Tunggu sebentar agar ESP32 yang sedang long-poll sempat mengambil & membalas status baru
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

echo json_encode($data);
