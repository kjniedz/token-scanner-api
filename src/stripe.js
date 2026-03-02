/**
 * Stripe Integration — Checkout, Webhooks, Success Page
 */

const express = require('express');
const jwt = require('jsonwebtoken');

function createStripeRoutes() {
  const router = express.Router();

  // Lazy-load Stripe to allow server to start even without key
  let stripe;
  function getStripe() {
    if (!stripe) {
      if (!process.env.STRIPE_SECRET_KEY) {
        throw new Error('STRIPE_SECRET_KEY not configured');
      }
      stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    }
    return stripe;
  }

  // ─── Create Checkout Session ─────────────────────────────────────────

  router.post('/create-checkout', async (req, res) => {
    try {
      const s = getStripe();
      const { plan, email } = req.body;

      const priceIds = {
        pro: process.env.STRIPE_PRO_PRICE_ID,
      };

      const priceId = priceIds[plan || 'pro'];
      if (!priceId) {
        return res.status(400).json({ error: true, message: 'Invalid plan. Use: pro' });
      }

      const frontendUrl = process.env.FRONTEND_URL || `http://localhost:${process.env.PORT || 3000}`;

      const sessionParams = {
        mode: 'subscription',
        payment_method_types: ['card'],
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${frontendUrl}/stripe/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${frontendUrl}/stripe/cancel`,
        metadata: { plan: plan || 'pro' },
      };

      // Optional: pre-fill customer email
      if (email) sessionParams.customer_email = email;

      const session = await s.checkout.sessions.create(sessionParams);

      res.json({ url: session.url, sessionId: session.id });
    } catch (err) {
      console.error('[STRIPE] Checkout error:', err.message);
      res.status(500).json({ error: true, message: err.message });
    }
  });

  // ─── Success Page (Stripe redirects here) ────────────────────────────

  router.get('/success', async (req, res) => {
    try {
      const s = getStripe();
      const sessionId = req.query.session_id;

      if (!sessionId) {
        return res.status(400).send('Missing session_id');
      }

      const session = await s.checkout.sessions.retrieve(sessionId);

      if (session.payment_status !== 'paid') {
        return res.send(renderPage('Payment Pending', 'Your payment is still processing. Please wait a moment and refresh.', null));
      }

      const plan = session.metadata.plan || 'pro';
      const customerId = session.customer;

      // Get subscription for expiry date
      let expiry = new Date(Date.now() + 35 * 24 * 60 * 60 * 1000).toISOString(); // default 35 days
      try {
        const subscription = await s.subscriptions.retrieve(session.subscription);
        expiry = new Date(subscription.current_period_end * 1000).toISOString();
      } catch (e) {
        console.warn('[STRIPE] Could not get subscription details:', e.message);
      }

      // Create JWT for the extension
      const tierToken = jwt.sign(
        { customerId, plan, sub: session.subscription },
        process.env.JWT_SECRET,
        { expiresIn: '35d' }
      );

      res.send(renderSuccessPage(plan, tierToken, expiry));
    } catch (err) {
      console.error('[STRIPE] Success page error:', err.message);
      res.status(500).send(renderPage('Error', 'Something went wrong processing your subscription. Please contact support.', null));
    }
  });

  // ─── Cancel Page ─────────────────────────────────────────────────────

  router.get('/cancel', (req, res) => {
    res.send(renderPage(
      'Checkout Cancelled',
      'No worries — you can upgrade anytime from the extension.',
      '<a href="javascript:window.close()" style="color:#58a6ff;">Close this tab</a>'
    ));
  });

  // ─── Webhook (Stripe sends events here) ──────────────────────────────

  router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    const s = getStripe();
    const sig = req.headers['stripe-signature'];

    let event;
    try {
      event = s.webhooks.constructEvent(
        req.body,
        sig,
        process.env.STRIPE_WEBHOOK_SECRET
      );
    } catch (err) {
      console.error('[STRIPE] Webhook signature error:', err.message);
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    // Handle events
    switch (event.type) {
      case 'checkout.session.completed':
        console.log('[STRIPE] ✅ Checkout completed:', event.data.object.id);
        break;

      case 'customer.subscription.updated': {
        const sub = event.data.object;
        console.log(`[STRIPE] Subscription ${sub.id} updated: ${sub.status}`);
        // In production: update your database with the new status
        // If status is 'active' → user is Pro
        // If status is 'past_due' → grace period
        // If status is 'canceled' → revert to free
        break;
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object;
        console.log(`[STRIPE] ❌ Subscription ${sub.id} cancelled`);
        // In production: mark user as free tier in your database
        break;
      }

      case 'invoice.payment_succeeded':
        console.log('[STRIPE] 💰 Payment succeeded:', event.data.object.id);
        break;

      case 'invoice.payment_failed':
        console.log('[STRIPE] ⚠️ Payment failed:', event.data.object.id);
        // In production: notify user, give grace period
        break;

      default:
        console.log(`[STRIPE] Unhandled event: ${event.type}`);
    }

    res.json({ received: true });
  });

  return router;
}

// ─── HTML Templates ──────────────────────────────────────────────────────

function renderPage(title, message, extra) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} — Token Scanner</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0d1117; color: #e6edf3;
           display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; }
    .card { text-align: center; padding: 48px 40px; background: #161b22; border-radius: 16px;
            border: 1px solid #30363d; max-width: 480px; width: 100%; box-shadow: 0 8px 32px rgba(0,0,0,0.3); }
    h1 { font-size: 22px; margin-bottom: 12px; font-weight: 700; }
    p { color: #8b949e; line-height: 1.7; margin-bottom: 8px; font-size: 15px; }
    a { color: #58a6ff; text-decoration: none; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${message}</p>
    ${extra || ''}
  </div>
</body>
</html>`;
}

function renderSuccessPage(plan, tierToken, expiry) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Pro Activated! — Token Scanner</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0d1117; color: #e6edf3;
           display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; }
    .card { text-align: center; padding: 48px 40px; background: #161b22; border-radius: 16px;
            border: 1px solid #30363d; max-width: 520px; width: 100%; box-shadow: 0 8px 32px rgba(0,0,0,0.3); }
    .emoji { font-size: 56px; margin-bottom: 16px; }
    h1 { font-size: 26px; margin-bottom: 8px; font-weight: 800; }
    .subtitle { color: #3fb950; font-size: 15px; font-weight: 600; margin-bottom: 24px; }
    p { color: #8b949e; line-height: 1.7; margin-bottom: 8px; font-size: 14px; }
    .btn { display: inline-block; margin-top: 24px; padding: 14px 36px; background: #238636; color: #fff;
           border-radius: 10px; text-decoration: none; font-weight: 700; font-size: 16px; border: none; cursor: pointer;
           transition: all 0.2s; }
    .btn:hover { background: #2ea043; transform: translateY(-1px); box-shadow: 0 4px 16px rgba(35,134,54,0.3); }
    .btn.done { background: #1a7f37; }
    .token-box { margin-top: 20px; padding: 12px 16px; background: #0d1117; border: 1px solid #30363d;
                 border-radius: 8px; font-family: 'JetBrains Mono', monospace; font-size: 11px; color: #6e7681;
                 word-break: break-all; user-select: all; cursor: pointer; }
    .token-label { font-size: 12px; color: #6e7681; margin-top: 16px; margin-bottom: 4px; }
    .features { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin: 20px 0; }
    .feat { font-size: 12px; padding: 4px 12px; background: rgba(63,185,80,0.1); color: #3fb950;
            border: 1px solid rgba(63,185,80,0.2); border-radius: 20px; }
    .step { background: #21262d; border-radius: 8px; padding: 16px; margin: 16px 0; text-align: left; }
    .step-num { color: #58a6ff; font-weight: 700; font-size: 13px; margin-bottom: 4px; }
    .step p { font-size: 13px; margin: 0; }
    #status { margin-top: 12px; font-size: 13px; min-height: 20px; }
    .success-status { color: #3fb950; }
    .fail-status { color: #d29922; }
  </style>
</head>
<body>
  <div class="card">
    <div class="emoji">🎉</div>
    <h1>Pro Activated!</h1>
    <div class="subtitle">Welcome to Token Scanner Pro</div>

    <div class="features">
      <span class="feat">✓ Unlimited scans</span>
      <span class="feat">✓ Full analysis</span>
      <span class="feat">✓ No watermark</span>
      <span class="feat">✓ Priority results</span>
    </div>

    <div class="step">
      <div class="step-num">Activating your extension…</div>
      <p>This page will automatically activate Pro in your extension. If it doesn't work, use the manual method below.</p>
    </div>

    <button class="btn" id="activateBtn" onclick="activateExtension()">Activate Extension</button>
    <div id="status"></div>

    <div class="token-label">Manual activation token (click to copy):</div>
    <div class="token-box" id="tokenBox" onclick="copyToken()" title="Click to copy">${tierToken}</div>

    <div class="step" style="margin-top:20px;">
      <div class="step-num">Manual activation:</div>
      <p>1. Copy the token above<br>
         2. Right-click the extension icon → Options<br>
         3. Paste in the "Activation Token" field</p>
    </div>
  </div>

  <script>
    const tierToken = '${tierToken}';
    const tier = '${plan}';
    const expiry = '${expiry}';

    function activateExtension() {
      const btn = document.getElementById('activateBtn');
      const status = document.getElementById('status');

      // Method 1: postMessage (picked up by activate.js content script)
      window.postMessage({
        type: 'DXTS_ACTIVATE_TIER',
        tierToken: tierToken,
        tier: tier,
        expiry: expiry
      }, '*');

      btn.textContent = 'Activating…';

      // Listen for success confirmation
      window.addEventListener('message', function handler(event) {
        if (event.data?.type === 'DXTS_ACTIVATION_SUCCESS') {
          btn.textContent = '✓ Activated!';
          btn.classList.add('done');
          status.innerHTML = '<span class="success-status">✅ Pro is active! You can close this tab and start scanning.</span>';
          window.removeEventListener('message', handler);
        }
      });

      // Timeout — show manual instructions
      setTimeout(() => {
        if (!btn.classList.contains('done')) {
          btn.textContent = 'Try Again';
          status.innerHTML = '<span class="fail-status">Extension not detected. Use the manual token above, or make sure the extension is installed and refresh this page.</span>';
        }
      }, 3000);
    }

    function copyToken() {
      navigator.clipboard.writeText(tierToken).then(() => {
        const box = document.getElementById('tokenBox');
        const original = box.style.borderColor;
        box.style.borderColor = '#3fb950';
        box.textContent = '✓ Copied!';
        setTimeout(() => {
          box.style.borderColor = original;
          box.textContent = tierToken;
        }, 2000);
      });
    }

    // Auto-activate on page load
    setTimeout(activateExtension, 800);
  </script>
</body>
</html>`;
}

module.exports = { createStripeRoutes };
