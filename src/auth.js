/**
 * Auth — JWT tier verification
 */

const jwt = require('jsonwebtoken');

/**
 * Middleware that extracts tier from JWT (optional — doesn't block if missing)
 */
function authMiddleware(req, res, next) {
  req.tier = 'free'; // default

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }

  try {
    const token = authHeader.replace('Bearer ', '');
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.tier = decoded.plan || 'free';
    req.customerId = decoded.customerId;
    req.subscriptionId = decoded.sub;
  } catch (err) {
    // Invalid/expired token — treat as free
    req.tier = 'free';
  }

  next();
}

/**
 * GET /auth/verify — verify a tier token and return tier info
 */
async function verifyTierRoute(req, res) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ valid: false, tier: 'free' });
  }

  try {
    const token = authHeader.replace('Bearer ', '');
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Optionally verify with Stripe that subscription is still active
    let isActive = true;
    if (decoded.sub && process.env.STRIPE_SECRET_KEY) {
      try {
        const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
        const subscription = await stripe.subscriptions.retrieve(decoded.sub);
        isActive = ['active', 'trialing'].includes(subscription.status);

        if (isActive) {
          return res.json({
            valid: true,
            tier: decoded.plan || 'pro',
            expiry: new Date(subscription.current_period_end * 1000).toISOString(),
            status: subscription.status
          });
        }
      } catch (stripeErr) {
        console.warn('[AUTH] Stripe verification failed:', stripeErr.message);
        // Fall through to JWT-only validation
      }
    }

    // JWT is valid but couldn't verify with Stripe — trust JWT expiry
    res.json({
      valid: true,
      tier: decoded.plan || 'pro',
      expiry: decoded.exp ? new Date(decoded.exp * 1000).toISOString() : null
    });
  } catch (err) {
    res.status(401).json({ valid: false, tier: 'free', reason: 'Token expired or invalid' });
  }
}

module.exports = { authMiddleware, verifyTierRoute };
