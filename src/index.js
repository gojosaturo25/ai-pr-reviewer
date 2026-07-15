import config from './config/index.js';
import { createApp } from './server/app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { disconnectRedis } from './config/redis.js';
import { initializeReviewWorker, closeWorkers } from './queue/workers.js';
import { closeQueues } from './queue/queues.js';
import logger from './utils/logger.js';

/**
 * Application entry point.
 *
 * Boot sequence:
 * 1. Connect to MongoDB
 * 2. Start the Express HTTP server
 * 3. Initialize the BullMQ worker (Phase 1)
 *
 * Graceful shutdown:
 * On SIGTERM/SIGINT, close all connections before exiting.
 */

async function main() {
  try {
    // ── 1. Connect to databases ───────────────────────
    logger.info('Starting AI PR Reviewer...', { env: config.NODE_ENV });
    await connectDatabase();

    // ── 2. Start HTTP server ──────────────────────────
    const app = createApp();
    const server = app.listen(config.PORT, () => {
      logger.info(`Server listening on port ${config.PORT}`, {
        env: config.NODE_ENV,
        port: config.PORT,
      });
    });

    // ── 3. Start BullMQ worker ────────────────────
    initializeReviewWorker();
    logger.info('BullMQ review worker started');

    // ── Graceful Shutdown ─────────────────────────────
    const shutdown = async (signal) => {
      logger.info(`${signal} received. Shutting down gracefully...`);

      // Stop accepting new connections
      server.close(() => {
        logger.info('HTTP server closed');
      });

      // Close database connections
      try {
        await closeWorkers();
        await closeQueues();
        await disconnectDatabase();
        await disconnectRedis();
      } catch (err) {
        logger.error('Error during shutdown', { error: err.message });
      }

      // Give in-flight requests 10 seconds to complete
      setTimeout(() => {
        logger.warn('Forcing shutdown after timeout');
        process.exit(1);
      }, 10000);

      process.exit(0);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    // Log unhandled rejections instead of crashing
    process.on('unhandledRejection', (reason) => {
      logger.error('Unhandled Promise rejection', {
        error: reason instanceof Error ? reason.message : String(reason),
        stack: reason instanceof Error ? reason.stack : undefined,
      });
    });

    process.on('uncaughtException', (error) => {
      logger.error('Uncaught exception', {
        error: error.message,
        stack: error.stack,
      });
      // Uncaught exceptions leave the app in an undefined state — exit
      process.exit(1);
    });
  } catch (error) {
    logger.error('Failed to start application', {
      error: error.message,
      stack: error.stack,
    });
    process.exit(1);
  }
}

main();
