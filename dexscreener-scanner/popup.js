/**
 * Dexscreener Token Scanner — Popup Settings Script
 */

const $ = (id) => document.getElementById(id);

const DEFAULTS = {
  backendUrl: 'https://token-scanner-api-production.up.railway.app',
  useBackend: true,
  autoInject: true,
  userTier: 'free'
};

// ─── Load settings ──────────────────────────────────────────────────────

async function loadSettings() {
  const data = await chrome.storage.sync.get(Object.keys(DEFAULTS));
  const settings = { ...DEFAULTS, ...data };

  $('backendUrl').value = settings.backendUrl;
  $('useBackend').checked = settings.useBackend;
  $('autoInject').checked = settings.autoInject;

  updateTierDisplay(settings.userTier);
  await updateUsageDisplay(settings.userTier);
}

// ─── Save settings (debounced) ──────────────────────────────────────────

let saveTimer = null;

function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const settings = {
      backendUrl: $('backendUrl').value.trim() || DEFAULTS.backendUrl,
      useBackend: $('useBackend').checked,
      autoInject: $('autoInject').checked
    };
    await chrome.storage.sync.set(settings);

    const status = $('saveStatus');
    status.classList.add('visible');
    setTimeout(() => status.classList.remove('visible'), 1500);
  }, 400);
}

// ─── Tier display ───────────────────────────────────────────────────────

function updateTierDisplay(tier) {
  const badge = $('tierBadge');

  badge.className = 'tier-badge';
  badge.textContent = tier.toUpperCase();

  if (tier === 'pro') {
    badge.classList.add('tier-pro');
  } else if (tier === 'whale') {
    badge.classList.add('tier-whale');
  } else {
    badge.classList.add('tier-free');
  }
}

async function updateUsageDisplay(tier) {
  const info = $('usageInfo');

  if (tier !== 'free') {
    info.textContent = 'Unlimited scans';
    return;
  }

  try {
    const usage = await chrome.runtime.sendMessage({ type: 'DXTS_GET_USAGE' });
    info.innerHTML = `Today: <strong>${usage.used}</strong> / ${usage.limit} free scans used`;
  } catch (e) {
    info.textContent = 'Could not load usage data';
  }
}

// ─── Event listeners ────────────────────────────────────────────────────

$('backendUrl').addEventListener('input', saveSettings);
$('useBackend').addEventListener('change', saveSettings);
$('autoInject').addEventListener('change', saveSettings);

// "Coming soon" handlers for links with no website yet
function comingSoon() { alert('Coming soon!'); }
$('footerWebsite').addEventListener('click', comingSoon);
$('footerDocs').addEventListener('click', comingSoon);
$('footerSupport').addEventListener('click', comingSoon);

// ─── Init ───────────────────────────────────────────────────────────────

loadSettings();
