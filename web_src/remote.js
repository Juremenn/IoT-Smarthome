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
  const remoteVoiceStatus = $('remoteVoiceStatus');
  const remoteVoiceTranscript = $('remoteVoiceTranscript');
  const remoteVoiceToast = $('remoteVoiceToast');
  const remoteGuideReaction = $('remoteGuideReaction');
  const remoteReactionText = $('remoteReactionText');
  const btnRemoteReactionClose = $('btnRemoteReactionClose');
  const audioRemoteKirana = $('audioRemoteKirana');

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
    hideRemoteKiranaReply();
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
    pollTimer = null;
    if (!guestToken || isExpired || isPollingGuest) return;
    if (document.visibilityState === 'hidden') {
      scheduleGuestPoll(1800);
      return;
    }

    isPollingGuest = true;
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
        if (res.data.guest && typeof res.data.guest.remainingSec === 'number') {
          expiresAtMs = Date.now() + res.data.guest.remainingSec * 1000;
          updateCountdown();
        }
        applyTelemetry(res.data);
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

  async function sendGuestControl(path, feedbackFn) {
    if (!guestToken || isExpired) return false;
    try {
      const res = await apiRequest(path, {
        headers: { 'X-Guest-Token': guestToken },
      });
      if (res.status === 401 || res.status === 403) {
        enterExpiredStage(guestName, 'revoked');
        return false;
      }
      if (res.status === 429) {
        const wait = (res.data && res.data.retryAfterSec) ? `${res.data.retryAfterSec} dtk` : '2 detik';
        showFeedback(`Tunggu sebentar (jeda ${wait}).`, 'warn');
        showRemoteVoiceToast(`Tunggu sebentar (jeda ${wait})`);
        return false;
      }
      if (res.status === 409) {
        const fireMsg = (res.data && res.data.message) || 'Pintu dikunci oleh mode bahaya api.';
        showFeedback(fireMsg, 'danger');
        showRemoteVoiceToast(fireMsg);
        return false;
      }
      if (res.ok && res.data) {
        applyTelemetry(res.data);
        if (typeof feedbackFn === 'function') feedbackFn(res.data);
        return true;
      }
      return false;
    } catch (_err) {
      showFeedback('Gagal menghubungi server. Coba lagi.', 'warn');
      return false;
    }
  }

  function sendGuestDoor(action, fromVoice) {
    const suffix = fromVoice ? '&voice=1' : '';
    return sendGuestControl(`/api/door?action=${encodeURIComponent(action)}${suffix}`, () => {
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
    abortGuestPoll();
    isExpired = false;
    guestPollErrors = 0;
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
  const REMOTE_VOICE_ERROR_RESET_MS = 3000;
  const REMOTE_TOAST_DURATION_MS = 3000;
  let remoteVoiceResetTimer = null;
  let remoteVoiceToastTimer = null;
  let remoteVoiceToastHideTimer = null;
  let remoteReactionTimer = null;
  let remoteSpeechSafetyTimer = null;
  let isRemoteVoiceThinking = false;

  function setRemoteVoiceLocked(locked) {
    const dis = Boolean(locked);
    if (btnRemoteVoice) btnRemoteVoice.disabled = dis;
    document.querySelectorAll('.voice-chip[data-voice-phrase]').forEach(chip => {
      chip.disabled = dis;
    });
  }

  function stopRemoteKiranaAudio() {
    if (remoteSpeechSafetyTimer) {
      clearTimeout(remoteSpeechSafetyTimer);
      remoteSpeechSafetyTimer = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch (_e) {}
    }
    if (audioRemoteKirana) {
      audioRemoteKirana.pause();
      audioRemoteKirana.currentTime = 0;
    }
    if (remoteGuideReaction) {
      remoteGuideReaction.classList.remove('is-speaking');
    }
  }

  function hideRemoteKiranaReply() {
    if (remoteReactionTimer) {
      clearTimeout(remoteReactionTimer);
      remoteReactionTimer = null;
    }
    stopRemoteKiranaAudio();
    if (remoteGuideReaction) {
      remoteGuideReaction.hidden = true;
    }
  }

  function scheduleRemoteReactionHide(delayMs) {
    if (remoteReactionTimer) clearTimeout(remoteReactionTimer);
    remoteReactionTimer = setTimeout(() => {
      remoteReactionTimer = null;
      hideRemoteKiranaReply();
    }, delayMs || 4500);
  }

  function speakRemoteBrowserFallback(text) {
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

      const finish = () => {
        if (remoteSpeechSafetyTimer) {
          clearTimeout(remoteSpeechSafetyTimer);
          remoteSpeechSafetyTimer = null;
        }
        if (remoteGuideReaction) remoteGuideReaction.classList.remove('is-speaking');
        if (remoteGuideReaction && !remoteGuideReaction.hidden) {
          scheduleRemoteReactionHide(2400);
        }
      };

      utter.onstart = () => {
        if (remoteGuideReaction) remoteGuideReaction.classList.add('is-speaking');
      };
      utter.onend = finish;
      utter.onerror = finish;

      const safetyMs = Math.min(9000, Math.max(4500, text.length * 75));
      remoteSpeechSafetyTimer = setTimeout(finish, safetyMs);
      window.speechSynthesis.speak(utter);
      return true;
    } catch (_err) {
      return false;
    }
  }

  function showRemoteKiranaReply(replyText, audioDataUri) {
    if (!remoteGuideReaction || !remoteReactionText) return;
    const text = String(replyText || '').trim();
    if (!text) return;
    stopRemoteKiranaAudio();
    if (remoteReactionTimer) {
      clearTimeout(remoteReactionTimer);
      remoteReactionTimer = null;
    }
    remoteReactionText.textContent = text;
    remoteGuideReaction.hidden = false;

    if (audioDataUri && audioRemoteKirana) {
      audioRemoteKirana.src = audioDataUri;
      audioRemoteKirana.currentTime = 0;
      const p = audioRemoteKirana.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          remoteGuideReaction.classList.add('is-speaking');
        }).catch(() => {
          remoteGuideReaction.classList.remove('is-speaking');
          if (!speakRemoteBrowserFallback(text)) {
            scheduleRemoteReactionHide(5800);
          }
        });
      }
    } else if (!speakRemoteBrowserFallback(text)) {
      scheduleRemoteReactionHide(5800);
    }
  }

  if (audioRemoteKirana) {
    audioRemoteKirana.addEventListener('ended', () => {
      if (remoteGuideReaction) remoteGuideReaction.classList.remove('is-speaking');
      scheduleRemoteReactionHide(2400);
    });
    audioRemoteKirana.addEventListener('error', () => {
      if (remoteGuideReaction) remoteGuideReaction.classList.remove('is-speaking');
      scheduleRemoteReactionHide(4500);
    });
  }

  if (btnRemoteReactionClose) {
    btnRemoteReactionClose.addEventListener('click', () => hideRemoteKiranaReply());
  }

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && remoteGuideReaction && !remoteGuideReaction.hidden) {
      hideRemoteKiranaReply();
    }
  });

  function hideRemoteVoiceToast() {
    if (!remoteVoiceToast) return;
    if (remoteVoiceToastTimer) {
      clearTimeout(remoteVoiceToastTimer);
      remoteVoiceToastTimer = null;
    }
    if (remoteVoiceToastHideTimer) {
      clearTimeout(remoteVoiceToastHideTimer);
      remoteVoiceToastHideTimer = null;
    }
    remoteVoiceToast.classList.remove('is-visible');
    remoteVoiceToast.hidden = true;
  }

  function showRemoteVoiceToast(message, durationMs = REMOTE_TOAST_DURATION_MS) {
    if (!remoteVoiceToast || !message) return;
    if (remoteVoiceToastTimer) clearTimeout(remoteVoiceToastTimer);
    if (remoteVoiceToastHideTimer) clearTimeout(remoteVoiceToastHideTimer);
    const totalMs = Math.max(800, Number(durationMs) || REMOTE_TOAST_DURATION_MS);
    const fadeOutAtMs = Math.max(400, totalMs - 220);
    remoteVoiceToast.textContent = message;
    remoteVoiceToast.hidden = false;
    void remoteVoiceToast.offsetWidth;
    remoteVoiceToast.classList.add('is-visible');
    remoteVoiceToastTimer = setTimeout(() => {
      remoteVoiceToastTimer = null;
      remoteVoiceToast.classList.remove('is-visible');
    }, fadeOutAtMs);
    remoteVoiceToastHideTimer = setTimeout(() => {
      remoteVoiceToastHideTimer = null;
      remoteVoiceToast.hidden = true;
    }, totalMs);
  }

  function setRemoteVoiceState(mode, statusMsg, transcriptMsg) {
    if (remoteVoiceResetTimer) {
      clearTimeout(remoteVoiceResetTimer);
      remoteVoiceResetTimer = null;
    }
    const listening = mode === 'listening';
    const thinking = mode === 'thinking';
    const success = mode === 'success';
    const isError = mode === 'error';
    if (remoteVoiceCard) {
      remoteVoiceCard.classList.toggle('is-listening', listening);
      remoteVoiceCard.classList.toggle('is-thinking', thinking);
      remoteVoiceCard.classList.toggle('is-success', success);
      remoteVoiceCard.classList.toggle('is-error', isError);
    }
    if (btnRemoteVoice) {
      btnRemoteVoice.classList.toggle('is-listening', listening);
      btnRemoteVoice.classList.toggle('is-thinking', thinking);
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
      }, 2200);
    } else if (isError) {
      remoteVoiceResetTimer = setTimeout(() => {
        setRemoteVoiceState('idle', REMOTE_VOICE_IDLE, '');
      }, REMOTE_VOICE_ERROR_RESET_MS);
    }
  }

  function remoteAiActionLabel(action) {
    if (action === 'open_2s') return 'Pintu dibuka 2 detik';
    if (action === 'open') return 'Pintu dibuka';
    if (action === 'close') return 'Pintu ditutup';
    return 'Kirana Dewi menjawab';
  }

  async function handleRemoteVoicePhrase(phrase) {
    if (isExpired || !guestToken || isRemoteVoiceThinking) return;
    const clean = String(phrase || '').trim();
    if (!clean) return;
    const quoted = `"${clean}"`;

    hideRemoteVoiceToast();
    isRemoteVoiceThinking = true;
    setRemoteVoiceLocked(true);
    setRemoteVoiceState('thinking', 'Kirana Dewi sedang berpikir...', quoted);

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 16000);
      let res;
      try {
        res = await apiRequest('/api/ai/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Guest-Token': guestToken,
          },
          body: JSON.stringify({ message: clean }),
          signal: controller.signal,
        }, 16000);
      } finally {
        clearTimeout(timer);
      }

      if (res.status === 401 || res.status === 403) {
        enterExpiredStage(guestName, 'revoked');
        return;
      }
      if (res.status === 429) {
        const wait = (res.data && res.data.retryAfterSec) ? `${res.data.retryAfterSec} dtk` : '2 detik';
        showFeedback(`Tunggu sebentar (jeda ${wait}).`, 'warn');
        showRemoteVoiceToast(`Tunggu sebentar (jeda ${wait})`);
        setRemoteVoiceState('idle', REMOTE_VOICE_IDLE, '');
        return;
      }
      if (res.ok && res.data && res.data.ok && res.data.reply) {
        if (res.data.status) {
          applyTelemetry(res.data.status);
        }
        const label = res.data.actionExecuted
          ? remoteAiActionLabel(res.data.action)
          : 'Kirana Dewi menjawab';
        const audioSrc = res.data.audio || res.data.audioDataUri || null;
        setRemoteVoiceState('success', label, quoted);
        showRemoteKiranaReply(res.data.reply, audioSrc);
        return;
      }

      // Fallback langsung ke kontrol pintu SG90 bila respons server tidak valid
      const parsed = window.JogloVoice ? window.JogloVoice.parseCommand(clean) : null;
      if (parsed && parsed.target === 'door') {
        const ok = await sendGuestDoor(parsed.action, true);
        if (ok) {
          setRemoteVoiceState('success', parsed.doneLabel || parsed.label, quoted);
        } else {
          setRemoteVoiceState('idle', REMOTE_VOICE_IDLE, '');
        }
        return;
      }

      const errMsg = (res.data && res.data.message)
        || (res.status >= 500
          ? `Server AI sedang sibuk (HTTP ${res.status})`
          : "Perintah tidak dikenali, coba 'Buka pintu'");
      showRemoteVoiceToast(errMsg, REMOTE_TOAST_DURATION_MS);
      setRemoteVoiceState('error', errMsg, quoted);
    } catch (_err) {
      const parsed = window.JogloVoice ? window.JogloVoice.parseCommand(clean) : null;
      if (parsed && parsed.target === 'door') {
        const ok = await sendGuestDoor(parsed.action, true);
        setRemoteVoiceState(ok ? 'success' : 'idle', ok ? (parsed.doneLabel || parsed.label) : REMOTE_VOICE_IDLE, ok ? quoted : '');
      } else {
        showRemoteVoiceToast('Gagal menghubungi Kirana Dewi. Coba lagi.', REMOTE_TOAST_DURATION_MS);
        setRemoteVoiceState('error', 'Koneksi AI terganggu', quoted);
      }
    } finally {
      isRemoteVoiceThinking = false;
      setRemoteVoiceLocked(false);
    }
  }

  if (remoteVoiceCard) {
    remoteVoiceCard.hidden = false;
    const secureOk = Boolean(window.isSecureContext);
    const speechSupported = Boolean(window.JogloVoice && window.JogloVoice.isSupported());

    if (secureOk && speechSupported) {
      voiceCtrl = window.JogloVoice.createController({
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
          setRemoteVoiceState('error', msg, '');
        },
        onEnd: hadResult => {
          if (!hadResult) {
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
    }

    if (btnRemoteVoice) {
      btnRemoteVoice.addEventListener('click', () => {
        if (isExpired) return;
        if (!window.isSecureContext) {
          showRemoteVoiceToast('Mikrofon membutuhkan koneksi HTTPS');
          return;
        }
        if (!window.JogloVoice || !window.JogloVoice.isSupported()) {
          showRemoteVoiceToast('Browser ini belum mendukung mikrofon suara');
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
