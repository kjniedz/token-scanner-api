/**
 * Token Scanner API — Main Server
 * 
 * Express app with:
 *  - /scan endpoint (token safety scanning)
 *  - /stripe/* endpoints (checkout, webhook, success)
 *  - /auth/* endpoints (verify tier)
 *  - CORS configured for Chrome extension
 *  - Rate limiting per tier
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { scanToken } = require('./scanner');
const { createStripeRoutes } = require('./stripe');
const { authMiddleware, verifyTierRoute } = require('./auth');
const { rateLimiter } = require('./ratelimit');

const app = express();
const PORT = process.env.PORT || 3000;

// ─── CORS (allow Chrome extension + your domain) ────────────────────────

app.use(cors({
  origin: (origin, callback) => {
    // Allow: Chrome extensions, your domain, no origin (server-to-server)
    if (!origin ||
        origin.startsWith('chrome-extension://') ||
        origin.includes(process.env.FRONTEND_URL?.replace('https://', '').replace('http://', '')) ||
        process.env.NODE_ENV === 'development') {
      callback(null, true);
    } else {
      callback(null, true); // permissive for now — tighten in production
    }
  },
  credentials: true
}));

// ─── Parse JSON for most routes (but NOT for Stripe webhook) ─────────

app.use((req, res, next) => {
  if (req.path === '/stripe/webhook') {
    // Stripe webhook needs raw body for signature verification
    next();
  } else {
    express.json()(req, res, next);
  }
});

// ─── Health check ────────────────────────────────────────────────────────

app.get('/', (req, res) => {
  res.json({
    name: 'Token Scanner API',
    version: '2.0.0',
    status: 'ok',
    endpoints: ['/scan', '/stripe/create-checkout', '/stripe/webhook', '/auth/verify']
  });
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ─── Scan endpoint ───────────────────────────────────────────────────────

app.get('/scan', rateLimiter, async (req, res) => {
  try {
    const { chain, address } = req.query;

    if (!chain || !address) {
      return res.status(400).json({
        error: true,
        code: 'MISSING_PARAMS',
        message: 'Both chain and address query parameters are required'
      });
    }

    // Determine tier from auth header (optional)
    let tier = 'free';
    const authHeader = req.headers.authorization;
    if (authHeader) {
      try {
        const jwt = require('jsonwebtoken');
        const token = authHeader.replace('Bearer ', '');
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        tier = decoded.plan || 'free';
      } catch (e) {
        // Invalid token — treat as free
      }
    }

    const result = await scanToken(chain, address, tier);
    res.json(result);
  } catch (err) {
    console.error('[SCAN ERROR]', err.message);
    res.status(500).json({
      error: true,
      code: 'SCAN_FAILED',
      message: 'Token scan failed. Please try again.'
    });
  }
});

// ─── Stripe routes ───────────────────────────────────────────────────────

const stripeRoutes = createStripeRoutes();
app.use('/stripe', stripeRoutes);

// ─── Auth routes ─────────────────────────────────────────────────────────

app.get('/auth/verify', verifyTierRoute);

// ─── 404 handler ─────────────────────────────────────────────────────────

app.use((req, res) => {
  res.status(404).json({ error: true, message: 'Not found' });
});

// ─── Error handler ───────────────────────────────────────────────────────

app.use((err, req, res, next) => {
  console.error('[SERVER ERROR]', err);
  res.status(500).json({ error: true, message: 'Internal server error' });
});

// ─── Start server ────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`\n🛡️  Token Scanner API v2.0.0`);
  console.log(`   Port: ${PORT}`);
  console.log(`   Env:  ${process.env.NODE_ENV || 'development'}`);
  console.log(`   URL:  ${process.env.FRONTEND_URL || 'http://localhost:' + PORT}`);
  console.log(`   Stripe: ${process.env.STRIPE_SECRET_KEY ? '✅ configured' : '❌ missing key'}`);
  console.log(`   JWT: ${process.env.JWT_SECRET ? '✅ configured' : '❌ missing secret'}\n`);
});
