#pragma once

// Tugas Core 0 untuk mengirim telemetri sensor & status ke server eksternal secara berkala,
// serta menerima antrean perintah kontrol dari server.
void telemetryBegin();

// Eksekusi perintah dari server di Core 1 (thread-safe dengan servo & sensor).
void telemetryHandle();

// Bangunkan task telemetri segera saat ada perubahan status penting di Core 1.
void telemetryNotify();
