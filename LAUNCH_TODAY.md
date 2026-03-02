# 🚀 LAUNCH TODAY — Step-by-Step Guide

**Total time: ~45 minutes** if you follow each step in order.

---

## STEP 1: Generate Your JWT Secret (2 min)

Open a terminal and run:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Copy the output** — you'll need it in Step 3. It looks like:
`a3f8b2c1d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1`

---

## STEP 2: Set Up Stripe (10 min)

### 2A: Create a Stripe Account
- Go to https://dashboard.stripe.com/register
- Sign up (or log in if you already have one)
- You'll start in **Test Mode** (toggle in top-right says "Test mode") — that's fine for now

### 2B: Create Your Product
1. Go to **Products** → **+ Add product**
2. Fill in:
   - **Name**: `Token Scanner Pro`
   - **Description**: `Unlimited token safety scans, full analysis, no watermark`
3. Under **Pricing**:
   - **Price**: `$15.00`
   - **Billing period**: `Monthly`
   - **Currency**: `USD`
4. Click **Save product**
5. Click into the product → find the **Price** section → click the price
6. **Copy the Price ID** — it starts with `price_` like `price_1Abc123def456...`

**Save this Price ID — you need it in Step 3.**

### 2C: Get Your API Keys
1. Go to **Developers** → **API keys** (https://dashboard.stripe.com/apikeys)
2. Copy your **Secret key** — starts with `sk_test_...`

**Save this Secret Key — you need it in Step 3.**

> ⚠️ The Secret Key is NEVER put in the Chrome extension. It stays on your backend server ONLY.

---

## STEP 3: Deploy Backend to Railway (15 min)

Railway gives you a free backend URL instantly. No domain needed.

### 3A: Push Code to GitHub
1. Create a **new GitHub repository** (private is fine):
   - Go to https://github.com/new
   - Name: `token-scanner-api`
   - Click **Create repository**

2. In your terminal, inside the `token-scanner-api` folder:
```bash
cd token-scanner-api
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/token-scanner-api.git
git push -u origin main
```

### 3B: Deploy on Railway
1. Go to https://railway.app → **Sign in with GitHub**
2. Click **New Project** → **Deploy from GitHub repo**
3. Select your `token-scanner-api` repo
4. Railway will auto-detect Node.js and start deploying
5. **Before it finishes**, add environment variables:

   Click your service → **Variables** tab → **+ New Variable** for each:

   | Variable | Value |
   |----------|-------|
   | `PORT` | `3000` |
   | `NODE_ENV` | `production` |
   | `JWT_SECRET` | *(paste from Step 1)* |
   | `STRIPE_SECRET_KEY` | `sk_test_...` *(from Step 2C)* |
   | `STRIPE_PRO_PRICE_ID` | `price_...` *(from Step 2B)* |
   | `STRIPE_WEBHOOK_SECRET` | *(leave blank for now — set in Step 4)* |
   | `FRONTEND_URL` | *(leave blank for now — set after deploy)* |

6. Click **Deploy** (or it auto-deploys)

7. Once deployed, go to **Settings** → **Networking** → **Generate Domain**
   - Railway gives you a URL like: `https://token-scanner-api-production.up.railway.app`
   
8. **Copy your Railway URL**

9. Go back to **Variables** and set:
   - `FRONTEND_URL` = your Railway URL (e.g. `https://token-scanner-api-production.up.railway.app`)

10. **Redeploy** (it should auto-redeploy when you change variables)

### 3C: Test Your Backend
Open in browser:
```
https://YOUR-RAILWAY-URL.up.railway.app/
```
You should see:
```json
{"name":"Token Scanner API","version":"2.0.0","status":"ok",...}
```

Test a scan:
```
https://YOUR-RAILWAY-URL.up.railway.app/scan?chain=ethereum&address=0xdac17f958d2ee523a2206206994597c13d831ec7
```
This scans USDT on Ethereum. You should get a real safety report from GoPlus!

---

## STEP 4: Set Up Stripe Webhook (5 min)

This lets Stripe tell your server when payments happen.

1. Go to Stripe Dashboard → **Developers** → **Webhooks** (https://dashboard.stripe.com/webhooks)
2. Click **+ Add endpoint**
3. **Endpoint URL**: `https://YOUR-RAILWAY-URL.up.railway.app/stripe/webhook`
4. **Events to listen to** — click "Select events" and choose:
   - `checkout.session.completed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.payment_succeeded`
   - `invoice.payment_failed`
5. Click **Add endpoint**
6. On the webhook page, click **Reveal** next to **Signing secret**
7. Copy it — starts with `whsec_...`
8. Go to Railway → **Variables** → set `STRIPE_WEBHOOK_SECRET` = `whsec_...`
9. Railway auto-redeploys

---

## STEP 5: Update Chrome Extension (5 min)

Open the `dexscreener-scanner-v2` folder and do a **find-and-replace** across ALL files:

| Find | Replace With |
|------|-------------|
| `https://api.mydomain.com` | `https://YOUR-RAILWAY-URL.up.railway.app` |
| `https://mydomain.com` | `https://YOUR-RAILWAY-URL.up.railway.app` |

Files to update:
- `manifest.json` (host_permissions + activate.js matches)
- `background.js` (DEFAULT_BACKEND_URL)
- `content.js` (upgrade links, report links)
- `popup.html` (footer links)

### Update manifest.json host_permissions:
```json
"host_permissions": [
  "https://YOUR-RAILWAY-URL.up.railway.app/*"
]
```

### Update manifest.json activate.js matches:
```json
{
  "matches": [
    "https://YOUR-RAILWAY-URL.up.railway.app/stripe/*"
  ],
  "js": ["activate.js"],
  "run_at": "document_idle"
}
```

### Reload the extension:
1. Go to `chrome://extensions/`
2. Click the **refresh** icon on your extension
3. Reload any open Dexscreener or GMGN tabs

---

## STEP 6: Test the Full Flow (5 min)

### Test 1: Free Scan
1. Go to https://dexscreener.com/ethereum/0xdac17f958d2ee523a2206206994597c13d831ec7
2. Click **"Scan Token"** — should show real GoPlus data
3. Do it 3 times → 4th time should say "limit reached"

### Test 2: Solana Scan
1. Go to https://gmgn.ai/sol/token/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
2. Click **"Scan Token"** — should show RugCheck data

### Test 3: Stripe Checkout (Test Mode)
1. Click the extension icon → click **"Upgrade to Pro"**
2. Stripe checkout opens in new tab
3. Use test card: `4242 4242 4242 4242`, any future expiry, any CVC
4. Complete checkout → lands on success page
5. Click **"Activate Extension"**
6. Extension should now show **Pro** tier in popup
7. Scans should no longer be limited

### Test 4: Base Chain
1. Go to https://dexscreener.com/base/ and click any token
2. Click "Scan Token" — should work

---

## STEP 7: Go Live with Stripe (3 min)

When you're ready for real payments:

1. Stripe Dashboard → toggle **"Test mode"** OFF (top-right)
2. You'll need to **activate your Stripe account** (add bank info, etc.)
3. Once activated, go to **Developers** → **API keys** in live mode
4. Copy your **live** Secret Key (`sk_live_...`)
5. Create a new **live** webhook endpoint (same URL, same events)
6. Copy the live webhook secret

7. In Railway, update variables:
   - `STRIPE_SECRET_KEY` = `sk_live_...`
   - `STRIPE_WEBHOOK_SECRET` = new `whsec_...`
   
8. Create the same product + price in live mode (or it may carry over)
9. Update `STRIPE_PRO_PRICE_ID` with the live price ID

---

## STEP 8: Chrome Web Store (optional, 20 min)

To distribute publicly:

1. Go to https://chrome.google.com/webstore/devconsole
2. Pay $5 one-time developer fee
3. Click **New Item** → upload a ZIP of your extension folder
4. Fill in:
   - **Name**: Dexscreener Token Scanner
   - **Description**: One-click token safety scans on Dexscreener & GMGN...
   - **Category**: Productivity (or Developer Tools)
   - **Language**: English
5. Upload screenshots (at least 1 screenshot, 1280x800 or 640x400)
6. Write a **Privacy Policy** (required) — here's a quick one:

> This extension collects no personal data. It reads the current page URL on dexscreener.com and gmgn.ai to extract token addresses for scanning. Scan requests are sent to our API server. No browsing history, passwords, or personal information is collected or stored.

7. Submit for review → typically approved in 1-3 business days

---

## 🏁 YOU'RE LIVE!

Your stack:
```
Chrome Extension (dexscreener.com + gmgn.ai)
       ↓ scan requests
Railway Backend (GoPlus API + RugCheck API)
       ↓ payments
Stripe ($15/mo Pro tier)
```

---

## Quick Reference

| Thing | Location |
|-------|----------|
| Your API | `https://YOUR-RAILWAY-URL.up.railway.app` |
| Test a scan | `.../scan?chain=ethereum&address=0xdac17f958d2ee523a2206206994597c13d831ec7` |
| Stripe Dashboard | https://dashboard.stripe.com |
| Railway Dashboard | https://railway.app/dashboard |
| Extension reload | `chrome://extensions/` → refresh icon |
| Server logs | Railway → your service → **Logs** tab |

## Troubleshooting

**"Scan failed" error?**
→ Check Railway logs. Likely GoPlus rate limit — wait 1 min and retry.

**Stripe checkout not opening?**
→ Check that `STRIPE_SECRET_KEY` and `STRIPE_PRO_PRICE_ID` are set in Railway variables.

**Extension says "Connection Error"?**
→ Make sure `host_permissions` in manifest.json matches your Railway URL exactly.

**Pro not activating after payment?**
→ The activate.js content script must match your domain. Check the `matches` array in manifest.json.

**CORS errors?**
→ The backend allows Chrome extension origins by default. If issues persist, check Railway logs for details.
