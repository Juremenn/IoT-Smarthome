/**
 * Rumah Joglo - Mobile Guest Remote Controller (/remote)
 */
(() => {
  'use strict';

  const STORAGE_TOKEN_KEY = 'joglo_guest_token';
  const STORAGE_NAME_KEY = 'joglo_guest_name';
  const POLL_MS = 800;

  const $ = id => document.getElementById(id);

  const joinView = $('guestJoinView');
  const controlView = $('guestControlView');
  const expiredView = $('guestExpiredView');

  const joinForm = $('guestJoinForm');
  const nameInput = $('guestNameInput');
  const joinError = $('guestJoinError');
  const btnGuestStart = $('btnGuestStart');

  const remoteGuestName = $('remoteGuestName');
  const timerPill = $('remoteTimerPill');
  const timerText = $('remoteTimerText');
  const doorStateEl = $('remoteDoorState');
  const feedbackEl = $('remoteFeedback');
  const btnAuto = $('btnRemoteAuto');
  const btnOpen = $('btnRemoteOpen');
  const btnClose = $('btnRemoteClose');
  const lampCountEl = $('remoteLampCount');
  const btnLampAll = $('btnRemoteLampAll');

  const distValueEl = $('remoteDistValue');
  const distNoteEl = $('remoteDistNote');
  const tempValueEl = $('remoteTempValue');
  const tempNoteEl = $('remoteTempNote');
  const humValueEl = $('remoteHumValue');
  const humNoteEl = $('remoteHumNote');
  const flameCardEl = $('remoteFlameCard');
  const flameStateEl = $('remoteFlameState');
  const flameNoteEl = $('remoteFlameNote');

  const remoteVoiceCard = $('remoteVoiceCard');
  const btnRemoteVoice = $('btnRemoteVoice');
  const remoteVoiceStatus = $('remoteVoiceStatus');
  const remoteVoiceTranscript = $('remoteVoiceTranscript');
  const remoteVoiceToast = $('remoteVoiceToast');

  const expiredTitleEl = $('expiredTitle');
  const expiredMessageEl = $('expiredMessage');
  const btnRemoteRejoin = $('btnRemoteRejoin');

  let guestToken = sessionStorage.getItem(STORAGE_TOKEN_KEY) || '';
  let guestName = sessionStorage.getItem(STORAGE_NAME_KEY) || '';
  let expiresAtMs = 0;
  let pollTimer = null;
  let pollController = null;
  let isPollingGuest = false;
  let guestPollErrors = 0;
  let stateVersion = 0;
  let lastTelemetry = null;
  let currentRemoteLamps = [false, false];
  let tickTimer = null;
  let feedbackTimer = null;
  let isExpired = false;
  let voiceCtrl = null;

  function hapticTap(ms = 12) {
    if (navigator && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(ms);
      } catch (_e) {}
    }
  }

  function formatMmSs(totalSec) {
    const clamped = Math.max(0, Math.floor(Number(totalSec) || 0));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function showStage(stage) {
    if (joinView) joinView.hidden = stage !== 'join';
    if (controlView) controlView.hidden = stage !== 'control';
    if (expiredView) expiredView.hidden = stage !== 'expired';
  }

  function setControlsDisabled(disabled, lockLampToo) {
    const lockAll = Boolean(disabled);
    [btnAuto, btnOpen, btnClose].forEach(btn => {
      if (btn) btn.disabled = lockAll;
    });
    if (lockLampToo || !lockAll) {
      [btnLampAll, btnRemoteVoice].forEach(btn => {
        if (btn) btn.disabled = lockAll;
      });
      document.querySelectorAll('.remote-lamp-tile, .voice-chip').forEach(el => {
        el.disabled = lockAll;
      });
    }
  }

  function showFeedback(message, tone) {
    if (!feedbackEl) return;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackEl.textContent = message;
    feedbackEl.className = 'remote-feedback';
    if (tone === 'warn') feedbackEl.classList.add('is-warn');
    if (tone === 'danger') feedbackEl.classList.add('is-danger');
    feedbackEl.hidden = false;
    feedbackTimer = setTimeout(() => {
      feedbackEl.hidden = true;
    }, 2800);
  }

  async function apiRequest(path, options, timeoutMs = 4000) {
    const rawOpts = options || {};
    const externalSignal = rawOpts.signal || null;
    const controller = externalSignal ? null : new AbortController();
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const opts = Object.assign(
      { cache: 'no-store', credentials: 'same-origin' },
      rawOpts,
      controller ? { signal: controller.signal } : {}
    );
    try {
      const res = await fetch(path, opts);
      let data = null;
      try {
        data = await res.json();
      } catch (_err) {
        data = null;
      }
      return { ok: res.ok, status: res.status, data };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function abortGuestPoll() {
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

  function scheduleGuestPoll(delayMs = POLL_MS) {
    if (pollTimer) clearTimeout(pollTimer);
    if (!isExpired && guestToken) {
      pollTimer = setTimeout(pollGuestStatus, delayMs);
    }
  }

  function stopSessionTimers() {
    abortGuestPoll();
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (voiceCtrl) voiceCtrl.stop();
  }

  function enterExpiredStage(displayName, reason) {
    if (isExpired) return;
    isExpired = true;
    stopSessionTimers();
    setControlsDisabled(true, true);
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
    guestToken = '';
    const who = displayName || guestName || 'Tamu';
    if (expiredTitleEl) {
      expiredTitleEl.textContent = reason === 'revoked' ? 'Sesi telah diakhiri' : 'Waktu Sesi Habis';
    }
    if (expiredMessageEl) {
      expiredMessageEl.textContent = reason === 'revoked'
        ? `Kendali jarak jauh telah diputuskan. Terima kasih sudah mencoba Rumah Joglo, ${who}!`
        : `Terima kasih sudah mencoba Rumah Joglo, ${who}!`;
    }
    showStage('expired');
  }

  function updateCountdown() {
    if (!expiresAtMs || isExpired) return;
    const remSec = Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000));
    if (timerText) timerText.textContent = formatMmSs(remSec);
    if (timerPill) timerPill.classList.toggle('is-warning', remSec > 0 && remSec < 60);
    if (remSec <= 0) {
      enterExpiredStage(guestName, 'timeout');
    }
  }

  function applyDoorBadge(doorMode, isFlame) {
    if (!doorStateEl) return;
    doorStateEl.className = 'door-badge';
    if (isFlame || doorMode === 'EVAKUASI') {
      doorStateEl.textContent = 'Terbuka (Evakuasi)';
      doorStateEl.classList.add('is-danger');
    } else if (doorMode === 'AUTO_CYCLE') {
      doorStateEl.textContent = 'Terbuka (2 dtk)';
      doorStateEl.classList.add('is-open');
    } else if (doorMode === 'TERBUKA') {
      doorStateEl.textContent = 'Terbuka';
      doorStateEl.classList.add('is-open');
    } else {
      doorStateEl.textContent = 'Tertutup';
    }
  }

  function applyRemoteLamps(lampArr) {
    if (!Array.isArray(lampArr) || lampArr.length < 2) return;
    currentRemoteLamps = lampArr.slice(0, 2).map(Boolean);
    const onCount = currentRemoteLamps.filter(Boolean).length;
    const anyOn = onCount > 0;
    if (lampCountEl) {
      lampCountEl.textContent = `${onCount}/2 menyala`;
      lampCountEl.classList.toggle('is-on', anyOn);
    }
    if (btnLampAll) {
      btnLampAll.textContent = anyOn ? 'Matikan semua' : 'Nyalakan semua';
      btnLampAll.classList.toggle('is-on', anyOn);
      btnLampAll.setAttribute('aria-pressed', anyOn ? 'true' : 'false');
    }
    document.querySelectorAll('.remote-lamp-tile[data-lamp-id]').forEach(tile => {
      const idx = Number(tile.getAttribute('data-lamp-id')) - 1;
      if (idx >= 0 && idx < 2) {
        const isOn = currentRemoteLamps[idx];
        tile.classList.toggle('is-on', isOn);
        tile.setAttribute('aria-pressed', isOn ? 'true' : 'false');
        const stateEl = tile.querySelector('.tile-state');
        if (stateEl) stateEl.textContent = isOn ? 'Nyala' : 'Mati';
      }
    });
  }

  function applyTelemetry(d) {
    if (!d) return;
    lastTelemetry = d;
    const isFlame = Boolean(d.flame);

    applyDoorBadge(d.door, isFlame);

    if (tempValueEl) {
      const validTemp = d.tempValid !== false && typeof d.temp === 'number' && !Number.isNaN(d.temp);
      tempValueEl.textContent = validTemp ? d.temp.toFixed(1) : '--';
      if (tempNoteEl) {
        if (!validTemp) tempNoteEl.textContent = 'Menunggu DHT11';
        else if (d.temp >= 33) tempNoteEl.textContent = 'Cukup panas';
        else if (d.temp <= 22) tempNoteEl.textContent = 'Sejuk';
        else tempNoteEl.textContent = 'Normal';
      }
    }

    if (humValueEl) {
      const validHum = d.tempValid !== false && typeof d.humidity === 'number' && !Number.isNaN(d.humidity);
      humValueEl.textContent = validHum ? Math.round(d.humidity) : '--';
      if (humNoteEl) {
        if (!validHum) humNoteEl.textContent = 'Menunggu DHT11';
        else if (d.humidity >= 75) humNoteEl.textContent = 'Lembap';
        else if (d.humidity <= 35) humNoteEl.textContent = 'Kering';
        else humNoteEl.textContent = 'Nyaman';
      }
    }

    if (distValueEl) {
      distValueEl.textContent = typeof d.distance === 'number' && d.distance > 0 ? d.distance : '--';
    }
    if (distNoteEl) {
      const th = typeof d.maxDistance === 'number' && d.maxDistance > 0 ? d.maxDistance : 10;
      if (d.distance <= 0) distNoteEl.textContent = 'Di luar jangkauan';
      else if (d.distance <= th) distNoteEl.textContent = 'Objek terdeteksi';
      else distNoteEl.textContent = `Auto <= ${th} cm`;
    }

    if (flameCardEl && flameStateEl && flameNoteEl) {
      flameCardEl.classList.toggle('is-danger', isFlame);
      flameStateEl.textContent = isFlame ? 'Bahaya!' : 'Aman';
      flameStateEl.className = isFlame ? 'metric-reading flame-danger' : 'metric-reading flame-safe';
      flameNoteEl.textContent = isFlame ? 'Pintu dikunci terbuka' : 'Mode siaga';
    }

    const lampArr = Array.isArray(d.lamps) && d.lamps.length >= 2
      ? d.lamps.slice(0, 2).map(Boolean)
      : (typeof d.lamp === 'boolean' ? [d.lamp, d.lamp] : null);
    if (lampArr) {
      applyRemoteLamps(lampArr);
    }

    setControlsDisabled(isFlame, false);
  }

  async function pollGuestStatus() {
    pollTimer = null;
    if (!guestToken || isExpired || isPollingGuest) return;
    if (document.visibilityState === 'hidden') {
      scheduleGuestPoll(1800);
      return;
    }

    isPollingGuest = true;
    const myVersion = stateVersion;
    const ctrl = new AbortController();
    const pollTimeout = setTimeout(() => ctrl.abort(), 3500);
    pollController = ctrl;
    let nextDelay = POLL_MS;

    try {
      const res = await apiRequest(`/api/status?guestToken=${encodeURIComponent(guestToken)}`, {
        headers: { 'X-Guest-Token': guestToken },
        signal: ctrl.signal,
      }, 3500);
      if (res.status === 401 || res.status === 403 || (res.data && res.data.guestAuthorized === false)) {
        enterExpiredStage(guestName, 'revoked');
        return;
      }
      if (res.ok && res.data) {
        guestPollErrors = 0;
        if (myVersion === stateVersion) {
          if (res.data.guest && typeof res.data.guest.remainingSec === 'number') {
            expiresAtMs = Date.now() + res.data.guest.remainingSec * 1000;
            updateCountdown();
          }
          applyTelemetry(res.data);
        }
      } else {
        guestPollErrors += 1;
        nextDelay = Math.min(3500, Math.round(POLL_MS * Math.pow(1.7, Math.min(4, guestPollErrors))));
      }
    } catch (_err) {
      if (ctrl._cancelledByApp) return;
      guestPollErrors += 1;
      nextDelay = Math.min(3500, Math.round(POLL_MS * Math.pow(1.7, Math.min(4, guestPollErrors))));
    } finally {
      clearTimeout(pollTimeout);
      if (pollController === ctrl) pollController = null;
      isPollingGuest = false;
      if (!isExpired && guestToken && !pollTimer && !ctrl._cancelledByApp) {
        scheduleGuestPoll(nextDelay);
      }
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && guestToken && !isExpired && !isPollingGuest) {
      scheduleGuestPoll(100);
    }
  });

  async function sendGuestControl(path, feedbackFn, optimisticFn) {
    if (!guestToken || isExpired) return false;
    hapticTap();
    abortGuestPoll();
    const myVersion = ++stateVersion;
    const prevTelemetry = lastTelemetry;
    if (typeof optimisticFn === 'function') optimisticFn();

    try {
      const res = await apiRequest(path, {
        headers: { 'X-Guest-Token': guestToken },
      });
      if (res.status === 401 || res.status === 403) {
        enterExpiredStage(guestName, 'revoked');
        return false;
      }
      if (res.status === 429) {
        if (myVersion === stateVersion && prevTelemetry) applyTelemetry(prevTelemetry);
        const wait = (res.data && res.data.retryAfterSec) ? `${res.data.retryAfterSec} dtk` : '2 detik';
        showFeedback(`Tunggu sebentar (jeda ${wait}).`, 'warn');
        showRemoteVoiceToast(`Tunggu sebentar (jeda ${wait})`);
        return false;
      }
      if (res.status === 409) {
        if (myVersion === stateVersion && prevTelemetry) applyTelemetry(prevTelemetry);
        const fireMsg = (res.data && res.data.message) || 'Pintu dikunci oleh mode bahaya api.';
        showFeedback(fireMsg, 'danger');
        showRemoteVoiceToast(fireMsg);
        return false;
      }
      if (res.ok && res.data) {
        if (myVersion === stateVersion) applyTelemetry(res.data);
        if (typeof feedbackFn === 'function') feedbackFn(res.data);
        return true;
      }
      if (myVersion === stateVersion && prevTelemetry) applyTelemetry(prevTelemetry);
      return false;
    } catch (_err) {
      if (myVersion === stateVersion && prevTelemetry) applyTelemetry(prevTelemetry);
      showFeedback('Gagal menghubungi server. Coba lagi.', 'warn');
      return false;
    } finally {
      if (!isExpired && guestToken && myVersion === stateVersion && !pollTimer) {
        scheduleGuestPoll(POLL_MS);
      }
    }
  }

  function sendGuestDoor(action, fromVoice) {
    const suffix = fromVoice ? '&voice=1' : '';
    const optimisticMode = action === 'auto' ? 'AUTO_CYCLE' : (action === 'open' ? 'TERBUKA' : 'TERTUTUP');
    return sendGuestControl(
      `/api/door?action=${encodeURIComponent(action)}${suffix}`,
      () => {
        if (action === 'auto') showFeedback('Membuka pintu selama 2 detik...', '');
        else if (action === 'open') showFeedback('Pintu dibuka penuh.', '');
        else if (action === 'close') showFeedback('Menutup pintu Rumah Joglo.', '');
      },
      () => applyDoorBadge(optimisticMode, false)
    );
  }

  function sendGuestLamp(action, lampId) {
    const id = Number(lampId);
    const hasId = id >= 1 && id <= 2;
    const nextLamps = currentRemoteLamps.slice();
    let explicitAct = action;
    if (hasId) {
      const idx = id - 1;
      const nextOn = action === 'on' ? true : (action === 'off' ? false : !nextLamps[idx]);
      nextLamps[idx] = nextOn;
      explicitAct = nextOn ? 'on' : 'off';
    } else {
      const nextAll = action === 'on' ? true : (action === 'off' ? false : !nextLamps.some(Boolean));
      nextLamps[0] = nextAll;
      nextLamps[1] = nextAll;
      explicitAct = nextAll ? 'on' : 'off';
    }
    const url = hasId
      ? `/api/lamp?id=${id}&action=${encodeURIComponent(explicitAct)}`
      : `/api/lamp?action=${encodeURIComponent(explicitAct)}`;
    return sendGuestControl(
      url,
      data => {
        if (hasId && data && Array.isArray(data.lamps)) {
          showFeedback(data.lamps[id - 1] ? `Lampu ${id} dinyalakan.` : `Lampu ${id} dimatikan.`, '');
        } else {
          showFeedback(data && data.lamp ? 'Semua lampu dinyalakan.' : 'Semua lampu dimatikan.', '');
        }
      },
      () => applyRemoteLamps(nextLamps)
    );
  }

  function enterControlStage(name, remainingSec) {
    isExpired = false;
    guestName = name;
    expiresAtMs = Date.now() + Math.max(1, Number(remainingSec) || 300) * 1000;
    if (remoteGuestName) remoteGuestName.textContent = name;
    setControlsDisabled(false);
    showStage('control');
    updateCountdown();
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(updateCountdown, 1000);
    pollGuestStatus();
  }

  if (joinForm) {
    joinForm.addEventListener('submit', async e => {
      e.preventDefault();
      if (joinError) joinError.hidden = true;
      const rawName = nameInput ? nameInput.value.trim().replace(/\s+/g, ' ') : '';
      if (!rawName || rawName.length > 20) {
        if (joinError) {
          joinError.textContent = 'Nama wajib diisi (maksimal 20 karakter).';
          joinError.hidden = false;
        }
        return;
      }

      if (btnGuestStart) btnGuestStart.disabled = true;
      try {
        const res = await apiRequest('/api/guest/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: rawName }),
        });

        if (res.status === 409 && res.data) {
          const rem = formatMmSs(res.data.remainingSec || 0);
          const holder = res.data.activeGuest || 'tamu lain';
          if (joinError) {
            joinError.textContent = `Rumah Joglo sedang dikendalikan oleh ${holder} (sisa ${rem}). Tunggu giliran ya.`;
            joinError.hidden = false;
          }
          return;
        }

        if (!res.ok || !res.data || !res.data.token) {
          if (joinError) {
            joinError.textContent = (res.data && res.data.message) || 'Gagal memulai sesi tamu.';
            joinError.hidden = false;
          }
          return;
        }

        guestToken = res.data.token;
        guestName = res.data.name || rawName;
        sessionStorage.setItem(STORAGE_TOKEN_KEY, guestToken);
        sessionStorage.setItem(STORAGE_NAME_KEY, guestName);
        enterControlStage(guestName, res.data.remainingSec);
      } catch (_err) {
        if (joinError) {
          joinError.textContent = 'Koneksi ke server terputus. Coba lagi.';
          joinError.hidden = false;
        }
      } finally {
        if (btnGuestStart) btnGuestStart.disabled = false;
      }
    });
  }

  if (btnAuto) btnAuto.addEventListener('click', () => sendGuestDoor('auto'));
  if (btnOpen) btnOpen.addEventListener('click', () => sendGuestDoor('open'));
  if (btnClose) btnClose.addEventListener('click', () => sendGuestDoor('close'));
  if (btnLampAll) btnLampAll.addEventListener('click', () => sendGuestLamp('toggle', null));
  document.querySelectorAll('.remote-lamp-tile[data-lamp-id]').forEach(tile => {
    tile.addEventListener('click', () => {
      const id = Number(tile.getAttribute('data-lamp-id'));
      sendGuestLamp('toggle', id);
    });
  });

  if (btnRemoteRejoin) {
    btnRemoteRejoin.addEventListener('click', () => {
      isExpired = false;
      if (joinError) joinError.hidden = true;
      if (nameInput && guestName) nameInput.value = guestName;
      showStage('join');
    });
  }

  const REMOTE_VOICE_IDLE = 'Ketuk & ucapkan perintah';
  let remoteVoiceResetTimer = null;
  let remoteVoiceToastTimer = null;
  let remoteVoiceToastHideTimer = null;

  function showRemoteVoiceToast(message) {
    if (!remoteVoiceToast || !message) return;
    if (remoteVoiceToastTimer) clearTimeout(remoteVoiceToastTimer);
    if (remoteVoiceToastHideTimer) clearTimeout(remoteVoiceToastHideTimer);
    remoteVoiceToast.textContent = message;
    remoteVoiceToast.hidden = false;
    void remoteVoiceToast.offsetWidth;
    remoteVoiceToast.classList.add('is-visible');
    remoteVoiceToastTimer = setTimeout(() => {
      remoteVoiceToast.classList.remove('is-visible');
      remoteVoiceToastHideTimer = setTimeout(() => {
        remoteVoiceToast.hidden = true;
      }, 240);
    }, 2800);
  }

  function setRemoteVoiceState(mode, statusMsg, transcriptMsg) {
    if (remoteVoiceResetTimer) {
      clearTimeout(remoteVoiceResetTimer);
      remoteVoiceResetTimer = null;
    }
    const listening = mode === 'listening';
    const success = mode === 'success';
    const isError = mode === 'error';
    if (remoteVoiceCard) {
      remoteVoiceCard.classList.toggle('is-listening', listening);
      remoteVoiceCard.classList.toggle('is-success', success);
      remoteVoiceCard.classList.toggle('is-error', isError);
    }
    if (btnRemoteVoice) {
      btnRemoteVoice.classList.toggle('is-listening', listening);
      btnRemoteVoice.classList.toggle('is-success', success);
      btnRemoteVoice.classList.toggle('is-error', isError);
      btnRemoteVoice.setAttribute('aria-pressed', listening ? 'true' : 'false');
    }
    if (remoteVoiceStatus && typeof statusMsg === 'string') {
      remoteVoiceStatus.textContent = statusMsg;
    }
    if (remoteVoiceTranscript && typeof transcriptMsg === 'string') {
      remoteVoiceTranscript.textContent = transcriptMsg;
    }
    if (success) {
      remoteVoiceResetTimer = setTimeout(() => {
        setRemoteVoiceState('idle', REMOTE_VOICE_IDLE, '');
      }, 2000);
    } else if (isError) {
      remoteVoiceResetTimer = setTimeout(() => {
        setRemoteVoiceState('idle', REMOTE_VOICE_IDLE, '');
      }, 3000);
    }
  }

  async function handleRemoteVoicePhrase(phrase) {
    if (isExpired || !guestToken) return;
    const clean = String(phrase || '').trim();
    if (!clean) return;
    const quoted = `"${clean}"`;
    const parsed = window.JogloVoice ? window.JogloVoice.parseCommand(clean) : null;
    if (!parsed || parsed.target !== 'door') {
      setRemoteVoiceState('error', "Perintah tidak dikenali, coba 'Buka pintu'", quoted);
      showRemoteVoiceToast('Ucapkan "Buka pintu", "Tutup pintu", atau "Buka sebentar"');
      showFeedback('Ucapkan "Buka pintu", "Tutup pintu", atau "Buka sebentar".', 'warn');
      return;
    }
    setRemoteVoiceState('idle', parsed.label, quoted);
    const ok = await sendGuestDoor(parsed.action, true);
    if (ok) {
      setRemoteVoiceState('success', parsed.doneLabel || parsed.label, quoted);
    } else {
      setRemoteVoiceState('error', 'Perintah belum terkirim, coba lagi', quoted);
    }
  }

  function ensureRemoteVoiceController() {
    if (voiceCtrl) return voiceCtrl;
    if (!window.isSecureContext || !window.JogloVoice || !window.JogloVoice.isSupported()) {
      return null;
    }
    voiceCtrl = window.JogloVoice.createController({
      onStarting: () => {
        setRemoteVoiceState('listening', 'Menyiapkan mikrofon...', '');
      },
      onStart: () => {
        setRemoteVoiceState('listening', 'Mendengarkan...', '');
      },
      onTranscript: text => {
        if (remoteVoiceTranscript) {
          remoteVoiceTranscript.textContent = `"${text}"`;
        }
      },
      onCommand: (_parsed, rawText) => {
        handleRemoteVoicePhrase(rawText);
      },
      onError: msg => {
        showRemoteVoiceToast(msg);
        setRemoteVoiceState('error', msg, '');
      },
      onEnd: (hadResult, hadError) => {
        if (!hadResult && !hadError) {
          setRemoteVoiceState('idle', REMOTE_VOICE_IDLE, '');
        } else if (remoteVoiceCard && remoteVoiceCard.classList.contains('is-listening')) {
          remoteVoiceCard.classList.remove('is-listening');
          if (btnRemoteVoice) {
            btnRemoteVoice.classList.remove('is-listening');
            btnRemoteVoice.setAttribute('aria-pressed', 'false');
          }
        }
      },
    });
    return voiceCtrl;
  }

  if (remoteVoiceCard) {
    remoteVoiceCard.hidden = false;
    ensureRemoteVoiceController();

    if (btnRemoteVoice) {
      btnRemoteVoice.addEventListener('click', () => {
        if (isExpired) return;
        if (!window.isSecureContext) {
          const msg = 'Mikrofon membutuhkan koneksi HTTPS';
          showRemoteVoiceToast(msg);
          setRemoteVoiceState('error', msg, '');
          return;
        }
        if (!window.JogloVoice || !window.JogloVoice.isSupported()) {
          const msg = 'Browser ini belum mendukung mikrofon suara';
          showRemoteVoiceToast(msg);
          setRemoteVoiceState('error', msg, '');
          return;
        }
        const ctrl = ensureRemoteVoiceController();
        if (ctrl) ctrl.start();
      });
    }
  }

  document.querySelectorAll('.voice-chip[data-voice-phrase]').forEach(chip => {
    chip.addEventListener('click', () => {
      handleRemoteVoicePhrase(chip.getAttribute('data-voice-phrase') || '');
    });
  });

  // Resume existing session on page reload if token is still valid on server
  (async () => {
    if (!guestToken) {
      showStage('join');
      return;
    }
    try {
      const res = await apiRequest(`/api/status?guestToken=${encodeURIComponent(guestToken)}`, {
        headers: { 'X-Guest-Token': guestToken },
      });
      if (res.ok && res.data && res.data.guestAuthorized && res.data.guest && res.data.guest.active) {
        enterControlStage(res.data.guest.name || guestName || 'Tamu', res.data.guest.remainingSec);
        applyTelemetry(res.data);
      } else {
        sessionStorage.removeItem(STORAGE_TOKEN_KEY);
        guestToken = '';
        showStage('join');
      }
    } catch (_err) {
      showStage('join');
    }
  })();
})();
