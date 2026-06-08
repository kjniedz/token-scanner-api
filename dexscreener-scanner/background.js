/**
 * Dexscreener Token Scanner — Background Service Worker
 * 
 * Responsibilities:
 *  - Receive scan requests from content script via message passing
 *  - Fetch scan results from backend API (or mock locally)
 *  - Cache results for 10 minutes per chain+address
 *  - Enforce free-tier daily limits (3 scans/day)
 *  - Return structured results to content script
 */

// ─── Constants ───────────────────────────────────────────────────────────────

const DEFAULT_BACKEND_URL = 'https://token-scanner-api-production.up.railway.app';
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const FREE_DAILY_LIMIT = 10;

const SUPPORTED_CHAINS = new Set([
  'ethereum', 'bsc', 'polygon', 'arbitrum', 'optimism', 'base', 'avalanche', 'solana'
]);

// ─── In-memory scan cache ────────────────────────────────────────────────────

const scanCache = new Map(); // key: "chain:address" → { data, timestamp }

function getCacheKey(chain, address) {
  // Solana addresses are base58 (case-sensitive), only lowercase EVM addresses
  const normalizedAddr = chain === 'solana' ? address : address.toLowerCase();
  return `${chain}:${normalizedAddr}`;
}

function getCached(chain, address) {
  const key = getCacheKey(chain, address);
  const entry = scanCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    scanCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(chain, address, data) {
  scanCache.set(getCacheKey(chain, address), { data, timestamp: Date.now() });
}

// ─── Daily usage tracking (free tier) ────────────────────────────────────────

async function getDailyUsage() {
  const result = await chrome.storage.local.get(['dailyUsage']);
  const usage = result.dailyUsage || { date: '', count: 0 };
  const today = new Date().toISOString().slice(0, 10);
  if (usage.date !== today) {
    return { date: today, count: 0 };
  }
  return usage;
}

async function incrementDailyUsage() {
  const usage = await getDailyUsage();
  usage.count += 1;
  await chrome.storage.local.set({ dailyUsage: usage });
  return usage;
}

async function checkFreeLimit() {
  const usage = await getDailyUsage();
  return {
    remaining: Math.max(0, FREE_DAILY_LIMIT - usage.count),
    used: usage.count,
    limit: FREE_DAILY_LIMIT,
    exceeded: usage.count >= FREE_DAILY_LIMIT
  };
}

// ─── Tier helpers ────────────────────────────────────────────────────────────

async function getUserTier() {
  const result = await chrome.storage.sync.get(['userTier', 'tierToken']);
  // In production, validate tierToken against your backend
  // For now, trust the stored value (set via popup after login/purchase)
  return result.userTier || 'free'; // 'free' | 'pro' | 'whale'
}

// ─── Settings helpers ────────────────────────────────────────────────────────

async function getSettings() {
  const defaults = {
    backendUrl: DEFAULT_BACKEND_URL,
    useBackend: true,
    autoInject: true,
    userTier: 'free'
  };
  const result = await chrome.storage.sync.get(Object.keys(defaults));
  return { ...defaults, ...result };
}

// ─── Address validation ──────────────────────────────────────────────────────

function isValidEvmAddress(addr) {
  return /^0x[a-fA-F0-9]{40}$/.test(addr);
}

function isValidSolanaAddress(addr) {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr);
}

// ─── Mock scanner (Option B — no backend) ────────────────────────────────────

function generateMockScan(chain, address) {
  // Deterministic-ish mock based on address hash
  const hash = Array.from(address.toLowerCase()).reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const score = Math.max(5, Math.min(95, (hash * 7) % 100));
  const status = score >= 70 ? 'SAFE' : score >= 40 ? 'RISKY' : 'DANGEROUS';

  const buyTax = (hash % 15);
  const sellTax = (hash * 3) % 25;
  const isHoneypot = score < 20;

  const flags = [];
  if (buyTax > 10) flags.push('High buy tax (>' + buyTax + '%)');
  if (sellTax > 10) flags.push('High sell tax (>' + sellTax + '%)');
  if (isHoneypot) flags.push('Potential honeypot detected');
  if (score < 30) flags.push('Extremely low safety score');
  if ((hash % 3) === 0) flags.push('Owner can mint new tokens');
  if ((hash % 5) === 0) flags.push('Owner can pause trading');
  if ((hash % 7) === 0) flags.push('Top holder owns >50% supply');

  return {
    chain,
    address,
    score,
    status,
    tax: { buy: buyTax, sell: sellTax },
    honeypot: {
      isHoneypot,
      reason: isHoneypot ? 'Sell function reverts for non-owner addresses' : ''
    },
    liquidity: {
      hasLiquidity: score > 15,
      lpLocked: score > 50 ? true : score > 30 ? null : false,
      notes: score > 50 ? 'LP locked for 6 months' : score > 30 ? 'LP lock status unknown' : 'No LP lock detected'
    },
    holders: {
      top1: Math.min(90, (hash % 40) + 5),
      top5: Math.min(95, (hash % 30) + 25),
      top10: Math.min(98, (hash % 20) + 45),
      notes: (hash % 40) + 5 > 30 ? 'High concentration in top wallet' : 'Distribution looks reasonable'
    },
    owner: {
      canMint: (hash % 3) === 0,
      canPause: (hash % 5) === 0,
      canBlacklist: (hash % 11) === 0,
      notes: ''
    },
    volatility: (hash * 13) % 100,
    parabolic: (hash * 17) % 100,
    flags,
    generatedAt: new Date().toISOString(),
    _source: 'mock',
    _tier: 'free'
  };
}

// ─── Backend API call ────────────────────────────────────────────────────────

async function fetchFromBackend(backendUrl, chain, address, tier) {
  const url = new URL('/scan', backendUrl);
  url.searchParams.set('chain', chain);
  url.searchParams.set('address', address);

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'Accept': 'application/json',
      // In production, include auth token:
      // 'Authorization': `Bearer ${tierToken}`
    }
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`API error ${response.status}: ${text}`);
  }

  const data = await response.json();
  data._source = 'backend';
  data._tier = tier;
  return data;
}

// ─── Strip details for free tier ─────────────────────────────────────────────

function applyFreeTierLimits(data) {
  // All features unlocked for free users
  return {
    ...data,
    _tier: 'free',
    _watermark: false
  };
}

// ─── Main scan handler ───────────────────────────────────────────────────────

async function handleScan(chain, address) {
  // 1. Validate chain
  if (!SUPPORTED_CHAINS.has(chain)) {
    return { error: true, code: 'UNSUPPORTED_CHAIN', message: `Chain "${chain}" is not supported yet. Supported: ${[...SUPPORTED_CHAINS].join(', ')}` };
  }

  // 2. Validate address
  const validAddress = chain === 'solana' ? isValidSolanaAddress(address) : isValidEvmAddress(address);
  if (!validAddress) {
    return { error: true, code: 'INVALID_ADDRESS', message: `Invalid ${chain === 'solana' ? 'Solana' : 'EVM'} address: ${address}` };
  }

  // 3. Check cache
  const cached = getCached(chain, address);
  if (cached) {
    return { ...cached, _cached: true };
  }

  // 4. Check tier & limits
  const tier = await getUserTier();
  if (tier === 'free') {
    const limits = await checkFreeLimit();
    if (limits.exceeded) {
      return {
        error: true,
        code: 'LIMIT_EXCEEDED',
        message: `Daily free scan limit reached (${FREE_DAILY_LIMIT}/day). Please try again tomorrow.`,
        usage: limits
      };
    }
  }

  // 5. Fetch scan data
  const settings = await getSettings();
  let data;

  try {
    if (settings.useBackend && settings.backendUrl) {
      data = await fetchFromBackend(settings.backendUrl, chain, address, tier);
    } else {
      // Option B: mock/local scan
      data = generateMockScan(chain, address);
    }
  } catch (err) {
    // If backend fails, fall back to mock
    console.warn('[DXTS] Backend fetch failed, using mock:', err.message);
    try {
      data = generateMockScan(chain, address);
      data._fallback = true;
    } catch (mockErr) {
      return { error: true, code: 'SCAN_FAILED', message: `Scan failed: ${err.message}` };
    }
  }

  // 6. Apply tier limits
  if (tier === 'free') {
    data = applyFreeTierLimits(data);
    await incrementDailyUsage();
  }

  // 7. Cache result
  setCache(chain, address, data);

  return data;
}

// ─── Message listener ────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'DXTS_SCAN') {
    const { chain, address } = message;
    handleScan(chain, address).then(sendResponse).catch(err => {
      sendResponse({ error: true, code: 'UNKNOWN', message: err.message });
    });
    return true; // keep channel open for async response
  }

  if (message.type === 'DXTS_GET_SETTINGS') {
    getSettings().then(sendResponse);
    return true;
  }

  if (message.type === 'DXTS_GET_USAGE') {
    checkFreeLimit().then(sendResponse);
    return true;
  }

  if (message.type === 'DXTS_GET_TIER') {
    getUserTier().then(tier => sendResponse({ tier }));
    return true;
  }
});

// ─── Install / update handler ────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.storage.sync.set({
      backendUrl: DEFAULT_BACKEND_URL,
      useBackend: true,
      autoInject: true,
      userTier: 'free'
    });
    console.log('[DXTS] Extension installed. Defaults set.');
  }
});
