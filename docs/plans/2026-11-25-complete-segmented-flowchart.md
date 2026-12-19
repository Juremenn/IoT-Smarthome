# Complete Segmented ISO 5807 Flowchart Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Perbarui `IotSmarthome.drawio` menjadi 8 tab flowchart ISO 5807 berbahasa Indonesia yang 100% sinkron dengan firmware ESP32 Dual-Core terbaru, serta sinkronkan `PANDUAN_FLOWCHART_SMART_HOME.md`, `ALUR_FLOWCHART_SMART_HOME.txt`, dan `tools/test_flowchart.py`.

**Architecture:** Bangun 8 tab modular (`pg_main`, `pg_boot`, `pg_flame`, `pg_ultra`, `pg_door`, `pg_dht`, `pg_display`, `pg_web`) dengan koordinat grid terukur, gaya ISO 5807 beraksen warna semantik terbatas (2 warna inti + 1 aksen merah darurat + netral kontras tinggi), routing orthogonal lurus, dan belah ketupat keputusan biner ketat (maksimal 1 garis keluar per sudut). Validasi seluruh tab menggunakan MCP `drawio` (`validate_diagram`, `analyze_diagram`) serta suite audit otomatis Python.

**Tech Stack:** Draw.io XML (`mxfile`), MCP `drawio`, Python 3 (`xml.etree.ElementTree`), Markdown, Plain Text.

---

### Task 1: Desain Koordinat & Pembuatan 8 Tab `IotSmarthome.drawio`

**Files:**
- Modify: `IotSmarthome.drawio`

**Steps:**
1. Susun seluruh 8 tab dengan gaya ISO 5807 semantik terbatas:
   - Tab 1 (`pg_main`): `1. Alur Sistem Utama` (Master Dual-Core + Legenda)
   - Tab 2 (`pg_boot`): `2. Pembukaan & Inisialisasi` (`setup()` lengkap)
   - Tab 3 (`pg_flame`): `3. Sensor Api & Evakuasi` (`flameBegin`, `flameToggleLogic`, `flameUpdate`, evakuasi)
   - Tab 4 (`pg_ultra`): `4. Ultrasonik HC-SR04 ISR` (`ultrasonicBegin`, `fireTriggerPulse`, `onEchoChange`, `median3`, `resetEchoIfStuck`)
   - Tab 5 (`pg_door`): `5. Kontrol Servo Pintu` (`doorBegin`, 4 jalur perintah, `startMove`, `doorUpdate`, `easeSoftEdge`/`easeInOutSine`, `writeServo`)
   - Tab 6 (`pg_dht`): `6. Sensor DHT11 & Kalibrasi` (`dhtBegin`, NVS `dhtcal`, Core 0 `dhtTaskFn`, outlier guard, 2-point/offset, EMA 0.2, `/api/calibrate`)
   - Tab 7 (`pg_display`): `7. Layar OLED & Serial TUI` (`oledBegin`/`detect`/`oledUpdate` + `terminalBegin`/`terminalUpdate`/`renderFrame`)
   - Tab 8 (`pg_web`): `8. Web Server & Dashboard` (`webBegin`/`webHandle` + `app.js` 400 ms poll, Optimistic UI + Command Priority)
2. Pastikan setiap kotak memiliki ukuran `width` dan `height` yang cukup untuk teks (`Arial 11pt`) tanpa overflow dan jarak aman antar kotak minimal `45 px` vertikal / `70 px` horizontal.
3. Pastikan setiap `rhombus` hanya memiliki tepat 2 garis keluar pada port berbeda (`exitX, exitY`) dan semuanya berlabel `Ya` / `Tidak`.

---

### Task 2: Validasi Topologi & Geometri via MCP `drawio`

**Files:**
- Inspect/Fix: `IotSmarthome.drawio`

**Steps:**
1. Jalankan `drawio:validate_diagram` pada `IotSmarthome.drawio`.
   - Expected: 0 node collisions, 0 text boundary overflows.
2. Jalankan `drawio:analyze_diagram` pada `IotSmarthome.drawio`.
   - Expected: semua tab tervalidasi memiliki entry point, jalur terhubung utuh, dan tidak ada node yatim yang tak terhubung.
3. Jika ditemukan collision atau overflow sekecil apa pun, perbaiki koordinat/dimensi langsung dan validasi ulang sampai 100% bersih.
4. Uji ekspor visual (jika Draw.io Desktop CLI tersedia) atau pemeriksaan geometri penuh untuk memastikan garis tidak menabrak kotak.

---

### Task 3: Sinkronisasi Panduan Dokumentasi (`PANDUAN_FLOWCHART_SMART_HOME.md` & `ALUR_FLOWCHART_SMART_HOME.txt`)

**Files:**
- Modify: `PANDUAN_FLOWCHART_SMART_HOME.md`
- Modify: `ALUR_FLOWCHART_SMART_HOME.txt`

**Steps:**
1. Tulis ulang `PANDUAN_FLOWCHART_SMART_HOME.md` dalam bahasa Indonesia yang rapi (tanpa em dash, tanpa buzzword slop) memuat kamus simbol ISO 5807 + palet semantik, tabel blueprint lengkap Tab 1 sampai Tab 8 sesuai ID node di `IotSmarthome.drawio`, serta referensi cepat pinout & konstanta `include/config.h` terbaru.
2. Tulis ulang `ALUR_FLOWCHART_SMART_HOME.txt` sebagai versi spesifikasi teks murni yang selaras 100% dengan 8 tab dan kode firmware terbaru.

---

### Task 4: Perbarui & Jalankan Suite Audit Otomatis (`tools/test_flowchart.py`)

**Files:**
- Modify: `tools/test_flowchart.py`

**Steps:**
1. Perbarui `tools/test_flowchart.py` untuk mengaudit:
   - Tepat 8 tab pada `IotSmarthome.drawio` dengan ID & nama yang benar.
   - Nol em dash (`\u2014` / `&mdash;`) di semua file deliverable (R-02).
   - Nol referensi hardware/parameter usang (`D23`, `D4/D5`, `5000 ms`, `easeSoftClose`, `2.1 s`, `1000 ms` poll).
   - Setiap `rhombus` memiliki tepat 2 cabang keluar pada port `(exitX, exitY)` unik dan semua cabang berlabel.
   - Nol tabrakan bounding-box antar vertex dalam satu tab (kecuali container/frame sengaja).
   - Nol edge dengan `source` atau `target` yang tidak valid.
   - Setiap node ID penting di 8 tab sinkron dengan `PANDUAN_FLOWCHART_SMART_HOME.md` dan `ALUR_FLOWCHART_SMART_HOME.txt`.
2. Jalankan `python tools/test_flowchart.py`.
   - Expected: `ALL FLOWCHART AUDITS PASSED!` (exit code 0).

---

### Task 5: Verifikasi Akhir & `antislop` Delivery Gate

**Steps:**
1. Jalankan ulang `drawio:validate_diagram`, `drawio:analyze_diagram`, dan `python tools/test_flowchart.py` setelah edit terakhir.
2. Susun laporan **Delivery Gate `antislop` (4 Blok)** berbasis bukti nyata sebelum menyerahkan hasil kepada pengguna.
