# Desain Flowchart Bersih ISO 5807 (8 Tab Hitam-Putih): Rumah Joglo Smart Home

**Tanggal:** 2026-11-25 (Revisi Clean Monokrom)
**Status:** Disetujui & Diterapkan
**Mode Antislop:** DURING
**Design Read (`antislop`):** Reading this as: Clean monochrome ISO 5807 flowcharts in plain Indonesian for human readability, dial `ENERGY 1 / RHYTHM 1 / MOTION 1`.

---

## 1. Perubahan Berdasarkan Masukan Pengguna

- Menghapus semua warna-warni: kembali ke gaya polos hitam-putih standar (`#FFFFFF` latar, `#000000` garis & teks, kontras 21:1).
- Menghapus semua kode pin (`D13`, `D12`, `D34`, `D25`, `D26`, `D27`, `D21`, `D22`, `0x3C`, `0x3D`) dan istilah kode teknis rendah yang membingungkan pembaca awam.
- Memadatkan teks tiap kotak menjadi 1 sampai 2 baris singkat dalam bahasa Indonesia sehari-hari yang langsung dipahami.
- Mempertahankan struktur lengkap 8 tab modular (`Alur Sistem Utama`, `Pembukaan Sistem`, `Sensor Api & Evakuasi`, `Sensor Ultrasonik`, `Kontrol Servo Pintu`, `Sensor Suhu & Kelembaban`, `Layar OLED & Serial`, dan `Web Dashboard`).

## 2. Keputusan Visual (`antislop` R-25, R-29, R-31)

- **Palet Hitam-Putih (`#FFFFFF` / `#000000`):** Memenuhi permintaan pengguna agar bersih seperti flowchart standar dengan kontras 21:1.
- **Tipografi `Arial` (11 pt isi, 10 pt cabang, 16 pt judul):** Menjaga ukuran kotak stabil di Draw.io tanpa teks terpotong.
- **Teks Singkat 1-2 Baris Tanpa Pin:** Membuat setiap alur langsung terbaca dalam sekali lihat oleh pembaca teknis maupun non-teknis.
- **Simbol ISO 5807 Biner Ketat:** Setiap belah ketupat memiliki tepat 2 cabang keluar pada sudut berbeda berlabel `Ya`/`Tidak`, garis orthogonal lurus, nol tabrakan kotak, dan nol garis memotong kotak.
