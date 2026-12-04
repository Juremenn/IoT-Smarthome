/**
 * Rumah Joglo - Smart Home Controller
 * Warm Stone Minimalist + Smooth 60 FPS Rigged Pop-Out Guide (Kirana Dewi)
 */

(() => {
  'use strict';

  const CONFIG = {
    ESP32_BASE_URL: window.location.origin || 'http://127.0.0.1:8080',
    POLL_INTERVAL_MS: 400,
    ULTRASONIC_TRIGGER_CM: 10
  };

  let lastData = null;
  let pollTimer = null;
  let pollController = null;
  let isPollingStatus = false;
  let consecutivePollErrors = 0;
  let stateVersion = 0;
  let doorHoldUntil = 0;
  let expectedDoorMode = null;
  let lampHoldUntil = 0;
  let expectedLampMask = null;
  let currentLamps = [false, false];
  const LAMP_LABELS = ['D18', 'D19'];
  let isAudioUnlocked = false;
  let prevFlameState = false;

  const $ = id => document.getElementById(id);

  function hapticTap(ms = 12) {
    if (navigator && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(ms);
      } catch (_e) {}
    }
  }

  const SVG_DOOR_CLOSED = `
    <path d="M18 20V6a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v14"/>
    <path d="M2 20h20"/>
    <circle cx="14" cy="12" r="1" fill="currentColor"/>
  `;

  const SVG_DOOR_OPEN = `
    <path d="M14 4h4a2 2 0 0 1 2 2v14"/>
    <path d="M2 20h20"/>
    <path d="M6 20V6a2 2 0 0 1 2-2l6-2v18"/>
    <circle cx="10" cy="12" r="1" fill="currentColor"/>
  `;

  async function fetchJson(path, externalController, fetchOpts, timeoutMs = 3000) {
    const controller = externalController || new AbortController();
    let didTimeout = false;
    const timeout = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, timeoutMs);
    const opts = Object.assign({
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal,
    }, fetchOpts || {});
    try {
      const res = await fetch(`${CONFIG.ESP32_BASE_URL}${path}`, opts);
      let data = null;
      try {
        data = await res.json();
      } catch (_parseErr) {
        data = null;
      }
      if (!res.ok) {
        if (res.status === 403 && data && data.error === 'forbidden') {
          window.location.replace('/stand-login');
        }
        const err = new Error((data && data.message) || `HTTP ${res.status}`);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    } catch (err) {
      if (didTimeout && err && typeof err === 'object') {
        err.isTimeout = true;
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  function updateConnectionPill(state, text, titleText, rawIp) {
    const pill = $('connPill');
    const label = $('connPillText');
    const hostChip = $('connHostChip');
    const divider = $('connDivider');
    const simBadge = $('simBadge');

    if (pill && label) {
      pill.classList.remove('is-checking', 'is-connected', 'is-disconnected');
      pill.classList.add(state);
      label.textContent = text;
      if (titleText) pill.title = titleText;
    }

    const raw = typeof rawIp === 'string' ? rawIp.trim() : '';
    const isSim = /\(sim\)/i.test(raw);
    const cleanHost = raw.replace(/\s*\(sim\)\s*/gi, '').trim();

    if (simBadge) {
      simBadge.hidden = !isSim;
    }
    if (divider) {
      divider.hidden = !cleanHost;
    }
    if (hostChip) {
      if (cleanHost) {
        hostChip.textContent = cleanHost;
        hostChip.hidden = false;
      } else {
        hostChip.hidden = true;
      }
    }
  }

  function formatLastSeen(sec) {
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) {
      return 'Belum ada sinyal dari perangkat';
    }
    const s = Math.floor(sec);
    if (s < 60) return `Terakhir aktif ${s} detik lalu`;
    if (s < 3600) return `Terakhir aktif ${Math.floor(s / 60)} menit lalu`;
    if (s < 86400) {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      return m > 0 ? `Terakhir aktif ${h} jam ${m} menit lalu` : `Terakhir aktif ${h} jam lalu`;
    }
    return `Terakhir aktif ${Math.floor(s / 86400)} hari lalu`;
  }

  function showConnectionBanner(title, isError, subtitle) {
    const banner = $('connBanner');
    const msg = $('connMessage');
    const sub = $('connSubMessage');
    const retryBtn = $('btnRetryConn');
    if (!banner || !msg) return;

    banner.hidden = false;
    banner.classList.toggle('is-error', Boolean(isError));
    msg.textContent = title;
    if (sub) {
      if (subtitle) {
        sub.textContent = subtitle;
        sub.hidden = false;
      } else {
        sub.hidden = true;
      }
    }
    if (retryBtn) retryBtn.hidden = !isError;
  }

  function hideConnectionBanner() {
    const banner = $('connBanner');
    if (banner) banner.hidden = true;
  }

  function schedulePoll(delayMs = CONFIG.POLL_INTERVAL_MS) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(pollStatus, delayMs);
  }

  function computePollBackoffMs(errorCount) {
    const exp = Math.min(4, Math.max(1, errorCount));
    return Math.min(3000, Math.round(CONFIG.POLL_INTERVAL_MS * Math.pow(1.75, exp)));
  }

  function abortActivePoll() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (pollController) {
      pollController._cancelledByApp = true;
      pollController.abort();
      pollController = null;
    }
  }

  function applyConnectivityState(data) {
    const hasServerFlag = typeof data.espConnected === 'boolean';
    const connected = hasServerFlag ? data.espConnected : true;
    if (connected) {
      const ipInfo = data.ip ? `Terhubung (${data.ip})` : 'ESP32 Terhubung';
      updateConnectionPill('is-connected', 'Terhubung', ipInfo, data.ip);
      hideConnectionBanner();
    } else {
      const seen = formatLastSeen(data.lastSeenSec);
      updateConnectionPill('is-disconnected', 'Terputus', seen, data.ip);
      showConnectionBanner('ESP32 sedang offline', true, seen);
    }
    return connected;
  }

  async function pollStatus() {
    pollTimer = null;
    if (isPollingStatus) return;
    if (document.visibilityState === 'hidden') {
      schedulePoll(1600);
      return;
    }

    isPollingStatus = true;
    const myVersion = stateVersion;
    const ctrl = new AbortController();
    pollController = ctrl;
    let nextDelay = CONFIG.POLL_INTERVAL_MS;

    try {
      const data = await fetchJson('/api/status', ctrl, null, 3000);
      consecutivePollErrors = 0;
      if (myVersion === stateVersion && data) {
        applyConnectivityState(data);
        if (typeof data.door === 'string') {
          renderDashboard(data);
        }
      }
    } catch (err) {
      if (ctrl._cancelledByApp || (err && err.name === 'AbortError' && !err.isTimeout)) {
        return;
      }
      consecutivePollErrors += 1;
      nextDelay = computePollBackoffMs(consecutivePollErrors);
      if (myVersion === stateVersion && consecutivePollErrors >= 2) {
        updateConnectionPill('is-disconnected', 'Terputus', 'Server tidak merespons');
        showConnectionBanner('Koneksi server terputus', true, 'Periksa jaringan Wi-Fi atau status server');
      }
    } finally {
      if (pollController === ctrl) pollController = null;
      isPollingStatus = false;
      if (!pollTimer && !ctrl._cancelledByApp) {
        schedulePoll(nextDelay);
      }
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !isPollingStatus) {
      schedulePoll(80);
    }
  });

  function applyDoorVisual(doorMode, isEvacuation) {
    const doorBadge = $('doorIconBadge');
    const doorSvg = $('doorIconSvg');
    const doorState = $('doorStatusText');
    const doorHint = $('doorHint');
    const btnAuto = $('btnDoorAuto');
    const btnOpen = $('btnDoorOpen');
    const btnClose = $('btnDoorClose');

    const isOpen = isEvacuation || doorMode !== 'TERTUTUP';
    doorSvg.innerHTML = isOpen ? SVG_DOOR_OPEN : SVG_DOOR_CLOSED;

    if (isEvacuation) {
      doorBadge.className = 'icon-box icon-danger';
      doorState.textContent = 'Evakuasi';
      doorHint.textContent = 'Darurat api';
      doorHint.className = 'state-tag is-danger';
      doorHint.hidden = false;
      btnAuto.disabled = true;
      btnOpen.disabled = true;
      btnClose.disabled = true;
      return;
    }

    btnAuto.disabled = false;
    btnOpen.disabled = false;
    btnClose.disabled = false;

    if (doorMode === 'AUTO_CYCLE') {
      doorBadge.className = 'icon-box icon-safe';
      doorState.textContent = 'Terbuka';
      doorHint.textContent = 'Otomatis';
      doorHint.className = 'state-tag';
      doorHint.hidden = false;
    } else if (isOpen) {
      doorBadge.className = 'icon-box icon-safe';
      doorState.textContent = 'Terbuka';
      doorHint.textContent = 'Manual';
      doorHint.className = 'state-tag';
      doorHint.hidden = false;
    } else {
      doorBadge.className = 'icon-box icon-terracotta';
      doorState.textContent = 'Tertutup';
      doorHint.hidden = true;
    }
  }

  function lampsToMask(arr) {
    let m = 0;
    for (let i = 0; i < 2; i += 1) {
      if (arr[i]) m |= (1 << i);
    }
    return m;
  }

  function applyLampsVisual(lampsArr) {
    const arr = Array.isArray(lampsArr) && lampsArr.length >= 2
      ? lampsArr.slice(0, 2).map(Boolean)
      : [false, false];
    currentLamps = arr;
    const onCount = arr.filter(Boolean).length;
    const anyOn = onCount > 0;

    const countEl = $('lampCountText');
    if (countEl) {
      countEl.textContent = `${onCount}/2 menyala`;
      countEl.classList.toggle('has-active', anyOn);
    }
    const allBtn = $('btnLampAll');
    if (allBtn) {
      allBtn.textContent = anyOn ? 'Matikan semua' : 'Nyalakan semua';
      allBtn.classList.toggle('is-on', anyOn);
      allBtn.setAttribute('aria-pressed', anyOn ? 'true' : 'false');
    }
    document.querySelectorAll('.lamp-tile[data-lamp-id]').forEach(tile => {
      const idx = Number(tile.getAttribute('data-lamp-id')) - 1;
      if (idx >= 0 && idx < 2) {
        const isOn = Boolean(arr[idx]);
        tile.classList.toggle('is-on', isOn);
        tile.setAttribute('aria-pressed', isOn ? 'true' : 'false');
        const stateEl = tile.querySelector('.lamp-tile-state');
        if (stateEl) stateEl.textContent = isOn ? 'Nyala' : 'Mati';
      }
    });
  }

  function renderDashboard(d) {
    lastData = d;
    const isEvacuation = Boolean(d.flame);

    const now = Date.now();
    if (isEvacuation || !expectedDoorMode || d.door === expectedDoorMode || now >= doorHoldUntil) {
      expectedDoorMode = null;
      doorHoldUntil = 0;
      applyDoorVisual(d.door, isEvacuation);
    }

    if (Array.isArray(d.lamps) && d.lamps.length >= 2) {
      const serverMask = lampsToMask(d.lamps);
      if (expectedLampMask === null || serverMask === expectedLampMask || now >= lampHoldUntil) {
        expectedLampMask = null;
        lampHoldUntil = 0;
        applyLampsVisual(d.lamps);
      }
    } else if (typeof d.lamp === 'boolean') {
      const fallbackArr = [d.lamp, d.lamp];
      const serverMask = lampsToMask(fallbackArr);
      if (expectedLampMask === null || serverMask === expectedLampMask || now >= lampHoldUntil) {
        expectedLampMask = null;
        lampHoldUntil = 0;
        applyLampsVisual(fallbackArr);
      }
    }
    const infoLampPin = $('infoLampPin');
    if (infoLampPin && Array.isArray(d.lampPins) && d.lampPins.length) {
      infoLampPin.textContent = d.lampPins.map(p => `D${p}`).join(', ');
    }

    const cardFlame = $('cardFlame');
    const flameBadge = $('flameBadge');
    const flameStatus = $('flameStatusText');
    const flameBtn = $('btnFlameToggleLogic');

    if (d.flame) {
      dismissWelcome(true);
      endTour(true);
      cardFlame.classList.add('is-danger');
      flameBadge.className = 'icon-box icon-danger';
      flameStatus.textContent = 'Bahaya api!';
      flameStatus.className = 'flame-state state-danger';
      playAlarmAudio(true);
      if (!prevFlameState) {
        triggerGuideReaction('Peringatan: api terdeteksi! Pintu evakuasi dibuka penuh.');
      }
    } else {
      cardFlame.classList.remove('is-danger');
      flameBadge.className = 'icon-box icon-safe';
      flameStatus.textContent = 'Aman';
      flameStatus.className = 'flame-state state-safe';
      playAlarmAudio(false);
    }
    prevFlameState = isEvacuation;

    const currentLogic = d.flameActiveHigh ? 'Active-HIGH' : 'Active-LOW';
    const nextLogic = d.flameActiveHigh ? 'Active-LOW' : 'Active-HIGH';
    flameBtn.textContent = currentLogic;
    flameBtn.setAttribute('aria-label', `Logika sensor api: ${currentLogic}. Tekan untuk ganti ke ${nextLogic}`);
    flameBtn.title = `Ganti ke ${nextLogic}`;

    const threshold = (typeof d.maxDistance === 'number' && d.maxDistance > 0)
      ? d.maxDistance
      : CONFIG.ULTRASONIC_TRIGGER_CM;
    const dist = d.distance;
    const distNum = $('distMetricNum');
    const distSub = $('distSubLabel');
    const segs = [$('seg1'), $('seg2'), $('seg3'), $('seg4')];

    distNum.textContent = dist > 0 ? dist : '--';
    segs.forEach(el => {
      if (el) el.className = 'segment';
    });

    const isTriggered = (d.doorTriggerMode === 3 && dist > 0 && dist <= threshold);
    distSub.classList.toggle('is-triggered', isTriggered);

    if (dist <= 0) {
      distSub.textContent = 'Di luar jangkauan';
    } else if (dist <= threshold) {
      segs[0].classList.add('active-1');
      distSub.textContent = isTriggered ? 'Pintu dipicu' : 'Sangat dekat';
    } else if (dist <= 35) {
      segs[0].classList.add('active-1');
      segs[1].classList.add('active-2');
      distSub.textContent = `Auto \u2264 ${threshold} cm`;
    } else if (dist <= 65) {
      segs[0].classList.add('active-1');
      segs[1].classList.add('active-2');
      segs[2].classList.add('active-3');
      distSub.textContent = `Auto \u2264 ${threshold} cm`;
    } else {
      segs[0].classList.add('active-1');
      segs[1].classList.add('active-2');
      segs[2].classList.add('active-3');
      segs[3].classList.add('active-4');
      distSub.textContent = `Auto \u2264 ${threshold} cm`;
    }

    const infoRuleDoor = $('infoRuleDoor');
    if (infoRuleDoor) {
      infoRuleDoor.textContent = `Jarak \u2264 ${threshold} cm buka halus 7 dtk, tahan 2 dtk`;
    }
    const infoUltrasonicPins = $('infoUltrasonicPins');
    if (infoUltrasonicPins && typeof d.trigPin === 'number' && typeof d.echoPin === 'number') {
      infoUltrasonicPins.textContent = `D${d.trigPin} Trig, D${d.echoPin} Echo`;
    }

    const tempNum = $('tempMetricNum');
    const tempFill = $('tempProgressFill');
    const humText = $('humText');

    if (d.tempValid && typeof d.temp === 'number') {
      tempNum.textContent = d.temp.toFixed(1);
      const percent = Math.min(100, Math.max(0, ((d.temp - 15) / 30) * 100));
      tempFill.style.width = `${percent}%`;
      humText.textContent = `Lembab ${d.humidity.toFixed(0)}%`;
    } else {
      tempNum.textContent = '--.-';
      tempFill.style.width = '0%';
      humText.textContent = d.dhtStatus || 'Menunggu sensor...';
    }

    if (typeof renderGuestStatus === 'function') {
      renderGuestStatus(d.guest);
    }
  }

  async function sendCommand(path, optimisticFn, errorMessage) {
    abortActivePoll();
    const myVersion = ++stateVersion;
    if (optimisticFn) optimisticFn();

    try {
      const d = await fetchJson(path);
      if (myVersion === stateVersion) {
        applyConnectivityState(d);
        if (typeof d.door === 'string') {
          renderDashboard(d);
        }
      }
    } catch (_err) {
      if (myVersion === stateVersion) {
        updateConnectionPill('is-disconnected', 'Terputus', 'Gagal mengirim perintah');
        showConnectionBanner(errorMessage, true);
      }
    } finally {
      if (myVersion === stateVersion) {
        schedulePoll(CONFIG.POLL_INTERVAL_MS);
      }
    }
  }

  const DOOR_ACTIONS = {
    auto: {
      mode: 'AUTO_CYCLE',
      reaction: 'Membuka pintu Joglo selama 2 detik, lalu menutup otomatis.',
      voiceReaction: 'Siap! Membuka pintu Joglo selama 2 detik.',
      errorMsg: 'Gagal membuka pintu otomatis. Periksa koneksi ESP32.',
    },
    open: {
      mode: 'TERBUKA',
      reaction: 'Pintu Joglo dibuka terus secara manual.',
      voiceReaction: 'Siap! Pintu Joglo dibuka terus.',
      errorMsg: 'Gagal membuka pintu. Periksa koneksi ESP32.',
    },
    close: {
      mode: 'TERTUTUP',
      reaction: 'Menutup pintu Joglo secara halus.',
      voiceReaction: 'Siap! Menutup pintu Joglo secara halus.',
      errorMsg: 'Gagal menutup pintu. Periksa koneksi ESP32.',
    },
  };

  function executeDoorAction(action, fromVoice) {
    const meta = DOOR_ACTIONS[action];
    if (!meta) return;
    if (lastData && lastData.flame) {
      if (fromVoice) {
        triggerGuideReaction('Bahaya api aktif! Pintu evakuasi tetap terbuka penuh.');
      }
      return;
    }
    hapticTap();
    expectedDoorMode = meta.mode;
    doorHoldUntil = Date.now() + 2000;
    triggerGuideReaction(fromVoice ? meta.voiceReaction : meta.reaction);
    const query = fromVoice ? `/api/door?action=${action}&voice=1` : `/api/door?action=${action}`;
    sendCommand(
      query,
      () => applyDoorVisual(meta.mode, false),
      meta.errorMsg
    );
  }

  $('btnDoorAuto').addEventListener('click', () => executeDoorAction('auto', false));
  $('btnDoorOpen').addEventListener('click', () => executeDoorAction('open', false));
  $('btnDoorClose').addEventListener('click', () => executeDoorAction('close', false));

  function executeLampAction(action, fromVoice, lampId) {
    const nextArr = currentLamps.slice();
    const id = Number(lampId);
    let url = '';
    let msg = '';

    if (id >= 1 && id <= 2) {
      const idx = id - 1;
      const nextOn = action === 'on' ? true : (action === 'off' ? false : !nextArr[idx]);
      nextArr[idx] = nextOn;
      const pinLabel = LAMP_LABELS[idx];
      url = `/api/lamp?id=${id}&action=${nextOn ? 'on' : 'off'}`;
      msg = nextOn
        ? `${fromVoice ? 'Siap! ' : ''}Lampu ${id} (${pinLabel}) dinyalakan.`
        : `${fromVoice ? 'Siap! ' : ''}Lampu ${id} (${pinLabel}) dimatikan.`;
    } else {
      const anyOn = nextArr.some(Boolean);
      const nextAll = action === 'on' ? true : (action === 'off' ? false : !anyOn);
      for (let i = 0; i < 2; i += 1) nextArr[i] = nextAll;
      url = `/api/lamp?action=${nextAll ? 'on' : 'off'}`;
      msg = nextAll
        ? `${fromVoice ? 'Siap! ' : ''}Semua lampu (1-2) dinyalakan.`
        : `${fromVoice ? 'Siap! ' : ''}Semua lampu (1-2) dimatikan.`;
    }

    hapticTap();
    expectedLampMask = lampsToMask(nextArr);
    lampHoldUntil = Date.now() + 2000;
    triggerGuideReaction(msg);
    sendCommand(
      url,
      () => applyLampsVisual(nextArr),
      'Gagal mengubah status lampu. Periksa koneksi ESP32.'
    );
  }

  const btnLampAll = $('btnLampAll');
  if (btnLampAll) {
    btnLampAll.addEventListener('click', () => executeLampAction('toggle', false, null));
  }

  document.querySelectorAll('.lamp-tile[data-lamp-id]').forEach(tile => {
    tile.addEventListener('click', () => {
      const id = Number(tile.getAttribute('data-lamp-id'));
      executeLampAction('toggle', false, id);
    });
  });

  $('btnFlameToggleLogic').addEventListener('click', () => {
    hapticTap();
    const btn = $('btnFlameToggleLogic');
    const nextHigh = btn.textContent.trim() !== 'Active-HIGH';
    const nextLabel = nextHigh ? 'Active-HIGH' : 'Active-LOW';
    triggerGuideReaction(`Logika sensor api diubah ke ${nextLabel}.`);
    sendCommand(
      '/api/flame?toggle_logic=1',
      () => {
        btn.textContent = nextLabel;
      },
      'Gagal mengubah logika sensor api.'
    );
  });

  const btnRetry = $('btnRetryConn');
  if (btnRetry) {
    btnRetry.addEventListener('click', () => {
      abortActivePoll();
      showConnectionBanner('Menghubungkan ulang...', false, 'Memeriksa respons ESP32');
      pollStatus();
    });
  }

  // Tab Navigation
  const tabs = Array.from(document.querySelectorAll('.nav-tab'));
  const panels = Array.from(document.querySelectorAll('.view-panel'));

  function activateTab(tab, moveFocus) {
    tabs.forEach(t => {
      const selected = t === tab;
      t.classList.toggle('active', selected);
      t.setAttribute('aria-selected', selected ? 'true' : 'false');
      t.tabIndex = selected ? 0 : -1;
    });
    panels.forEach(p => {
      p.hidden = p.id !== tab.getAttribute('data-target');
    });
    if (moveFocus) tab.focus();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  tabs.forEach((tab, index) => {
    tab.tabIndex = tab.classList.contains('active') ? 0 : -1;
    tab.addEventListener('click', () => activateTab(tab, false));
    tab.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextIndex = (index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        activateTab(tabs[nextIndex], true);
      }
    });
  });

  // Audio Alarm
  const audio = $('audioAlarm');

  function unlockAudio() {
    if (!isAudioUnlocked && audio) {
      audio.play().then(() => {
        audio.pause();
        audio.currentTime = 0;
        isAudioUnlocked = true;
      }).catch(() => {});
    }
  }

  window.addEventListener('click', unlockAudio, { once: true });
  window.addEventListener('touchstart', unlockAudio, { once: true });

  function playAlarmAudio(shouldPlay) {
    if (!audio) return;
    if (shouldPlay) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
      audio.currentTime = 0;
    }
  }

  // =========================================================================
  // 60 FPS 2D RIGGED GUIDE (Lip-Sync Mouth + Eyelid Blink + Arm Gesture + Glide)
  // =========================================================================

  const welcomeOverlay = $('welcomeOverlay');
  const welcomeRig = $('welcomeRig');
  const btnWelcomeMascot = $('btnWelcomeMascot');
  const btnWelcomeClose = $('btnWelcomeClose');
  const btnWelcomeVoice = $('btnWelcomeVoice');
  const welcomeVoiceLabel = $('welcomeVoiceLabel');
  const btnStartTour = $('btnStartTour');
  const btnWelcomeEnter = $('btnWelcomeEnter');
  const btnReplayWelcome = $('btnReplayWelcome');
  const audioWelcome = $('audioWelcome');
  const audioTour = $('audioTour');
  const audioKiranaChat = $('audioKiranaChat');

  const tourDock = $('tourDock');
  const tourCard = tourDock ? tourDock.querySelector('.tour-card') : null;
  const tourRig = $('tourRig');
  const btnTourMascot = $('btnTourMascot');
  const tourStepBadge = $('tourStepBadge');
  const tourTitle = $('tourTitle');
  const tourText = $('tourText');
  const btnTourSpeak = $('btnTourSpeak');
  const tourSpeakLabel = $('tourSpeakLabel');
  const btnTourPrev = $('btnTourPrev');
  const btnTourNext = $('btnTourNext');
  const btnTourClose = $('btnTourClose');

  const guideReaction = $('guideReaction');
  const reactionCard = guideReaction ? guideReaction.querySelector('.reaction-card') : null;
  const reactionRig = $('reactionRig');
  const reactionText = $('reactionText');
  const btnReactionClose = $('btnReactionClose');

  let welcomeHideTimer = null;
  let reactionTimer = null;
  let speechFallbackSafetyTimer = null;
  let isWelcomePlaying = false;
  let isTourAudioPlaying = false;
  let isChatAudioPlaying = false;
  let isBrowserSpeechPlaying = false;
  let isTourVoiceEnabled = true;
  let tourIndex = -1;
  let activeSpotlightEl = null;

  // Critically Damped Spring Physics (stiffness: 180, damping: 22, mass: 0.9)
  function createSpring(value) {
    return { x: value, v: 0, target: value };
  }

  function stepSpring(s, dt, stiffness = 180, damping = 22, mass = 0.9) {
    const stepMax = 0.016;
    let rem = dt;
    while (rem > 0.0001) {
      const h = Math.min(stepMax, rem);
      const force = -stiffness * (s.x - s.target) - damping * s.v;
      const accel = force / mass;
      s.v += accel * h;
      s.x += s.v * h;
      rem -= h;
    }
    return s.x;
  }

  // Web Audio Analyser state + GPU Spring Channels
  let audioCtx = null;
  const analyserMap = new WeakMap();
  let smoothedEnergy = 0;
  let prevEnergy = 0;

  const pxSpring = createSpring(0);
  const pySpring = createSpring(0);
  const armSpring = createSpring(2);
  const nodSpring = createSpring(0);
  const waveSpring = createSpring(0);
  const dockXSpring = createSpring(0);
  const dockYSpring = createSpring(0);
  let dockSpringInitialized = false;

  let nextBlinkAt = performance.now() + 2600;
  let blinkProgress = 0;
  let rigRafId = null;
  let lastRigTime = performance.now();

  const POSE_ARM_DEG = {
    welcome: 2,
    'point-door': -14,
    alert: -18,
    'point-sensor': 9,
    nod: 4
  };

  const TOUR_STEPS = [
    {
      tab: 'tab-perangkat',
      target: null,
      pose: 'welcome',
      audio: '/tour-1.mp3?v=6',
      title: 'Sugeng Rawuh di Rumah Joglo',
      text: 'Di halaman utama ini kamu bisa memantau sekaligus mengendalikan miniatur Rumah Joglo secara langsung.'
    },
    {
      tab: 'tab-perangkat',
      target: 'cardDoor',
      pose: 'point-door',
      audio: '/tour-2.mp3?v=6',
      title: 'Kontrol Pintu Servo Halus',
      text: 'Tekan "Buka 2 detik" untuk siklus otomatis, atau pilih "Buka terus" dan "Tutup" secara manual.'
    },
    {
      tab: 'tab-perangkat',
      target: 'cardFlame',
      pose: 'alert',
      audio: '/tour-3.mp3?v=6',
      title: 'Sensor Api & Evakuasi Darurat',
      text: 'Nyala api terdeteksi dalam 15 ms langsung membuka pintu penuh dan membunyikan alarm. Tombol kanan untuk ubah logika sensor.'
    },
    {
      tab: 'tab-perangkat',
      target: 'cardDist',
      pose: 'point-sensor',
      audio: '/tour-4.mp3?v=6',
      title: 'Sensor Jarak Ultrasonik',
      text: 'Dekatkan tangan 10 cm atau kurang di depan sensor, pintunya otomatis terbuka selama 2 detik.'
    },
    {
      tab: 'tab-perangkat',
      target: 'cardTemp',
      pose: 'point-sensor',
      audio: '/tour-5.mp3?v=6',
      title: 'Pemantauan Suhu & Kelembaban',
      text: 'Memantau suhu ruangan dan kelembapan udara langsung. Ketuk aku untuk mendengarkan angka terbarunya.'
    },
    {
      tab: 'tab-info',
      target: 'view-info',
      pose: 'nod',
      audio: '/tour-6.mp3?v=6',
      title: 'Otomasi & Pinout ESP32',
      text: 'Ringkasan aturan otomasi dan daftar pin mikrokontroler tersedia di tab Pinout ini. Selamat bereksperimen!'
    }
  ];

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function ensureAudioAnalyser(mediaEl) {
    if (!mediaEl) return null;
    if (analyserMap.has(mediaEl)) return analyserMap.get(mediaEl);
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      if (!audioCtx) audioCtx = new Ctx();
      const source = audioCtx.createMediaElementSource(mediaEl);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.55;
      source.connect(analyser);
      analyser.connect(audioCtx.destination);
      const entry = { analyser, bins: new Uint8Array(analyser.frequencyBinCount) };
      analyserMap.set(mediaEl, entry);
      return entry;
    } catch (_e) {
      return null;
    }
  }

  // Isolate human vocal frequency band (~300 Hz to 3.4 kHz)
  function readMediaEnergy(mediaEl) {
    if (!mediaEl || mediaEl.paused || mediaEl.ended) return 0;
    const entry = analyserMap.get(mediaEl);
    if (!entry || !audioCtx) return 0.42;
    entry.analyser.getByteFrequencyData(entry.bins);
    const binHz = audioCtx.sampleRate / entry.analyser.fftSize;
    const lo = Math.max(1, Math.floor(300 / binHz));
    const hi = Math.min(entry.bins.length - 1, Math.ceil(3400 / binHz));
    let sum = 0;
    let count = 0;
    for (let i = lo; i <= hi; i++) {
      sum += entry.bins[i];
      count++;
    }
    const norm = count > 0 ? sum / (count * 255) : 0;
    return Math.min(1, Math.max(0, (norm - 0.03) * 2.8));
  }

  // Pure GPU-composited transforms & opacity only (zero layout reflow or SVG path mutation)
  function applyRigPose(rigEl, bodyY, bodyTilt, armDeg, mouthOpen, blinkAmt) {
    if (!rigEl) return;
    rigEl.style.transform = `translate3d(${pxSpring.x.toFixed(2)}px, ${(bodyY + pySpring.x).toFixed(2)}px, 0) rotate(${bodyTilt.toFixed(2)}deg)`;

    const armEl = rigEl.querySelector('.mascot-arm');
    if (armEl) {
      armEl.style.transform = `rotate(${armDeg.toFixed(2)}deg)`;
    }

    const patch = rigEl.querySelector('.rig-mouth-patch');
    const cavity = rigEl.querySelector('.rig-mouth-cavity');
    const teeth = rigEl.querySelector('.rig-mouth-teeth');
    const lip = rigEl.querySelector('.rig-mouth-lip');
    if (patch && cavity && teeth && lip) {
      const mOpacity = mouthOpen > 0.04 ? Math.min(1, mouthOpen * 4.5) : 0;
      patch.style.opacity = mOpacity.toFixed(2);
      cavity.style.opacity = mOpacity.toFixed(2);
      teeth.style.opacity = (mOpacity * (mouthOpen > 0.18 ? 0.95 : 0.3)).toFixed(2);
      lip.style.opacity = mOpacity.toFixed(2);

      const sx = 0.85 + mouthOpen * 0.22;
      const sy = 0.16 + mouthOpen * 0.88;
      cavity.style.transform = `scale3d(${sx.toFixed(3)}, ${sy.toFixed(3)}, 1)`;
      lip.style.transform = `translate3d(0, ${(mouthOpen * 2.1).toFixed(2)}px, 0) scale3d(${sx.toFixed(3)}, 1, 1)`;
    }

    const lids = rigEl.querySelectorAll('.rig-eyelid');
    const lashes = rigEl.querySelectorAll('.rig-lash');
    lids.forEach(el => {
      el.style.transform = `scale3d(1, ${blinkAmt.toFixed(3)}, 1)`;
    });
    lashes.forEach(el => {
      el.style.opacity = blinkAmt > 0.15 ? blinkAmt.toFixed(2) : '0';
    });
  }

  function rigLoop(now) {
    const dt = Math.min(0.033, Math.max(0.001, (now - lastRigTime) / 1000));
    lastRigTime = now;

    const welcomeVisible = welcomeOverlay && !welcomeOverlay.classList.contains('is-hidden');
    const tourVisible = tourDock && !tourDock.hidden;
    const reactionVisible = guideReaction && !guideReaction.hidden;

    if (!welcomeVisible && !tourVisible && !reactionVisible) {
      rigRafId = null;
      return;
    }

    let rawEnergy = 0;
    if (isWelcomePlaying) rawEnergy = Math.max(rawEnergy, readMediaEnergy(audioWelcome));
    if (isTourAudioPlaying) rawEnergy = Math.max(rawEnergy, readMediaEnergy(audioTour));
    if (isChatAudioPlaying) {
      const mediaEnergy = isBrowserSpeechPlaying
        ? (0.34 + 0.24 * Math.abs(Math.sin(now * 0.011)))
        : readMediaEnergy(audioKiranaChat);
      rawEnergy = Math.max(rawEnergy, mediaEnergy);
    }

    const attackAlpha = 1 - Math.exp(-dt * 24);
    const releaseAlpha = 1 - Math.exp(-dt * 12);
    smoothedEnergy += (rawEnergy - smoothedEnergy) * (rawEnergy > smoothedEnergy ? attackAlpha : releaseAlpha);

    // Subtle vocal emphasis nod when energy rises sharply
    if (smoothedEnergy - prevEnergy > 0.16 && smoothedEnergy > 0.42) {
      nodSpring.v += 18;
    }
    prevEnergy = smoothedEnergy;

    // Step critically damped springs (stiffness 180, damping 22, mass 0.9)
    stepSpring(pxSpring, dt, 140, 20, 0.9);
    stepSpring(pySpring, dt, 140, 20, 0.9);
    stepSpring(armSpring, dt, 180, 22, 0.9);
    stepSpring(nodSpring, dt, 180, 22, 0.9);
    stepSpring(waveSpring, dt, 180, 14, 0.9);
    if (waveSpring.x > 0.01) {
      waveSpring.target = 0;
    }

    // Recompute target dock position continuously during scroll/layout and integrate via spring
    if (tourVisible) {
      updateTourDockTargets();
      if (reducedMotion || !dockSpringInitialized) {
        dockXSpring.x = dockXSpring.target;
        dockYSpring.x = dockYSpring.target;
        dockXSpring.v = 0;
        dockYSpring.v = 0;
        dockSpringInitialized = true;
      } else {
        stepSpring(dockXSpring, dt, 180, 22, 0.9);
        stepSpring(dockYSpring, dt, 180, 22, 0.9);
      }
      tourDock.style.transform = `translate3d(${dockXSpring.x.toFixed(2)}px, ${dockYSpring.x.toFixed(2)}px, 0)`;
    }

    // Natural eye blink every ~3.2 - 5.4 seconds
    if (now >= nextBlinkAt && blinkProgress === 0) {
      blinkProgress = 0.001;
    }
    let blinkAmt = 0;
    if (blinkProgress > 0) {
      blinkProgress += dt / 0.16;
      if (blinkProgress >= 1) {
        blinkProgress = 0;
        nextBlinkAt = now + 3200 + Math.random() * 2200;
      } else {
        blinkAmt = 0.5 * (1 - Math.cos(2 * Math.PI * blinkProgress));
      }
    }

    const t = now * 0.001;
    const isSpeaking = smoothedEnergy > 0.04;
    // Unsynced organic breathing (4.0s) & micro-sway (5.5s)
    const breathY = reducedMotion ? 0 : Math.sin(t * 1.57) * 2.8 + nodSpring.x;
    const microSway = reducedMotion ? 0 : Math.sin(t * 1.13 + 0.8) * 1.15;
    const speakLean = (reducedMotion || !isSpeaking) ? 0 : 0.7 + Math.sin(t * 4.4) * smoothedEnergy * 1.8;
    const bodyTilt = microSway + speakLean + (pxSpring.x * 0.3);

    const armDrift = reducedMotion ? 0 : Math.sin(t * 1.37 + 0.4) * 2.4;
    const interactiveWave = reducedMotion ? 0 : Math.sin(t * 11.5) * waveSpring.x * 16;
    const speechGesture = (reducedMotion || !isSpeaking) ? 0 : Math.sin(t * 6.2) * (2.2 + smoothedEnergy * 8.5);
    const armWave = armSpring.x + armDrift + interactiveWave + speechGesture;

    if (welcomeVisible) {
      applyRigPose(welcomeRig, breathY, bodyTilt, armWave, smoothedEnergy, blinkAmt);
      if (btnWelcomeVoice) btnWelcomeVoice.style.setProperty('--voice-energy', smoothedEnergy.toFixed(3));
    }
    if (tourVisible) {
      applyRigPose(tourRig, breathY, bodyTilt, armWave, smoothedEnergy, blinkAmt);
      if (btnTourSpeak) btnTourSpeak.style.setProperty('--voice-energy', smoothedEnergy.toFixed(3));
    }
    if (reactionVisible && reactionRig) {
      const rArm = reactionRig.querySelector('.mascot-arm');
      const rArmDeg = isChatAudioPlaying
        ? (Math.sin(t * 6.8) * (3 + smoothedEnergy * 13))
        : (Math.sin(t * 5) * 6);
      const rTilt = isChatAudioPlaying && !reducedMotion ? (Math.sin(t * 4.5) * smoothedEnergy * 2.2) : 0;
      if (rArm) rArm.style.transform = `rotate(${rArmDeg.toFixed(2)}deg)`;
      reactionRig.style.transform = `translate3d(0, ${(breathY * 0.6).toFixed(2)}px, 0) rotate(${rTilt.toFixed(2)}deg)`;
    }

    rigRafId = requestAnimationFrame(rigLoop);
  }

  function ensureRigRunning() {
    if (!rigRafId) {
      lastRigTime = performance.now();
      rigRafId = requestAnimationFrame(rigLoop);
    }
  }

  function setWelcomeVoiceUi(playing, customLabel) {
    isWelcomePlaying = Boolean(playing);
    if (btnWelcomeVoice && welcomeVoiceLabel) {
      btnWelcomeVoice.classList.toggle('is-speaking', isWelcomePlaying);
      if (customLabel) {
        welcomeVoiceLabel.textContent = customLabel;
      } else {
        welcomeVoiceLabel.textContent = isWelcomePlaying ? 'Hentikan Sambutan' : 'Putar Suara Sambutan';
      }
    }
  }

  function setTourAudioUi(playing) {
    isTourAudioPlaying = Boolean(playing);
    if (btnTourSpeak && tourSpeakLabel) {
      btnTourSpeak.classList.toggle('is-speaking', isTourAudioPlaying);
      tourSpeakLabel.textContent = isTourAudioPlaying ? 'Diam' : 'Bicara';
    }
  }

  function setChatAudioUi(playing) {
    isChatAudioPlaying = Boolean(playing);
    if (guideReaction) {
      guideReaction.classList.toggle('is-speaking', isChatAudioPlaying);
    }
  }

  function stopChatAudio() {
    if (speechFallbackSafetyTimer) {
      clearTimeout(speechFallbackSafetyTimer);
      speechFallbackSafetyTimer = null;
    }
    isBrowserSpeechPlaying = false;
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch (_e) {}
    }
    if (audioKiranaChat) {
      audioKiranaChat.pause();
      audioKiranaChat.currentTime = 0;
    }
    setChatAudioUi(false);
  }

  function stopAllGuideAudio() {
    if (audioWelcome) {
      audioWelcome.pause();
      audioWelcome.currentTime = 0;
    }
    if (audioTour) {
      audioTour.pause();
      audioTour.currentTime = 0;
    }
    stopChatAudio();
    setWelcomeVoiceUi(false);
    setTourAudioUi(false);
  }

  function playWelcomeVoice(isUserGesture) {
    if (lastData && lastData.flame) return;
    stopAllGuideAudio();
    if (!audioWelcome) return;

    if (isUserGesture) {
      ensureAudioAnalyser(audioWelcome);
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
    }

    audioWelcome.currentTime = 0;
    const p = audioWelcome.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        setWelcomeVoiceUi(true);
        ensureRigRunning();
      }).catch(() => {
        setWelcomeVoiceUi(false, isUserGesture ? 'Gagal memutar suara' : 'Ketuk untuk Suara Sambutan');
      });
    }
  }

  function playTourStepAudio(audioUrl) {
    if (!audioTour || !audioUrl) return;
    if (audioWelcome) {
      audioWelcome.pause();
      audioWelcome.currentTime = 0;
      setWelcomeVoiceUi(false);
    }
    ensureAudioAnalyser(audioTour);
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }

    audioTour.pause();
    audioTour.src = audioUrl;
    audioTour.currentTime = 0;
    const p = audioTour.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        setTourAudioUi(true);
        ensureRigRunning();
      }).catch(() => {
        setTourAudioUi(false);
      });
    }
  }

  if (audioWelcome) {
    audioWelcome.addEventListener('ended', () => setWelcomeVoiceUi(false));
    audioWelcome.addEventListener('error', () => setWelcomeVoiceUi(false));
  }
  if (audioTour) {
    audioTour.addEventListener('ended', () => setTourAudioUi(false));
    audioTour.addEventListener('error', () => setTourAudioUi(false));
  }
  if (audioKiranaChat) {
    audioKiranaChat.addEventListener('ended', () => {
      setChatAudioUi(false);
      if (guideReaction && !guideReaction.hidden) {
        scheduleReactionAutoDismiss(2400);
      }
    });
    audioKiranaChat.addEventListener('error', () => {
      setChatAudioUi(false);
      if (guideReaction && !guideReaction.hidden) {
        scheduleReactionAutoDismiss(4500);
      }
    });
  }

  // Smooth desktop pointer parallax fed into spring targets
  if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
    document.addEventListener('pointermove', e => {
      const nx = (e.clientX / window.innerWidth) - 0.5;
      const ny = (e.clientY / window.innerHeight) - 0.5;
      pxSpring.target = nx * 7;
      pySpring.target = ny * 4;
    }, { passive: true });
  }

  const SWIPE_DISMISS_THRESHOLD_PX = 25;

  function clearBannerMotionState(containerEl) {
    if (!containerEl) return;
    containerEl.classList.remove('is-entering', 'is-closing', 'is-dragging', 'is-snapback');
    [
      '--drag-y',
      '--drag-mascot-y',
      '--drag-opacity',
      '--mascot-exit-duration',
      '--exit-delay',
      '--exit-duration',
    ].forEach(prop => containerEl.style.removeProperty(prop));
  }

  function triggerBannerEnter(containerEl, cardEl) {
    if (!containerEl) return;
    if (typeof containerEl._cancelBannerExit === 'function') {
      containerEl._cancelBannerExit();
    }
    clearBannerMotionState(containerEl);
    containerEl.hidden = false;
    if (!cardEl || reducedMotion) return;

    void cardEl.offsetWidth;
    containerEl.classList.add('is-entering');

    let timer = null;
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      cardEl.removeEventListener('animationend', onEnd);
      containerEl.classList.remove('is-entering');
    };
    const onEnd = e => {
      if (e.target === cardEl && e.animationName === 'bannerCardEnterUp') {
        cleanup();
      }
    };
    cardEl.addEventListener('animationend', onEnd);
    timer = setTimeout(cleanup, 360);
  }

  function runStaggeredExit(containerEl, cardEl, options) {
    const opts = options || {};
    if (!containerEl || containerEl.hidden) {
      if (typeof opts.onHidden === 'function') opts.onHidden();
      return;
    }

    const immediate = Boolean(opts.immediate || reducedMotion);
    if (containerEl.classList.contains('is-closing') && !immediate) {
      return;
    }

    if (typeof containerEl._cancelBannerExit === 'function') {
      containerEl._cancelBannerExit();
    }

    if (immediate || !cardEl) {
      clearBannerMotionState(containerEl);
      containerEl.hidden = true;
      if (typeof opts.onHidden === 'function') opts.onHidden();
      return;
    }

    const vel = Math.max(0, Math.min(2.2, Number(opts.velocity) || 0));
    const isSwipe = vel > 0.05 || (Number(opts.dragY) || 0) > 0;
    const mascotDur = isSwipe ? Math.round(Math.max(110, 220 - vel * 60)) : 220;
    const cardDelay = isSwipe ? Math.round(Math.max(15, 60 - vel * 28)) : 60;
    const cardDur = isSwipe ? Math.round(Math.max(130, 260 - vel * 72)) : 260;

    containerEl.classList.remove('is-entering', 'is-dragging', 'is-snapback');
    containerEl.style.setProperty('--drag-y', `${(Number(opts.dragY) || 0).toFixed(1)}px`);
    containerEl.style.setProperty('--drag-mascot-y', `${(Number(opts.dragMascotY) || 0).toFixed(1)}px`);
    containerEl.style.setProperty('--drag-opacity', (opts.dragOpacity !== undefined ? Number(opts.dragOpacity) : 1).toFixed(3));
    containerEl.style.setProperty('--mascot-exit-duration', `${mascotDur}ms`);
    containerEl.style.setProperty('--exit-delay', `${cardDelay}ms`);
    containerEl.style.setProperty('--exit-duration', `${cardDur}ms`);

    void cardEl.offsetWidth;
    containerEl.classList.add('is-closing');

    let finished = false;
    let fallbackTimer = null;

    const cleanup = () => {
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      cardEl.removeEventListener('animationend', onAnimEnd);
      if (containerEl._cancelBannerExit === cancel) {
        containerEl._cancelBannerExit = null;
      }
    };

    const cancel = () => {
      finished = true;
      cleanup();
      clearBannerMotionState(containerEl);
    };

    const complete = () => {
      if (finished) return;
      finished = true;
      cleanup();
      clearBannerMotionState(containerEl);
      containerEl.hidden = true;
      if (typeof opts.onHidden === 'function') opts.onHidden();
    };

    const onAnimEnd = e => {
      if (e.target === cardEl && e.animationName === 'bannerCardExitDown') {
        complete();
      }
    };

    containerEl._cancelBannerExit = cancel;
    cardEl.addEventListener('animationend', onAnimEnd);
    fallbackTimer = setTimeout(complete, cardDelay + cardDur + 60);
  }

  function attachBannerSwipeDismiss(containerEl, cardEl, options) {
    if (!containerEl || !cardEl) return;
    const opts = options || {};
    let drag = null;
    let snapTimer = null;

    const clearSnapback = () => {
      if (snapTimer) {
        clearTimeout(snapTimer);
        snapTimer = null;
      }
      cardEl.removeEventListener('transitionend', onSnapEnd);
      containerEl.classList.remove('is-snapback');
    };

    const onSnapEnd = e => {
      if (e.target === cardEl && e.propertyName === 'transform') {
        clearSnapback();
      }
    };

    const snapBack = () => {
      clearSnapback();
      containerEl.classList.remove('is-dragging');
      containerEl.style.setProperty('--drag-y', '0px');
      containerEl.style.setProperty('--drag-mascot-y', '0px');
      containerEl.style.setProperty('--drag-opacity', '1');
      containerEl.classList.add('is-snapback');
      cardEl.addEventListener('transitionend', onSnapEnd);
      snapTimer = setTimeout(clearSnapback, 300);
      if (typeof opts.onDragCancel === 'function') opts.onDragCancel();
    };

    cardEl.addEventListener('pointerdown', e => {
      if (containerEl.hidden || containerEl.classList.contains('is-closing')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target && e.target.closest('button, a, input, select')) return;

      clearSnapback();
      drag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastY: e.clientY,
        lastT: performance.now(),
        vy: 0,
        active: false,
      };
    });

    cardEl.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      const now = performance.now();
      const dt = Math.max(4, now - drag.lastT);
      const instVy = (e.clientY - drag.lastY) / dt;
      drag.vy = drag.vy * 0.45 + instVy * 0.55;
      drag.lastY = e.clientY;
      drag.lastT = now;

      if (!drag.active) {
        if (dy > 6 && dy > Math.abs(dx) * 1.15) {
          drag.active = true;
          containerEl.classList.remove('is-entering');
          containerEl.classList.add('is-dragging');
          try {
            cardEl.setPointerCapture(drag.id);
          } catch (_) {
            // Pointer capture may fail on synthetic events
          }
          if (typeof opts.onDragStart === 'function') opts.onDragStart();
        } else {
          return;
        }
      }

      const clampedY = dy >= 0 ? dy : dy * 0.22;
      const mascotY = Math.min(8, Math.max(-2, clampedY * 0.18));
      const dragOpacity = Math.max(0.45, 1 - Math.max(0, clampedY) / 140);

      containerEl.style.setProperty('--drag-y', `${clampedY.toFixed(1)}px`);
      containerEl.style.setProperty('--drag-mascot-y', `${mascotY.toFixed(1)}px`);
      containerEl.style.setProperty('--drag-opacity', dragOpacity.toFixed(3));

      if (dy >= SWIPE_DISMISS_THRESHOLD_PX) {
        const pointerId = drag.id;
        const releaseVel = Math.max(0.25, drag.vy);
        drag = null;
        try {
          cardEl.releasePointerCapture(pointerId);
        } catch (_) {
          // Ignore if already released
        }
        if (typeof opts.onDismiss === 'function') {
          opts.onDismiss({
            dragY: clampedY,
            dragMascotY: mascotY,
            dragOpacity,
            velocity: releaseVel,
          });
        }
      }
    });

    const handlePointerEnd = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const wasActive = drag.active;
      const releaseVel = drag.vy;
      const dy = e.clientY - drag.startY;
      const pointerId = drag.id;
      drag = null;

      if (!wasActive) return;
      try {
        cardEl.releasePointerCapture(pointerId);
      } catch (_) {
        // Ignore if already released
      }

      if (e.type === 'pointerup' && (dy >= SWIPE_DISMISS_THRESHOLD_PX || (dy > 10 && releaseVel > 0.45))) {
        const clampedY = Math.max(0, dy);
        const mascotY = Math.min(8, clampedY * 0.18);
        const dragOpacity = Math.max(0.45, 1 - clampedY / 140);
        if (typeof opts.onDismiss === 'function') {
          opts.onDismiss({
            dragY: clampedY,
            dragMascotY: mascotY,
            dragOpacity,
            velocity: Math.max(0.25, releaseVel),
          });
        }
      } else {
        snapBack();
      }
    };

    cardEl.addEventListener('pointerup', handlePointerEnd);
    cardEl.addEventListener('pointercancel', handlePointerEnd);
  }

  function scheduleReactionAutoDismiss(delayMs) {
    if (reactionTimer) clearTimeout(reactionTimer);
    reactionTimer = setTimeout(() => {
      reactionTimer = null;
      hideGuideReaction(false);
    }, delayMs || 3200);
  }

  function hideGuideReaction(immediate, exitMeta) {
    if (reactionTimer) {
      clearTimeout(reactionTimer);
      reactionTimer = null;
    }
    stopChatAudio();
    const meta = exitMeta || {};
    runStaggeredExit(guideReaction, reactionCard, {
      immediate: Boolean(immediate),
      dragY: meta.dragY,
      dragMascotY: meta.dragMascotY,
      dragOpacity: meta.dragOpacity,
      velocity: meta.velocity,
    });
  }

  function triggerGuideReaction(message, opts) {
    const options = opts || {};
    nodSpring.v += 55;
    waveSpring.x = 1;
    waveSpring.v = 0;
    waveSpring.target = 0;
    if (!options.forceBanner && tourDock && !tourDock.hidden && !tourDock.classList.contains('is-closing')) {
      if (tourText) tourText.textContent = message;
      ensureRigRunning();
      return;
    }
    if (!guideReaction || !reactionText) return;
    if (welcomeOverlay && !welcomeOverlay.classList.contains('is-hidden')) return;

    reactionText.textContent = message;
    triggerBannerEnter(guideReaction, reactionCard);
    ensureRigRunning();
    if (options.autoDismissMs === 0) {
      if (reactionTimer) {
        clearTimeout(reactionTimer);
        reactionTimer = null;
      }
    } else {
      scheduleReactionAutoDismiss(options.autoDismissMs || 3200);
    }
  }

  function speakBrowserFallback(text) {
    if (typeof window === 'undefined' || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') {
      return false;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new window.SpeechSynthesisUtterance(text);
      utter.lang = 'id-ID';
      utter.rate = 1.03;
      utter.pitch = 1.05;
      const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
      const idVoice = voices.find(v => v && /^id[-_]|^in[-_]/i.test(v.lang || ''));
      if (idVoice) utter.voice = idVoice;

      const finishSpeech = () => {
        if (speechFallbackSafetyTimer) {
          clearTimeout(speechFallbackSafetyTimer);
          speechFallbackSafetyTimer = null;
        }
        isBrowserSpeechPlaying = false;
        setChatAudioUi(false);
        if (guideReaction && !guideReaction.hidden) {
          scheduleReactionAutoDismiss(2400);
        }
      };

      utter.onstart = () => {
        isBrowserSpeechPlaying = true;
        setChatAudioUi(true);
        ensureRigRunning();
      };
      utter.onend = finishSpeech;
      utter.onerror = finishSpeech;

      const safetyMs = Math.min(9000, Math.max(4500, text.length * 75));
      speechFallbackSafetyTimer = setTimeout(finishSpeech, safetyMs);
      window.speechSynthesis.speak(utter);
      return true;
    } catch (_err) {
      isBrowserSpeechPlaying = false;
      return false;
    }
  }

  function triggerKiranaChatReply(replyText, audioDataUri) {
    const text = String(replyText || '').trim();
    if (!text) return;
    stopAllGuideAudio();
    if (tourDock && !tourDock.hidden && !tourDock.classList.contains('is-closing')) {
      endTour(true);
    }
    const hasAudio = Boolean(audioDataUri && audioKiranaChat);
    triggerGuideReaction(text, {
      forceBanner: true,
      autoDismissMs: hasAudio ? 0 : 6000,
    });
    if (!hasAudio) {
      if (speakBrowserFallback(text) && reactionTimer) {
        clearTimeout(reactionTimer);
        reactionTimer = null;
      }
      return;
    }

    ensureAudioAnalyser(audioKiranaChat);
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    audioKiranaChat.pause();
    audioKiranaChat.src = audioDataUri;
    audioKiranaChat.currentTime = 0;
    const p = audioKiranaChat.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        setChatAudioUi(true);
        ensureRigRunning();
      }).catch(() => {
        setChatAudioUi(false);
        if (!speakBrowserFallback(text)) {
          scheduleReactionAutoDismiss(5800);
        }
      });
    }
  }

  if (btnReactionClose) {
    btnReactionClose.addEventListener('click', () => {
      hapticTap();
      hideGuideReaction(false);
    });
  }

  attachBannerSwipeDismiss(guideReaction, reactionCard, {
    onDragStart: () => {
      if (reactionTimer) {
        clearTimeout(reactionTimer);
        reactionTimer = null;
      }
    },
    onDragCancel: () => {
      scheduleReactionAutoDismiss(2200);
    },
    onDismiss: exitMeta => {
      hapticTap();
      hideGuideReaction(false, exitMeta);
    },
  });

  attachBannerSwipeDismiss(tourDock, tourCard, {
    onDismiss: exitMeta => {
      hapticTap();
      endTour(false, exitMeta);
    },
  });

  function updateTourDockTargets() {
    if (!tourDock || tourDock.hidden) return;
    const step = TOUR_STEPS[tourIndex];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dockW = tourDock.offsetWidth || Math.min(vw - 24, 440);
    const dockH = tourDock.offsetHeight || 190;
    const navClearance = 76;
    const margin = 12;

    let tx = (vw - dockW) / 2;
    let ty = vh - dockH - navClearance;

    if (step && step.target && step.target !== 'view-info') {
      const el = $(step.target);
      if (el) {
        const rect = el.getBoundingClientRect();
        if (vw >= 900) {
          const onLeftColumn = rect.left + rect.width / 2 < vw / 2;
          if (onLeftColumn) {
            tx = Math.min(vw - dockW - margin, rect.right + 18);
            if (tx + dockW > vw - margin || tx < rect.right - 20) {
              tx = Math.min(vw - dockW - margin, rect.left + 20);
              ty = Math.min(vh - dockH - navClearance, rect.bottom + 14);
            } else {
              ty = Math.max(84, Math.min(vh - dockH - navClearance, rect.top + (rect.height - dockH) / 2));
            }
          } else {
            const leftSpace = rect.left - dockW - 20;
            if (leftSpace >= margin) {
              tx = leftSpace;
              ty = Math.max(84, Math.min(vh - dockH - navClearance, rect.top + (rect.height - dockH) / 2));
            } else {
              tx = Math.max(margin, Math.min(vw - dockW - margin, rect.left + (rect.width - dockW) / 2));
              ty = Math.min(vh - dockH - navClearance, rect.bottom + 14);
            }
          }
        } else {
          tx = Math.max(margin, Math.min(vw - dockW - margin, (vw - dockW) / 2));
          const belowY = rect.bottom + 18;
          const aboveY = rect.top - dockH - 14;
          if (belowY + dockH <= vh - navClearance + 12) {
            ty = belowY;
          } else if (aboveY >= 72) {
            ty = aboveY;
          } else {
            ty = vh - dockH - navClearance;
          }
        }
      }
    }

    dockXSpring.target = Math.max(margin, Math.min(vw - dockW - margin, tx));
    dockYSpring.target = Math.max(76, Math.min(vh - dockH - navClearance, ty));
  }

  function clearSpotlight() {
    if (activeSpotlightEl) {
      activeSpotlightEl.classList.remove('tour-spotlight');
      activeSpotlightEl = null;
    }
    document.body.classList.remove('tour-has-spotlight');
  }

  function renderTourStep(index) {
    if (!tourDock || index < 0 || index >= TOUR_STEPS.length) return;
    tourIndex = index;
    const step = TOUR_STEPS[index];

    if (step.tab) {
      const targetTab = $(step.tab);
      if (targetTab && !targetTab.classList.contains('active')) {
        activateTab(targetTab, false);
      }
    }

    clearSpotlight();
    if (step.target) {
      const el = $(step.target);
      if (el) {
        el.classList.add('tour-spotlight');
        activeSpotlightEl = el;
        document.body.classList.add('tour-has-spotlight');
        if (window.innerWidth < 900) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }

    const pose = step.pose || 'welcome';
    tourDock.setAttribute('data-pose', pose);
    armSpring.target = POSE_ARM_DEG[pose] || 0;
    nodSpring.v += 45;

    tourStepBadge.textContent = `${index + 1} / ${TOUR_STEPS.length}`;
    tourTitle.textContent = step.title;
    tourText.textContent = step.text;
    btnTourPrev.hidden = index === 0;
    btnTourNext.textContent = index === TOUR_STEPS.length - 1 ? 'Selesai' : 'Lanjut';
    if (tourDock.hidden || tourDock.classList.contains('is-closing')) {
      triggerBannerEnter(tourDock, tourCard);
    }
    document.body.classList.add('tour-active');
    hideGuideReaction(true);
    updateTourDockTargets();
    ensureRigRunning();

    if (isTourVoiceEnabled && step.audio) {
      playTourStepAudio(step.audio);
    }
  }

  function startTour() {
    if (lastData && lastData.flame) return;
    hapticTap();
    isTourVoiceEnabled = true;
    dockSpringInitialized = false;
    dismissWelcome(false);
    renderTourStep(0);
  }

  function endTour(immediate, exitMeta) {
    clearSpotlight();
    stopAllGuideAudio();
    document.body.classList.remove('tour-active');
    tourIndex = -1;
    const meta = exitMeta || {};
    runStaggeredExit(tourDock, tourCard, {
      immediate: Boolean(immediate),
      dragY: meta.dragY,
      dragMascotY: meta.dragMascotY,
      dragOpacity: meta.dragOpacity,
      velocity: meta.velocity,
      onHidden: () => {
        dockSpringInitialized = false;
      },
    });
  }

  function dismissWelcome(immediate) {
    if (!welcomeOverlay || welcomeOverlay.classList.contains('is-hidden')) return;
    if (audioWelcome) {
      audioWelcome.pause();
      audioWelcome.currentTime = 0;
    }
    setWelcomeVoiceUi(false);
    if (welcomeHideTimer) {
      clearTimeout(welcomeHideTimer);
      welcomeHideTimer = null;
    }
    if (immediate) {
      welcomeOverlay.classList.add('is-hidden');
      welcomeOverlay.classList.remove('is-leaving');
      return;
    }
    welcomeOverlay.classList.add('is-leaving');
    welcomeHideTimer = setTimeout(() => {
      welcomeOverlay.classList.add('is-hidden');
      welcomeHideTimer = null;
    }, 280);
  }

  function showWelcome() {
    if (!welcomeOverlay) return;
    endTour();
    if (welcomeHideTimer) {
      clearTimeout(welcomeHideTimer);
      welcomeHideTimer = null;
    }
    armSpring.target = POSE_ARM_DEG.welcome;
    welcomeOverlay.classList.remove('is-hidden', 'is-leaving');
    ensureRigRunning();
    playWelcomeVoice(false);
  }

  if (welcomeOverlay) {
    showWelcome();

    if (btnWelcomeMascot) {
      btnWelcomeMascot.addEventListener('click', () => {
        hapticTap();
        unlockAudio();
        nodSpring.v += 55;
        waveSpring.x = 1;
        waveSpring.v = 0;
        waveSpring.target = 0;
        blinkProgress = 0.001;
        ensureRigRunning();
        if (!isWelcomePlaying) playWelcomeVoice(true);
      });
    }

    if (btnTourMascot) {
      btnTourMascot.addEventListener('click', () => {
        hapticTap();
        nodSpring.v += 55;
        waveSpring.x = 1;
        waveSpring.v = 0;
        waveSpring.target = 0;
        blinkProgress = 0.001;
        ensureRigRunning();
        const step = TOUR_STEPS[tourIndex];
        if (!step || !tourText) return;
        const d = lastData || {};
        if (step.target === 'cardDoor') {
          const st = d.door === 'TERTUTUP' ? 'Tertutup' : 'Terbuka';
          tourText.textContent = `Status pintu saat ini: ${st}. Silakan coba tekan tombol Buka 2 detik di kartu ini!`;
        } else if (step.target === 'cardFlame') {
          tourText.textContent = d.flame
            ? 'Peringatan: sensor api sedang mendeteksi nyala api!'
            : `Sensor api aman (${d.flameActiveHigh ? 'Active-HIGH' : 'Active-LOW'}). Coba tekan tombol kanan untuk menguji logikanya.`;
        } else if (step.target === 'cardDist') {
          const cm = d.distance > 0 ? `${d.distance} cm` : 'di luar jangkauan';
          tourText.textContent = `Jarak terbaca sekarang: ${cm}. Dekatkan tangan di bawah 10 cm untuk memicu pintu otomatis.`;
        } else if (step.target === 'cardTemp') {
          tourText.textContent = d.tempValid
            ? `Suhu ruangan sekarang ${Number(d.temp).toFixed(1)} \u00b0C dengan kelembaban ${Number(d.humidity).toFixed(0)}%.`
            : 'Sedang menunggu pembacaan suhu terbaru dari sensor DHT11.';
        } else {
          tourText.textContent = step.text;
        }
      });
    }

    if (btnWelcomeVoice) {
      btnWelcomeVoice.addEventListener('click', () => {
        unlockAudio();
        if (isWelcomePlaying) {
          stopAllGuideAudio();
        } else {
          playWelcomeVoice(true);
        }
      });
    }

    if (btnStartTour) {
      btnStartTour.addEventListener('click', () => {
        unlockAudio();
        startTour();
      });
    }

    if (btnWelcomeEnter) {
      btnWelcomeEnter.addEventListener('click', () => {
        unlockAudio();
        dismissWelcome(false);
      });
    }

    if (btnWelcomeClose) {
      btnWelcomeClose.addEventListener('click', () => {
        unlockAudio();
        dismissWelcome(false);
      });
    }

    if (btnReplayWelcome) {
      btnReplayWelcome.addEventListener('click', () => {
        unlockAudio();
        if (tourDock && !tourDock.hidden && !tourDock.classList.contains('is-closing')) {
          endTour();
        } else {
          startTour();
        }
      });
    }

    welcomeOverlay.addEventListener('click', e => {
      if (e.target === welcomeOverlay) {
        unlockAudio();
        dismissWelcome(false);
      }
    });

    if (btnTourSpeak) {
      btnTourSpeak.addEventListener('click', () => {
        hapticTap();
        if (isTourAudioPlaying) {
          isTourVoiceEnabled = false;
          stopAllGuideAudio();
        } else {
          isTourVoiceEnabled = true;
          const step = TOUR_STEPS[tourIndex];
          if (step && step.audio) playTourStepAudio(step.audio);
        }
      });
    }

    if (btnTourPrev) {
      btnTourPrev.addEventListener('click', () => {
        hapticTap();
        if (tourIndex > 0) renderTourStep(tourIndex - 1);
      });
    }

    if (btnTourNext) {
      btnTourNext.addEventListener('click', () => {
        hapticTap();
        if (tourIndex < TOUR_STEPS.length - 1) {
          renderTourStep(tourIndex + 1);
        } else {
          endTour();
          const firstTab = $('tab-perangkat');
          if (firstTab) activateTab(firstTab, false);
        }
      });
    }

    if (btnTourClose) {
      btnTourClose.addEventListener('click', () => {
        hapticTap();
        endTour();
      });
    }

    if (tourDock) {
      let touchStartX = 0;
      tourDock.addEventListener('touchstart', e => {
        if (e.touches && e.touches.length === 1) {
          touchStartX = e.touches[0].clientX;
        }
      }, { passive: true });
      tourDock.addEventListener('touchend', e => {
        if (tourDock.classList.contains('is-dragging') || tourDock.classList.contains('is-closing')) return;
        if (!e.changedTouches || e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        if (Math.abs(dx) < 48) return;
        hapticTap();
        if (dx < 0) {
          if (tourIndex < TOUR_STEPS.length - 1) renderTourStep(tourIndex + 1);
          else endTour();
        } else if (tourIndex > 0) {
          renderTourStep(tourIndex - 1);
        }
      }, { passive: true });
    }

    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (!welcomeOverlay.classList.contains('is-hidden')) {
          dismissWelcome(false);
        } else if (tourDock && !tourDock.hidden && !tourDock.classList.contains('is-closing')) {
          endTour();
        } else if (guideReaction && !guideReaction.hidden && !guideReaction.classList.contains('is-closing')) {
          hideGuideReaction(false);
        }
      }
    });
  }

  // Bottom Grid: Voice Command + QR Remote Access
  const cardVoice = $('cardVoice');
  const btnVoiceMic = $('btnVoiceMic');
  const voiceStatusText = $('voiceStatusText');
  const voiceTranscript = $('voiceTranscript');
  const voiceToast = $('voiceToast');
  const remoteQrBox = $('remoteQrBox');
  const remoteQrUrl = $('remoteQrUrl');
  const guestEmptyText = $('guestEmptyText');
  const guestActiveBar = $('guestActiveBar');
  const guestInitialsAvatar = $('guestInitialsAvatar');
  const guestActiveName = $('guestActiveName');
  const guestCountdown = $('guestCountdown');
  const btnGuestDisconnect = $('btnGuestDisconnect');

  let guestDeadlineMs = 0;
  let guestTickTimer = null;

  function formatMmSs(totalSec) {
    const clamped = Math.max(0, Math.floor(Number(totalSec) || 0));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function updateGuestCountdownTick() {
    if (!guestCountdown || !guestDeadlineMs) return;
    const remSec = Math.max(0, Math.ceil((guestDeadlineMs - Date.now()) / 1000));
    guestCountdown.textContent = formatMmSs(remSec);
  }

  function renderGuestStatus(guest) {
    if (!guestEmptyText || !guestActiveBar || !guestActiveName || !guestCountdown) return;
    if (guest && guest.active && guest.name) {
      const cleanName = String(guest.name).trim();
      guestDeadlineMs = Date.now() + Math.max(0, Number(guest.remainingSec) || 0) * 1000;
      if (guestInitialsAvatar) {
        guestInitialsAvatar.textContent = cleanName ? cleanName.charAt(0).toUpperCase() : '?';
      }
      guestActiveName.textContent = cleanName;
      guestEmptyText.hidden = true;
      guestActiveBar.hidden = false;
      updateGuestCountdownTick();
      if (!guestTickTimer) {
        guestTickTimer = setInterval(updateGuestCountdownTick, 1000);
      }
    } else {
      guestDeadlineMs = 0;
      if (guestTickTimer) {
        clearInterval(guestTickTimer);
        guestTickTimer = null;
      }
      guestActiveBar.hidden = true;
      guestEmptyText.hidden = false;
    }
  }

  if (remoteQrBox && remoteQrUrl && window.JogloQR) {
    const targetRemoteUrl = `${CONFIG.ESP32_BASE_URL}/remote`;
    remoteQrBox.innerHTML = window.JogloQR.renderSvg(targetRemoteUrl, {
      quietZone: 3,
      label: `QR Code untuk membuka ${targetRemoteUrl}`,
    });
    remoteQrUrl.textContent = targetRemoteUrl;
    remoteQrUrl.href = targetRemoteUrl;
  }

  if (btnGuestDisconnect) {
    btnGuestDisconnect.addEventListener('click', async () => {
      hapticTap();
      abortActivePoll();
      const myVersion = ++stateVersion;
      const defaultLabel = 'Putuskan';
      btnGuestDisconnect.disabled = true;
      btnGuestDisconnect.textContent = 'Memutus...';
      try {
        await fetchJson('/api/guest/revoke', null, { method: 'POST' });
        if (myVersion === stateVersion) {
          renderGuestStatus({ active: false, name: '', remainingSec: 0 });
          triggerGuideReaction('Sesi tamu telah diputuskan oleh penjaga.');
        }
      } catch (err) {
        console.error('[guest revoke]', err);
        if (myVersion === stateVersion) {
          showConnectionBanner('Gagal memutus sesi tamu. Coba lagi.', true);
        }
      } finally {
        btnGuestDisconnect.disabled = false;
        btnGuestDisconnect.textContent = defaultLabel;
        if (myVersion === stateVersion) {
          schedulePoll(CONFIG.POLL_INTERVAL_MS);
        }
      }
    });
  }

  const VOICE_IDLE_LABEL = 'Ketuk & ucapkan perintah';
  const VOICE_COOLDOWN_MS = 2000;
  const VOICE_ERROR_RESET_MS = 3000;
  const VOICE_TOAST_DURATION_MS = 3000;
  let voiceResetTimer = null;
  let voiceToastTimer = null;
  let voiceToastHideTimer = null;
  let lastVoiceCmdAt = 0;
  let isVoiceThinking = false;

  function setVoiceControlsDisabled(disabled) {
    const lock = Boolean(disabled);
    if (btnVoiceMic) btnVoiceMic.disabled = lock;
    document.querySelectorAll('.voice-chip[data-voice-phrase]').forEach(chip => {
      chip.disabled = lock;
    });
  }

  function hideVoiceToast() {
    if (!voiceToast) return;
    if (voiceToastTimer) {
      clearTimeout(voiceToastTimer);
      voiceToastTimer = null;
    }
    if (voiceToastHideTimer) {
      clearTimeout(voiceToastHideTimer);
      voiceToastHideTimer = null;
    }
    voiceToast.classList.remove('is-visible');
    voiceToast.hidden = true;
  }

  function showVoiceToast(message, durationMs = VOICE_TOAST_DURATION_MS) {
    if (!voiceToast || !message) return;
    if (voiceToastTimer) clearTimeout(voiceToastTimer);
    if (voiceToastHideTimer) clearTimeout(voiceToastHideTimer);
    const totalMs = Math.max(800, Number(durationMs) || VOICE_TOAST_DURATION_MS);
    const fadeOutAtMs = Math.max(400, totalMs - 220);
    voiceToast.textContent = message;
    voiceToast.hidden = false;
    void voiceToast.offsetWidth;
    voiceToast.classList.add('is-visible');
    voiceToastTimer = setTimeout(() => {
      voiceToastTimer = null;
      voiceToast.classList.remove('is-visible');
    }, fadeOutAtMs);
    voiceToastHideTimer = setTimeout(() => {
      voiceToastHideTimer = null;
      voiceToast.hidden = true;
    }, totalMs);
  }

  function setVoiceState(mode, statusMsg, transcriptMsg) {
    if (voiceResetTimer) {
      clearTimeout(voiceResetTimer);
      voiceResetTimer = null;
    }
    const listening = mode === 'listening';
    const thinking = mode === 'thinking';
    const success = mode === 'success';
    const isError = mode === 'error';
    if (cardVoice) {
      cardVoice.classList.toggle('is-listening', listening);
      cardVoice.classList.toggle('is-thinking', thinking);
      cardVoice.classList.toggle('is-success', success);
      cardVoice.classList.toggle('is-error', isError);
    }
    if (btnVoiceMic) {
      btnVoiceMic.classList.toggle('is-listening', listening);
      btnVoiceMic.classList.toggle('is-thinking', thinking);
      btnVoiceMic.classList.toggle('is-success', success);
      btnVoiceMic.classList.toggle('is-error', isError);
      btnVoiceMic.setAttribute('aria-pressed', listening ? 'true' : 'false');
    }
    if (voiceStatusText && typeof statusMsg === 'string') {
      voiceStatusText.textContent = statusMsg;
    }
    if (voiceTranscript && typeof transcriptMsg === 'string') {
      voiceTranscript.textContent = transcriptMsg;
    }
    if (success) {
      voiceResetTimer = setTimeout(() => {
        setVoiceState('idle', VOICE_IDLE_LABEL, '');
      }, 2200);
    } else if (isError) {
      voiceResetTimer = setTimeout(() => {
        setVoiceState('idle', VOICE_IDLE_LABEL, '');
      }, VOICE_ERROR_RESET_MS);
    }
  }

  async function requestKiranaChat(message) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    try {
      const res = await fetch(`${CONFIG.ESP32_BASE_URL}/api/ai/chat`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
        signal: controller.signal,
      });
      let data = null;
      try {
        data = await res.json();
      } catch (_err) {
        data = null;
      }
      return { ok: res.ok, status: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  function aiActionDoneLabel(action) {
    if (action === 'open_2s') return 'Pintu dibuka 2 detik';
    if (action === 'open') return 'Pintu dibuka';
    if (action === 'close') return 'Pintu ditutup';
    return 'Kirana Dewi menjawab';
  }

  async function handleVoicePhrase(phrase) {
    const clean = String(phrase || '').trim();
    if (!clean || isVoiceThinking) return;
    const quoted = `"${clean}"`;

    const now = Date.now();
    const waitMs = VOICE_COOLDOWN_MS - (now - lastVoiceCmdAt);
    if (waitMs > 0) {
      const waitSec = Math.max(0.5, Math.ceil(waitMs / 100) / 10).toFixed(1);
      showVoiceToast(`Tunggu sebentar (jeda ${waitSec} detik)`);
      setVoiceState('idle', VOICE_IDLE_LABEL, '');
      return;
    }

    hideVoiceToast();
    isVoiceThinking = true;
    lastVoiceCmdAt = now;
    setVoiceControlsDisabled(true);
    setVoiceState('thinking', 'Kirana Dewi sedang berpikir...', quoted);

    try {
      const res = await requestKiranaChat(clean);
      if (res.status === 403 && res.data && res.data.error === 'forbidden') {
        window.location.replace('/stand-login');
        return;
      }
      if (res.status === 429) {
        showVoiceToast((res.data && res.data.message) || 'Tunggu sebentar (jeda 2 detik)');
        setVoiceState('idle', VOICE_IDLE_LABEL, '');
        return;
      }
      if (res.ok && res.data && res.data.ok && res.data.reply) {
        if (res.data.status && typeof res.data.status.door === 'string') {
          renderDashboard(res.data.status);
        }
        const label = res.data.actionExecuted
          ? aiActionDoneLabel(res.data.action)
          : 'Kirana Dewi menjawab';
        const audioSrc = res.data.audio || res.data.audioDataUri || null;
        setVoiceState('success', label, quoted);
        triggerKiranaChatReply(res.data.reply, audioSrc);
        return;
      }

      // Fallback langsung ke parser SG90 bila respons server tidak valid
      const parsed = window.JogloVoice ? window.JogloVoice.parseCommand(clean) : null;
      if (parsed && parsed.target === 'door') {
        if (lastData && lastData.flame) {
          setVoiceState('error', 'Pintu dikunci evakuasi api', quoted);
          triggerGuideReaction('Bahaya api aktif! Pintu evakuasi tetap terbuka penuh.');
          return;
        }
        executeDoorAction(parsed.action, true);
        setVoiceState('success', parsed.doneLabel || parsed.label, quoted);
        return;
      }

      const fallbackMsg = (res.data && res.data.message)
        || (res.status >= 500
          ? `Server AI sedang sibuk (HTTP ${res.status})`
          : "Perintah tidak dikenali, coba 'Buka pintu'");
      showVoiceToast(fallbackMsg, VOICE_TOAST_DURATION_MS);
      setVoiceState('error', fallbackMsg, quoted);
    } catch (_err) {
      const parsed = window.JogloVoice ? window.JogloVoice.parseCommand(clean) : null;
      if (parsed && parsed.target === 'door' && !(lastData && lastData.flame)) {
        executeDoorAction(parsed.action, true);
        setVoiceState('success', parsed.doneLabel || parsed.label, quoted);
      } else {
        showVoiceToast('Gagal menghubungi Kirana Dewi. Coba lagi.', VOICE_TOAST_DURATION_MS);
        setVoiceState('error', 'Koneksi AI terganggu', quoted);
      }
    } finally {
      isVoiceThinking = false;
      setVoiceControlsDisabled(false);
    }
  }

  if (btnVoiceMic) {
    const secureOk = Boolean(window.isSecureContext);
    const voiceSupported = Boolean(window.JogloVoice && window.JogloVoice.isSupported());
    let voiceCtrl = null;

    if (secureOk && voiceSupported) {
      voiceCtrl = window.JogloVoice.createController({
        onStart: () => {
          setVoiceState('listening', 'Mendengarkan...', '');
        },
        onTranscript: text => {
          if (voiceTranscript) {
            voiceTranscript.textContent = `"${text}"`;
          }
        },
        onCommand: (_parsed, rawText) => {
          handleVoicePhrase(rawText);
        },
        onError: msg => {
          setVoiceState('error', msg, '');
        },
        onEnd: hadResult => {
          if (!hadResult) {
            setVoiceState('idle', VOICE_IDLE_LABEL, '');
          } else if (cardVoice && cardVoice.classList.contains('is-listening')) {
            cardVoice.classList.remove('is-listening');
            btnVoiceMic.classList.remove('is-listening');
            btnVoiceMic.setAttribute('aria-pressed', 'false');
          }
        },
      });
    }

    btnVoiceMic.addEventListener('click', () => {
      hapticTap();
      if (!window.isSecureContext) {
        showVoiceToast('Mikrofon membutuhkan koneksi HTTPS');
        return;
      }
      if (!window.JogloVoice || !window.JogloVoice.isSupported()) {
        showVoiceToast('Browser ini belum mendukung mikrofon suara');
        return;
      }
      if (voiceCtrl) voiceCtrl.start();
    });
  }

  document.querySelectorAll('.voice-chip[data-voice-phrase]').forEach(chip => {
    chip.addEventListener('click', () => {
      hapticTap();
      handleVoicePhrase(chip.getAttribute('data-voice-phrase') || '');
    });
  });

  const btnAdminLock = $('btnAdminLock');
  if (btnAdminLock) {
    btnAdminLock.addEventListener('click', async () => {
      hapticTap();
      btnAdminLock.disabled = true;
      try {
        await fetchJson('/api/admin/logout', null, { method: 'POST' });
      } catch (_err) {
        // Redirect to stand-login even if network call fails
      }
      window.location.replace('/stand-login');
    });
  }

  pollStatus();
})();
