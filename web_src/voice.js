/**
 * Rumah Joglo - Shared Indonesian Web Speech Recognition & Command Parser
 */
(() => {
  'use strict';

  function getRecognitionCtor() {
    if (typeof window === 'undefined') return null;
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function isSupported() {
    return Boolean(getRecognitionCtor());
  }

  function isRemoteVoiceAllowed() {
    return Boolean(typeof window !== 'undefined' && window.isSecureContext && isSupported());
  }

  function parseCommand(transcript) {
    const clean = String(transcript || '')
      .toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return null;

    if (/(lampu|penerangan|cahaya|teras)/.test(clean)) {
      let lampId = null;
      const numMatch = clean.match(/\b([1-6])\b/);
      if (numMatch) {
        lampId = Number(numMatch[1]);
      } else if (/\bsatu\b/.test(clean)) lampId = 1;
      else if (/\bdua\b/.test(clean)) lampId = 2;
      else if (/\btiga\b/.test(clean)) lampId = 3;
      else if (/\bempat\b/.test(clean)) lampId = 4;
      else if (/\blima\b/.test(clean)) lampId = 5;
      else if (/\benam\b/.test(clean)) lampId = 6;

      if (/(semua|seluruh|semuanya)/.test(clean)) {
        lampId = null;
      }

      const suffix = lampId ? `Lampu ${lampId}` : 'semua lampu';
      if (/(mati|padam|off|gelap)/.test(clean)) {
        return { target: 'lamp', id: lampId, action: 'off', label: `Matikan ${suffix}` };
      }
      if (/(nyala|hidup|on|terang)/.test(clean)) {
        return { target: 'lamp', id: lampId, action: 'on', label: `Nyalakan ${suffix}` };
      }
      return { target: 'lamp', id: lampId, action: 'toggle', label: `Ubah ${suffix}` };
    }

    if (/(sebentar|2\s*detik|dua\s*detik|otomatis|auto|keluar\s*masuk)/.test(clean)) {
      return { target: 'door', action: 'auto', label: 'Buka 2 detik' };
    }
    if (/(tutup|tutuplah|rapat|kunci)/.test(clean)) {
      return { target: 'door', action: 'close', label: 'Tutup pintu' };
    }
    if (/(buka|bukalah|terbuka)/.test(clean)) {
      return { target: 'door', action: 'open', label: 'Buka terus' };
    }
    return null;
  }

  function createController(callbacks) {
    const cb = callbacks || {};
    const Ctor = getRecognitionCtor();
    let recognition = null;
    let listening = false;
    let gotResult = false;

    function stop() {
      if (recognition && listening) {
        try {
          recognition.stop();
        } catch (_e) {
          // Ignore stop errors if already ended
        }
      }
    }

    function start() {
      if (!Ctor) {
        if (typeof cb.onError === 'function') {
          cb.onError('Browser ini belum mendukung pengenalan suara.');
        }
        return false;
      }

      if (listening) {
        stop();
        return false;
      }

      recognition = new Ctor();
      recognition.lang = 'id-ID';
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.continuous = false;
      gotResult = false;

      recognition.onstart = () => {
        listening = true;
        if (typeof cb.onStart === 'function') cb.onStart();
      };

      recognition.onresult = event => {
        if (!event || !event.results) return;
        let transcript = '';
        let isFinal = false;
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const item = event.results[i];
          if (item && item[0]) {
            transcript += item[0].transcript;
            if (item.isFinal) isFinal = true;
          }
        }
        const trimmed = transcript.trim();
        if (trimmed && typeof cb.onTranscript === 'function') {
          cb.onTranscript(trimmed, isFinal);
        }
        if (isFinal) {
          gotResult = true;
          const parsed = parseCommand(trimmed);
          if (typeof cb.onCommand === 'function') {
            cb.onCommand(parsed, trimmed);
          }
        }
      };

      recognition.onerror = event => {
        const code = event && event.error ? event.error : 'unknown';
        let msg = 'Gagal menangkap suara. Coba ucapkan lagi.';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          msg = 'Izin mikrofon ditolak. Aktifkan akses mikrofon di browser.';
        } else if (code === 'no-speech') {
          msg = 'Tidak ada suara terdengar. Ketuk mikrofon lalu coba lagi.';
        } else if (code === 'audio-capture') {
          msg = 'Mikrofon tidak terdeteksi di perangkat ini.';
        }
        listening = false;
        if (typeof cb.onError === 'function') cb.onError(msg, code);
      };

      recognition.onend = () => {
        const hadResult = gotResult;
        listening = false;
        recognition = null;
        if (typeof cb.onEnd === 'function') cb.onEnd(hadResult);
      };

      try {
        recognition.start();
        return true;
      } catch (_err) {
        listening = false;
        recognition = null;
        if (typeof cb.onError === 'function') {
          cb.onError('Pengenalan suara sedang sibuk. Coba ketuk lagi.');
        }
        return false;
      }
    }

    return {
      start,
      stop,
      isListening: () => listening,
    };
  }

  (typeof window !== 'undefined' ? window : globalThis).JogloVoice = {
    isSupported,
    isRemoteVoiceAllowed,
    parseCommand,
    createController,
  };
})();
