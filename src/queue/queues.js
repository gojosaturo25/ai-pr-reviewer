import { Queue } from 'bullmq';
import { createRedisConnection } from '../config/redis.js';
import logger from '../utils/logger.js';

/**
 * BullMQ Queue definitions.
 *
 * We use a single queue for PR review jobs. Each job contains
 * the PR metadata needed to fetch the diff and run the review pipeline.
 *
 * Job options:
 * - attempts: 3 (retry failed jobs)
 * - backoff: exponential (1s, 2s, 4s)
 * - removeOnComplete: keep last 100 for debugging
 * - removeOnFail: keep last 200 for debugging
 */

const REVIEW_QUEUE_NAME = 'pr-review';

let reviewQueue = null;

/**
 * Get or create the review queue singleton.
 * @returns {Queue}
 */
export function getReviewQueue() {
  if (reviewQueue) return reviewQueue;

  reviewQueue = new Queue(REVIEW_QUEUE_NAME, {
    connection: createRedisConnection('review-queue'),
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 1000,
      },
      removeOnComplete: {
        count: 100,
      },
      removeOnFail: {
        count: 200,
      },
    },
  });

  logger.info('Review queue initialized', { name: REVIEW_QUEUE_NAME });
  return reviewQueue;
}

/**
 * Enqueue a PR review job.
 *
 * @param {object} jobData - PR metadata (owner, repo, prNumber, etc.)
 * @returns {Promise<import('bullmq').Job>} The created job
 */
export async function enqueueReviewJob(jobData) {
  const queue = getReviewQueue();

  // Use a deterministic job ID to prevent duplicate reviews
  // for the same PR at the same commit
  const jobId = `review-${jobData.owner}-${jobData.repo}-${jobData.prNumber}-${jobData.headSha}`;

  const job = await queue.add('review', jobData, {
    jobId,
    // Priority: synchronize events are lower priority than new PRs
    priority: jobData.action === 'opened' ? 1 : 2,
  });

  logger.info('Review job added to queue', {
    jobId: job.id,
    owner: jobData.owner,
    repo: jobData.repo,
    prNumber: jobData.prNumber,
  });

  return job;
}

/**
 * Close the queue connection. Called during graceful shutdown.
 */
export async function closeQueues() {
  if (reviewQueue) {
    await reviewQueue.close();
    reviewQueue = null;
    logger.info('Review queue closed');
  }
}
