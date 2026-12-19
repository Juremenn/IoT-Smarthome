<?php
header("Content-Type: application/json");

$tFile = "/tmp/telemetry.json";
$seqFile = "/tmp/telemetry.seq";
$cFile = "/tmp/cmd.txt";

function popCommand($cFile) {
    $fp = @fopen($cFile, "c+");
    if (!$fp) {
        return "";
    }
    $cmd = "";
    if (flock($fp, LOCK_EX)) {
        rewind($fp);
        $raw = stream_get_contents($fp);
        if ($raw !== false && trim($raw) !== "") {
            $lines = preg_split('/\r?\n/', trim($raw));
            $cmd = trim((string)array_shift($lines));
            rewind($fp);
            ftruncate($fp, 0);
            if (!empty($lines)) {
                fwrite($fp, implode("\n", $lines) . "\n");
            }
            fflush($fp);
        }
        flock($fp, LOCK_UN);
    }
    fclose($fp);
    return $cmd;
}

if ($_SERVER["REQUEST_METHOD"] === "POST") {
    $raw = file_get_contents("php://input");
    if ($raw !== false && $raw !== "") {
        $tmp = $tFile . ".tmp." . getmypid();
        if (file_put_contents($tmp, $raw) !== false) {
            @rename($tmp, $tFile);
            @file_put_contents($seqFile, sprintf("%.6f", microtime(true)), LOCK_EX);
        } else {
            @unlink($tmp);
        }
    }

    $cmd = popCommand($cFile);
    if ($cmd === "" && isset($_GET["wait"])) {
        $deadline = microtime(true) + 1.2;
        while ($cmd === "" && microtime(true) < $deadline) {
            usleep(10000);
            if (connection_aborted()) {
                break;
            }
            clearstatcache(true, $cFile);
            if (@filesize($cFile) > 0) {
                $cmd = popCommand($cFile);
            }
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
