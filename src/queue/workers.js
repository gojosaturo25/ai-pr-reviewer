import { Worker } from 'bullmq';
import { createRedisConnection } from '../config/redis.js';
import { processReviewJob } from './processors/reviewProcessor.js';
import logger from '../utils/logger.js';

/**
 * BullMQ Worker definitions.
 *
 * Workers consume jobs from the queue and process them.
 * Each worker runs in the same process as the Express server
 * (for simplicity), but could be separated into its own process
 * for horizontal scaling.
 */

const REVIEW_QUEUE_NAME = 'pr-review';

let reviewWorker = null;

/**
 * Initialize the review worker.
 * Should be called once during application startup.
 *
 * @returns {Worker}
 */
export function initializeReviewWorker() {
  if (reviewWorker) {
    logger.warn('Review worker already initialized');
    return reviewWorker;
  }

  reviewWorker = new Worker(
    REVIEW_QUEUE_NAME,
    async (job) => {
      return processReviewJob(job);
    },
    {
      connection: createRedisConnection('review-worker'),
      concurrency: 2, // Process up to 2 reviews simultaneously
      limiter: {
        max: 5,        // Max 5 jobs
        duration: 60000, // per minute (to respect API rate limits)
      },
    },
  );

  // ── Worker Event Handlers ──────────────────────────

  reviewWorker.on('completed', (job, result) => {
    logger.info('Review job completed', {
      jobId: job.id,
      prNumber: job.data.prNumber,
      repo: `${job.data.owner}/${job.data.repo}`,
      duration: `${Date.now() - job.timestamp}ms`,
    });
  });

  reviewWorker.on('failed', (job, error) => {
    logger.error('Review job failed', {
      jobId: job?.id,
      prNumber: job?.data?.prNumber,
      repo: job ? `${job.data.owner}/${job.data.repo}` : 'unknown',
      error: error.message,
      attemptsMade: job?.attemptsMade,
      attemptsMax: job?.opts?.attempts,
    });
  });

  reviewWorker.on('error', (error) => {
    logger.error('Review worker error', { error: error.message });
  });

  reviewWorker.on('stalled', (jobId) => {
    logger.warn('Review job stalled', { jobId });
  });

  logger.info('Review worker initialized', {
    queue: REVIEW_QUEUE_NAME,
    concurrency: 2,
  });

  return reviewWorker;
}

/**
 * Close the worker gracefully. Called during shutdown.
 */
export async function closeWorkers() {
  if (reviewWorker) {
    await reviewWorker.close();
    reviewWorker = null;
    logger.info('Review worker closed');
  }
}
