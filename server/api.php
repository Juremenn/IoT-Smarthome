<?php
header("Content-Type: application/json");
header("Cache-Control: no-store");

$tFile = "/tmp/telemetry.json";
$cFile = "/tmp/cmd.txt";
$uri = $_SERVER["REQUEST_URI"] ?? "";

if (strpos($uri, "/api/door") !== false && isset($_GET["action"])) {
    $act = $_GET["action"];
    if (in_array($act, ["auto", "open", "close"], true)) {
        file_put_contents($cFile, $act);
    } elseif ($act === "set_mode" && isset($_GET["mode"])) {
        file_put_contents($cFile, "mode_" . intval($_GET["mode"]));
    }
} elseif (strpos($uri, "/api/flame") !== false && isset($_GET["toggle_logic"])) {
    file_put_contents($cFile, "toggle_flame");
}

echo file_exists($tFile) ? file_get_contents($tFile) : "{}";
