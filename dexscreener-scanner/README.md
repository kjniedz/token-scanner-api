# Dexscreener One-Click Token Scanner

A Manifest V3 Chrome extension that injects a "Scan Token" button on dexscreener.com token/pair pages. One click extracts the chain + contract address, runs a safety scan, and displays results in a sleek side panel.

---

## ⚡ Quick Start — Load as Unpacked Extension

1. **Open Chrome** and navigate to `chrome://extensions/`
2. **Enable Developer mode** (toggle in the top-right corner)
3. **Click "Load unpacked"** and select the `dexscreener-scanner` folder
4. **Navigate to any token page** on [dexscreener.com](https://dexscreener.com)
5. **Click the "Scan Token" button** that appears near the token header

That's it. The extension works immediately with mock data. To connect your real backend API, click the extension icon in Chrome's toolbar and configure the Backend URL.

---

## 🏗 Architecture

```
┌─────────────────┐     message passing     ┌────────────────────┐
│  Content Script  │ ◄──────────────────────► │  Service Worker    │
│  (content.js)    │                          │  (background.js)   │
│                  │   DXTS_SCAN request      │                    │
│  • Injects UI    │ ─────────────────────►   │  • Validates input │
│  • Extracts      │                          │  • Checks cache    │
│    token info    │   Scan results JSON      │  • Enforces limits │
│  • Renders panel │ ◄─────────────────────   │  • Calls API       │
│  • Handles UX    │                          │  • Caches results  │
└─────────────────┘                          └────────────────────┘
         │                                            │
         │ DOM injection                              │ fetch()
         ▼                                            ▼
┌─────────────────┐                          ┌────────────────────┐
│  dexscreener.com │                          │  Backend API       │
│  (host page)     │                          │  or Mock Generator │
└─────────────────┘                          └────────────────────┘
```

### File Map

| File | Role |
|------|------|
| `manifest.json` | Extension manifest (V3), permissions, content script registration |
| `background.js` | Service worker: API calls, caching, tier enforcement, message handler |
| `content.js` | Content script: button injection, token extraction, panel rendering |
| `panel.css` | All injected UI styles (scoped with `dxts-` prefix) |
| `popup.html` | Settings popup UI |
| `popup.js` | Settings logic with auto-save |
| `popup.css` | Popup styles |
| `icons/` | Extension icons (16, 48, 128px) |

### Key Design Decisions

- **All fetch calls go through the background service worker** to avoid CORS issues and separate logic from presentation
- **Message passing** (`chrome.runtime.sendMessage`) connects content ↔ background
- **CSS is scoped** with `dxts-` prefix to never conflict with Dexscreener styles
- **DOM injection is resilient** — uses multiple selector fallbacks and a MutationObserver to survive SPA navigation and DOM rebuilds
- **Minimal permissions** — only `storage` and `activeTab`; `host_permissions` limited to your API domain

---

## 🔍 Token Extraction Strategy

The extension uses a two-layer strategy:

1. **URL Parsing** (primary): Parses `dexscreener.com/<chain>/<address>` from the pathname. Handles variations like pair addresses.

2. **DOM Scanning** (fallback): Searches all `<a>` tags for block explorer links (etherscan.io, bscscan.com, etc.) containing `0x` addresses. Infers chain from the explorer domain.

### Supported Chains (EVM only for MVP)
`ethereum` · `bsc` · `polygon` · `arbitrum` · `optimism` · `base` · `avalanche`

Solana and other non-EVM chains show a "Chain not supported" message gracefully.

---

## 🔌 Backend API Contract

### Endpoint
```
GET https://api.mydomain.com/scan?chain=<chain>&address=<address>
```

### Response Schema
```json
{
  "chain": "bsc",
  "address": "0x...",
  "score": 72,
  "status": "SAFE",
  "tax": { "buy": 3, "sell": 5 },
  "honeypot": { "isHoneypot": false, "reason": "" },
  "liquidity": { "hasLiquidity": true, "lpLocked": true, "notes": "LP locked 6mo" },
  "holders": { "top1": 12, "top5": 35, "top10": 52, "notes": "" },
  "owner": { "canMint": false, "canPause": false, "canBlacklist": false, "notes": "" },
  "flags": ["High sell tax"],
  "generatedAt": "2025-01-15T10:30:00Z"
}
```

### No Backend Mode
When "Use Backend" is toggled off (or the API is unreachable), the extension falls back to a deterministic mock data generator. This is useful for development, demos, and ensuring the UI always works.

---

## 💰 Monetization Architecture

### Tier Structure (Launch: 2 tiers only)

#### 🆓 Free Tier
- 3 scans per day (enforced client-side + server-side)
- Basic safety score and status
- Limited details (holders, owner, liquidity sections partially locked)
- Watermark on reports
- Purpose: viral sharing + habit formation

#### ⭐ Pro Tier — $15/month
- Unlimited scans
- Full detailed analysis (all sections unlocked)
- Advanced risk signals
- Scan history
- Faster results / priority queue
- Export & share reports (no watermark)
- Early access to new features

#### 💎 Whale Tier (Future — $39-59/month)
- Everything in Pro
- API access for programmatic scanning
- Bulk scanning (CSV upload)
- Watchlists with alerts (Telegram/Discord/email)
- Auto-scan newly listed tokens
- Wallet monitoring
- Early rug pull warnings

### How Tiers Are Enforced

1. **Client-side** (`background.js`):
   - `userTier` stored in `chrome.storage.sync`
   - Free tier: daily scan counter in `chrome.storage.local` (resets daily)
   - Free results are filtered through `applyFreeTierLimits()` which redacts detailed data

2. **Server-side** (your backend):
   - Validate tier token/JWT on every API request
   - Rate limit per tier
   - Return full vs. limited data based on subscription status

3. **UI enforcement** (`content.js`):
   - Locked sections show "🔒 Upgrade to Pro" messages
   - Free reports have watermark
   - Upgrade CTAs in panel footer and popup

### Implementation Notes

```
Free user flow:
  Click "Scan" → background checks dailyUsage → if < 3, scan runs
  → results filtered through applyFreeTierLimits() → partial data shown
  → "Upgrade to Pro" CTA visible in panel + popup

Pro user flow:
  Click "Scan" → background sees userTier='pro' → no limit check
  → full API response returned → all sections visible → no watermark
```

### Credits Model (Alternative/Hybrid)

If you later add pay-as-you-go:
- 🎟 $5 → 50 scans
- 🎟 $9 → 120 scans  
- 🎟 $19 → 300 scans

Track credits server-side. The extension's `userTier` would check remaining credits from the API.

---

## 🔒 Security Notes

### DO NOT expose API keys in the extension
- Chrome extensions are fully inspectable — all source code is visible to users
- **Never** hardcode API keys, secrets, or auth tokens in extension files
- Use your backend as a proxy: the extension authenticates the _user_ (via login token), and your backend holds the third-party API keys

### Authentication flow (production)
```
1. User signs up at mydomain.com → gets JWT
2. User enters JWT in extension popup (or OAuth redirect)
3. Extension stores JWT in chrome.storage.sync
4. background.js sends JWT in Authorization header to your API
5. Your API validates JWT, checks tier, calls GoPlus/Honeypot APIs with YOUR keys
6. Results returned to extension
```

### Rate Limiting
- Client-side: 10-minute cache prevents repeated scans of the same token
- Server-side: implement per-user rate limits (e.g., 10 req/min for Pro)
- Consider adding a request signature to prevent replay attacks

### Dexscreener ToS
- This extension only **reads** the page DOM — it does not modify Dexscreener data, scrape at scale, or interfere with their service
- Button injection is minimal and non-disruptive
- Respect their robots.txt and terms of service
- Do not scrape their API endpoints — extract only the token address from the URL/DOM
- If Dexscreener provides an official API, prefer using it with proper attribution

---

## 🧪 Development Tips

### Testing without the real API
1. Open extension popup → toggle "Use Backend" OFF
2. Visit any Dexscreener token page
3. Click "Scan Token" — you'll get deterministic mock data

### Debugging
- Content script logs: Open DevTools on the Dexscreener page → Console
- Background script logs: `chrome://extensions/` → click "Service worker" link
- Popup logs: Right-click extension icon → "Inspect popup"

### Hot reload
After editing files:
1. Go to `chrome://extensions/`
2. Click the refresh icon on your extension card
3. Reload the Dexscreener tab

### Common issues
- **Button doesn't appear**: Dexscreener may have changed their DOM. Check the content script's selector fallbacks and update if needed.
- **CORS errors**: Make sure all fetch calls go through `background.js`, not the content script.
- **Extension context invalidated**: This happens when the extension reloads while a tab is open. Just refresh the tab.

---

## 📋 Checklist for Production Launch

- [ ] Set up your backend API at `api.mydomain.com`
- [ ] Implement real token scanning (GoPlus, Honeypot.is, De.Fi, etc.)
- [ ] Add user authentication (JWT/OAuth)
- [ ] Set up Stripe for Pro subscriptions
- [ ] Replace mock data generator with real API calls
- [ ] Add server-side rate limiting and tier validation
- [ ] Replace placeholder domain (`mydomain.com`) everywhere
- [ ] Generate proper extension icons (consider hiring a designer)
- [ ] Write Chrome Web Store listing copy
- [ ] Submit for Chrome Web Store review
- [ ] Set up error monitoring (Sentry or similar)
- [ ] Add analytics (privacy-respecting, disclosed in privacy policy)

---

## 📄 License

Proprietary. All rights reserved.
