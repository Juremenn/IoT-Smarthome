# Panduan Flowchart Lengkap ISO 5807: Rumah Joglo Smart Home

Dokumen ini menjelaskan **8 tab flowchart bersih (hitam-putih standar ISO 5807)** pada [IotSmarthome.drawio](IotSmarthome.drawio) dan spesifikasi teks murni [ALUR_FLOWCHART_SMART_HOME.txt](ALUR_FLOWCHART_SMART_HOME.txt). Seluruh diagram ditulis dengan bahasa Indonesia yang singkat, tanpa nomor pin atau istilah kode yang membingungkan, sehingga langsung mudah dipahami saat dibaca maupun dipresentasikan.

---

## Daftar 8 Tab Flowchart

1. **Tab 1: `1. Alur Sistem Utama`** (ringkasan lengkap dari pembukaan hingga loop utama)
2. **Tab 2: `2. Pembukaan Sistem`** (urutan persiapan saat alat pertama kali dinyalakan)
3. **Tab 3: `3. Sensor Api & Evakuasi`** (deteksi api, buka pintu cepat darurat, alarm, dan pemulihan)
4. **Tab 4: `4. Sensor Ultrasonik`** (ukur jarak objek, saring nilai tengah, dan picu pintu otomatis)
5. **Tab 5: `5. Kontrol Servo Pintu`** (mode darurat, manual, otomatis, gerak halus, dan anti-jepit)
6. **Tab 6: `6. Sensor Suhu & Kelembaban`** (pembacaan tiap 3 detik, saring lonjakan, dan kalibrasi web)
7. **Tab 7: `7. Layar OLED & Serial`** (pembaruan tampilan layar OLED dan dashboard monitor serial)
8. **Tab 8: `8. Web Dashboard`** (koneksi Wi-Fi hotspot, pantau status real-time, alarm, dan kontrol)

---

## Keterangan Simbol ISO 5807 (Hitam-Putih)

Seluruh tab memakai warna polos hitam-putih (`#FFFFFF` latar, `#000000` garis & teks, font `Arial` 11 pt) untuk kontras maksimal 21:1.

| Simbol | Bentuk | Fungsi |
| :--- | :--- | :--- |
| **Terminator** | Kapsul | Menandai titik `Mulai` dan `Selesai` |
| **Persiapan** | Segi Enam | Menyiapkan perangkat, sensor, layar, dan jaringan |
| **Input / Output** | Jajar Genjang | Membaca sensor, menggerakkan servo, atau kirim/terima data web |
| **Proses** | Persegi Panjang | Pengolahan data, penyaringan, atau perubahan status internal |
| **Keputusan** | Belah Ketupat | Pertanyaan biner dengan dua cabang berlabel `Ya` dan `Tidak` |
| **Tampilan** | Bentuk Layar | Informasi yang ditampilkan ke layar OLED, Web, atau Monitor Serial |
| **Tunggu / Jeda** | Bentuk D | Waktu tunggu atau jeda eksplisit (`1,5 detik`, `2 detik`, `3 detik`, `0,4 detik`) |

---

## Tab 1: `1. Alur Sistem Utama` (`pg_main`)

| Bagian | ID | Simbol | Isi Node | Lanjut ke |
| :--- | :--- | :--- | :--- | :--- |
| Pembukaan | `M01` | Terminator | Mulai | -> `M02` |
| Pembukaan | `M02` | Persiapan | Siapkan Semua Perangkat (Pintu, Sensor & Layar) | -> `M03` |
| Pembukaan | `M03` | Persiapan | Aktifkan Wi-Fi Hotspot & Web Dashboard | -> `M04` |
| Pembukaan | `M04` | Tampilan | Tampilkan "Sistem Siap" di Layar OLED | -> `M11` |
| Tahap 1 | `M11` | Input/Output | Baca Sensor Api | -> `M12` |
| Tahap 1 | `M12` | Keputusan | Api Terdeteksi? | **Ya** -> `M13` / **Tidak** -> `M21` |
| Tahap 1 | `M13` | Proses | Aktifkan Mode Evakuasi & Kunci Tutup Web | -> `M14` |
| Tahap 1 | `M14` | Input/Output | Buka Pintu Cepat (1,8 Detik) | -> `M15` |
| Tahap 1 | `M15` | Tampilan | Peringatan OLED & Bunyikan Alarm Web | -> `M16` |
| Tahap 1 | `M16` | Keputusan | Api Sudah Padam (Aman 1,2 Detik)? | **Tidak** -> `M11` / **Ya** -> `M17` |
| Tahap 1 | `M17` | Proses | Matikan Alarm & Jadwalkan Tutup Pintu (2 Detik) | -> `M21` |
| Tahap 2 | `M21` | Keputusan | Mode Otomatis Aktif? | **Ya** -> `M22` / **Tidak** -> `M31` |
| Tahap 2 | `M22` | Input/Output | Ukur Jarak Objek | -> `M23` |
| Tahap 2 | `M23` | Keputusan | Objek <= 10 cm? | **Ya** -> `M24` / **Tidak** -> `M31` |
| Tahap 2 | `M24` | Proses | Buka Pintu / Perpanjang Waktu Tahan (2 Detik) | -> `M31` |
| Tahap 3 | `M31` | Keputusan | Ada Perintah dari Web? | **Ya** -> `M32` / **Tidak** -> `M33` |
| Tahap 3 | `M32` | Proses | Jalankan Perintah Web (Buka / Tutup / Logika Api) | -> `M33` |
| Tahap 3 | `M33` | Input/Output | Gerakkan Servo Pintu Secara Halus | -> `M34` |
| Tahap 3 | `M34` | Keputusan | Waktu Tahan 2 Detik Habis? | **Ya** -> `M35` / **Tidak** -> `M41` |
| Tahap 3 | `M35` | Proses | Tutup Pintu Perlahan | -> `M41` |
| Tahap 4 | `M41` | Input/Output | Baca Suhu & Kelembaban (Tiap 3 Detik) | -> `M42` |
| Tahap 4 | `M42` | Tampilan | Perbarui Layar OLED, Web & Monitor Serial | -> `M43` |
| Tahap 4 | `M43` | Keputusan | Sistem Dimatikan? | **Tidak (Ulang)** -> `M11` / **Ya** -> `M44` |
| Selesai | `M44` | Terminator | Selesai | *(Selesai)* |

---

## Tab 2: `2. Pembukaan Sistem` (`pg_boot`)

| ID | Simbol | Isi Node | Lanjut ke |
| :--- | :--- | :--- | :--- |
| `B01` | Terminator | Mulai (Alat Dinyalakan) | -> `B02` |
| `B02` | Persiapan | Aktifkan Monitor Serial | -> `B03` |
| `B03` | Keputusan | Terjadi Gangguan Saat Restart? | **Ya** -> `B03A` / **Tidak** -> `B04` |
| `B03A` | Tampilan | Catat Peringatan di Log Sistem | -> `B04` |
| `B04` | Persiapan | Siapkan Servo Pintu (Posisi Awal Tertutup) | -> `B05` |
| `B05` | Persiapan | Siapkan Sensor Ultrasonik & Sensor Api | -> `B06` |
| `B06` | Persiapan | Siapkan Sensor Suhu & Muat Kalibrasi | -> `B07` |
| `B07` | Proses | Jalankan Pembacaan Suhu di Latar Belakang | -> `B08` |
| `B08` | Persiapan | Deteksi Layar OLED | -> `B09` |
| `B09` | Tampilan | Tampilkan Status "Memulai Sistem..." | -> `B10` |
| `B10` | Persiapan | Aktifkan Wi-Fi Hotspot "RumahJoglo-SmartHome" | -> `B11` |
| `B11` | Persiapan | Aktifkan Web Server Dashboard Kontrol | -> `B12` |
| `B12` | Tampilan | Tampilkan "Sistem Siap" & Alamat Web di OLED | -> `B13` |
| `B13` | Terminator | Selesai Pembukaan (Masuk Mode Utama) | *(Selesai)* |

---

## Tab 3: `3. Sensor Api & Evakuasi` (`pg_flame`)

| ID | Simbol | Isi Node | Lanjut ke |
| :--- | :--- | :--- | :--- |
| `F01` | Terminator | Mulai | -> `F02` |
| `F02` | Persiapan | Siapkan Sensor Api | -> `F03` |
| `F03` | Keputusan | Ubah Logika Sensor dari Web? | **Ya** -> `F03A` / **Tidak** -> `F04` |
| `F03A` | Proses | Balik Logika Sensor Api | -> `F04` |
| `F04` | Input/Output | Baca Sinyal Sensor Api | -> `F05` |
| `F05` | Proses | Saring Sinyal Palsu (Konfirmasi Api Nyata) | -> `F06` |
| `F06` | Keputusan | Api Terdeteksi? | **Ya** -> `F07` / **Tidak** -> `F12` |
| `F07` | Proses | Aktifkan Evakuasi & Kunci Tombol Tutup Web | -> `F08` |
| `F08` | Input/Output | Buka Pintu Cepat (1,8 Detik) | -> `F09` |
| `F09` | Tampilan | Kedipkan Peringatan OLED & Bunyikan Alarm Web | -> `F10` |
| `F10` | Keputusan | Api Padam & Aman Selama 1,2 Detik? | **Tidak** -> `F04` / **Ya** -> `F11` |
| `F11` | Proses | Matikan Alarm & Jadwalkan Tutup Pintu (2 Detik) | -> `F13` |
| `F12` | Tampilan | Tampilkan Status Aman di OLED & Web | -> `F13` |
| `F13` | Terminator | Selesai | *(Selesai)* |

---

## Tab 4: `4. Sensor Ultrasonik` (`pg_ultra`)

| ID | Simbol | Isi Node | Lanjut ke |
| :--- | :--- | :--- | :--- |
| `U01` | Terminator | Mulai | -> `U02` |
| `U02` | Persiapan | Siapkan Sensor Ultrasonik | -> `U03` |
| `U03` | Keputusan | Mode Pintu Otomatis Aktif? | **Ya** -> `U04` / **Tidak** -> `U10` |
| `U04` | Input/Output | Kirim Sinyal Gelombang (Tiap 45 ms) | -> `U05` |
| `U05` | Keputusan | Pantulan Sinyal Diterima? | **Ya** -> `U06` / **Tidak** -> `U05A` |
| `U05A` | Proses | Reset Sensor & Tandai Di Luar Jangkauan | -> `U10` |
| `U06` | Proses | Hitung Jarak & Ambil Nilai Tengah (3 Data) | -> `U07` |
| `U07` | Keputusan | Jarak <= 10 cm (2x Berturut-turut)? | **Ya** -> `U08` / **Tidak** -> `U07A` |
| `U07A` | Proses | Tetap Siaga (Pintu Tidak Dipicu) | -> `U10` |
| `U08` | Keputusan | Pintu Sedang Ditahan Manual dari Web? | **Ya** -> `U10` / **Tidak** -> `U09` |
| `U09` | Input/Output | Picu Pintu Terbuka Otomatis | -> `U10` |
| `U10` | Terminator | Selesai | *(Selesai)* |

---

## Tab 5: `5. Kontrol Servo Pintu` (`pg_door`)

| ID | Simbol | Isi Node | Lanjut ke |
| :--- | :--- | :--- | :--- |
| `D01` | Terminator | Mulai | -> `D02` |
| `D02` | Persiapan | Siapkan Servo Pintu (Posisi Tertutup) | -> `D03` |
| `D03` | Keputusan | Ada Darurat Api? | **Ya** -> `D03A` / **Tidak** -> `D04` |
| `D03A` | Input/Output | Buka Pintu Cepat (1,8 Detik) | -> `D12` |
| `D04` | Keputusan | Perintah "Buka Terus" dari Web? | **Ya** -> `D04A` / **Tidak** -> `D05` |
| `D04A` | Input/Output | Buka Pintu Halus & Tahan Terbuka | -> `D12` |
| `D05` | Keputusan | Perintah "Tutup" dari Web? | **Ya** -> `D05A` / **Tidak** -> `D06` |
| `D05A` | Input/Output | Tutup Pintu Halus (Jeda Sensor 3 Detik) | -> `D12` |
| `D06` | Keputusan | Dipicu Ultrasonik / "Buka 2 Detik"? | **Ya** -> `D07` / **Tidak** -> `D13` |
| `D07` | Input/Output | Buka Pintu Halus (7 Detik) | -> `D08` |
| `D08` | Tunggu | Tahan Pintu Terbuka (2 Detik) | -> `D09` |
| `D09` | Proses | Mulai Tutup Pintu Halus (7 Detik) | -> `D10` |
| `D10` | Keputusan | Ada Objek Saat Pintu Menutup? | **Ya (Anti-Jepit)** -> `D07` / **Tidak** -> `D11` |
| `D11` | Input/Output | Tutup Pintu Hingga Rapat | -> `D12` |
| `D12` | Tampilan | Perbarui Status Pintu di Web & Monitor Serial | -> `D13` |
| `D13` | Terminator | Selesai | *(Selesai)* |

---

## Tab 6: `6. Sensor Suhu & Kelembaban` (`pg_dht`)

| Bagian | ID | Simbol | Isi Node | Lanjut ke |
| :--- | :--- | :--- | :--- | :--- |
| Otomatis | `H01` | Terminator | Mulai | -> `H02` |
| Otomatis | `H02` | Persiapan | Siapkan Sensor Suhu & Muat Kalibrasi | -> `H03` |
| Otomatis | `H03` | Tunggu | Tunggu Sensor Stabil (1,5 Detik) | -> `H04` |
| Otomatis | `H04` | Input/Output | Baca Suhu & Kelembaban | -> `H05` |
| Otomatis | `H05` | Keputusan | Data Valid? | **Ya** -> `H06` / **Tidak** -> `H05A` |
| Otomatis | `H05A` | Keputusan | Gagal Baca <= 3 Kali? | **Ya** -> `H05B` / **Tidak** -> `H05C` |
| Otomatis | `H05B` | Proses | Pakai Data Valid Terakhir | -> `H10` |
| Otomatis | `H05C` | Proses | Tandai Sensor Bermasalah | -> `H10` |
| Otomatis | `H06` | Keputusan | Ada Lonjakan Data Tidak Wajar? | **Ya** -> `H06A` / **Tidak** -> `H07` |
| Otomatis | `H06A` | Proses | Abaikan Lonjakan (Maks 2x Tolak) | -> `H10` |
| Otomatis | `H07` | Proses | Terapkan Kalibrasi & Haluskan Nilai | -> `H08` |
| Otomatis | `H08` | Proses | Simpan Data Suhu & Kelembaban Terbaru | -> `H10` |
| Otomatis | `H10` | Tunggu | Tunggu 3 Detik (Cegah Sensor Panas) | -> `H11` |
| Otomatis | `H11` | Keputusan | Sistem Dimatikan? | **Tidak** -> `H04` / **Ya** -> `H12` |
| Otomatis | `H12` | Terminator | Selesai | *(Selesai)* |
| Kalibrasi | `HC1` | Terminator | Mulai Kalibrasi | -> `HC2` |
| Kalibrasi | `HC2` | Input/Output | Terima Nilai Kalibrasi dari Web | -> `HC3` |
| Kalibrasi | `HC3` | Keputusan | Reset ke Default? | **Ya** -> `HC4A` / **Tidak** -> `HC4B` |
| Kalibrasi | `HC4A` | Proses | Hapus Kalibrasi Tersimpan | -> `HC5` |
| Kalibrasi | `HC4B` | Proses | Simpan Kalibrasi Baru | -> `HC5` |
| Kalibrasi | `HC5` | Tampilan | Kirim Status Terbaru | -> `HC6` |
| Kalibrasi | `HC6` | Terminator | Selesai | *(Selesai)* |

---

## Tab 7: `7. Layar OLED & Serial` (`pg_display`)

| Jalur | ID | Simbol | Isi Node | Lanjut ke |
| :--- | :--- | :--- | :--- | :--- |
| OLED | `O01` | Terminator | Mulai | -> `O02` |
| OLED | `O02` | Keputusan | Pintu Diam atau Ada Api? | **Ya** -> `O03` / **Tidak** -> `O06` |
| OLED | `O03` | Keputusan | Layar OLED Terhubung? | **Ya** -> `O04` / **Tidak** -> `O03A` |
| OLED | `O03A` | Persiapan | Cari Ulang Layar OLED (Tiap 1,5 Detik) | -> `O06` |
| OLED | `O04` | Keputusan | Ada Bahaya Api? | **Ya** -> `O05A` / **Tidak** -> `O05B` |
| OLED | `O05A` | Tampilan | Tampilkan Peringatan Api Berkedip | -> `O06` |
| OLED | `O05B` | Tampilan | Tampilkan Alamat Web, Wayang, Suhu & Status Aman | -> `O06` |
| OLED | `O06` | Terminator | Selesai | *(Selesai)* |
| Serial | `S01` | Terminator | Mulai | -> `S02` |
| Serial | `S02` | Proses | Catat Kejadian Terbaru (Maks 5 Log) | -> `S03` |
| Serial | `S03` | Keputusan | Waktunya Perbarui Tampilan? | **Ya** -> `S04` / **Tidak** -> `S06` |
| Serial | `S04` | Proses | Susun Tabel Status & Daftar Log | -> `S05` |
| Serial | `S05` | Tampilan | Tampilkan Dashboard di Monitor Serial | -> `S06` |
| Serial | `S06` | Terminator | Selesai | *(Selesai)* |

---

## Tab 8: `8. Web Dashboard` (`pg_web`)

| ID | Simbol | Isi Node | Lanjut ke |
| :--- | :--- | :--- | :--- |
| `W01` | Terminator | Mulai | -> `W02` |
| `W02` | Persiapan | Hubungkan ke Wi-Fi "RumahJoglo-SmartHome" | -> `W03` |
| `W03` | Tampilan | Buka Halaman Web & Aktifkan Audio Alarm | -> `W04` |
| `W04` | Input/Output | Ambil Data Status Terbaru (Tiap 0,4 Detik) | -> `W05` |
| `W05` | Keputusan | Koneksi Berhasil? | **Ya** -> `W06` / **Tidak** -> `W05A` |
| `W05A` | Tampilan | Tampilkan Pesan Terputus & Tombol Coba Lagi | -> `W09` |
| `W06` | Tampilan | Tampilkan Menu Perangkat (Pintu, Api, Jarak, Suhu) & Info | -> `W07` |
| `W07` | Keputusan | Status Api Bahaya? | **Ya** -> `W07A` / **Tidak** -> `W08` |
| `W07A` | Tampilan | Kunci Tombol Pintu & Bunyikan Alarm Web | -> `W08` |
| `W08` | Keputusan | Pengguna Menekan Tombol Kontrol? | **Ya** -> `W08A` / **Tidak** -> `W09` |
| `W08A` | Input/Output | Kirim Perintah ke Alat (Pintu / Logika Api) | -> `W09` |
| `W09` | Tunggu | Tunggu 0,4 Detik | -> `W10` |
| `W10` | Keputusan | Halaman Ditutup? | **Tidak** -> `W04` / **Ya** -> `W11` |
| `W11` | Terminator | Selesai | *(Selesai)* |
