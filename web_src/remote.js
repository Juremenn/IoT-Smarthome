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
  const flameCardEl = $('remoteFlameCard');
  const flameStateEl = $('remoteFlameState');
  const flameNoteEl = $('remoteFlameNote');

  const remoteVoiceCard = $('remoteVoiceCard');
  const btnRemoteVoice = $('btnRemoteVoice');
  const remoteVoiceTag = $('remoteVoiceTag');
  const remoteVoiceStatus = $('remoteVoiceStatus');
  const remoteVoiceTranscript = $('remoteVoiceTranscript');
  const remoteVoiceNote = $('remoteVoiceNote');

  const expiredTitleEl = $('expiredTitle');
  const expiredMessageEl = $('expiredMessage');
  const btnRemoteRejoin = $('btnRemoteRejoin');

  let guestToken = sessionStorage.getItem(STORAGE_TOKEN_KEY) || '';
  let guestName = sessionStorage.getItem(STORAGE_NAME_KEY) || '';
  let expiresAtMs = 0;
  let pollTimer = null;
  let tickTimer = null;
  let feedbackTimer = null;
  let isExpired = false;
  let voiceCtrl = null;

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

  async function apiRequest(path, options) {
    const opts = Object.assign({ cache: 'no-store', credentials: 'same-origin' }, options || {});
    const res = await fetch(path, opts);
    let data = null;
    try {
      data = await res.json();
    } catch (_err) {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  }

  function stopSessionTimers() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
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

  function applyTelemetry(d) {
    if (!d) return;
    const isFlame = Boolean(d.flame);

    if (doorStateEl) {
      doorStateEl.className = 'door-badge';
      if (isFlame || d.door === 'EVAKUASI') {
        doorStateEl.textContent = 'Terbuka (Evakuasi)';
        doorStateEl.classList.add('is-danger');
      } else if (d.door === 'AUTO_CYCLE') {
        doorStateEl.textContent = 'Terbuka (2 dtk)';
        doorStateEl.classList.add('is-open');
      } else if (d.door === 'TERBUKA') {
        doorStateEl.textContent = 'Terbuka';
        doorStateEl.classList.add('is-open');
      } else {
        doorStateEl.textContent = 'Tertutup';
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
      flameStateEl.textContent = isFlame ? 'Bahaya api!' : 'Aman';
      flameStateEl.className = isFlame ? 'flame-danger' : 'flame-safe';
      flameNoteEl.textContent = isFlame ? 'Pintu evakuasi dikunci terbuka' : 'Mode siaga normal';
    }

    const lampArr = Array.isArray(d.lamps) && d.lamps.length >= 2
      ? d.lamps.slice(0, 2).map(Boolean)
      : (typeof d.lamp === 'boolean' ? [d.lamp, d.lamp] : null);
    if (lampArr) {
      const onCount = lampArr.filter(Boolean).length;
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
          const isOn = lampArr[idx];
          tile.classList.toggle('is-on', isOn);
          tile.setAttribute('aria-pressed', isOn ? 'true' : 'false');
          const stateEl = tile.querySelector('.tile-state');
          if (stateEl) stateEl.textContent = isOn ? 'Nyala' : 'Mati';
        }
      });
    }

    setControlsDisabled(isFlame, false);
  }

  async function pollGuestStatus() {
    if (!guestToken || isExpired) return;
    try {
      const res = await apiRequest(`/api/status?guestToken=${encodeURIComponent(guestToken)}`, {
        headers: { 'X-Guest-Token': guestToken },
      });
      if (res.status === 401 || res.status === 403 || (res.data && res.data.guestAuthorized === false)) {
        enterExpiredStage(guestName, 'revoked');
        return;
      }
      if (res.ok && res.data) {
        if (res.data.guest && typeof res.data.guest.remainingSec === 'number') {
          expiresAtMs = Date.now() + res.data.guest.remainingSec * 1000;
          updateCountdown();
        }
        applyTelemetry(res.data);
      }
    } catch (_err) {
      // Keep polling quietly on brief network blip
    } finally {
      if (!isExpired && guestToken) {
        pollTimer = setTimeout(pollGuestStatus, POLL_MS);
      }
    }
  }

  async function sendGuestControl(path, feedbackFn) {
    if (!guestToken || isExpired) return;
    try {
      const res = await apiRequest(path, {
        headers: { 'X-Guest-Token': guestToken },
      });
      if (res.status === 401 || res.status === 403) {
        enterExpiredStage(guestName, 'revoked');
        return;
      }
      if (res.status === 429) {
        const wait = (res.data && res.data.retryAfterSec) ? `${res.data.retryAfterSec} dtk` : '2 detik';
        showFeedback(`Tunggu sebentar (jeda ${wait}).`, 'warn');
        return;
      }
      if (res.status === 409) {
        showFeedback((res.data && res.data.message) || 'Pintu dikunci oleh mode bahaya api.', 'danger');
        return;
      }
      if (res.ok && res.data) {
        applyTelemetry(res.data);
        if (typeof feedbackFn === 'function') feedbackFn(res.data);
      }
    } catch (_err) {
      showFeedback('Gagal menghubungi server. Coba lagi.', 'warn');
    }
  }

  function sendGuestDoor(action) {
    return sendGuestControl(`/api/door?action=${encodeURIComponent(action)}`, () => {
      if (action === 'auto') showFeedback('Membuka pintu selama 2 detik...', '');
      else if (action === 'open') showFeedback('Pintu dibuka penuh.', '');
      else if (action === 'close') showFeedback('Menutup pintu Rumah Joglo.', '');
    });
  }

  function sendGuestLamp(action, lampId) {
    const id = Number(lampId);
    const hasId = id >= 1 && id <= 2;
    const url = hasId
      ? `/api/lamp?id=${id}&action=${encodeURIComponent(action)}`
      : `/api/lamp?action=${encodeURIComponent(action)}`;
    return sendGuestControl(url, data => {
      if (hasId && data && Array.isArray(data.lamps)) {
        showFeedback(data.lamps[id - 1] ? `Lampu ${id} dinyalakan.` : `Lampu ${id} dimatikan.`, '');
      } else {
        showFeedback(data && data.lamp ? 'Semua lampu dinyalakan.' : 'Semua lampu dimatikan.', '');
      }
    });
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

  function showRemoteVoiceNote(message) {
    if (!remoteVoiceNote) return;
    if (message) {
      remoteVoiceNote.textContent = message;
      remoteVoiceNote.hidden = false;
    } else {
      remoteVoiceNote.hidden = true;
    }
  }

  function handleRemoteVoicePhrase(phrase) {
    if (isExpired || !guestToken) return;
    const clean = String(phrase || '').trim();
    if (!clean) return;
    showRemoteVoiceNote('');
    if (remoteVoiceTranscript) {
      remoteVoiceTranscript.textContent = `"${clean}"`;
      remoteVoiceTranscript.hidden = false;
    }
    const parsed = window.JogloVoice ? window.JogloVoice.parseCommand(clean) : null;
    if (!parsed) {
      if (remoteVoiceStatus) remoteVoiceStatus.textContent = 'Perintah tidak dikenali';
      showFeedback('Ucapkan "Buka pintu", "Tutup pintu", atau "Nyalakan lampu".', 'warn');
      return;
    }
    if (remoteVoiceStatus) remoteVoiceStatus.textContent = parsed.label;
    if (parsed.target === 'lamp') {
      sendGuestLamp(parsed.action, parsed.id);
    } else {
      sendGuestDoor(parsed.action);
    }
  }

  // Always show Kontrol Suara card on /remote; explain clearly on non-HTTPS HTTP origins
  if (remoteVoiceCard) {
    remoteVoiceCard.hidden = false;
    const secureOk = Boolean(window.isSecureContext);
    const speechSupported = Boolean(window.JogloVoice && window.JogloVoice.isSupported());

    if (!secureOk) {
      if (remoteVoiceTag) remoteVoiceTag.textContent = 'Perlu HTTPS';
      showRemoteVoiceNote('Kontrol suara membutuhkan koneksi HTTPS');
    } else if (!speechSupported) {
      if (remoteVoiceTag) remoteVoiceTag.textContent = 'Tidak didukung';
    }

    if (secureOk && speechSupported) {
      voiceCtrl = window.JogloVoice.createController({
        onStart: () => {
          showRemoteVoiceNote('');
          if (btnRemoteVoice) {
            btnRemoteVoice.classList.add('is-listening');
            btnRemoteVoice.setAttribute('aria-pressed', 'true');
          }
          if (remoteVoiceTag) remoteVoiceTag.textContent = 'Aktif';
          if (remoteVoiceStatus) remoteVoiceStatus.textContent = 'Mendengarkan...';
          if (remoteVoiceTranscript) remoteVoiceTranscript.hidden = true;
        },
        onTranscript: text => {
          if (remoteVoiceTranscript) {
            remoteVoiceTranscript.textContent = `"${text}"`;
            remoteVoiceTranscript.hidden = false;
          }
        },
        onCommand: (_parsed, rawText) => {
          handleRemoteVoicePhrase(rawText);
        },
        onError: msg => {
          if (btnRemoteVoice) {
            btnRemoteVoice.classList.remove('is-listening');
            btnRemoteVoice.setAttribute('aria-pressed', 'false');
          }
          if (remoteVoiceTag) remoteVoiceTag.textContent = 'id-ID';
          if (remoteVoiceStatus) remoteVoiceStatus.textContent = msg;
        },
        onEnd: hadResult => {
          if (btnRemoteVoice) {
            btnRemoteVoice.classList.remove('is-listening');
            btnRemoteVoice.setAttribute('aria-pressed', 'false');
          }
          if (remoteVoiceTag) remoteVoiceTag.textContent = 'id-ID';
          if (!hadResult && remoteVoiceStatus && remoteVoiceStatus.textContent === 'Mendengarkan...') {
            remoteVoiceStatus.textContent = 'Ketuk & ucapkan perintah pintu atau lampu';
          }
        },
      });
    }

    if (btnRemoteVoice) {
      btnRemoteVoice.addEventListener('click', () => {
        if (isExpired) return;
        if (!window.isSecureContext) {
          if (remoteVoiceStatus) remoteVoiceStatus.textContent = 'Mikrofon diblokir di HTTP';
          showRemoteVoiceNote('Kontrol suara membutuhkan koneksi HTTPS');
          return;
        }
        if (!window.JogloVoice || !window.JogloVoice.isSupported()) {
          showRemoteVoiceNote('Browser ini tidak mendukung Web Speech API');
          return;
        }
        if (voiceCtrl) voiceCtrl.start();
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
