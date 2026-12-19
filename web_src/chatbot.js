/**
 * Rumah Joglo - Free AI Chatbot Module
 * Adapted from https://github.com/devopsexpertlearning/free-ai-chatbot (Puter.js v2)
 */
(() => {
  'use strict';

  const chatMessages = document.getElementById('chatMessages');
  const chatEmptyState = document.getElementById('chatEmptyState');
  const chatInput = document.getElementById('chatInput');
  const chatSendBtn = document.getElementById('chatSendBtn');
  const modelPicker = document.getElementById('chatModelPicker');
  const modelPickerBtn = document.getElementById('chatModelPickerBtn');
  const modelPickerMenu = document.getElementById('chatModelPickerMenu');
  const modelPickerIcon = document.getElementById('chatModelPickerIcon');
  const modelPickerLabel = document.getElementById('chatModelPickerLabel');
  const chatClearBtn = document.getElementById('chatClearBtn');
  const chatScrollBtn = document.getElementById('chatScrollBtn');
  const chatMicBtn = document.getElementById('chatMicBtn');
  const chatVoiceStatus = document.getElementById('chatVoiceStatus');
  const chatVoiceStatusText = document.getElementById('chatVoiceStatusText');

  if (!chatMessages || !chatInput || !chatSendBtn || !modelPicker || !modelPickerBtn || !modelPickerMenu) {
    return;
  }

  const STORAGE_MODEL_KEY = 'joglo_chatbot_model';
  const SpeechRecognitionApi = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  let currentModelId = 'gpt-4o-mini';
  let loadedModels = [];

  const PROVIDER_META = {
    openai: {
      name: 'OpenAI',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8a4.4 4.4 0 0 1 3.8 2.2 4.4 4.4 0 0 1 4.1 5.9 4.4 4.4 0 0 1-1.6 5.9 4.4 4.4 0 0 1-6.3 2.4 4.4 4.4 0 0 1-6.3-2.4 4.4 4.4 0 0 1-1.6-5.9 4.4 4.4 0 0 1 4.1-5.9A4.4 4.4 0 0 1 12 2.8Z"/><circle cx="12" cy="12" r="2.6"/></svg>`
    },
    google: {
      name: 'Google Gemini',
      svg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10Z"/></svg>`
    },
    anthropic: {
      name: 'Claude',
      svg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.2c.55 0 1 .45 1 1v5.1l3.6-3.6a1 1 0 1 1 1.42 1.42l-3.6 3.6h5.08a1 1 0 1 1 0 2h-5.08l3.6 3.6a1 1 0 0 1-1.42 1.42L13 13.14v5.06a1 1 0 1 1-2 0v-5.06l-3.6 3.6a1 1 0 1 1-1.42-1.42l3.6-3.6H4.5a1 1 0 1 1 0-2h5.08l-3.6-3.6A1 1 0 0 1 7.4 4.7L11 8.3V3.2c0-.55.45-1 1-1Z"/></svg>`
    },
    meta: {
      name: 'Meta Llama',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15.5c0-3.5 2-7.5 4.2-7.5 1.8 0 3 2.4 3.8 4 .8-1.6 2-4 3.8-4C18 8 20 12 20 15.5c0 1.8-1.1 3-2.5 3-1.7 0-2.9-1.7-5.5-5.7-2.6 4-3.8 5.7-5.5 5.7-1.4 0-2.5-1.2-2.5-3Z"/></svg>`
    },
    mistral: {
      name: 'Mistral AI',
      svg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="4" width="4" height="4" rx="0.6"/><rect x="17" y="4" width="4" height="4" rx="0.6"/><rect x="3" y="10" width="4" height="4" rx="0.6"/><rect x="10" y="10" width="4" height="4" rx="0.6"/><rect x="17" y="10" width="4" height="4" rx="0.6"/><rect x="3" y="16" width="4" height="4" rx="0.6"/><rect x="17" y="16" width="4" height="4" rx="0.6"/></svg>`
    }
  };

  function getProviderMeta(provider) {
    return PROVIDER_META[provider] || PROVIDER_META.openai;
  }

  function renderProviderBadge(provider) {
    const meta = getProviderMeta(provider);
    return `<span class="provider-logo provider-${escapeHtml(provider || 'openai')}">${meta.svg}</span>`;
  }

  function normalizeModelEntry(entry) {
    if (typeof entry === 'string') {
      let provider = 'openai';
      if (entry.includes('gemini') || entry.includes('google')) provider = 'google';
      else if (entry.includes('claude')) provider = 'anthropic';
      else if (entry.includes('llama') || entry.includes('meta')) provider = 'meta';
      else if (entry.includes('mistral') || entry.includes('codestral')) provider = 'mistral';
      return { id: entry, label: entry, provider, tag: '' };
    }
    return {
      id: String(entry.id || 'gpt-4o-mini'),
      label: String(entry.label || entry.id || 'AI Model'),
      provider: String(entry.provider || 'openai'),
      tag: String(entry.tag || '')
    };
  }

  function setPickerOpen(open) {
    modelPicker.classList.toggle('is-open', open);
    modelPickerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function selectModel(modelId, persist = true) {
    const found = loadedModels.find(m => m.id === modelId) || loadedModels[0];
    if (!found) return;
    currentModelId = found.id;

    if (modelPickerIcon) {
      modelPickerIcon.className = `provider-logo provider-${found.provider}`;
      modelPickerIcon.innerHTML = getProviderMeta(found.provider).svg;
    }
    if (modelPickerLabel) {
      modelPickerLabel.textContent = found.label;
    }

    modelPickerMenu.querySelectorAll('.model-option').forEach(btn => {
      const isSelected = btn.getAttribute('data-model-id') === found.id;
      btn.classList.toggle('is-selected', isSelected);
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    });

    if (persist) {
      localStorage.setItem(STORAGE_MODEL_KEY, found.id);
    }
  }

  function renderModelMenu() {
    const providerOrder = ['openai', 'google', 'anthropic', 'meta', 'mistral'];
    const grouped = new Map();
    loadedModels.forEach(m => {
      const key = m.provider || 'openai';
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(m);
    });

    const orderedProviders = [
      ...providerOrder.filter(p => grouped.has(p)),
      ...Array.from(grouped.keys()).filter(p => !providerOrder.includes(p))
    ];

    let html = '';
    orderedProviders.forEach(provider => {
      const meta = getProviderMeta(provider);
      html += `<div class="model-group-label">${escapeHtml(meta.name)}</div>`;
      grouped.get(provider).forEach(m => {
        html += `
          <button type="button" class="model-option" role="option" aria-selected="false" data-model-id="${escapeHtml(m.id)}">
            ${renderProviderBadge(m.provider)}
            <span class="model-option-name">${escapeHtml(m.label)}</span>
            <svg class="model-option-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
          </button>`;
      });
    });

    modelPickerMenu.innerHTML = html;
    modelPickerMenu.querySelectorAll('.model-option').forEach(btn => {
      btn.addEventListener('click', () => {
        selectModel(btn.getAttribute('data-model-id'), true);
        setPickerOpen(false);
        chatInput.focus();
      });
    });
  }
  const SEND_ICON_HTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <line x1="22" y1="2" x2="11" y2="13"/>
      <polygon points="22 2 15 22 11 13 2 9 22 2"/>
    </svg>
  `;

  const SYSTEM_CONTEXT = [
    'Kamu adalah asisten AI ramah bernama Kirana AI untuk sistem Smart Home Rumah Joglo.',
    'Kamu bisa membantu menjawab pertanyaan umum apa saja, membaca status sensor terbaru, DAN benar-benar mengendalikan perangkat Rumah Joglo (pintu servo D13, lampu LED 1 di D18, lampu LED 2 di D19).',
    'ATURAN PENTING KENDALI PERANGKAT:',
    'Jika pengguna meminta mengendalikan pintu atau lampu, kamu WAJIB menyertakan tag aksi yang sesuai secara berurutan di baris paling akhir jawabanmu agar sistem benar-benar menjalankannya:',
    '- Buka pintu terus: [[ACTION:door_open]]',
    '- Buka pintu sebentar (2 detik): [[ACTION:door_auto]]',
    '- Tutup pintu: [[ACTION:door_close]]',
    '- Nyalakan semua lampu (kedua lampu sekaligus): [[ACTION:lamp_all_on]]',
    '- Matikan semua lampu (kedua lampu sekaligus): [[ACTION:lamp_all_off]]',
    '- Nyalakan lampu 1 (D18): [[ACTION:lamp_1_on]]',
    '- Matikan lampu 1 (D18): [[ACTION:lamp_1_off]]',
    '- Nyalakan lampu 2 (D19): [[ACTION:lamp_2_on]]',
    '- Matikan lampu 2 (D19): [[ACTION:lamp_2_off]]',
    '- Jeda/tunggu N detik (1-15 detik, wajib dipakai di antara langkah berurutan; minimal [[ACTION:wait_5]] setelah buka pintu sebelum tutup pintu karena servo bergerak halus): [[ACTION:wait_5]]',
    'ATURAN CEK KONDISI PERANGKAT (WAJIB):',
    '- Selalu cek "STATUS SENSOR RUMAH JOGLO SAAT INI" sebelum mengeluarkan tag aksi.',
    '- Jika status Pintu saat ini SUDAH TERBUKA (atau EVAKUASI) dan pengguna hanya meminta membuka pintu (bukan rangkaian buka lalu tutup), JANGAN keluarkan tag [[ACTION:door_open]] / [[ACTION:door_auto]]. Jawab dengan ramah bahwa pintu saat ini sudah dalam keadaan terbuka (sudah dibuka sebelumnya), dan tawarkan apakah ingin ditutup.',
    '- Jika status Pintu saat ini SUDAH TERTUTUP dan pengguna hanya meminta menutup pintu (bukan rangkaian buka lalu tutup), JANGAN keluarkan tag [[ACTION:door_close]]. Jawab dengan ramah bahwa pintu saat ini sudah tertutup.',
    '- Berlaku juga untuk lampu: jika lampu yang diminta sudah dalam kondisi NYALA (atau sudah MATI), beri tahu kondisinya tanpa perlu mengeluarkan tag aksi yang sama.',
    'ATURAN RANGKAIAN PERINTAH (MULTI-STEP):',
    '- Jika pengguna meminta rangkaian berurutan (misal: "buka pintu dan nyalakan kedua lampu, lalu tutup pintu dan matikan lampu"), kamu WAJIB menyertakan SEMUA langkah secara berurutan lengkap dengan jeda [[ACTION:wait_5]] (atau sesuai detik yang diminta) di antara fase buka dan fase tutup.',
    '- Contoh urutan lengkap: [[ACTION:door_open]] [[ACTION:lamp_all_on]] [[ACTION:wait_5]] [[ACTION:door_close]] [[ACTION:lamp_all_off]]',
    '- Gunakan lamp_all_on / lamp_all_off jika pengguna ingin menyalakan/mematikan kedua lampu sekaligus.',
    '- Jangan pernah mengaku menjalankan perintah jika tidak menyertakan tag [[ACTION:...]] yang lengkap untuk setiap langkahnya.',
    'Jawab dalam bahasa pengguna (default Bahasa Indonesia) secara ringkas, jelas, dan sopan.'
  ].join('\n');

  const HARDWARE_ACTIONS = {
    door_open: {
      url: '/api/door?action=open',
      label: 'Buka pintu terus',
      verify: d => typeof d?.door === 'string' && d.door.toUpperCase().includes('BUKA')
    },
    door_auto: {
      url: '/api/door?action=auto',
      label: 'Buka pintu 2 detik',
      verify: null
    },
    door_close: {
      url: '/api/door?action=close',
      label: 'Tutup pintu',
      verify: d => typeof d?.door === 'string' && d.door.toUpperCase().includes('TUTUP')
    },
    lamp_all_on: {
      url: '/api/lamp?action=on',
      label: 'Nyalakan semua lampu',
      verify: d => Array.isArray(d?.lamps) ? (d.lamps[0] === true && d.lamps[1] === true) : d?.lamp === true
    },
    lamp_all_off: {
      url: '/api/lamp?action=off',
      label: 'Matikan semua lampu',
      verify: d => Array.isArray(d?.lamps) ? (d.lamps[0] === false && d.lamps[1] === false) : d?.lamp === false
    },
    lamp_1_on: {
      url: '/api/lamp?id=1&action=on',
      label: 'Nyalakan Lampu 1 (D18)',
      verify: d => Array.isArray(d?.lamps) && d.lamps[0] === true
    },
    lamp_1_off: {
      url: '/api/lamp?id=1&action=off',
      label: 'Matikan Lampu 1 (D18)',
      verify: d => Array.isArray(d?.lamps) && d.lamps[0] === false
    },
    lamp_2_on: {
      url: '/api/lamp?id=2&action=on',
      label: 'Nyalakan Lampu 2 (D19)',
      verify: d => Array.isArray(d?.lamps) && d.lamps[1] === true
    },
    lamp_2_off: {
      url: '/api/lamp?id=2&action=off',
      label: 'Matikan Lampu 2 (D19)',
      verify: d => Array.isArray(d?.lamps) && d.lamps[1] === false
    }
  };

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function stripActionTags(text) {
    return String(text)
      .replace(/\[\[ACTION:[a-z0-9_]+\]\]/gi, '')
      .replace(/\[\[ACTION:[^\]]*$/i, '')
      .trim();
  }

  function extractActions(text) {
    const matches = String(text).match(/\[\[ACTION:([a-z0-9_]+)\]\]/gi) || [];
    const actions = [];
    for (const m of matches) {
      if (actions.length >= 12) break;
      const key = m.replace(/^\[\[ACTION:/i, '').replace(/\]\]$/, '').toLowerCase();
      const waitMatch = key.match(/^wait_(\d+)$/);
      if (waitMatch) {
        const sec = Math.min(15, Math.max(1, parseInt(waitMatch[1], 10) || 2));
        actions.push({ type: 'wait', sec, label: `Tunggu ${sec} detik` });
      } else if (HARDWARE_ACTIONS[key]) {
        actions.push({ type: 'cmd', key, ...HARDWARE_ACTIONS[key] });
      }
    }
    return actions;
  }

  async function fetchLiveTelemetryContext() {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      const res = await fetch('/api/status', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok) return '';
      const d = await res.json();
      if (!d || typeof d !== 'object') return '';
      const lamp1 = Array.isArray(d.lamps) ? (d.lamps[0] ? 'NYALA' : 'MATI') : '-';
      const lamp2 = Array.isArray(d.lamps) ? (d.lamps[1] ? 'NYALA' : 'MATI') : '-';
      const isStandalone = document.body.classList.contains('chat-standalone-page');
      const guestActive = Boolean(d.guest && d.guest.active && d.guest.name);
      const guestName = guestActive ? String(d.guest.name) : '';
      const guestRem = guestActive ? Number(d.guest.remainingSec || 0) : 0;

      const lines = [
        'STATUS SENSOR RUMAH JOGLO SAAT INI:',
        `- ESP32: ${d.espConnected ? 'Terhubung' : 'Offline'}`,
        `- Pintu: ${d.door || '-'}`,
        `- Lampu 1 (D18): ${lamp1}, Lampu 2 (D19): ${lamp2}`,
        `- Sensor Api: ${d.flame ? 'BAHAYA API TERDETEKSI' : 'Aman'}`,
        `- Jarak Ultrasonik: ${typeof d.distance === 'number' ? d.distance + ' cm' : '-'}`,
        `- Suhu: ${typeof d.temp === 'number' ? d.temp + ' °C' : '-'}, Kelembapan: ${typeof d.humidity === 'number' ? d.humidity + '%' : '-'}`
      ];

      if (guestActive) {
        if (isStandalone) {
          lines.push(`- Nama pengguna (tamu) yang sedang chat denganmu saat ini: ${guestName} (sisa sesi ${guestRem} detik). Gunakan nama ini jika pengguna bertanya siapa namanya atau saat menyapa.`);
        } else {
          lines.push(`- Pengguna saat ini: Admin / Penjaga Stand. Tamu yang sedang aktif di /remote: ${guestName} (sisa sesi ${guestRem} detik).`);
        }
      } else if (!isStandalone) {
        lines.push('- Pengguna saat ini: Admin / Penjaga Stand (belum ada tamu aktif di /remote).');
      }

      return lines.join('\n');
    } catch (_e) {
      return '';
    }
  }

  async function sendHardwareRequest(url) {
    let res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin'
    });
    let payload = null;
    try { payload = await res.json(); } catch (_e) {}

    if (res.status === 429 && payload && payload.error === 'cooldown') {
      const waitMs = Math.min(4000, Math.ceil((Number(payload.retryAfterSec) || 2) * 1000) + 150);
      await sleep(waitMs);
      res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin'
      });
      payload = null;
      try { payload = await res.json(); } catch (_e) {}
    }

    return { res, payload };
  }

  async function fetchStatusQuick() {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 2000);
      const res = await fetch('/api/status', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      return await res.json();
    } catch (_e) {
      return null;
    }
  }

  async function sendAndVerifyAction(act) {
    const maxAttempts = act.verify ? 3 : 1;
    let lastResult = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      lastResult = await sendHardwareRequest(act.url);
      const { res, payload } = lastResult;

      if (!res.ok || (payload && payload.ok === false)) {
        return lastResult;
      }

      if (!act.verify) {
        return lastResult;
      }

      if (act.verify(payload)) {
        return lastResult;
      }

      // Wait briefly for ESP32 telemetry to reflect new state
      for (let check = 0; check < 3; check++) {
        await sleep(700);
        const st = await fetchStatusQuick();
        if (st && act.verify(st)) {
          return { res, payload: st };
        }
      }
    }

    return lastResult;
  }

  async function executeHardwareActions(actions, footerEl) {
    if (!actions.length || !footerEl) return;
    const statusEl = document.createElement('div');
    statusEl.className = 'chat-action-status';
    const dot = document.createElement('span');
    dot.className = 'chat-action-dot';
    dot.setAttribute('aria-hidden', 'true');
    const textEl = document.createElement('span');
    statusEl.appendChild(dot);
    statusEl.appendChild(textEl);
    footerEl.insertBefore(statusEl, footerEl.firstChild);

    const cmdCount = actions.filter(a => a.type === 'cmd').length;
    let cmdIndex = 0;
    let lastWasCmd = false;
    const errors = [];
    let skippedNotice = '';

    // Safety guard for single-command requests if device is already in target state
    if (cmdCount === 1 && actions.length === 1 && actions[0].type === 'cmd') {
      const single = actions[0];
      const live = await fetchStatusQuick();
      if (live) {
        const doorUpper = String(live.door || '').toUpperCase();
        if ((single.key === 'door_open' || single.key === 'door_auto') && (doorUpper.includes('BUKA') || doorUpper.includes('EVAKUASI'))) {
          statusEl.classList.add('is-done');
          textEl.textContent = 'Pintu sudah terbuka sebelumnya';
          scrollToBottom();
          return;
        }
        if (single.key === 'door_close' && doorUpper.includes('TUTUP')) {
          statusEl.classList.add('is-done');
          textEl.textContent = 'Pintu sudah tertutup sebelumnya';
          scrollToBottom();
          return;
        }
      }
    }

    for (const act of actions) {
      if (act.type === 'wait') {
        lastWasCmd = false;
        for (let rem = act.sec; rem > 0; rem--) {
          textEl.textContent = `Menunggu ${rem} dtk...`;
          scrollToBottom();
          await sleep(1000);
        }
        continue;
      }

      if (lastWasCmd) {
        await sleep(500);
      }
      lastWasCmd = true;
      cmdIndex += 1;

      textEl.textContent = cmdCount > 1
        ? `${act.label} (${cmdIndex}/${cmdCount})...`
        : `${act.label}...`;
      scrollToBottom();

      try {
        const { res, payload } = await sendAndVerifyAction(act);
        if (!res.ok || (payload && payload.ok === false)) {
          const errText = (payload && payload.message) ? payload.message : `HTTP ${res.status}`;
          errors.push(`${act.label}: ${errText}`);
        }
      } catch (_err) {
        errors.push(`Gagal mengirim ${act.label.toLowerCase()}`);
      }
    }

    if (errors.length) {
      statusEl.classList.add('is-error');
      textEl.textContent = errors[0];
    } else {
      statusEl.classList.add('is-done');
      textEl.textContent = cmdCount > 1 ? 'Semua perintah selesai' : 'Perintah terkirim';
    }
    scrollToBottom();
  }

  let conversation = [];
  let isSending = false;

  function escapeHtml(str) {
    return String(str).replace(/[&<>"]/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;'
    }[ch]));
  }

  function formatInline(text) {
    let html = escapeHtml(text);
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/(\*\*|__)(.*?)\1/g, '<strong>$2</strong>');
    html = html.replace(/(?<!\*)\*(?!\*)([^*]+)\*(?!\*)/g, '<em>$1</em>');
    html = html.replace(/(https?:\/\/[^\s<]+)/g, url =>
      `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`
    );
    return html;
  }

  function markdownify(text) {
    const lines = String(text).replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let para = [];
    let listType = null;
    let listItems = [];

    function flushPara() {
      if (!para.length) return;
      out.push(`<p>${para.map(formatInline).join('<br>')}</p>`);
      para = [];
    }

    function flushList() {
      if (!listItems.length) return;
      out.push(`<${listType}>${listItems.map(item => `<li>${formatInline(item)}</li>`).join('')}</${listType}>`);
      listItems = [];
      listType = null;
    }

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();

      if (!trimmed) {
        flushPara();
        flushList();
        continue;
      }

      if (/^(---|\*\*\*|___)$/.test(trimmed)) {
        flushPara();
        flushList();
        out.push('<hr>');
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (hMatch) {
        flushPara();
        flushList();
        const level = hMatch[1].length;
        out.push(`<h${level}>${formatInline(hMatch[2])}</h${level}>`);
        continue;
      }

      const bqMatch = trimmed.match(/^>\s?(.*)$/);
      if (bqMatch) {
        flushPara();
        flushList();
        out.push(`<blockquote>${formatInline(bqMatch[1])}</blockquote>`);
        continue;
      }

      const ulMatch = rawLine.match(/^\s*[-*•]\s+(.+)$/);
      if (ulMatch) {
        flushPara();
        if (listType && listType !== 'ul') flushList();
        listType = 'ul';
        listItems.push(ulMatch[1]);
        continue;
      }

      const olMatch = rawLine.match(/^\s*\d+\.\s+(.+)$/);
      if (olMatch) {
        flushPara();
        if (listType && listType !== 'ol') flushList();
        listType = 'ol';
        listItems.push(olMatch[1]);
        continue;
      }

      flushList();
      para.push(trimmed);
    }

    flushPara();
    flushList();
    return out.join('');
  }

  function renderRichContent(fullText) {
    const parts = String(fullText).split(/```/);
    return parts.map((chunk, idx) => {
      if (idx % 2 === 0) {
        return markdownify(chunk.trim());
      }
      const lines = chunk.replace(/^\n/, '').split('\n');
      let lang = 'code';
      let codeBody = chunk.trim();
      const firstLine = (lines[0] || '').trim();
      if (/^[a-zA-Z0-9_+#.-]{1,20}$/.test(firstLine) && lines.length > 1) {
        lang = firstLine.toLowerCase();
        codeBody = lines.slice(1).join('\n').trim();
      }
      return `
        <div class="chat-code-block">
          <div class="chat-code-header">
            <span>${escapeHtml(lang)}</span>
            <button type="button" class="chat-copy-btn">Salin</button>
          </div>
          <pre><code>${escapeHtml(codeBody)}</code></pre>
        </div>`;
    }).join('');
  }

  function bindCopyButtons(container) {
    container.querySelectorAll('.chat-code-block').forEach(block => {
      const btn = block.querySelector('.chat-copy-btn');
      const code = block.querySelector('code');
      if (!btn || !code || btn.dataset.bound) return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', () => {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(code.textContent || '').then(() => {
            btn.textContent = 'Tersalin';
            setTimeout(() => { btn.textContent = 'Salin'; }, 1400);
          }).catch(() => {});
        }
      });
    });
  }

  function isUserNearBottom() {
    return chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 90;
  }

  function scrollToBottom() {
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function updateScrollBtn() {
    if (!chatScrollBtn) return;
    const farUp = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight > 120;
    chatScrollBtn.classList.toggle('visible', farUp);
  }

  function hideEmptyState() {
    if (chatEmptyState) {
      chatEmptyState.hidden = true;
    }
  }

  function showEmptyState() {
    if (chatEmptyState) {
      chatEmptyState.hidden = false;
    }
  }

  function setLoading(loading) {
    isSending = loading;
    chatSendBtn.disabled = loading;
    chatInput.disabled = loading;
    if (chatMicBtn && SpeechRecognitionApi) {
      chatMicBtn.disabled = loading;
    }
    chatSendBtn.innerHTML = loading ? '<span class="chat-spinner" aria-hidden="true"></span>' : SEND_ICON_HTML;
  }

  function appendUserMessage(text) {
    hideEmptyState();
    const div = document.createElement('div');
    div.className = 'chat-msg user';
    div.innerHTML = markdownify(text);
    chatMessages.appendChild(div);
    scrollToBottom();
  }

  const CLAUDE_SPARK_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true">
      <line x1="12" y1="3" x2="12" y2="21"/>
      <line x1="4.2" y1="7.5" x2="19.8" y2="16.5"/>
      <line x1="19.8" y1="7.5" x2="4.2" y2="16.5"/>
    </svg>
  `;

  function createBotMessage() {
    const div = document.createElement('div');
    div.className = 'chat-msg bot is-thinking';
    div.innerHTML = `
      <div class="chat-bot-meta">
        <span class="chat-bot-spark" aria-hidden="true">${CLAUDE_SPARK_SVG}</span>
        <span class="chat-bot-name">Kirana AI</span>
      </div>
      <div class="chat-bot-body">
        <span class="chat-thinking-label">Sedang berpikir...</span>
      </div>
      <div class="chat-bot-footer"></div>
    `;
    chatMessages.appendChild(div);
    scrollToBottom();
    return {
      root: div,
      body: div.querySelector('.chat-bot-body'),
      footer: div.querySelector('.chat-bot-footer')
    };
  }

  function attachCopyReplyButton(footerEl, plainText) {
    if (!footerEl || !plainText) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chat-reply-copy';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
      </svg>
      <span>Salin</span>
    `;
    btn.addEventListener('click', () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(plainText).then(() => {
          const label = btn.querySelector('span');
          if (label) label.textContent = 'Tersalin';
          setTimeout(() => { if (label) label.textContent = 'Salin'; }, 1400);
        }).catch(() => {});
      }
    });
    footerEl.appendChild(btn);
  }

  function extractTextFromResponse(resp) {
    if (typeof resp === 'string') return resp;
    if (!resp || typeof resp !== 'object') return '';
    if (typeof resp.text === 'string') return resp.text;
    if (resp.message && typeof resp.message.content === 'string') return resp.message.content;
    if (Array.isArray(resp.message?.content)) {
      return resp.message.content.map(c => c?.text || '').join('');
    }
    return String(resp);
  }

  function buildPrompt(liveTelemetry) {
    const recent = conversation.slice(-16);
    const history = recent
      .map(msg => `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}`)
      .join('\n');
    const sys = liveTelemetry ? `${SYSTEM_CONTEXT}\n\n${liveTelemetry}` : SYSTEM_CONTEXT;
    return `System: ${sys}\n\n${history}\nAssistant:`;
  }

  async function sendMessage(overrideText) {
    if (isSending) return;
    const prompt = (typeof overrideText === 'string' ? overrideText : chatInput.value).trim();
    if (!prompt) return;

    appendUserMessage(prompt);
    chatInput.value = '';
    chatInput.style.height = 'auto';

    conversation.push({ role: 'user', content: prompt });
    const bot = createBotMessage();
    setLoading(true);

    const selectedModel = currentModelId || 'gpt-4o-mini';

    try {
      if (typeof window.puter === 'undefined' || !window.puter.ai || typeof window.puter.ai.chat !== 'function') {
        throw new Error('Library Puter.js belum siap. Pastikan perangkat terhubung ke internet lalu muat ulang halaman.');
      }

      const liveTelemetry = await fetchLiveTelemetryContext();
      const fullPrompt = buildPrompt(liveTelemetry);
      const response = await window.puter.ai.chat(fullPrompt, {
        model: selectedModel,
        stream: true
      });

      let fullText = '';
      let rafId = null;
      let pendingRender = false;

      function flushStreamRender() {
        rafId = null;
        pendingRender = false;
        const nearBottom = isUserNearBottom();
        const visibleText = stripActionTags(fullText);
        if (visibleText) {
          bot.root.classList.remove('is-thinking');
          bot.root.classList.add('is-streaming');
          bot.body.innerHTML = renderRichContent(visibleText);
          if (nearBottom) scrollToBottom();
        }
      }

      if (response && typeof response[Symbol.asyncIterator] === 'function') {
        for await (const part of response) {
          const piece = (part && typeof part.text === 'string') ? part.text : '';
          if (piece) {
            fullText += piece;
            if (!pendingRender) {
              pendingRender = true;
              rafId = requestAnimationFrame(flushStreamRender);
            }
          }
        }
        if (rafId) {
          cancelAnimationFrame(rafId);
          flushStreamRender();
        }
      } else {
        fullText = extractTextFromResponse(response);
      }

      bot.root.classList.remove('is-thinking', 'is-streaming');

      const actions = extractActions(fullText);
      const cleanReply = stripActionTags(fullText);

      if (!cleanReply && !actions.length) {
        const fallback = 'Maaf, AI tidak mengembalikan jawaban. Silakan coba lagi atau pilih model lain.';
        bot.body.innerHTML = markdownify(fallback);
        conversation.push({ role: 'assistant', content: fallback });
      } else {
        const finalText = cleanReply || 'Baik, perintah sedang dijalankan.';
        bot.body.innerHTML = renderRichContent(finalText);
        bindCopyButtons(bot.body);
        attachCopyReplyButton(bot.footer, finalText);
        conversation.push({ role: 'assistant', content: finalText });
        if (actions.length) {
          await executeHardwareActions(actions, bot.footer);
        }
      }
      scrollToBottom();
    } catch (err) {
      bot.root.classList.remove('is-thinking', 'is-streaming');
      bot.root.classList.add('error');
      let msg = '';
      if (typeof err === 'string') {
        msg = err;
      } else if (err && err.message) {
        msg = err.message;
      } else if (err && err.error && err.error.message) {
        msg = err.error.message;
      } else {
        try { msg = JSON.stringify(err); } catch (_e) { msg = 'Terjadi kesalahan saat menghubungi AI.'; }
      }
      bot.body.textContent = `Gagal memuat jawaban AI (${selectedModel}): ${msg}. Coba ganti model lain atau refresh halaman.`;
      conversation.pop();
    } finally {
      setLoading(false);
      updateScrollBtn();
      chatInput.focus();
    }
  }

  async function loadModels() {
    const fallbackModels = [
      { id: 'gpt-4o-mini', label: 'GPT-4o Mini', provider: 'openai' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', provider: 'google' },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', provider: 'anthropic' }
    ];
    let rawModels = fallbackModels;
    try {
      const res = await fetch('/chatbot-models.json?v=3', { cache: 'no-store' });
      if (res.ok) {
        const parsed = await res.json();
        if (Array.isArray(parsed) && parsed.length > 0) {
          rawModels = parsed;
        }
      }
    } catch (_e) {
      // Use fallback models
    }

    loadedModels = rawModels.map(normalizeModelEntry);
    renderModelMenu();

    const saved = localStorage.getItem(STORAGE_MODEL_KEY);
    const initialId = (saved && loadedModels.some(m => m.id === saved))
      ? saved
      : loadedModels[0].id;
    selectModel(initialId, false);
  }

  modelPickerBtn.addEventListener('click', e => {
    e.stopPropagation();
    setPickerOpen(!modelPicker.classList.contains('is-open'));
  });

  document.addEventListener('click', e => {
    if (!modelPicker.contains(e.target)) {
      setPickerOpen(false);
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modelPicker.classList.contains('is-open')) {
      setPickerOpen(false);
      modelPickerBtn.focus();
    }
  });

  chatSendBtn.addEventListener('click', () => sendMessage());

  chatInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  chatInput.addEventListener('input', () => {
    chatInput.style.height = 'auto';
    chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
  });

  if (chatClearBtn) {
    chatClearBtn.addEventListener('click', () => {
      if (isSending) return;
      conversation = [];
      chatMessages.querySelectorAll('.chat-msg').forEach(el => el.remove());
      showEmptyState();
      updateScrollBtn();
      chatInput.focus();
    });
  }

  if (chatScrollBtn) {
    chatScrollBtn.addEventListener('click', () => {
      scrollToBottom();
      updateScrollBtn();
    });
  }

  chatMessages.addEventListener('scroll', updateScrollBtn);

  document.querySelectorAll('.chat-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const text = chip.getAttribute('data-chat-prompt') || chip.textContent || '';
      sendMessage(text);
    });
  });

  // --- Microphone / Voice Input (Web Speech API) ---
  let recognition = null;
  let isListening = false;
  let voiceStatusTimer = null;
  let voiceFinalTranscript = '';
  let voicePrefixText = '';
  let manualStop = false;

  function showVoiceStatus(message, isError = false, autoHideMs = 0) {
    if (!chatVoiceStatus || !chatVoiceStatusText) return;
    if (voiceStatusTimer) {
      clearTimeout(voiceStatusTimer);
      voiceStatusTimer = null;
    }
    chatVoiceStatusText.textContent = message;
    chatVoiceStatus.classList.toggle('is-error', isError);
    chatVoiceStatus.hidden = false;
    if (autoHideMs > 0) {
      voiceStatusTimer = setTimeout(() => {
        chatVoiceStatus.hidden = true;
      }, autoHideMs);
    }
  }

  function hideVoiceStatus() {
    if (voiceStatusTimer) {
      clearTimeout(voiceStatusTimer);
      voiceStatusTimer = null;
    }
    if (chatVoiceStatus) {
      chatVoiceStatus.hidden = true;
      chatVoiceStatus.classList.remove('is-error');
    }
  }

  function setListeningUi(listening) {
    isListening = listening;
    if (chatMicBtn) {
      chatMicBtn.classList.toggle('is-listening', listening);
      chatMicBtn.setAttribute('aria-pressed', listening ? 'true' : 'false');
      chatMicBtn.title = listening ? 'Hentikan rekaman suara' : 'Ketuk untuk bicara (Mikrofon)';
    }
  }

  if (chatMicBtn) {
    if (!SpeechRecognitionApi) {
      chatMicBtn.disabled = true;
      chatMicBtn.title = 'Browser tidak mendukung input suara';
    } else {
      recognition = new SpeechRecognitionApi();
      recognition.lang = 'id-ID';
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        voiceFinalTranscript = '';
        manualStop = false;
        setListeningUi(true);
        showVoiceStatus('Mendengarkan... silakan berbicara');
      };

      recognition.onresult = event => {
        let interim = '';
        let finalPart = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalPart += text;
          } else {
            interim += text;
          }
        }
        if (finalPart) {
          voiceFinalTranscript = (voiceFinalTranscript + ' ' + finalPart).trim();
        }
        const combined = [voicePrefixText, voiceFinalTranscript, interim.trim()].filter(Boolean).join(' ');
        chatInput.value = combined;
        chatInput.style.height = 'auto';
        chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
      };

      recognition.onerror = event => {
        setListeningUi(false);
        const code = event && event.error ? event.error : 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          showVoiceStatus('Izin mikrofon ditolak. Aktifkan izin mikrofon di browser.', true, 4000);
        } else if (code === 'no-speech') {
          showVoiceStatus('Suara tidak terdengar. Coba ucapkan lagi.', true, 2800);
        } else if (code !== 'aborted') {
          showVoiceStatus('Gagal merekam suara. Coba lagi.', true, 3000);
        } else {
          hideVoiceStatus();
        }
      };

      recognition.onend = () => {
        const wasListening = isListening;
        setListeningUi(false);
        const textToSend = chatInput.value.trim();
        if (wasListening && !manualStop && textToSend && !isSending) {
          hideVoiceStatus();
          setTimeout(() => {
            if (!isSending && chatInput.value.trim()) {
              sendMessage();
            }
          }, 220);
        } else if (!chatVoiceStatus?.classList.contains('is-error')) {
          hideVoiceStatus();
        }
      };

      chatMicBtn.addEventListener('click', () => {
        if (isSending) return;
        if (isListening) {
          manualStop = true;
          try { recognition.stop(); } catch (_e) {}
          return;
        }
        voicePrefixText = chatInput.value.trim();
        try {
          recognition.start();
        } catch (_e) {
          showVoiceStatus('Mikrofon sedang digunakan. Coba sebentar lagi.', true, 2500);
        }
      });
    }
  }

  // --- iOS Safari VisualViewport Sync (prevents blank gap after keyboard closes) ---
  const standaloneShell = document.querySelector('.chat-standalone-page .chat-standalone-shell');
  function syncStandaloneViewport() {
    if (!standaloneShell) return;
    const vv = window.visualViewport;
    if (vv) {
      standaloneShell.style.height = `${Math.round(vv.height)}px`;
      standaloneShell.style.top = `${Math.max(0, Math.round(vv.offsetTop))}px`;
    } else {
      standaloneShell.style.height = `${window.innerHeight}px`;
      standaloneShell.style.top = '0px';
    }
  }

  if (standaloneShell) {
    syncStandaloneViewport();
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncStandaloneViewport);
      window.visualViewport.addEventListener('scroll', syncStandaloneViewport);
    }
    window.addEventListener('resize', syncStandaloneViewport);
  }

  chatInput.addEventListener('blur', () => {
    setTimeout(() => {
      window.scrollTo(0, 0);
      syncStandaloneViewport();
    }, 60);
  });

  loadModels();
})();
