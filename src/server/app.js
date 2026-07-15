import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import healthRoutes from './routes/health.routes.js';
import webhookRoutes from './routes/webhook.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import { requestLogger } from './middleware/requestLogger.js';
import { errorHandler } from './middleware/errorHandler.js';

/**
 * Express application factory.
 * Creates and configures the Express app with all middleware and routes.
 *
 * Why a factory? So we can create fresh instances in tests
 * without side effects from previous test runs.
 */
export function createApp() {
  const app = express();

  // ── Security ──────────────────────────────────────────
  app.use(helmet());
  app.use(cors());

  // ── Body Parsing ──────────────────────────────────────
  // We need the raw body for webhook signature verification,
  // so we parse JSON but also store the raw buffer.
  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        // Store raw body for webhook signature verification
        req.rawBody = buf;
      },
    }),
  );

  // ── Logging ───────────────────────────────────────────
  app.use(requestLogger);

  // ── Routes ────────────────────────────────────────────
  app.use(healthRoutes);
  app.use(webhookRoutes);
  app.use(dashboardRoutes);

  // ── Root ──────────────────────────────────────────────
  app.get('/', (req, res) => {
    res.json({
      name: 'AI PR Reviewer',
      version: '1.0.0',
      description: 'AI-powered GitHub PR review bot using multi-agent LangGraph pipeline',
      endpoints: {
        health: '/health',
        webhooks: '/api/webhooks/github',
        reviews: '/api/reviews',
        stats: '/api/stats',
      },
    });
  });

  // ── 404 Handler ───────────────────────────────────────
  app.use((req, res) => {
    res.status(404).json({
      error: { message: `Route not found: ${req.method} ${req.originalUrl}` },
    });
  });

  // ── Error Handler (must be last) ─────────────────────
  app.use(errorHandler);

  return app;
}
