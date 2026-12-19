<?php if (!defined('JOGLO_AUTH_OK')) { header('Location: /remote', true, 302); exit; } ?>
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#F5F5F7">
  <title>Rumah Joglo - Smart Home</title>
  <link rel="icon" href="data:,">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/style.css?v=25">
  <link rel="stylesheet" href="/chatbot.css?v=13">
</head>
<body>

<!-- Subtle Architectural Joglo Silhouette (Single Quiet Identity Mark) -->
<div class="bg-joglo-mark" aria-hidden="true">
  <svg viewBox="0 0 320 140" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M160 12 L208 54 L302 96 H18 L112 54 Z"/>
    <path d="M112 54 H208 M64 96 V132 M118 96 V132 M202 96 V132 M256 96 V132 M44 132 H276"/>
  </svg>
</div>

<!-- Welcome Popup: Clean Minimalist + Rigged Pop-Out Guide -->
<div class="welcome-overlay" id="welcomeOverlay" role="dialog" aria-modal="true" aria-labelledby="welcomeTitle">
  <div class="welcome-card">
    <button type="button" class="welcome-close-btn" id="btnWelcomeClose" aria-label="Tutup sambutan">&times;</button>

    <div class="welcome-character-popout" id="welcomeCharWrap">
      <button type="button" class="mascot-btn" id="btnWelcomeMascot" aria-label="Sapa Kirana Dewi">
        <span class="mascot-rig mascot-rig-lg" id="welcomeRig">
          <img class="mascot-arm" src="/guide-arm.png" width="213" height="348" alt="" aria-hidden="true">
          <img class="mascot-body" src="/guide-body.png" width="213" height="348" fetchpriority="high" alt="Kirana Dewi, pemandu Rumah Joglo">
          <svg class="mascot-face-svg" viewBox="0 0 213 348" aria-hidden="true">
            <g class="rig-mouth-group" transform="translate(117.5 76.5) rotate(-11)">
              <ellipse class="rig-mouth-patch" cx="0" cy="0" rx="8.4" ry="3.8" fill="#F2CEB4"/>
              <ellipse class="rig-mouth-cavity" cx="0" cy="0.2" rx="5.8" ry="3.6" fill="#7D3030"/>
              <path class="rig-mouth-teeth" d="M-4.8 -0.4 Q0 -1.0 4.8 -0.4 L4.2 0.7 Q0 0.3 -4.2 0.7 Z" fill="#FFFDF9"/>
              <path class="rig-mouth-lip" d="M-6.0 0.1 Q0 3.0 6.0 0.1" fill="none" stroke="#9B5847" stroke-width="1.1" stroke-linecap="round"/>
            </g>
            <g class="rig-eyes-group">
              <g transform="translate(103.5 56.5) rotate(-7)">
                <ellipse class="rig-eyelid" cx="0" cy="0" rx="6.2" ry="3.4" fill="#E8B797"/>
                <path class="rig-lash" d="M-6 0.2 Q0 2.4 6 0" fill="none" stroke="#452F26" stroke-width="1.4" stroke-linecap="round"/>
              </g>
              <g transform="translate(126.5 52.5) rotate(-10)">
                <ellipse class="rig-eyelid" cx="0" cy="0" rx="6.8" ry="3.4" fill="#DFB092"/>
                <path class="rig-lash" d="M-6.5 0.2 Q0 2.4 6.5 0" fill="none" stroke="#452F26" stroke-width="1.4" stroke-linecap="round"/>
              </g>
            </g>
          </svg>
        </span>
      </button>
    </div>

    <div class="welcome-copy">
      <p class="welcome-eyebrow">Pemandu Rumah Joglo</p>
      <h2 class="welcome-title" id="welcomeTitle">Sugeng Rawuh</h2>
      <p class="welcome-subtitle">Kenali kontrol pintu, sensor api, jarak ultrasonik, dan suhu ruangan secara langsung.</p>
    </div>

    <button type="button" class="btn-voice-pill" id="btnWelcomeVoice" aria-label="Putar atau hentikan suara sambutan">
      <svg class="voice-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
      </svg>
      <span id="welcomeVoiceLabel">Putar Suara Sambutan</span>
      <span class="voice-bars" aria-hidden="true">
        <span></span><span></span><span></span>
      </span>
    </button>

    <div class="welcome-actions">
      <button type="button" class="btn-primary welcome-enter" id="btnStartTour">
        Mulai Tur Pemandu
      </button>
      <button type="button" class="btn-secondary welcome-skip" id="btnWelcomeEnter">
        Langsung Masuk
      </button>
    </div>
  </div>
</div>

<div class="app-shell">
  <header class="app-header">
    <div class="brand">
      <div class="brand-squircle">
        <img class="brand-logo" src="/joglo.png" width="44" height="25" alt="" fetchpriority="high">
      </div>
      <div class="brand-copy">
        <div class="brand-title-row">
          <h1 class="brand-title">Rumah Joglo</h1>
          <span class="sim-badge" id="simBadge" hidden>Simulasi</span>
        </div>
        <div class="conn-row">
          <span class="conn-pill is-checking" id="connPill" role="status" aria-live="polite" title="Status koneksi ESP32">
            <svg class="conn-signal-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <line x1="2" y1="13" x2="2" y2="11"/>
              <line x1="6" y1="13" x2="6" y2="8.5"/>
              <line x1="10" y1="13" x2="10" y2="5.5"/>
              <line x1="14" y1="13" x2="14" y2="2.5"/>
            </svg>
            <span id="connPillText">Memeriksa</span>
          </span>
          <span class="conn-divider" id="connDivider" hidden aria-hidden="true"></span>
          <span class="host-chip" id="connHostChip" hidden></span>
        </div>
      </div>
    </div>
    <div class="header-actions">
      <button type="button" class="btn-header-lock" id="btnAdminLock" title="Kunci dashboard admin" aria-label="Kunci dashboard admin">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="11" width="16" height="10" rx="2.5"/>
          <path d="M8 11V7a4 4 0 0 1 8 0v4"/>
        </svg>
        <span>Kunci</span>
      </button>
      <button type="button" class="btn-welcome-replay" id="btnReplayWelcome" title="Buka Pemandu Tur Rumah Joglo" aria-label="Buka Pemandu Tur Rumah Joglo">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9"/>
          <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>
        </svg>
        <span>Pemandu</span>
      </button>
    </div>
  </header>

  <div class="conn-banner" id="connBanner" role="status" aria-live="polite" hidden>
    <div class="conn-banner-main">
      <div class="conn-banner-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="2" y1="2" x2="22" y2="22"/>
          <path d="M8.5 16.5a5 5 0 0 1 7 0"/>
          <path d="M2 8.82a15 15 0 0 1 4.17-2.65"/>
          <path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/>
          <path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"/>
          <path d="M5 13a10 10 0 0 1 5.24-2.76"/>
          <circle cx="12" cy="20" r="1" fill="currentColor"/>
        </svg>
      </div>
      <div class="conn-banner-copy">
        <p class="conn-banner-title" id="connMessage">Menghubungkan ke ESP32...</p>
        <p class="conn-banner-sub" id="connSubMessage" hidden></p>
      </div>
    </div>
    <button type="button" class="btn-retry" id="btnRetryConn" hidden>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
        <polyline points="21 3 21 9 15 9"/>
      </svg>
      <span>Coba lagi</span>
    </button>
  </div>

  <main class="app-main" id="mainContent">
    <!-- Tab 1: Perangkat -->
    <section class="view-panel" id="view-perangkat" role="tabpanel" aria-labelledby="tab-perangkat">
      <div class="dashboard-grid">

        <!-- Left Actuator Column: Pintu + Lampu -->
        <div class="primary-stack">
          <!-- Hero Focal Point: Kontrol Pintu -->
          <article class="card card-door" id="cardDoor" aria-labelledby="doorLabel">
            <div class="card-top">
              <h2 class="card-title" id="doorLabel">Pintu</h2>
              <span class="state-tag" id="doorHint" hidden></span>
            </div>

            <div class="door-status">
              <div class="icon-box icon-terracotta" id="doorIconBadge" aria-hidden="true">
                <svg id="doorIconSvg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M18 20V6a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v14"/>
                  <path d="M2 20h20"/>
                  <circle cx="14" cy="12" r="1" fill="currentColor"/>
                </svg>
              </div>
              <p class="door-state" id="doorStatusText">Memuat...</p>
            </div>

            <div class="door-actions">
              <button type="button" class="btn-primary" id="btnDoorAuto">
                <span id="btnDoorAutoLabel">Buka 2 detik</span>
              </button>
              <div class="btn-row">
                <button type="button" class="btn-secondary" id="btnDoorOpen">Buka terus</button>
                <button type="button" class="btn-secondary" id="btnDoorClose">Tutup</button>
              </div>
            </div>
          </article>

          <!-- Kontrol 2 Lampu LED Sayap Kanan (D18, D19) -->
          <article class="card card-lamp" id="cardLamp" aria-labelledby="lampLabel">
            <div class="lamp-header">
              <div class="lamp-header-copy">
                <h2 class="card-title" id="lampLabel">Lampu</h2>
                <span class="lamp-count-badge" id="lampCountText">0/2 menyala</span>
              </div>
              <button type="button" class="btn-lamp-all" id="btnLampAll" aria-pressed="false">Nyalakan semua</button>
            </div>
            <div class="lamp-grid" role="group" aria-label="Kontrol 2 Lampu LED">
              <button type="button" class="lamp-tile" data-lamp-id="1" aria-pressed="false">
                <span class="lamp-tile-icon-wrap" aria-hidden="true">
                  <svg class="lamp-tile-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>
                  </svg>
                </span>
                <span class="lamp-tile-meta">
                  <span class="lamp-tile-name">Lampu 1</span>
                  <span class="lamp-tile-pin">D18 &middot; <span class="lamp-tile-state">Mati</span></span>
                </span>
              </button>
              <button type="button" class="lamp-tile" data-lamp-id="2" aria-pressed="false">
                <span class="lamp-tile-icon-wrap" aria-hidden="true">
                  <svg class="lamp-tile-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>
                  </svg>
                </span>
                <span class="lamp-tile-meta">
                  <span class="lamp-tile-name">Lampu 2</span>
                  <span class="lamp-tile-pin">D19 &middot; <span class="lamp-tile-state">Mati</span></span>
                </span>
              </button>
            </div>
          </article>
        </div>

        <!-- Sensor Column -->
        <div class="sensor-stack">
          <!-- Sensor Api -->
          <article class="card card-flame" id="cardFlame" aria-labelledby="flameLabel">
            <div class="flame-row">
              <div class="flame-info">
                <div class="icon-box icon-safe" id="flameBadge" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>
                  </svg>
                </div>
                <div class="flame-copy">
                  <h2 class="card-title" id="flameLabel">Sensor api</h2>
                  <p class="flame-state state-safe" id="flameStatusText">Aman</p>
                </div>
              </div>
              <button type="button" class="btn-logic" id="btnFlameToggleLogic" aria-label="Logika sensor api: Active-HIGH. Tekan untuk mengganti">
                Active-HIGH
              </button>
            </div>
          </article>

          <!-- Jarak & Suhu (2-Column Metric Pair) -->
          <div class="metric-pair">
            <article class="card card-metric" id="cardDist" aria-labelledby="distLabel">
              <h2 class="card-title" id="distLabel">Jarak</h2>
              <div class="metric-value">
                <span class="metric-num" id="distMetricNum">--</span>
                <span class="metric-unit">cm</span>
              </div>
              <div class="gauge-segments" aria-hidden="true">
                <span class="segment" id="seg1"></span>
                <span class="segment" id="seg2"></span>
                <span class="segment" id="seg3"></span>
                <span class="segment" id="seg4"></span>
              </div>
              <p class="metric-caption" id="distSubLabel">Auto &le; 10 cm</p>
            </article>

            <article class="card card-metric" id="cardTemp" aria-labelledby="tempLabel">
              <h2 class="card-title" id="tempLabel">Suhu</h2>
              <div class="metric-value">
                <span class="metric-num" id="tempMetricNum">--.-</span>
                <span class="metric-unit">&deg;C</span>
              </div>
              <div class="progress-track" aria-hidden="true">
                <span class="progress-fill" id="tempProgressFill"></span>
              </div>
              <p class="metric-caption" id="humText">Lembab --%</p>
            </article>
          </div>
        </div>

      </div>

      <!-- Bottom 2-Column Interactive Grid: Voice Command + QR Remote Access -->
      <div class="interactive-grid">
        <article class="card card-voice" id="cardVoice" aria-labelledby="voiceLabel">
          <div class="card-top">
            <h2 class="card-title voice-card-heading" id="voiceLabel">Kontrol Suara</h2>
            <span class="voice-header-eq" id="voiceHeaderEq" aria-hidden="true">
              <span></span><span></span><span></span>
            </span>
          </div>

          <div class="voice-center">
            <button type="button" class="voice-mic-btn" id="btnVoiceMic" aria-label="Ketuk untuk memberi perintah suara pintu" aria-pressed="false">
              <svg class="voice-mic-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="9" y="2" width="6" height="12" rx="3"/>
                <path d="M5 10a7 7 0 0 0 14 0"/>
                <line x1="12" y1="17" x2="12" y2="22"/>
                <line x1="8" y1="22" x2="16" y2="22"/>
              </svg>
              <svg class="voice-check-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="20 6 9 17 4 12"/>
              </svg>
            </button>

            <div class="voice-status-copy">
              <div class="voice-status-row">
                <p class="voice-status-text" id="voiceStatusText">Ketuk &amp; ucapkan perintah</p>
                <span class="voice-inline-wave" aria-hidden="true">
                  <span></span><span></span><span></span><span></span>
                </span>
              </div>
              <p class="voice-transcript" id="voiceTranscript" aria-live="polite"></p>
            </div>
          </div>

          <div class="voice-suggestions">
            <p class="voice-suggestions-label">Coba ucapkan:</p>
            <div class="voice-chips" role="group" aria-label="Contoh perintah suara pintu">
              <button type="button" class="voice-chip" data-voice-phrase="Buka pintu">&ldquo;Buka pintu&rdquo;</button>
              <button type="button" class="voice-chip" data-voice-phrase="Tutup pintu">&ldquo;Tutup pintu&rdquo;</button>
              <button type="button" class="voice-chip" data-voice-phrase="Buka sebentar">&ldquo;Buka sebentar&rdquo;</button>
            </div>
          </div>
        </article>

        <article class="card card-remote" id="cardRemoteQr" aria-labelledby="remoteCardLabel">
          <div class="card-top">
            <h2 class="card-title" id="remoteCardLabel">Kendalikan dari HP</h2>
            <span class="remote-duration-tag">5 menit</span>
          </div>

          <div class="remote-qr-row">
            <div class="qr-frame" id="remoteQrBox" aria-label="QR Code menuju halaman kendali HP"></div>
            <div class="remote-qr-copy">
              <p class="remote-subtitle">Scan QR, masukkan nama, dan coba langsung selama 5 menit.</p>
              <a class="remote-url-link" id="remoteQrUrl" href="/remote" target="_blank" rel="noopener"></a>
            </div>
          </div>

          <div class="guest-status-box" id="guestStatusBox">
            <p class="guest-empty-text" id="guestEmptyText">Belum ada tamu terhubung</p>
            <div class="guest-active-bar" id="guestActiveBar" hidden>
              <div class="guest-active-meta">
                <span class="guest-avatar" id="guestInitialsAvatar" aria-hidden="true">?</span>
                <span class="guest-active-name" id="guestActiveName"></span>
                <span class="guest-countdown" id="guestCountdown">05:00</span>
              </div>
              <button type="button" class="btn-guest-disconnect" id="btnGuestDisconnect">Putuskan</button>
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- Tab 2: Pinout -->
    <section class="view-panel" id="view-info" role="tabpanel" aria-labelledby="tab-info" hidden>
      <div class="info-grid">

        <article class="card info-card">
          <h2 class="section-heading">Otomasi</h2>
          <dl class="info-list">
            <div class="info-row">
              <dt>Pintu otomatis</dt>
              <dd id="infoRuleDoor">Jarak &le; 10 cm buka halus 7 dtk, tahan 2 dtk</dd>
            </div>
            <div class="info-row">
              <dt>Evakuasi api</dt>
              <dd>Deteksi 15 ms langsung buka pintu dan bunyikan alarm</dd>
            </div>
            <div class="info-row">
              <dt>Suhu ruang</dt>
              <dd>DHT11 diperbarui tiap 3 dtk</dd>
            </div>
          </dl>
        </article>

        <article class="card info-card">
          <h2 class="section-heading">Pinout ESP32</h2>
          <dl class="pinout-list">
            <div class="pinout-row">
              <dt>Servo pintu</dt>
              <dd class="pin-val">D13 (cadangan D12)</dd>
            </div>
            <div class="pinout-row">
              <dt>Lampu LED (1-2)</dt>
              <dd class="pin-val" id="infoLampPin">D18, D19</dd>
            </div>
            <div class="pinout-row">
              <dt>Sensor api</dt>
              <dd class="pin-val">D34</dd>
            </div>
            <div class="pinout-row">
              <dt>Ultrasonik</dt>
              <dd class="pin-val" id="infoUltrasonicPins">D25 Trig, D26 Echo</dd>
            </div>
            <div class="pinout-row">
              <dt>Sensor DHT11</dt>
              <dd class="pin-val">D27</dd>
            </div>
            <div class="pinout-row">
              <dt>Layar OLED I2C</dt>
              <dd class="pin-val">D21 SDA, D22 SCL</dd>
            </div>
            <div class="pinout-row">
              <dt>Wi-Fi AP</dt>
              <dd class="pin-val">RumahJoglo-SmartHome</dd>
            </div>
          </dl>
        </article>

      </div>
    </section>

    <!-- Tab 3: AI Chatbot (Puter.js v2) -->
    <section class="view-panel" id="view-chat" role="tabpanel" aria-labelledby="tab-chat" hidden>
      <div class="chat-card" aria-label="AI Chatbot Rumah Joglo">
        <div class="chat-header">
          <div class="chat-header-left">
            <div class="chat-avatar-badge" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                <circle cx="9" cy="10" r="1" fill="currentColor" stroke="none"/>
                <circle cx="12" cy="10" r="1" fill="currentColor" stroke="none"/>
                <circle cx="15" cy="10" r="1" fill="currentColor" stroke="none"/>
              </svg>
            </div>
            <div class="chat-title-wrap">
              <h2 class="chat-title">Kirana AI Chatbot</h2>
              <p class="chat-subtitle">Gratis &amp; multi-model via Puter.js</p>
            </div>
          </div>
          <div class="chat-header-controls">
            <div class="model-picker" id="chatModelPicker">
              <button type="button" class="model-picker-btn" id="chatModelPickerBtn" aria-haspopup="listbox" aria-expanded="false" aria-label="Pilih model AI">
                <span class="provider-logo provider-openai" id="chatModelPickerIcon" aria-hidden="true"></span>
                <span class="model-picker-label" id="chatModelPickerLabel">GPT-4o Mini</span>
                <svg class="model-picker-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="6 9 12 15 18 9"/>
                </svg>
              </button>
              <div class="model-picker-menu" id="chatModelPickerMenu" role="listbox" aria-label="Daftar model AI"></div>
            </div>
            <button type="button" id="chatClearBtn" class="chat-clear-btn" title="Bersihkan percakapan">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                <path d="M10 11v6"/>
                <path d="M14 11v6"/>
              </svg>
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div class="chat-messages-wrap">
          <div class="chat-messages" id="chatMessages" role="log" aria-live="polite">
            <div class="chat-empty-state" id="chatEmptyState">
              <div class="chat-empty-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8L12 3z"/>
                  <path d="M19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14z"/>
                </svg>
              </div>
              <h3 class="chat-empty-title">Tanya apa saja ke Kirana AI</h3>
              <p class="chat-empty-desc">Pilih model AI di kanan atas lalu kirim pertanyaan seputar Rumah Joglo Smart Home atau topik umum lainnya.</p>
              <div class="chat-suggestions">
                <button type="button" class="chat-chip" data-chat-prompt="Jelaskan cara kerja sistem Smart Home Rumah Joglo ini">Cara kerja Smart Home</button>
                <button type="button" class="chat-chip" data-chat-prompt="Apa keunikan arsitektur Rumah Joglo Jawa?">Arsitektur Rumah Joglo</button>
                <button type="button" class="chat-chip" data-chat-prompt="Berikan tips keamanan sensor api di rumah pintar">Tips keamanan api</button>
              </div>
            </div>
          </div>
          <button type="button" id="chatScrollBtn" class="chat-scroll-btn" aria-label="Gulir ke pesan terbaru">&#8595;</button>
        </div>

        <div class="chat-voice-status" id="chatVoiceStatus" role="status" aria-live="polite" hidden>
          <span class="chat-voice-dot" aria-hidden="true"></span>
          <span id="chatVoiceStatusText">Mendengarkan...</span>
        </div>

        <div class="chat-composer">
          <div class="chat-composer-box">
            <textarea id="chatInput" class="chat-input" rows="1" placeholder="Tulis pesan..."></textarea>
            <div class="chat-composer-actions">
              <button type="button" id="chatMicBtn" class="chat-mic-btn" aria-label="Ketuk untuk bicara dengan mikrofon" aria-pressed="false" title="Bicara (Mikrofon)">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect x="9" y="2" width="6" height="12" rx="3"/>
                  <path d="M5 10a7 7 0 0 0 14 0"/>
                  <line x1="12" y1="17" x2="12" y2="22"/>
                  <line x1="8" y1="22" x2="16" y2="22"/>
                </svg>
              </button>
              <button type="button" id="chatSendBtn" class="chat-send-btn" aria-label="Kirim pesan" title="Kirim pesan">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <line x1="22" y1="2" x2="11" y2="13"/>
                  <polygon points="22 2 15 22 11 13 2 9 22 2"/>
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>
</div>

<!-- Floating Interactive Pop-Out Tour Companion (Glides to Active Target Card) -->
<aside class="tour-dock" id="tourDock" data-pose="welcome" role="dialog" aria-live="polite" aria-labelledby="tourTitle" hidden>
  <div class="tour-card">
    <div class="tour-avatar-popout" id="tourAvatarWrap">
      <button type="button" class="mascot-btn" id="btnTourMascot" title="Ketuk untuk cek status sensor langsung" aria-label="Tanya status langsung ke pemandu">
        <span class="mascot-rig mascot-rig-sm" id="tourRig">
          <img class="mascot-arm" src="/guide-arm.png" width="213" height="348" alt="" aria-hidden="true">
          <img class="mascot-body" src="/guide-body.png" width="213" height="348" alt="Kirana Dewi, pemandu Rumah Joglo">
          <svg class="mascot-face-svg" viewBox="0 0 213 348" aria-hidden="true">
            <g class="rig-mouth-group" transform="translate(117.5 76.5) rotate(-11)">
              <ellipse class="rig-mouth-patch" cx="0" cy="0" rx="8.4" ry="3.8" fill="#F2CEB4"/>
              <ellipse class="rig-mouth-cavity" cx="0" cy="0.2" rx="5.8" ry="3.6" fill="#7D3030"/>
              <path class="rig-mouth-teeth" d="M-4.8 -0.4 Q0 -1.0 4.8 -0.4 L4.2 0.7 Q0 0.3 -4.2 0.7 Z" fill="#FFFDF9"/>
              <path class="rig-mouth-lip" d="M-6.0 0.1 Q0 3.0 6.0 0.1" fill="none" stroke="#9B5847" stroke-width="1.1" stroke-linecap="round"/>
            </g>
            <g class="rig-eyes-group">
              <g transform="translate(103.5 56.5) rotate(-7)">
                <ellipse class="rig-eyelid" cx="0" cy="0" rx="6.2" ry="3.4" fill="#E8B797"/>
                <path class="rig-lash" d="M-6 0.2 Q0 2.4 6 0" fill="none" stroke="#452F26" stroke-width="1.4" stroke-linecap="round"/>
              </g>
              <g transform="translate(126.5 52.5) rotate(-10)">
                <ellipse class="rig-eyelid" cx="0" cy="0" rx="6.8" ry="3.4" fill="#DFB092"/>
                <path class="rig-lash" d="M-6.5 0.2 Q0 2.4 6.5 0" fill="none" stroke="#452F26" stroke-width="1.4" stroke-linecap="round"/>
              </g>
            </g>
          </svg>
        </span>
      </button>
    </div>
    <div class="tour-body">
      <div class="tour-meta">
        <span class="tour-speaker" id="tourSpeaker">Kirana Dewi</span>
        <div class="tour-meta-actions">
          <button type="button" class="tour-speak-btn" id="btnTourSpeak" aria-label="Putar atau hentikan suara panduan">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
            </svg>
            <span id="tourSpeakLabel">Bicara</span>
            <span class="voice-bars" aria-hidden="true">
              <span></span><span></span><span></span>
            </span>
          </button>
          <span class="tour-step-badge" id="tourStepBadge">1 / 6</span>
          <button type="button" class="tour-close-btn" id="btnTourClose" aria-label="Tutup pemandu">&times;</button>
        </div>
      </div>
      <h3 class="tour-title" id="tourTitle">Sugeng Rawuh!</h3>
      <p class="tour-text" id="tourText">Mari saya tunjukkan fitur-fitur pintar di Rumah Joglo ini.</p>
      <div class="tour-nav">
        <button type="button" class="btn-secondary tour-btn" id="btnTourPrev">Kembali</button>
        <button type="button" class="btn-primary tour-btn" id="btnTourNext">Lanjut</button>
      </div>
    </div>
  </div>
</aside>

<!-- Live Control Micro-Reaction Pop-Out (when tour is closed) -->
<aside class="guide-reaction" id="guideReaction" role="status" aria-live="polite" hidden>
  <div class="reaction-card">
    <div class="reaction-avatar-popout">
      <div class="mascot-rig mascot-rig-xs" id="reactionRig">
        <img class="mascot-arm" src="/guide-arm.png" width="213" height="348" alt="" aria-hidden="true">
        <img class="mascot-body" src="/guide-body.png" width="213" height="348" alt="">
      </div>
    </div>
    <div class="reaction-copy">
      <span class="reaction-name">Kirana Dewi</span>
      <p class="reaction-text" id="reactionText"></p>
    </div>
    <button type="button" class="reaction-close-btn" id="btnReactionClose" aria-label="Tutup reaksi pemandu">&times;</button>
  </div>
</aside>

<nav class="bottom-nav" aria-label="Navigasi utama">
  <div class="nav-inner" role="tablist">
    <button type="button" class="nav-tab active" id="tab-perangkat" role="tab" aria-selected="true" aria-controls="view-perangkat" data-target="view-perangkat">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="7" height="7" rx="1.5"/>
        <rect x="14" y="3" width="7" height="7" rx="1.5"/>
        <rect x="3" y="14" width="7" height="7" rx="1.5"/>
        <rect x="14" y="14" width="7" height="7" rx="1.5"/>
      </svg>
      <span>Perangkat</span>
    </button>

    <button type="button" class="nav-tab" id="tab-chat" role="tab" aria-selected="false" aria-controls="view-chat" data-target="view-chat">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
      </svg>
      <span>AI Chat</span>
    </button>

    <button type="button" class="nav-tab" id="tab-info" role="tab" aria-selected="false" aria-controls="view-info" data-target="view-info">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="4" y="4" width="16" height="16" rx="2"/>
        <rect x="9" y="9" width="6" height="6"/>
        <line x1="9" y1="1" x2="9" y2="4"/>
        <line x1="15" y1="1" x2="15" y2="4"/>
        <line x1="9" y1="20" x2="9" y2="23"/>
        <line x1="15" y1="20" x2="15" y2="23"/>
        <line x1="20" y1="9" x2="23" y2="9"/>
        <line x1="20" y1="14" x2="23" y2="14"/>
        <line x1="1" y1="9" x2="4" y2="9"/>
        <line x1="1" y1="14" x2="4" y2="14"/>
      </svg>
      <span>Pinout</span>
    </button>
  </div>
</nav>

<div class="voice-toast" id="voiceToast" role="status" aria-live="polite" hidden></div>

<audio id="audioWelcome" src="/welcome.mp3?v=6" preload="auto"></audio>
<audio id="audioTour" preload="auto"></audio>
<audio id="audioAlarm" src="/alarm.mp3" preload="auto" loop></audio>
<script src="/qr.js?v=23" defer></script>
<script src="/voice.js?v=23" defer></script>
<script src="/app.js?v=23" defer></script>
<script src="https://js.puter.com/v2/" defer></script>
<script src="/chatbot.js?v=13" defer></script>
</body>
</html>
