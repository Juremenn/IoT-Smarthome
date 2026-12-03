<?php
header("Content-Type: application/json");

$tFile = "/tmp/telemetry.json";
$cFile = "/tmp/cmd.txt";

if ($_SERVER["REQUEST_METHOD"] === "POST") {
    $raw = file_get_contents("php://input");
    if ($raw) {
        file_put_contents($tFile, $raw);
    }

    $cmd = "";
    if (file_exists($cFile)) {
        $cmd = trim(file_get_contents($cFile));
        @unlink($cFile);
    }

    echo $cmd !== ""
        ? json_encode(["ok" => true, "cmd" => $cmd])
        : json_encode(["ok" => true]);
} else {
    echo file_exists($tFile) ? file_get_contents($tFile) : "{}";
}
