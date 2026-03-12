/**
 * Rate Limiting — In-memory, per-IP, tier-aware
 * 
 * Free: 3 scans/day (enforced by extension too, but double-check here)
 * Pro:  60 scans/minute
 * 
 * For production scale, replace with Redis-backed limiter.
 */

const jwt = require('jsonwebtoken');

// In-memory stores
const freeDaily = new Map();   // ip -> { date, count }
const proMinute = new Map();   // ip -> { minute, count }

const FREE_DAILY_LIMIT = parseInt(process.env.FREE_SCANS_PER_DAY) || 3;
const PRO_PER_MINUTE = parseInt(process.env.PRO_SCANS_PER_MINUTE) || 60;

// Cleanup old entries every 10 minutes
setInterval(() => {
  const today = new Date().toISOString().slice(0, 10);
  for (const [ip, data] of freeDaily) {
    if (data.date !== today) freeDaily.delete(ip);
  }
  const now = Math.floor(Date.now() / 60000);
  for (const [ip, data] of proMinute) {
    if (data.minute !== now) proMinute.delete(ip);
  }
}, 10 * 60 * 1000);

function rateLimiter(req, res, next) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || 'unknown';

  // Determine tier from auth header
  let tier = 'free';
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.replace('Bearer ', ''), process.env.JWT_SECRET);
      tier = decoded.plan || 'free';
    } catch (e) {
      tier = 'free';
    }
  }

  if (tier === 'free') {
    // Daily limit
    const today = new Date().toISOString().slice(0, 10);
    const entry = freeDaily.get(ip) || { date: today, count: 0 };

    if (entry.date !== today) {
      entry.date = today;
      entry.count = 0;
    }

    if (entry.count >= FREE_DAILY_LIMIT) {
      return res.status(429).json({
        error: true,
        code: 'RATE_LIMITED',
        message: `Free tier limit: ${FREE_DAILY_LIMIT} scans/day. Upgrade to Pro for unlimited scans.`,
        retryAfter: 'tomorrow'
      });
    }

    entry.count++;
    freeDaily.set(ip, entry);

    // Add usage headers
    res.set('X-RateLimit-Limit', String(FREE_DAILY_LIMIT));
    res.set('X-RateLimit-Remaining', String(FREE_DAILY_LIMIT - entry.count));
  } else {
    // Per-minute limit for Pro/Whale
    const minute = Math.floor(Date.now() / 60000);
    const entry = proMinute.get(ip) || { minute, count: 0 };

    if (entry.minute !== minute) {
      entry.minute = minute;
      entry.count = 0;
    }

    if (entry.count >= PRO_PER_MINUTE) {
      return res.status(429).json({
        error: true,
        code: 'RATE_LIMITED',
        message: `Rate limit: ${PRO_PER_MINUTE} scans/minute. Please wait.`,
        retryAfter: '60s'
      });
    }

    entry.count++;
    proMinute.set(ip, entry);

    res.set('X-RateLimit-Limit', String(PRO_PER_MINUTE));
    res.set('X-RateLimit-Remaining', String(PRO_PER_MINUTE - entry.count));
  }

  next();
}

module.exports = { rateLimiter };
