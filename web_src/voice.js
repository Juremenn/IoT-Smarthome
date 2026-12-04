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
    let starting = false;
    let listening = false;
    let gotResult = false;
    let hadError = false;
    let latestTranscript = '';
    let startWatchdog = null;

    function clearWatchdog() {
      if (startWatchdog) {
        clearTimeout(startWatchdog);
        startWatchdog = null;
      }
    }

    function stop() {
      clearWatchdog();
      if (recognition && (listening || starting)) {
        try {
          recognition.stop();
        } catch (_e) {
          try {
            recognition.abort();
          } catch (_abortErr) {}
          starting = false;
          listening = false;
          recognition = null;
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

      if (starting || listening) {
        stop();
        return false;
      }

      const inst = new Ctor();
      recognition = inst;
      inst.lang = 'id-ID';
      inst.interimResults = true;
      inst.maxAlternatives = 1;
      inst.continuous = false;

      starting = true;
      listening = false;
      gotResult = false;
      hadError = false;
      latestTranscript = '';

      inst.onstart = () => {
        if (recognition !== inst) return;
        clearWatchdog();
        starting = false;
        listening = true;
        if (typeof cb.onStart === 'function') cb.onStart();
      };

      inst.onresult = event => {
        if (recognition !== inst || !event || !event.results) return;
        let fullTranscript = '';
        let isFinal = false;
        for (let i = 0; i < event.results.length; i += 1) {
          const item = event.results[i];
          if (item && item[0] && typeof item[0].transcript === 'string') {
            fullTranscript += (fullTranscript ? ' ' : '') + item[0].transcript;
            if (item.isFinal) isFinal = true;
          }
        }
        const trimmed = fullTranscript.replace(/\s+/g, ' ').trim();
        if (!trimmed) return;
        latestTranscript = trimmed;

        if (typeof cb.onTranscript === 'function') {
          cb.onTranscript(trimmed, isFinal);
        }
        if (isFinal && !gotResult) {
          gotResult = true;
          const parsed = parseCommand(trimmed);
          if (typeof cb.onCommand === 'function') {
            cb.onCommand(parsed, trimmed);
          }
        }
      };

      inst.onerror = event => {
        if (recognition !== inst) return;
        clearWatchdog();
        const code = event && event.error ? event.error : 'unknown';
        let msg = 'Gagal menangkap suara, coba lagi.';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          msg = 'Izin mikrofon ditolak di browser.';
        } else if (code === 'no-speech') {
          msg = 'Suara tidak terdengar, coba ucapkan lagi.';
        } else if (code === 'audio-capture') {
          msg = 'Mikrofon tidak terdeteksi di perangkat ini.';
        } else if (code === 'network') {
          msg = 'Layanan suara butuh koneksi internet aktif.';
        } else if (code === 'language-not-supported') {
          msg = 'Bahasa Indonesia belum didukung di browser ini.';
        } else if (code === 'aborted') {
          starting = false;
          listening = false;
          return;
        }
        hadError = true;
        starting = false;
        listening = false;
        if (typeof cb.onError === 'function') cb.onError(msg, code);
      };

      inst.onend = () => {
        if (recognition !== inst) return;
        clearWatchdog();
        // Flush interim transcript on mobile Chrome/Safari when onend fires without isFinal
        if (!gotResult && !hadError && latestTranscript) {
          gotResult = true;
          const fallbackText = latestTranscript;
          const parsed = parseCommand(fallbackText);
          if (typeof cb.onCommand === 'function') {
            cb.onCommand(parsed, fallbackText);
          }
        }
        const finalHadResult = gotResult;
        const finalHadError = hadError;
        starting = false;
        listening = false;
        recognition = null;
        if (typeof cb.onEnd === 'function') cb.onEnd(finalHadResult, finalHadError);
      };

      if (typeof cb.onStarting === 'function') {
        cb.onStarting();
      }

      startWatchdog = setTimeout(() => {
        if (recognition === inst && starting && !listening) {
          hadError = true;
          starting = false;
          listening = false;
          try {
            inst.abort();
          } catch (_e) {}
          recognition = null;
          if (typeof cb.onError === 'function') {
            cb.onError('Mikrofon tidak merespons, coba ketuk lagi.', 'timeout');
          }
        }
      }, 6000);

      try {
        inst.start();
        return true;
      } catch (_err) {
        clearWatchdog();
        hadError = true;
        starting = false;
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
      isListening: () => listening || starting,
    };
  }

  (typeof window !== 'undefined' ? window : globalThis).JogloVoice = {
    isSupported,
    isRemoteVoiceAllowed,
    parseCommand,
    createController,
  };
})();
