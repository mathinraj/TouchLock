/* ───────────────────────────────────────────────
   TouchLock – Privacy page
   Shows what is shared and the switch to turn
   usage and error reports on or off.
   ─────────────────────────────────────────────── */

document.addEventListener('DOMContentLoaded', async () => {
  if (await redirectIfLocked()) return;

  const toggle = document.getElementById('toggle-telemetry');
  const msg    = document.getElementById('telemetry-msg');

  if (!telemetryAvailable()) {
    toggle.checked = false;
    toggle.disabled = true;
    showMsg(msg, 'Sharing isn\'t active in this version, so nothing is sent.', 'success');
    return;
  }

  // Usage is only collected when a PostHog key is configured; the page says so only then.
  if (TELEMETRY_CONFIG.posthogKey) {
    document.getElementById('telemetry-label').textContent = 'Share anonymous usage and error reports';
    document.getElementById('usage-item').classList.remove('hidden');
    document.getElementById('turn-off-note').textContent =
      'Turning this off sends one last "turned off" note, then stops sharing and deletes anything waiting to be sent.';
  }

  toggle.checked = (await telemetryChoice()) !== 'denied';

  // setTelemetryConsent runs straight from the click so Firefox can show its prompt.
  toggle.addEventListener('change', () => {
    const wanted = toggle.checked;
    toggle.disabled = true;
    setTelemetryConsent(wanted).then((on) => {
      toggle.checked = on;
      toggle.disabled = false;
      if (wanted && !on) showMsg(msg, 'Firefox didn\'t allow it, so nothing will be shared.', 'error');
      else showMsg(msg, on ? 'Thanks! Sharing is on.' : 'Sharing is off. Nothing more will be sent.', 'success');
    });
  });
});
