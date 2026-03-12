/**
 * Token Scanner — Core Scanning Engine
 * 
 * Aggregates data from:
 *  - GoPlus Security API (EVM chains) — FREE, no key required
 *  - RugCheck.xyz (Solana) — FREE, no key required
 *  - Honeypot.is (EVM backup) — FREE
 * 
 * Normalizes results into a unified response format.
 */

// ─── Chain config ────────────────────────────────────────────────────────

const CHAIN_TO_GOPLUS_ID = {
  ethereum: '1',
  bsc: '56',
  polygon: '137',
  arbitrum: '42161',
  optimism: '10',
  base: '8453',
  avalanche: '43114',
};

const SUPPORTED_CHAINS = new Set([
  'ethereum', 'bsc', 'polygon', 'arbitrum', 'optimism', 'base', 'avalanche', 'solana'
]);

const EVM_CHAINS = new Set([
  'ethereum', 'bsc', 'polygon', 'arbitrum', 'optimism', 'base', 'avalanche'
]);

// ─── Validation ──────────────────────────────────────────────────────────

function isValidEvmAddress(addr) {
  return /^0x[a-fA-F0-9]{40}$/.test(addr);
}

function isValidSolanaAddress(addr) {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr);
}

// ─── Volatility & Parabolic Scoring ──────────────────────────────────────

/**
 * Volatility index (0–100): estimates how erratic/risky the token's
 * trading behavior is, based on contract features and tax levels.
 */
function computeVolatility(d) {
  let v = 0;
  const sell = d.sellTax ?? 0;
  const buy = d.buyTax ?? 0;
  // Tax spread signals manipulated pricing
  const taxSpread = Math.abs(sell - buy);
  if (taxSpread > 15) v += 25;
  else if (taxSpread > 5) v += 12;
  // High combined tax
  if (sell + buy > 20) v += 15;
  else if (sell + buy > 8) v += 6;
  // Contract risk features
  if (d.isHoneypot) v += 20;
  if (d.isProxy) v += 12;
  if (d.externalCall) v += 8;
  if (d.selfDestruct) v += 15;
  if (d.personalSlippageModifiable) v += 10;
  if (d.tradingCooldown) v += 5;
  if (d.antiWhale) v += 3;
  // Solana-specific
  if (d.mintAuthority) v += 10;
  if (d.freezeAuthority) v += 12;
  // RugCheck risk levels (Solana)
  if (d.risks) {
    for (const r of d.risks) {
      const lvl = (r.level || r.severity || '').toLowerCase();
      if (lvl === 'danger' || lvl === 'critical' || lvl === 'high') v += 8;
      else if (lvl === 'warn' || lvl === 'warning' || lvl === 'medium') v += 3;
    }
  }
  return Math.max(0, Math.min(100, Math.round(v)));
}

/**
 * Parabolic index (0–100): estimates likelihood of an unsustainable pump,
 * based on supply concentration, liquidity, and mint capability.
 */
function computeParabolic(d) {
  let p = 0;
  // Extreme holder concentration = easy to pump & dump
  const top1 = d.top1 ?? 0;
  if (top1 > 70) p += 30;
  else if (top1 > 50) p += 20;
  else if (top1 > 30) p += 10;
  // No liquidity or unlocked LP = easy exit scam
  if (!d.hasLiquidity) p += 20;
  else if (d.lpLocked === false && d.lpBurned !== true) p += 12;
  // Mintable supply = infinite inflation
  if (d.isMintable) p += 18;
  // Hidden owner = stealth control
  if (d.hiddenOwner) p += 12;
  // High tax skew (sell >> buy) = dump mechanic
  const sell = d.sellTax ?? 0;
  const buy = d.buyTax ?? 0;
  if (sell > buy + 10) p += 10;
  // RugCheck risk levels (Solana)
  if (d.risks) {
    for (const r of d.risks) {
      const lvl = (r.level || r.severity || '').toLowerCase();
      if (lvl === 'danger' || lvl === 'critical' || lvl === 'high') p += 6;
    }
  }
  return Math.max(0, Math.min(100, Math.round(p)));
}

// ─── GoPlus API (EVM chains) ─────────────────────────────────────────────

async function scanWithGoPlus(chain, address) {
  const chainId = CHAIN_TO_GOPLUS_ID[chain];
  if (!chainId) throw new Error(`GoPlus: unsupported chain ${chain}`);

  const url = `https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${address}`;

  const resp = await fetch(url, {
    headers: {
      'Accept': 'application/json',
      ...(process.env.GOPLUS_API_KEY ? { 'Authorization': process.env.GOPLUS_API_KEY } : {})
    },
    signal: AbortSignal.timeout(12000)
  });

  if (!resp.ok) {
    throw new Error(`GoPlus API returned ${resp.status}`);
  }

  const data = await resp.json();

  if (data.code !== 1 || !data.result) {
    throw new Error(`GoPlus returned error: ${data.message || 'unknown'}`);
  }

  const info = data.result[address.toLowerCase()];
  if (!info) {
    throw new Error('Token not found in GoPlus database');
  }

  return parseGoPlusResult(info, chain, address);
}

function parseGoPlusResult(info, chain, address) {
  // Parse numeric strings from GoPlus ("0" / "1" / null)
  const toBool = (val) => {
    if (val === null || val === undefined || val === '') return null;
    return val === '1' || val === 1 || val === true;
  };

  const toPercent = (val) => {
    if (val === null || val === undefined || val === '') return null;
    const n = parseFloat(val);
    return isNaN(n) ? null : Math.round(n * 100 * 100) / 100; // e.g. 0.05 → 5.00
  };

  const buyTax = toPercent(info.buy_tax);
  const sellTax = toPercent(info.sell_tax);
  const isHoneypot = toBool(info.is_honeypot);
  const isMintable = toBool(info.is_mintable);
  const canPause = toBool(info.transfer_pausable);
  const canBlacklist = toBool(info.is_blacklisted);
  const isOpenSource = toBool(info.is_open_source);
  const isProxy = toBool(info.is_proxy);
  const hasOwner = toBool(info.can_take_back_ownership);
  const hiddenOwner = toBool(info.hidden_owner);
  const externalCall = toBool(info.external_call);
  const selfDestruct = toBool(info.selfdestruct);
  const antiWhale = toBool(info.is_anti_whale);
  const tradingCooldown = toBool(info.trading_cooldown);
  const personalSlippageModifiable = toBool(info.personal_slippage_modifiable);

  // Holders
  let top1 = null, top5 = null, top10 = null;
  if (info.holders && Array.isArray(info.holders)) {
    const sorted = info.holders
      .map(h => parseFloat(h.percent || 0) * 100)
      .sort((a, b) => b - a);
    if (sorted.length >= 1) top1 = Math.round(sorted[0] * 100) / 100;
    if (sorted.length >= 5) top5 = Math.round(sorted.slice(0, 5).reduce((a, b) => a + b, 0) * 100) / 100;
    if (sorted.length >= 10) top10 = Math.round(sorted.slice(0, 10).reduce((a, b) => a + b, 0) * 100) / 100;
  }

  // LP
  const hasLiquidity = info.lp_holders && info.lp_holders.length > 0;
  let lpLocked = null;
  if (info.lp_holders) {
    const locked = info.lp_holders.some(lp =>
      toBool(lp.is_locked) === true || parseFloat(lp.percent || 0) > 0.5
    );
    lpLocked = locked || null;
  }

  // Build flags
  const flags = [];
  if (isHoneypot) flags.push('🚨 Honeypot detected — cannot sell tokens');
  if (buyTax !== null && buyTax > 10) flags.push(`High buy tax: ${buyTax}%`);
  if (sellTax !== null && sellTax > 10) flags.push(`High sell tax: ${sellTax}%`);
  if (sellTax !== null && buyTax !== null && (sellTax > 50 || buyTax > 50)) flags.push('Extreme tax — likely a scam');
  if (isMintable) flags.push('Owner can mint unlimited tokens');
  if (canPause) flags.push('Owner can pause all transfers');
  if (canBlacklist) flags.push('Owner can blacklist wallets');
  if (hasOwner) flags.push('Owner can reclaim ownership');
  if (hiddenOwner) flags.push('Hidden owner detected');
  if (isProxy) flags.push('Proxy contract — code can be changed');
  if (externalCall) flags.push('Contract makes external calls');
  if (selfDestruct) flags.push('Contract has self-destruct function');
  if (!isOpenSource) flags.push('Contract source code not verified');
  if (top1 !== null && top1 > 50) flags.push(`Top holder owns ${top1}% of supply`);
  if (top1 !== null && top1 > 80) flags.push('🚨 Extreme holder concentration');
  if (!hasLiquidity) flags.push('No liquidity detected');
  if (personalSlippageModifiable) flags.push('Owner can modify individual slippage');
  if (tradingCooldown) flags.push('Trading cooldown enabled');

  // Score calculation
  let score = 100;
  if (isHoneypot) score -= 80;
  if (buyTax !== null) score -= Math.min(30, buyTax);
  if (sellTax !== null) score -= Math.min(30, sellTax);
  if (isMintable) score -= 15;
  if (canPause) score -= 15;
  if (canBlacklist) score -= 10;
  if (hasOwner) score -= 10;
  if (hiddenOwner) score -= 15;
  if (isProxy) score -= 10;
  if (!isOpenSource) score -= 10;
  if (top1 !== null && top1 > 50) score -= 15;
  if (!hasLiquidity) score -= 20;
  if (lpLocked === false) score -= 10;
  if (externalCall) score -= 5;
  if (selfDestruct) score -= 20;
  score = Math.max(0, Math.min(100, Math.round(score)));

  const status = score >= 65 ? 'SAFE' : score >= 35 ? 'RISKY' : 'DANGEROUS';

  return {
    chain,
    address,
    score,
    status,
    tax: { buy: buyTax ?? 0, sell: sellTax ?? 0 },
    honeypot: {
      isHoneypot: isHoneypot ?? false,
      reason: isHoneypot ? (info.honeypot_with_same_creator ? 'Creator has deployed other honeypots' : 'Token cannot be sold') : ''
    },
    liquidity: {
      hasLiquidity,
      lpLocked,
      lpBurned: null,
      notes: lpLocked ? 'LP is locked' : hasLiquidity ? 'LP found but lock status unknown' : 'No liquidity pools detected'
    },
    holders: {
      top1,
      top5,
      top10,
      notes: top1 !== null && top1 > 50 ? `Warning: top wallet holds ${top1}%` :
             top1 !== null ? 'Holder distribution analyzed' : 'Holder data unavailable'
    },
    owner: {
      canMint: isMintable ?? false,
      canPause: canPause ?? false,
      canBlacklist: canBlacklist ?? false,
      isProxy: isProxy ?? false,
      isOpenSource: isOpenSource ?? null,
      notes: ''
    },
    flags,
    volatility: computeVolatility({ sellTax, buyTax, isHoneypot, isProxy, externalCall, selfDestruct, personalSlippageModifiable, tradingCooldown, antiWhale }),
    parabolic: computeParabolic({ top1, hasLiquidity, lpLocked, isMintable, hiddenOwner, sellTax, buyTax }),
    generatedAt: new Date().toISOString(),
    _source: 'goplus',
    _chainType: 'evm'
  };
}

// ─── RugCheck.xyz API (Solana) ───────────────────────────────────────────

async function scanWithRugCheck(address) {
  const url = `https://api.rugcheck.xyz/v1/tokens/${address}/report`;

  const resp = await fetch(url, {
    headers: { 'Accept': 'application/json' },
    signal: AbortSignal.timeout(12000)
  });

  if (!resp.ok) {
    throw new Error(`RugCheck API returned ${resp.status}`);
  }

  const data = await resp.json();
  return parseRugCheckResult(data, address);
}

function parseRugCheckResult(data, address) {
  // RugCheck returns a risk score and various checks
  const risks = data.risks || [];
  const topHolders = data.topHolders || [];
  const markets = data.markets || [];

  // Mint authority
  const mintAuthority = data.mintAuthority !== null && data.mintAuthority !== undefined && data.mintAuthority !== '';
  const freezeAuthority = data.freezeAuthority !== null && data.freezeAuthority !== undefined && data.freezeAuthority !== '';

  // Holders
  let top1 = null, top5 = null, top10 = null;
  if (topHolders.length > 0) {
    const percents = topHolders.map(h => (h.pct || h.percentage || 0) * 100);
    if (percents.length >= 1) top1 = Math.round(percents[0] * 100) / 100;
    if (percents.length >= 5) top5 = Math.round(percents.slice(0, 5).reduce((a, b) => a + b, 0) * 100) / 100;
    if (percents.length >= 10) top10 = Math.round(percents.slice(0, 10).reduce((a, b) => a + b, 0) * 100) / 100;
  }

  // LP status
  const hasLiquidity = markets.length > 0;
  let lpBurned = null;
  if (markets.length > 0) {
    lpBurned = markets.some(m => m.lp?.lpLocked === true || (m.lp?.pctBurned && m.lp.pctBurned > 0.5));
  }

  // Flags from RugCheck risks
  const flags = [];
  for (const risk of risks) {
    const level = risk.level || risk.severity || '';
    const name = risk.name || risk.description || 'Unknown risk';

    if (level === 'danger' || level === 'critical' || level === 'high') {
      flags.push(`🚨 ${name}`);
    } else if (level === 'warn' || level === 'warning' || level === 'medium') {
      flags.push(`⚠️ ${name}`);
    } else {
      flags.push(name);
    }
  }

  if (mintAuthority) flags.push('Mint authority NOT revoked — owner can create more tokens');
  if (freezeAuthority) flags.push('Freeze authority NOT revoked — owner can freeze your tokens');
  if (top1 !== null && top1 > 50) flags.push(`Top holder owns ${top1}% of supply`);
  if (!hasLiquidity) flags.push('No liquidity markets found');

  // Score — RugCheck provides its own score sometimes
  let score;
  if (data.score !== undefined && data.score !== null) {
    // RugCheck score is typically 0-1000, normalize to 0-100
    score = Math.round(Math.min(100, Math.max(0, data.score / 10)));
  } else {
    // Calculate our own
    score = 100;
    if (mintAuthority) score -= 25;
    if (freezeAuthority) score -= 20;
    if (top1 !== null && top1 > 50) score -= 20;
    if (!hasLiquidity) score -= 20;
    if (lpBurned === false) score -= 10;
    for (const risk of risks) {
      const level = risk.level || '';
      if (level === 'danger' || level === 'critical') score -= 15;
      else if (level === 'warn' || level === 'warning') score -= 5;
    }
    score = Math.max(0, Math.min(100, Math.round(score)));
  }

  const status = score >= 65 ? 'SAFE' : score >= 35 ? 'RISKY' : 'DANGEROUS';

  return {
    chain: 'solana',
    address,
    score,
    status,
    tax: { buy: 0, sell: 0 }, // Solana SPL tokens don't have built-in tax
    honeypot: {
      isHoneypot: freezeAuthority, // freeze authority is the Solana equivalent
      reason: freezeAuthority ? 'Freeze authority is active — your tokens could be frozen' : ''
    },
    liquidity: {
      hasLiquidity,
      lpLocked: null,
      lpBurned,
      notes: lpBurned ? 'LP tokens burned (good)' : hasLiquidity ? 'LP exists but not burned' : 'No liquidity detected'
    },
    holders: {
      top1,
      top5,
      top10,
      notes: top1 !== null && top1 > 50 ? `Warning: top wallet holds ${top1}%` :
             top1 !== null ? 'Holder distribution analyzed' : 'Holder data unavailable'
    },
    owner: {
      mintAuthority,
      freezeAuthority,
      canMint: mintAuthority,
      canPause: false,
      canBlacklist: freezeAuthority,
      notes: ''
    },
    flags,
    volatility: computeVolatility({ sellTax: 0, buyTax: 0, isHoneypot: freezeAuthority, isProxy: false, externalCall: false, selfDestruct: false, personalSlippageModifiable: false, tradingCooldown: false, antiWhale: false, mintAuthority, freezeAuthority, risks }),
    parabolic: computeParabolic({ top1, hasLiquidity, lpLocked: null, lpBurned, isMintable: mintAuthority, hiddenOwner: false, sellTax: 0, buyTax: 0, risks }),
    generatedAt: new Date().toISOString(),
    _source: 'rugcheck',
    _chainType: 'solana'
  };
}

// ─── Honeypot.is backup (EVM only) ──────────────────────────────────────

async function scanWithHoneypotIs(chain, address) {
  const chainParam = chain === 'bsc' ? '&chainID=56' :
                     chain === 'base' ? '&chainID=8453' :
                     chain === 'polygon' ? '&chainID=137' :
                     chain === 'arbitrum' ? '&chainID=42161' : '';

  const url = `https://api.honeypot.is/v2/IsHoneypot?address=${address}${chainParam}`;

  const resp = await fetch(url, {
    signal: AbortSignal.timeout(10000)
  });

  if (!resp.ok) return null;

  const data = await resp.json();
  return {
    isHoneypot: data.honeypotResult?.isHoneypot ?? null,
    buyTax: data.simulationResult?.buyTax != null ? Math.round(data.simulationResult.buyTax * 100) / 100 : null,
    sellTax: data.simulationResult?.sellTax != null ? Math.round(data.simulationResult.sellTax * 100) / 100 : null,
    reason: data.honeypotResult?.honeypotReason || ''
  };
}

// ─── Free tier data limiting ─────────────────────────────────────────────

function applyFreeTierLimits(data) {
  return {
    ...data,
    _tier: 'free',
    _watermark: true,
    holders: {
      top1: data.holders?.top1 ?? null,
      top5: null,
      top10: null,
      notes: '🔒 Upgrade to Pro for full holder analysis'
    },
    owner: {
      canMint: data.owner?.canMint ?? null,
      mintAuthority: data.owner?.mintAuthority ?? null,
      freezeAuthority: null,
      canPause: null,
      canBlacklist: null,
      isProxy: null,
      isOpenSource: null,
      notes: '🔒 Upgrade to Pro for full owner privilege scan'
    },
    liquidity: {
      hasLiquidity: data.liquidity?.hasLiquidity ?? null,
      lpLocked: null,
      lpBurned: null,
      notes: '🔒 Upgrade to Pro for LP lock details'
    }
  };
}

// ─── Main scan function ──────────────────────────────────────────────────

async function scanToken(chain, address, tier = 'free') {
  const normalizedChain = chain.toLowerCase().trim();

  // Validate chain
  if (!SUPPORTED_CHAINS.has(normalizedChain)) {
    return {
      error: true,
      code: 'UNSUPPORTED_CHAIN',
      message: `Chain "${chain}" is not supported. Supported: ${[...SUPPORTED_CHAINS].join(', ')}`
    };
  }

  // Validate address
  if (normalizedChain === 'solana') {
    if (!isValidSolanaAddress(address)) {
      return { error: true, code: 'INVALID_ADDRESS', message: `Invalid Solana address: ${address}` };
    }
  } else {
    if (!isValidEvmAddress(address)) {
      return { error: true, code: 'INVALID_ADDRESS', message: `Invalid EVM address: ${address}` };
    }
  }

  let result;

  try {
    if (normalizedChain === 'solana') {
      // ── Solana scan
      result = await scanWithRugCheck(address);
    } else {
      // ── EVM scan (GoPlus primary, Honeypot.is backup)
      result = await scanWithGoPlus(normalizedChain, address);

      // Enhance with Honeypot.is data if available
      try {
        const hpData = await scanWithHoneypotIs(normalizedChain, address);
        if (hpData) {
          // Override honeypot status if Honeypot.is has stronger signal
          if (hpData.isHoneypot === true && !result.honeypot.isHoneypot) {
            result.honeypot.isHoneypot = true;
            result.honeypot.reason = hpData.reason || 'Detected by honeypot simulation';
            if (!result.flags.some(f => f.toLowerCase().includes('honeypot'))) {
              result.flags.unshift('🚨 Honeypot detected — cannot sell tokens');
            }
            result.score = Math.max(0, result.score - 40);
            result.status = result.score >= 65 ? 'SAFE' : result.score >= 35 ? 'RISKY' : 'DANGEROUS';
          }
          // Use more accurate tax data from simulation if available
          if (hpData.buyTax !== null) result.tax.buy = hpData.buyTax;
          if (hpData.sellTax !== null) result.tax.sell = hpData.sellTax;
        }
      } catch (hpErr) {
        // Honeypot.is is a backup — don't fail the scan
        console.warn('[SCAN] Honeypot.is backup failed:', hpErr.message);
      }
    }
  } catch (err) {
    console.error(`[SCAN] Primary scan failed for ${normalizedChain}:${address}:`, err.message);
    return {
      error: true,
      code: 'SCAN_FAILED',
      message: `Failed to scan token: ${err.message}`
    };
  }

  // Apply tier limits
  if (tier === 'free') {
    result = applyFreeTierLimits(result);
  } else {
    result._tier = tier;
    result._watermark = false;
  }

  return result;
}

module.exports = { scanToken };
