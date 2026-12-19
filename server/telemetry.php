<?php
header("Content-Type: application/json");

$tFile = "/tmp/telemetry.json";
$cFile = "/tmp/cmd.txt";

function popCommand($cFile) {
    if (!file_exists($cFile)) {
        return "";
    }
    $cmd = trim((string)@file_get_contents($cFile));
    @unlink($cFile);
    return $cmd;
}

if ($_SERVER["REQUEST_METHOD"] === "POST") {
    $raw = file_get_contents("php://input");
    if ($raw !== false && $raw !== "") {
        $tmp = $tFile . ".tmp." . getmypid();
        if (file_put_contents($tmp, $raw) !== false) {
            @rename($tmp, $tFile);
        } else {
            @unlink($tmp);
        }
    }

    $cmd = popCommand($cFile);
    if ($cmd === "" && isset($_GET["wait"])) {
        $deadline = microtime(true) + 1.2;
        while ($cmd === "" && microtime(true) < $deadline) {
            usleep(40000);
            if (connection_aborted()) {
                break;
            }
            clearstatcache(true, $cFile);
            $cmd = popCommand($cFile);
        }
        if (file_exists($tFile)) {
            @touch($tFile);
        }
    }

    echo $cmd !== ""
        ? json_encode(["ok" => true, "cmd" => $cmd])
        : json_encode(["ok" => true]);
} else {
    echo file_exists($tFile) ? file_get_contents($tFile) : "{}";
}
