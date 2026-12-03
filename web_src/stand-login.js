(() => {
  'use strict';

  const form = document.getElementById('adminLoginForm');
  const pinInput = document.getElementById('adminPinInput');
  const errorBox = document.getElementById('loginError');
  const submitBtn = document.getElementById('btnAdminSubmit');

  function showError(message) {
    if (!errorBox) return;
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  if (form) {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (errorBox) errorBox.hidden = true;
      const pin = pinInput ? pinInput.value.trim() : '';
      if (!pin) {
        showError('PIN wajib diisi.');
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Memeriksa...';
      }

      try {
        const res = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          cache: 'no-store',
          body: JSON.stringify({ pin }),
        });

        let data = null;
        try {
          data = await res.json();
        } catch (_err) {
          data = null;
        }

        if (res.ok && data && data.ok) {
          window.location.replace('/');
          return;
        }

        if (res.status === 429) {
          showError((data && data.message) || 'Terlalu banyak percobaan PIN. Tunggu 1 menit.');
          return;
        }

        showError((data && data.message) || 'PIN tidak valid.');
        if (pinInput) {
          pinInput.value = '';
          pinInput.focus();
        }
      } catch (_err) {
        showError('Gagal menghubungi server. Coba lagi.');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Masuk';
        }
      }
    });
  }
})();
