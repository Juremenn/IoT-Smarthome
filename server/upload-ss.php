<?php
// Admin-protected Screenshot Paste, Preview & Management Panel for agy (/upload-ss)
$aFile = "/tmp/admin_sessions.json";
$saveDir = "/var/lib/joglo-ss";
$maxBytes = 10 * 1024 * 1024; // 10 MB

function checkAdminAuth($aFile) {
    $token = trim((string)($_COOKIE["admin_session"] ?? ""));
    if ($token === "" || !file_exists($aFile)) {
        return false;
    }
    $raw = @file_get_contents($aFile);
    $sessions = $raw ? json_decode($raw, true) : null;
    if (!is_array($sessions)) {
        return false;
    }
    $now = microtime(true);
    foreach ($sessions as $tok => $exp) {
        if ($now < floatval($exp) && hash_equals((string)$tok, $token)) {
            return true;
        }
    }
    return false;
}

function sendJson($code, $data) {
    header("Content-Type: application/json; charset=utf-8");
    header("Cache-Control: no-store, no-cache, must-revalidate");
    http_response_code($code);
    echo json_encode($data);
    exit;
}

function sanitizeFilename($raw) {
    $name = basename((string)$raw);
    if (!preg_match('/^ss-[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/i', $name)) {
        return null;
    }
    return $name;
}

function getStorageSummary($saveDir) {
    $items = [];
    $totalBytes = 0;
    if (is_dir($saveDir)) {
        $files = @glob($saveDir . "/ss-*.*");
        if (is_array($files)) {
            usort($files, function ($a, $b) {
                return filemtime($b) <=> filemtime($a);
            });
            foreach ($files as $f) {
                if (!is_file($f)) continue;
                $size = (int)filesize($f);
                $totalBytes += $size;
                $items[] = [
                    "path" => $f,
                    "name" => basename($f),
                    "sizeKB" => max(1, (int)round($size / 1024)),
                    "time" => date("d M H:i", filemtime($f)),
                ];
            }
        }
    }
    return [
        "items" => $items,
        "totalCount" => count($items),
        "totalKB" => (int)round($totalBytes / 1024),
    ];
}

$isAdmin = checkAdminAuth($aFile);

// Secure Admin-Only Image Preview (?view=ss-xxx.png)
if ($_SERVER["REQUEST_METHOD"] === "GET" && isset($_GET["view"])) {
    if (!$isAdmin) {
        http_response_code(403);
        echo "Forbidden";
        exit;
    }
    $name = sanitizeFilename($_GET["view"]);
    if ($name === null) {
        http_response_code(400);
        echo "Invalid filename";
        exit;
    }
    $fullPath = $saveDir . "/" . $name;
    if (!is_file($fullPath)) {
        http_response_code(404);
        echo "Not found";
        exit;
    }
    $info = @getimagesize($fullPath);
    $mime = ($info && !empty($info["mime"])) ? $info["mime"] : "application/octet-stream";
    header("Content-Type: " . $mime);
    header("Content-Length: " . filesize($fullPath));
    header("Cache-Control: private, max-age=3600");
    readfile($fullPath);
    exit;
}

if ($_SERVER["REQUEST_METHOD"] === "POST") {
    if (!$isAdmin) {
        sendJson(403, ["ok" => false, "message" => "Akses ditolak. Login admin dulu di /stand-login."]);
    }

    // Delete all screenshots
    if (isset($_GET["clear"])) {
        foreach ((@glob($saveDir . "/ss-*.*") ?: []) as $f) {
            if (is_file($f)) @unlink($f);
        }
        $summary = getStorageSummary($saveDir);
        sendJson(200, ["ok" => true, "summary" => $summary]);
    }

    // Delete single screenshot
    if (isset($_GET["delete"])) {
        $name = sanitizeFilename($_GET["delete"]);
        if ($name === null) {
            sendJson(400, ["ok" => false, "message" => "Nama file tidak valid."]);
        }
        $target = $saveDir . "/" . $name;
        if (is_file($target)) {
            @unlink($target);
        }
        $summary = getStorageSummary($saveDir);
        sendJson(200, ["ok" => true, "deleted" => $name, "summary" => $summary]);
    }

    if (!is_dir($saveDir) || !is_writable($saveDir)) {
        sendJson(500, ["ok" => false, "message" => "Folder penyimpanan tidak bisa ditulis."]);
    }

    $tmpPath = null;
    $rawBytes = null;

    if (!empty($_FILES["image"]["tmp_name"]) && is_uploaded_file($_FILES["image"]["tmp_name"])) {
        if (($_FILES["image"]["size"] ?? 0) > $maxBytes) {
            sendJson(413, ["ok" => false, "message" => "Ukuran gambar melebihi 10 MB."]);
        }
        $tmpPath = $_FILES["image"]["tmp_name"];
    } else {
        $rawBody = file_get_contents("php://input");
        $json = $rawBody ? json_decode($rawBody, true) : null;
        if (is_array($json) && !empty($json["dataUrl"]) && preg_match('/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/', $json["dataUrl"], $m)) {
            $rawBytes = base64_decode($m[2], true);
            if ($rawBytes === false || strlen($rawBytes) === 0) {
                sendJson(400, ["ok" => false, "message" => "Data gambar tidak valid."]);
            }
            if (strlen($rawBytes) > $maxBytes) {
                sendJson(413, ["ok" => false, "message" => "Ukuran gambar melebihi 10 MB."]);
            }
        } else {
            sendJson(400, ["ok" => false, "message" => "Tidak ada gambar yang dikirim."]);
        }
    }

    $info = ($tmpPath !== null) ? @getimagesize($tmpPath) : @getimagesizefromstring($rawBytes);
    if (!$info || empty($info["mime"])) {
        sendJson(400, ["ok" => false, "message" => "File bukan gambar yang valid."]);
    }

    $extMap = [
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
    ];
    $ext = $extMap[$info["mime"]] ?? null;
    if ($ext === null) {
        sendJson(400, ["ok" => false, "message" => "Format gambar tidak didukung (gunakan PNG/JPG/WEBP/GIF)."]);
    }

    $filename = "ss-" . date("Ymd-His") . "-" . substr(bin2hex(random_bytes(3)), 0, 6) . "." . $ext;
    $destPath = $saveDir . "/" . $filename;

    $ok = ($tmpPath !== null)
        ? @move_uploaded_file($tmpPath, $destPath)
        : (@file_put_contents($destPath, $rawBytes) !== false);

    if (!$ok) {
        sendJson(500, ["ok" => false, "message" => "Gagal menyimpan gambar."]);
    }
    @chmod($destPath, 0640);

    $summary = getStorageSummary($saveDir);
    sendJson(200, [
        "ok" => true,
        "path" => $destPath,
        "name" => $filename,
        "sizeKB" => max(1, (int)round(filesize($destPath) / 1024)),
        "summary" => $summary,
    ]);
}

if (!$isAdmin) {
    header("Cache-Control: no-store, no-cache, must-revalidate");
    header("Location: /stand-login", true, 302);
    exit;
}

header("Content-Type: text/html; charset=utf-8");
header("Cache-Control: no-store, no-cache, must-revalidate");
$initialSummary = getStorageSummary($saveDir);
?>
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#F5F5F7">
  <title>Screenshot Panel - Rumah Joglo</title>
  <link rel="icon" href="data:,">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #F5F5F7;
      --card: #FFFFFF;
      --ink: #111827;
      --muted: #555B66;
      --accent: #A84A28;
      --accent-hover: #8C3B1E;
      --safe: #15803D;
      --danger: #B91C1C;
      --danger-bg: #FEF2F2;
      --border: rgba(17, 24, 39, 0.08);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100dvh;
      background: var(--bg);
      color: var(--ink);
      font-family: "Poppins", system-ui, -apple-system, sans-serif;
      padding: 18px 16px 36px;
      display: flex;
      justify-content: center;
    }
    .wrap {
      width: 100%;
      max-width: 680px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .back-link {
      font-size: 0.82rem;
      font-weight: 500;
      color: var(--muted);
      text-decoration: none;
    }
    .back-link:hover { color: var(--accent); }
    .storage-pill {
      font-size: 0.74rem;
      font-weight: 600;
      color: var(--muted);
      background: var(--card);
      border: 1px solid var(--border);
      padding: 4px 10px;
      border-radius: 999px;
      font-variant-numeric: tabular-nums;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 18px;
      box-shadow: 0 2px 10px rgba(17, 24, 39, 0.04);
    }
    h1 {
      font-size: 1.12rem;
      font-weight: 700;
      margin-bottom: 4px;
    }
    .sub {
      font-size: 0.79rem;
      color: var(--muted);
      margin-bottom: 14px;
    }
    .dropzone {
      border: 1.5px dashed #CBD5E1;
      border-radius: 14px;
      padding: 22px 16px;
      text-align: center;
      background: #FAFAFC;
      cursor: pointer;
      transition: border-color 0.16s ease, background-color 0.16s ease;
    }
    .dropzone.is-drag {
      border-color: var(--accent);
      background: #FDF4F0;
    }
    .dropzone-title {
      font-size: 0.88rem;
      font-weight: 600;
      margin-bottom: 3px;
    }
    .dropzone-hint {
      font-size: 0.74rem;
      color: var(--muted);
    }
    .status {
      margin-top: 10px;
      font-size: 0.78rem;
      font-weight: 500;
      color: var(--muted);
    }
    .status.ok { color: var(--safe); }
    .status.err { color: var(--danger); }
    .result-box {
      margin-top: 10px;
      padding: 11px 12px;
      border-radius: 12px;
      background: #F8F8FA;
      border: 1px solid var(--border);
      display: none;
      flex-direction: column;
      gap: 8px;
    }
    .result-path {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.76rem;
      word-break: break-all;
      color: var(--ink);
    }
    .btn-row {
      display: flex;
      gap: 8px;
    }
    .btn {
      flex: 1;
      padding: 8px 12px;
      border-radius: 10px;
      border: none;
      font-family: inherit;
      font-size: 0.78rem;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-primary { background: var(--accent); color: #FFF; }
    .btn-primary:hover { background: var(--accent-hover); }
    .btn-secondary { background: #EFEFF4; color: var(--ink); }

    /* Gallery Control Panel */
    .panel-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 12px;
    }
    .panel-title {
      font-size: 0.88rem;
      font-weight: 600;
      color: var(--ink);
    }
    .btn-clear {
      border: 1px solid rgba(185, 28, 28, 0.22);
      background: var(--danger-bg);
      color: var(--danger);
      border-radius: 9px;
      padding: 5px 10px;
      font-family: inherit;
      font-size: 0.73rem;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-clear:hover { background: #FEE2E2; }
    .btn-clear:disabled { opacity: 0.4; cursor: not-allowed; }

    .gallery-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
      gap: 10px;
    }
    .ss-card {
      border: 1px solid var(--border);
      border-radius: 14px;
      overflow: hidden;
      background: #FAFAFC;
      display: flex;
      flex-direction: column;
    }
    .ss-thumb-btn {
      border: none;
      padding: 0;
      background: #ECEEF2;
      height: 124px;
      width: 100%;
      cursor: zoom-in;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .ss-thumb-btn img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
      transition: transform 0.2s ease;
    }
    .ss-thumb-btn:hover img {
      transform: scale(1.03);
    }
    .ss-info {
      padding: 9px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ss-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 0.7rem;
      color: var(--muted);
    }
    .ss-actions {
      display: flex;
      gap: 6px;
    }
    .ss-btn {
      flex: 1;
      padding: 5px 8px;
      border-radius: 8px;
      font-family: inherit;
      font-size: 0.72rem;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid #D1D5DB;
      background: #FFF;
      color: var(--ink);
    }
    .ss-btn:hover { background: #F3F4F6; }
    .ss-btn-del {
      border-color: rgba(185, 28, 28, 0.22);
      background: var(--danger-bg);
      color: var(--danger);
      flex: 0 0 auto;
    }
    .ss-btn-del:hover { background: #FEE2E2; }

    .empty-msg {
      text-align: center;
      padding: 24px 12px;
      font-size: 0.8rem;
      color: #8E95A2;
    }

    /* Lightbox Modal */
    .lightbox {
      position: fixed;
      inset: 0;
      background: rgba(17, 24, 39, 0.82);
      backdrop-filter: blur(4px);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 18px;
      z-index: 100;
    }
    .lightbox.is-open { display: flex; }
    .lightbox-inner {
      max-width: 92vw;
      max-height: 90dvh;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }
    .lightbox-img {
      max-width: 100%;
      max-height: 78dvh;
      border-radius: 12px;
      background: #FFF;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.35);
      object-fit: contain;
    }
    .lightbox-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      justify-content: center;
    }
    .lb-btn {
      padding: 7px 14px;
      border-radius: 999px;
      border: none;
      font-family: inherit;
      font-size: 0.76rem;
      font-weight: 600;
      cursor: pointer;
    }
    .lb-close { background: #FFF; color: var(--ink); }
    .lb-copy { background: var(--accent); color: #FFF; }
    .lb-del { background: #DC2626; color: #FFF; }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="topbar">
      <a class="back-link" href="/">&larr; Dashboard</a>
      <span class="storage-pill" id="storagePill">0 file &middot; 0 KB</span>
    </div>

    <section class="card">
      <h1>Upload / Paste Screenshot</h1>
      <p class="sub">Tekan <strong>Ctrl+V / Cmd+V</strong> di mana saja di halaman ini, drag &amp; drop, atau pilih gambar dari HP/laptop.</p>

      <div class="dropzone" id="dropzone" tabindex="0" role="button" aria-label="Pilih atau tempel gambar">
        <p class="dropzone-title">Tempel Screenshot (Ctrl+V) atau Klik di Sini</p>
        <p class="dropzone-hint">PNG, JPG, WEBP, GIF &middot; Maks. 10 MB</p>
      </div>
      <input type="file" id="fileInput" accept="image/*" hidden>

      <p class="status" id="status"></p>

      <div class="result-box" id="resultBox">
        <code class="result-path" id="resultPath"></code>
        <div class="btn-row">
          <button type="button" class="btn btn-primary" id="btnCopyPrompt">Salin untuk agy</button>
          <button type="button" class="btn btn-secondary" id="btnCopyPath">Salin Path</button>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="panel-head">
        <span class="panel-title">Kelola Screenshot di VPS</span>
        <button type="button" class="btn-clear" id="btnClearAll">Hapus Semua</button>
      </div>
      <div id="galleryWrap"></div>
    </section>
  </main>

  <div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="Preview Screenshot">
    <div class="lightbox-inner">
      <img class="lightbox-img" id="lightboxImg" alt="Preview">
      <div class="lightbox-bar">
        <button type="button" class="lb-btn lb-copy" id="lbCopy">Salin untuk agy</button>
        <button type="button" class="lb-btn lb-del" id="lbDel">Hapus</button>
        <button type="button" class="lb-btn lb-close" id="lbClose">Tutup</button>
      </div>
    </div>
  </div>

  <script>
    (() => {
      const dropzone = document.getElementById('dropzone');
      const fileInput = document.getElementById('fileInput');
      const statusEl = document.getElementById('status');
      const resultBox = document.getElementById('resultBox');
      const resultPath = document.getElementById('resultPath');
      const btnCopyPrompt = document.getElementById('btnCopyPrompt');
      const btnCopyPath = document.getElementById('btnCopyPath');
      const galleryWrap = document.getElementById('galleryWrap');
      const storagePill = document.getElementById('storagePill');
      const btnClearAll = document.getElementById('btnClearAll');

      const lightbox = document.getElementById('lightbox');
      const lightboxImg = document.getElementById('lightboxImg');
      const lbCopy = document.getElementById('lbCopy');
      const lbDel = document.getElementById('lbDel');
      const lbClose = document.getElementById('lbClose');

      let lastPath = '';
      let activeLightboxItem = null;
      const initialSummary = <?php echo json_encode($initialSummary); ?>;

      function setStatus(text, cls) {
        statusEl.textContent = text;
        statusEl.className = 'status' + (cls ? ' ' + cls : '');
      }

      function formatSize(kb) {
        if (kb >= 1024) return (kb / 1024).toFixed(2) + ' MB';
        return kb + ' KB';
      }

      function copyText(text, btn, defaultLabel) {
        navigator.clipboard.writeText(text).then(() => {
          btn.textContent = 'Tersalin!';
          setTimeout(() => { btn.textContent = defaultLabel; }, 1400);
        }).catch(() => {});
      }

      function openLightbox(item) {
        activeLightboxItem = item;
        lightboxImg.src = `/upload-ss?view=${encodeURIComponent(item.name)}`;
        lightbox.classList.add('is-open');
      }

      function closeLightbox() {
        lightbox.classList.remove('is-open');
        activeLightboxItem = null;
      }

      async function deleteOne(name) {
        try {
          const res = await fetch(`/upload-ss?delete=${encodeURIComponent(name)}`, {
            method: 'POST',
            credentials: 'same-origin'
          });
          const data = await res.json();
          if (res.ok && data.ok) {
            if (activeLightboxItem && activeLightboxItem.name === name) closeLightbox();
            if (lastPath.endsWith('/' + name)) resultBox.style.display = 'none';
            setStatus(`File ${name} dihapus.`, 'ok');
            renderSummary(data.summary);
          }
        } catch (_e) {
          setStatus('Gagal menghapus file.', 'err');
        }
      }

      function renderSummary(summary) {
        const items = (summary && summary.items) || [];
        const totalCount = (summary && summary.totalCount) || 0;
        const totalKB = (summary && summary.totalKB) || 0;

        storagePill.textContent = `${totalCount} file · ${formatSize(totalKB)}`;
        btnClearAll.disabled = totalCount === 0;

        if (!items.length) {
          galleryWrap.innerHTML = '<p class="empty-msg">Belum ada screenshot tersimpan di VPS.</p>';
          return;
        }

        const grid = document.createElement('div');
        grid.className = 'gallery-grid';

        items.forEach(item => {
          const card = document.createElement('div');
          card.className = 'ss-card';

          const thumbBtn = document.createElement('button');
          thumbBtn.type = 'button';
          thumbBtn.className = 'ss-thumb-btn';
          thumbBtn.title = 'Klik untuk perbesar';
          thumbBtn.innerHTML = `<img src="/upload-ss?view=${encodeURIComponent(item.name)}" alt="${item.name}" loading="lazy">`;
          thumbBtn.addEventListener('click', () => openLightbox(item));

          const info = document.createElement('div');
          info.className = 'ss-info';
          info.innerHTML = `
            <div class="ss-meta">
              <span>${item.time}</span>
              <span>${item.sizeKB} KB</span>
            </div>
          `;

          const actions = document.createElement('div');
          actions.className = 'ss-actions';

          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'ss-btn';
          copyBtn.textContent = 'Salin';
          copyBtn.addEventListener('click', () => copyText(`Tolong lihat ${item.path}`, copyBtn, 'Salin'));

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'ss-btn ss-btn-del';
          delBtn.textContent = 'Hapus';
          delBtn.addEventListener('click', () => deleteOne(item.name));

          actions.appendChild(copyBtn);
          actions.appendChild(delBtn);
          info.appendChild(actions);

          card.appendChild(thumbBtn);
          card.appendChild(info);
          grid.appendChild(card);
        });

        galleryWrap.innerHTML = '';
        galleryWrap.appendChild(grid);
      }

      async function uploadFile(file) {
        if (!file || !file.type.startsWith('image/')) {
          setStatus('File harus berupa gambar.', 'err');
          return;
        }
        setStatus('Mengunggah screenshot...');

        const fd = new FormData();
        fd.append('image', file, file.name || 'screenshot.png');

        try {
          const res = await fetch('/upload-ss', { method: 'POST', body: fd, credentials: 'same-origin' });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            setStatus((data && data.message) || 'Gagal mengunggah.', 'err');
            return;
          }
          lastPath = data.path;
          resultPath.textContent = data.path;
          resultBox.style.display = 'flex';
          setStatus(`Tersimpan (${data.sizeKB} KB)!`, 'ok');
          renderSummary(data.summary);
        } catch (_e) {
          setStatus('Koneksi gagal saat mengunggah.', 'err');
        }
      }

      dropzone.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files[0]) uploadFile(fileInput.files[0]);
        fileInput.value = '';
      });

      dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('is-drag'); });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-drag'));
      dropzone.addEventListener('drop', e => {
        e.preventDefault();
        dropzone.classList.remove('is-drag');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) uploadFile(file);
      });

      window.addEventListener('paste', e => {
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        for (const item of items) {
          if (item.type && item.type.startsWith('image/')) {
            e.preventDefault();
            uploadFile(item.getAsFile());
            break;
          }
        }
      });

      btnCopyPrompt.addEventListener('click', () => {
        if (lastPath) copyText(`Tolong lihat ${lastPath}`, btnCopyPrompt, 'Salin untuk agy');
      });
      btnCopyPath.addEventListener('click', () => {
        if (lastPath) copyText(lastPath, btnCopyPath, 'Salin Path');
      });

      btnClearAll.addEventListener('click', async () => {
        if (!confirm('Hapus semua screenshot dari VPS?')) return;
        try {
          const res = await fetch('/upload-ss?clear=1', { method: 'POST', credentials: 'same-origin' });
          const data = await res.json();
          if (res.ok && data.ok) {
            resultBox.style.display = 'none';
            setStatus('Semua screenshot berhasil dihapus.', 'ok');
            renderSummary(data.summary);
          }
        } catch (_e) {}
      });

      lbClose.addEventListener('click', closeLightbox);
      lightbox.addEventListener('click', e => { if (e.target === lightbox) closeLightbox(); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLightbox(); });
      lbCopy.addEventListener('click', () => {
        if (activeLightboxItem) copyText(`Tolong lihat ${activeLightboxItem.path}`, lbCopy, 'Salin untuk agy');
      });
      lbDel.addEventListener('click', () => {
        if (activeLightboxItem) deleteOne(activeLightboxItem.name);
      });

      renderSummary(initialSummary);
    })();
  </script>
</body>
</html>
