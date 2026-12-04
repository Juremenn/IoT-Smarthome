/**
 * Rumah Joglo - Indonesian Web Speech Recognition & SG90 Door Intent Parser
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

    if (/(sebentar|bentar|sesaat|2\s*detik|dua\s*detik|otomatis|auto|keluar\s*masuk)/.test(clean)) {
      return {
        target: 'door',
        action: 'auto',
        label: 'Membuka 2 detik...',
        doneLabel: 'Pintu dibuka 2 detik',
      };
    }

    if (/(tutup|tutupin|tutupkan|tutuplah|rapat|rapatkan|kunci|kunciin|kuncilah|close)/.test(clean)) {
      return {
        target: 'door',
        action: 'close',
        label: 'Menutup pintu...',
        doneLabel: 'Pintu ditutup',
      };
    }

    if (/(buka|bukain|bukakan|bukalah|terbuka|open)/.test(clean)) {
      return {
        target: 'door',
        action: 'open',
        label: 'Membuka pintu...',
        doneLabel: 'Pintu dibuka',
      };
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
          cb.onError('Browser ini belum mendukung pengenalan suara.', 'unsupported');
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
        let msg = 'Gagal menangkap suara, coba lagi.';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          msg = 'Izin mikrofon ditolak di browser.';
        } else if (code === 'no-speech') {
          msg = 'Suara tidak terdengar, coba ucapkan lagi.';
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
          cb.onError('Mikrofon sedang sibuk, ketuk sekali lagi.', 'busy');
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
