import rateLimit from 'express-rate-limit';
import config from '../../config/index.js';

/**
 * Rate limiter for the dashboard API endpoints.
 * Protects against abuse without affecting webhook endpoints
 * (GitHub retries on 429, which we don't want).
 */
export const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15-minute window
  max: config.API_RATE_LIMIT_MAX,
  standardHeaders: true,     // Return rate limit info in `RateLimit-*` headers
  legacyHeaders: false,      // Disable `X-RateLimit-*` headers
  message: {
    error: {
      message: 'Too many requests, please try again later.',
    },
  },
});
