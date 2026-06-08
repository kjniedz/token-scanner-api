/**
 * Dexscreener Token Scanner — Content Script
 *
 * Runs on dexscreener.com token/pair pages.
 *  - Injects a "Scan Token" button near the token header
 *  - Extracts chain + token address from URL or DOM
 *  - Sends scan request to background service worker
 *  - Renders results in a slide-out side panel
 */

(function () {
  'use strict';

  // Prevent double injection
  if (window.__DXTS_INJECTED__) return;
  window.__DXTS_INJECTED__ = true;

  // ─── Constants ───────────────────────────────────────────────────────────

  const SUPPORTED_CHAINS = new Set([
    'ethereum', 'bsc', 'polygon', 'arbitrum', 'optimism', 'base', 'avalanche', 'solana'
  ]);

  const CHAIN_ALIASES = {
    eth: 'ethereum', ether: 'ethereum',
    binance: 'bsc', 'binance-smart-chain': 'bsc', bnb: 'bsc',
    matic: 'polygon', poly: 'polygon',
    arb: 'arbitrum', 'arbitrum-one': 'arbitrum',
    op: 'optimism',
    avax: 'avalanche', 'avalanche-c': 'avalanche',
    // Dexscreener sometimes uses these
    solana: 'solana', sol: 'solana',
  };

  const EXPLORER_CHAIN_MAP = {
    'etherscan.io': 'ethereum',
    'bscscan.com': 'bsc',
    'polygonscan.com': 'polygon',
    'arbiscan.io': 'arbitrum',
    'optimistic.etherscan.io': 'optimism',
    'basescan.org': 'base',
    'snowtrace.io': 'avalanche',
    'snowscan.xyz': 'avalanche',
    'solscan.io': 'solana',
    'explorer.solana.com': 'solana',
  };

  // ─── SVG Icons ───────────────────────────────────────────────────────────

  const ICONS = {
    shield: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
    scan: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`,
    close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    chevronDown: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
    copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
    link: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`,
    flag: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>`,
    alertTriangle: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
    lock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
    crown: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7z"/><path d="M3 20h18"/></svg>`,
    droplets: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z"/><path d="M12.56 14.1c1.93 0 3.5-1.6 3.5-3.57 0-1.02-.5-1.99-1.5-2.81S12.86 5.84 12.56 4.5c-.3 1.34-1 2.5-2 3.22s-1.5 1.79-1.5 2.81c0 1.97 1.57 3.57 3.5 3.57z"/></svg>`,
    users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    key: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>`,
    star: `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01L12 2z"/></svg>`,
  };

  // ─── Token Extraction ────────────────────────────────────────────────────

  function normalizeChain(raw) {
    if (!raw) return null;
    const lower = raw.toLowerCase().trim();
    if (SUPPORTED_CHAINS.has(lower)) return lower;
    if (CHAIN_ALIASES[lower]) return CHAIN_ALIASES[lower];
    return lower; // return as-is; validation happens later
  }

  function isValidEvmAddress(addr) {
    return /^0x[a-fA-F0-9]{40}$/.test(addr);
  }

  function isValidSolanaAddress(addr) {
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr);
  }

  function isValidAddress(addr) {
    return isValidEvmAddress(addr) || isValidSolanaAddress(addr);
  }

  /** Strategy 1: Parse URL pathname */
  function extractFromUrl() {
    const path = window.location.pathname;
    // Patterns: /<chain>/0x... (EVM) or /<chain>/<base58addr> (Solana)
    const pathParts = path.split('/').filter(Boolean);
    if (pathParts.length >= 2) {
      const possibleChain = normalizeChain(pathParts[0]);
      // Check if second part looks like a valid address (EVM or Solana)
      if (isValidAddress(pathParts[1])) {
        return { chain: possibleChain, address: pathParts[1] };
      }
      // Return chain at least; address will come from DOM
      return { chain: possibleChain, address: null };
    }
    return { chain: null, address: null };
  }

  /** Strategy 2: Search DOM for explorer link containing token address */
  function extractFromDom() {
    const links = document.querySelectorAll('a[href]');
    for (const link of links) {
      const href = link.href || '';
      // Check if this links to a block explorer
      for (const [domain, chain] of Object.entries(EXPLORER_CHAIN_MAP)) {
        if (href.includes(domain)) {
          // Try EVM address first
          const evmMatch = href.match(/(0x[a-fA-F0-9]{40})/);
          if (evmMatch) {
            return { chain, address: evmMatch[1] };
          }
          // Try Solana base58 address (last path segment)
          const solMatch = href.match(/\/([1-9A-HJ-NP-Za-km-z]{32,44})(?:[?#]|$)/);
          if (solMatch && chain === 'solana') {
            return { chain, address: solMatch[1] };
          }
        }
      }
    }
    // Fallback: look for any 0x address in visible text
    const allText = document.body.innerText || '';
    const addrMatch = allText.match(/(0x[a-fA-F0-9]{40})/);
    if (addrMatch) {
      return { chain: null, address: addrMatch[1] };
    }
    return { chain: null, address: null };
  }

  function extractTokenInfo() {
    // Strategy 1: URL
    let info = extractFromUrl();

    // For Solana, URL typically contains the pair/pool address, not the token mint.
    // Rugcheck needs the token mint, so prefer DOM-extracted address from explorer links.
    if (info.chain === 'solana') {
      const domInfo = extractFromDom();
      if (domInfo.address) {
        info.address = domInfo.address;
      }
    }

    // Strategy 2: DOM fallback for missing address
    if (!info.address) {
      const domInfo = extractFromDom();
      if (!info.chain && domInfo.chain) info.chain = domInfo.chain;
      if (!info.address && domInfo.address) info.address = domInfo.address;
    }

    // Final chain fallback from DOM if URL didn't give us one
    if (!info.chain && info.address) {
      const domInfo = extractFromDom();
      if (domInfo.chain) info.chain = domInfo.chain;
    }

    return info;
  }

  // ─── Panel Rendering ─────────────────────────────────────────────────────

  let panelEl = null;
  let overlayEl = null;
  let toastEl = null;

  function ensurePanelShell() {
    if (panelEl) return;

    // Overlay
    overlayEl = document.createElement('div');
    overlayEl.className = 'dxts-overlay';
    overlayEl.addEventListener('click', closePanel);
    document.body.appendChild(overlayEl);

    // Panel
    panelEl = document.createElement('div');
    panelEl.className = 'dxts-panel';
    panelEl.innerHTML = `
      <div class="dxts-panel-header">
        <div class="dxts-panel-title">${ICONS.shield} Token Scanner</div>
        <button class="dxts-close-btn" title="Close">${ICONS.close}</button>
      </div>
      <div class="dxts-panel-body"></div>
    `;
    panelEl.querySelector('.dxts-close-btn').addEventListener('click', closePanel);
    document.body.appendChild(panelEl);

    // Toast
    toastEl = document.createElement('div');
    toastEl.className = 'dxts-toast';
    document.body.appendChild(toastEl);
  }

  function openPanel() {
    ensurePanelShell();
    requestAnimationFrame(() => {
      overlayEl.classList.add('dxts-visible');
      panelEl.classList.add('dxts-open');
    });
  }

  function closePanel() {
    if (panelEl) panelEl.classList.remove('dxts-open');
    if (overlayEl) overlayEl.classList.remove('dxts-visible');
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('dxts-show');
    setTimeout(() => toastEl.classList.remove('dxts-show'), 2200);
  }

  function setPanelContent(html) {
    ensurePanelShell();
    panelEl.querySelector('.dxts-panel-body').innerHTML = html;
  }

  function showLoading() {
    setPanelContent(`
      <div class="dxts-loading-state">
        <div class="dxts-loading-pulse"></div>
        <div class="dxts-loading-text">Scanning token…</div>
      </div>
    `);
    openPanel();
  }

  function showError(title, msg) {
    setPanelContent(`
      <div class="dxts-error">
        <div class="dxts-error-icon">${ICONS.alertTriangle}</div>
        <div class="dxts-error-title">${escHtml(title)}</div>
        <div class="dxts-error-msg">${escHtml(msg)}</div>
      </div>
    `);
    // Remove any existing footer
    const oldFooter = panelEl.querySelector('.dxts-panel-footer');
    if (oldFooter) oldFooter.remove();
    const oldWm = panelEl.querySelector('.dxts-watermark');
    if (oldWm) oldWm.remove();
    openPanel();
  }

  function escHtml(s) {
    const div = document.createElement('div');
    div.textContent = s;
    return div.innerHTML;
  }

  // ─── Render Scan Results ─────────────────────────────────────────────────

  function getStatusClass(status) {
    const s = (status || '').toLowerCase();
    if (s === 'safe') return 'safe';
    if (s === 'risky') return 'risky';
    return 'dangerous';
  }

  function boolIndicator(val, invertDanger) {
    if (val === null || val === undefined) return `<span class="dxts-bool-unknown">—</span>`;
    const isDanger = invertDanger ? !val : val;
    const cls = isDanger ? 'dxts-bool-yes' : 'dxts-bool-no';
    const label = val ? 'Yes' : 'No';
    return `<span class="${cls}">${label}</span>`;
  }

  function taxColor(pct) {
    if (pct <= 3) return 'var(--dxts-green)';
    if (pct <= 10) return 'var(--dxts-yellow)';
    return 'var(--dxts-red)';
  }

  /**
   * Compute Rug Pull Probability (0–100) from scan data.
   * Factors: safety score, honeypot, taxes, liquidity lock, holder concentration,
   * owner privileges, volatility, and parabolic activity.
   */
  function computeRugProbability(data) {
    let prob = 0;

    // Inverse of safety score contributes up to 30 pts
    if (data.score != null) prob += Math.round((100 - data.score) * 0.30);

    // Honeypot is a huge red flag
    if (data.honeypot?.isHoneypot) prob += 25;

    // High sell tax (>10%) adds risk
    const sellTax = data.tax?.sell ?? 0;
    if (sellTax > 10) prob += Math.min(15, Math.round(sellTax * 0.6));

    // No liquidity or LP not locked
    if (data.liquidity?.hasLiquidity === false) prob += 15;
    else if (data.liquidity?.lpLocked === false) prob += 10;
    else if (data.liquidity?.lpLocked === null) prob += 5;

    // Top holder owns a huge chunk
    const top1 = data.holders?.top1 ?? 0;
    if (top1 > 50) prob += 15;
    else if (top1 > 30) prob += 8;
    else if (top1 > 20) prob += 4;

    // Owner can mint = inflation risk
    if (data.owner?.canMint) prob += 8;
    if (data.owner?.canPause) prob += 5;
    if (data.owner?.canBlacklist) prob += 4;

    // Volatility (0–100 scale from backend/mock)
    const vol = data.volatility ?? 0;
    if (vol > 80) prob += 8;
    else if (vol > 50) prob += 4;

    // Parabolic activity (0–100 scale)
    const para = data.parabolic ?? 0;
    if (para > 80) prob += 8;
    else if (para > 50) prob += 4;

    return Math.max(0, Math.min(100, prob));
  }

  function rugProbColor(pct) {
    if (pct <= 25) return 'var(--dxts-green)';
    if (pct <= 50) return 'var(--dxts-yellow)';
    if (pct <= 75) return 'var(--dxts-orange)';
    return 'var(--dxts-red)';
  }

  function rugProbLabel(pct) {
    if (pct <= 25) return 'Low Risk';
    if (pct <= 50) return 'Moderate';
    if (pct <= 75) return 'High Risk';
    return 'Extreme';
  }

  function renderResults(data) {
    const sc = getStatusClass(data.status);
    const circumference = 2 * Math.PI * 42;
    const dashOffset = circumference - (data.score / 100) * circumference;

    let html = '';

    // ── Score Hero
    html += `
      <div class="dxts-score-hero">
        <div class="dxts-score-ring">
          <svg viewBox="0 0 100 100">
            <circle class="dxts-score-ring-bg" cx="50" cy="50" r="42"/>
            <circle class="dxts-score-ring-fill dxts-stroke-${sc}" cx="50" cy="50" r="42"
              stroke-dasharray="${circumference}"
              stroke-dashoffset="${dashOffset}"/>
          </svg>
          <div class="dxts-score-number dxts-color-${sc}">${data.score}</div>
        </div>
        <div class="dxts-score-label dxts-status-${sc}">${escHtml(data.status)}</div>
      </div>
    `;

    // ── Token info
    html += `
      <div class="dxts-token-info">
        <span class="dxts-chain-badge">${escHtml(data.chain)}</span>
        <span>${escHtml(data.address)}</span>
      </div>
    `;

    // ── Rug Pull Probability
    const rugProb = computeRugProbability(data);
    const rugColor = rugProbColor(rugProb);
    const rugLabel = rugProbLabel(rugProb);
    html += `
      <div class="dxts-rug-meter">
        <div class="dxts-rug-header">
          <span class="dxts-rug-title">${ICONS.alertTriangle} Rug Pull Probability</span>
          <span class="dxts-rug-pct" style="color:${rugColor}">${rugProb}%</span>
        </div>
        <div class="dxts-rug-bar-track">
          <div class="dxts-rug-bar-fill" style="width:${rugProb}%; background:${rugColor}"></div>
        </div>
        <div class="dxts-rug-label" style="color:${rugColor}">${rugLabel}</div>
        <div class="dxts-rug-factors">
          <span title="Volatility index">Vol: ${data.volatility ?? '—'}</span>
          <span title="Parabolic activity index">Parabolic: ${data.parabolic ?? '—'}</span>
        </div>
      </div>
    `;

    // ── Flags section (always open by default)
    const flagsHtml = (data.flags && data.flags.length > 0)
      ? `<ul class="dxts-flags-list">${data.flags.map(f =>
          `<li><span class="dxts-flag-icon">${ICONS.alertTriangle}</span>${escHtml(f)}</li>`
        ).join('')}</ul>`
      : `<div class="dxts-no-flags">${ICONS.check} No red flags detected</div>`;

    html += makeSection('Red Flags', ICONS.flag, flagsHtml, true);

    // ── Tax section
    const taxHtml = `
      <div class="dxts-tax-bar-wrap">
        ${taxBarRow('Buy', data.tax?.buy)}
        ${taxBarRow('Sell', data.tax?.sell)}
      </div>
    `;
    html += makeSection('Buy / Sell Tax', ICONS.droplets, taxHtml, true);

    // ── Honeypot section
    const hpData = data.honeypot || {};
    let hpHtml = `
      <div class="dxts-detail-row">
        <span class="dxts-detail-label">Honeypot</span>
        <span class="dxts-detail-value">${boolIndicator(hpData.isHoneypot, false)}</span>
      </div>
    `;
    if (hpData.reason) {
      hpHtml += `<div class="dxts-detail-note">${escHtml(hpData.reason)}</div>`;
    }
    html += makeSection('Honeypot / Trading', ICONS.alertTriangle, hpHtml, data.honeypot?.isHoneypot);

    // ── Liquidity section
    const liq = data.liquidity || {};
    let liqHtml = `
      <div class="dxts-detail-row">
        <span class="dxts-detail-label">Has Liquidity</span>
        <span class="dxts-detail-value">${boolIndicator(liq.hasLiquidity, false)}</span>
      </div>
      <div class="dxts-detail-row">
        <span class="dxts-detail-label">LP Locked</span>
        <span class="dxts-detail-value">${boolIndicator(liq.lpLocked, false)}</span>
      </div>
    `;
    if (liq.notes) {
      const isLocked = liq.notes.includes('🔒');
      liqHtml += `<div class="dxts-detail-note${isLocked ? ' dxts-locked' : ''}">${escHtml(liq.notes)}</div>`;
    }
    html += makeSection('Liquidity', ICONS.droplets, liqHtml, false);

    // ── Holders section
    const h = data.holders || {};
    let holdHtml = `
      <div class="dxts-detail-row">
        <span class="dxts-detail-label">Top 1 Holder</span>
        <span class="dxts-detail-value">${h.top1 != null ? h.top1 + '%' : '—'}</span>
      </div>
      <div class="dxts-detail-row">
        <span class="dxts-detail-label">Top 5 Holders</span>
        <span class="dxts-detail-value">${h.top5 != null ? h.top5 + '%' : '—'}</span>
      </div>
      <div class="dxts-detail-row">
        <span class="dxts-detail-label">Top 10 Holders</span>
        <span class="dxts-detail-value">${h.top10 != null ? h.top10 + '%' : '—'}</span>
      </div>
    `;
    if (h.notes) {
      const isLocked = h.notes.includes('🔒');
      holdHtml += `<div class="dxts-detail-note${isLocked ? ' dxts-locked' : ''}">${escHtml(h.notes)}</div>`;
    }
    html += makeSection('Holder Concentration', ICONS.users, holdHtml, false);

    // ── Owner privileges section
    const ow = data.owner || {};
    let owHtml = `
      <div class="dxts-detail-row">
        <span class="dxts-detail-label">Can Mint</span>
        <span class="dxts-detail-value">${boolIndicator(ow.canMint, false)}</span>
      </div>
      <div class="dxts-detail-row">
        <span class="dxts-detail-label">Can Pause</span>
        <span class="dxts-detail-value">${boolIndicator(ow.canPause, false)}</span>
      </div>
      <div class="dxts-detail-row">
        <span class="dxts-detail-label">Can Blacklist</span>
        <span class="dxts-detail-value">${boolIndicator(ow.canBlacklist, false)}</span>
      </div>
    `;
    if (ow.notes) {
      const isLocked = ow.notes.includes('🔒');
      owHtml += `<div class="dxts-detail-note${isLocked ? ' dxts-locked' : ''}">${escHtml(ow.notes)}</div>`;
    }
    html += makeSection('Owner Privileges', ICONS.key, owHtml, false);

    // Source / time
    html += `
      <div style="text-align:center; font-size:11px; color:var(--dxts-text-muted); margin-top:12px; padding-bottom:4px;">
        ${data._cached ? '📦 Cached result • ' : ''}${data._source === 'mock' ? '⚠ Mock data (no backend)' : 'Source: backend API'}
        ${data._fallback ? ' (fallback)' : ''}
        ${data.generatedAt ? ' • ' + new Date(data.generatedAt).toLocaleTimeString() : ''}
      </div>
    `;

    setPanelContent(html);

    // Wire up collapsible sections
    panelEl.querySelectorAll('.dxts-section-header').forEach(header => {
      header.addEventListener('click', () => {
        header.closest('.dxts-section').classList.toggle('dxts-expanded');
      });
    });

    // ── Footer
    const oldFooter = panelEl.querySelector('.dxts-panel-footer');
    if (oldFooter) oldFooter.remove();

    const footer = document.createElement('div');
    footer.className = 'dxts-panel-footer';
    footer.innerHTML = `
      <button class="dxts-btn dxts-btn-secondary" id="dxts-copy-report">${ICONS.copy} Copy Report</button>
    `;

    panelEl.appendChild(footer);

    // ── Copy report handler
    footer.querySelector('#dxts-copy-report').addEventListener('click', () => {
      const report = generateTextReport(data);
      navigator.clipboard.writeText(report).then(() => {
        showToast('✓ Report copied to clipboard');
      }).catch(() => {
        showToast('Failed to copy report');
      });
    });

    openPanel();
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  function makeSection(title, icon, innerHtml, expandedByDefault) {
    return `
      <div class="dxts-section${expandedByDefault ? ' dxts-expanded' : ''}">
        <div class="dxts-section-header">
          <div class="dxts-section-title">${icon} ${escHtml(title)}</div>
          <span class="dxts-section-chevron">${ICONS.chevronDown}</span>
        </div>
        <div class="dxts-section-content">
          <div class="dxts-section-inner">${innerHtml}</div>
        </div>
      </div>
    `;
  }

  function taxBarRow(label, pct) {
    if (pct == null) return '';
    const color = taxColor(pct);
    const width = Math.min(100, pct * 2); // scale: 50% tax fills bar
    return `
      <div class="dxts-tax-bar-row">
        <span class="dxts-tax-bar-label">${label}</span>
        <div class="dxts-tax-bar-track">
          <div class="dxts-tax-bar-fill" style="width:${width}%; background:${color}"></div>
        </div>
        <span class="dxts-tax-bar-value" style="color:${color}">${pct}%</span>
      </div>
    `;
  }

  function generateTextReport(data) {
    const lines = [
      `═══ Token Safety Report ═══`,
      `Chain: ${data.chain}`,
      `Address: ${data.address}`,
      `Score: ${data.score}/100 — ${data.status}`,
      ``,
      `── Taxes ──`,
      `Buy Tax: ${data.tax?.buy ?? '?'}%`,
      `Sell Tax: ${data.tax?.sell ?? '?'}%`,
      ``,
      `── Honeypot ──`,
      `Is Honeypot: ${data.honeypot?.isHoneypot ?? '?'}`,
      data.honeypot?.reason ? `Reason: ${data.honeypot.reason}` : '',
      ``,
      `── Liquidity ──`,
      `Has Liquidity: ${data.liquidity?.hasLiquidity ?? '?'}`,
      `LP Locked: ${data.liquidity?.lpLocked ?? '?'}`,
      data.liquidity?.notes ? `Notes: ${data.liquidity.notes}` : '',
      ``,
      `── Holders ──`,
      `Top 1: ${data.holders?.top1 ?? '?'}%`,
      `Top 5: ${data.holders?.top5 ?? '?'}%`,
      `Top 10: ${data.holders?.top10 ?? '?'}%`,
      ``,
      `── Owner Privileges ──`,
      `Can Mint: ${data.owner?.canMint ?? '?'}`,
      `Can Pause: ${data.owner?.canPause ?? '?'}`,
      `Can Blacklist: ${data.owner?.canBlacklist ?? '?'}`,
      ``,
      `── Rug Pull Probability ──`,
      `Score: ${computeRugProbability(data)}% — ${rugProbLabel(computeRugProbability(data))}`,
      `Volatility: ${data.volatility ?? '?'}`,
      `Parabolic: ${data.parabolic ?? '?'}`,
      ``,
      `── Red Flags ──`,
      ...(data.flags?.length ? data.flags.map(f => `⚠ ${f}`) : ['✓ None detected']),
      ``,
      `Generated: ${data.generatedAt || 'N/A'}`,
  
    ].filter(Boolean);
    return lines.join('\n');
  }

  // ─── Scan Trigger ────────────────────────────────────────────────────────

  async function triggerScan() {
    const info = extractTokenInfo();

    if (!info.address) {
      showError('No Token Found', 'Could not extract a token address from this page. Make sure you\'re on a token or pair page.');
      return;
    }

    if (!info.chain) {
      showError('Unknown Chain', 'Could not determine which chain this token is on.');
      return;
    }

    showLoading();
    updateButtonState(true);

    try {
      const result = await chrome.runtime.sendMessage({
        type: 'DXTS_SCAN',
        chain: info.chain,
        address: info.address
      });

      if (result.error) {
        if (result.code === 'LIMIT_EXCEEDED') {
          showError('Daily Limit Reached',
            `${result.message}\n\nUsed: ${result.usage?.used}/${result.usage?.limit}`);
        } else {
          showError('Scan Error', result.message || 'An unknown error occurred.');
        }
      } else {
        renderResults(result);
        updateUsageBadge();
      }
    } catch (err) {
      showError('Connection Error', 'Failed to communicate with extension. Try refreshing the page.');
      console.error('[DXTS] Scan error:', err);
    } finally {
      updateButtonState(false);
    }
  }

  // ─── Button Injection ────────────────────────────────────────────────────

  let scanButton = null;
  let usageBadge = null;

  function updateButtonState(loading) {
    if (!scanButton) return;
    if (loading) {
      scanButton.classList.add('dxts-loading');
      scanButton.innerHTML = `<div class="dxts-spinner"></div> Scanning…`;
    } else {
      scanButton.classList.remove('dxts-loading');
      scanButton.innerHTML = `${ICONS.scan} Scan Token`;
    }
  }

  async function updateUsageBadge() {
    if (!usageBadge) return;
    try {
      const tierData = await chrome.runtime.sendMessage({ type: 'DXTS_GET_TIER' });
      if (tierData.tier !== 'free') {
        usageBadge.style.display = 'none';
        return;
      }
      const usage = await chrome.runtime.sendMessage({ type: 'DXTS_GET_USAGE' });
      usageBadge.textContent = `${usage.remaining}/${usage.limit} free`;
      usageBadge.style.display = '';
    } catch (e) {
      // Extension context may be invalidated
    }
  }

  function injectButton() {
    // Don't re-inject
    if (document.querySelector('.dxts-scan-btn')) return;

    // Check if we're on a token/pair page
    const info = extractTokenInfo();
    if (!info.address && !info.chain) return; // Not a token page

    // Find a suitable anchor point in the header area
    // Dexscreener's DOM changes, so we try multiple selectors
    const selectors = [
      // Token header area — try progressively broader selectors
      'header h1',
      'header h2',
      '[class*="pair-"] h1',
      '[class*="token-"] h1',
      'h1',
      'h2',
    ];

    let anchor = null;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) { // visible
        anchor = el;
        break;
      }
    }

    if (!anchor) {
      // Last resort: inject floating button
      anchor = document.body;
    }

    // Create button
    scanButton = document.createElement('button');
    scanButton.className = 'dxts-scan-btn';
    scanButton.innerHTML = `${ICONS.scan} Scan Token`;
    scanButton.addEventListener('click', triggerScan);

    // Create usage badge
    usageBadge = document.createElement('span');
    usageBadge.className = 'dxts-usage-badge';
    usageBadge.textContent = '…';

    // Insert after the anchor
    if (anchor === document.body) {
      // Floating fixed position
      scanButton.style.cssText = 'position:fixed; top:12px; right:12px; z-index:9999;';
      document.body.appendChild(scanButton);
    } else {
      anchor.parentNode.insertBefore(usageBadge, anchor.nextSibling);
      anchor.parentNode.insertBefore(scanButton, anchor.nextSibling);
    }

    // Update usage badge
    updateUsageBadge();
  }

  // ─── Initialization ──────────────────────────────────────────────────────

  async function init() {
    // Check settings
    try {
      const settings = await chrome.runtime.sendMessage({ type: 'DXTS_GET_SETTINGS' });
      if (settings && settings.autoInject === false) return;
    } catch (e) {
      // Extension context may not be available yet
    }

    // Initial injection attempt
    injectButton();

    // Re-try on SPA navigation (Dexscreener is a SPA)
    let lastUrl = window.location.href;
    const observer = new MutationObserver(() => {
      if (window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        // Small delay for DOM to settle after SPA navigation
        setTimeout(injectButton, 800);
      }
      // Also re-inject if button was removed (DOM rebuild)
      if (!document.querySelector('.dxts-scan-btn')) {
        setTimeout(injectButton, 300);
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    // Also listen for popstate (back/forward)
    window.addEventListener('popstate', () => {
      setTimeout(injectButton, 800);
    });
  }

  // Start when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
