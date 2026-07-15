import crypto from 'crypto';
import config from '../config/index.js';
import logger from '../utils/logger.js';
import { enqueueReviewJob } from '../queue/queues.js';

/**
 * GitHub webhook handler.
 *
 * Responsibilities:
 * 1. Verify the webhook signature (X-Hub-Signature-256)
 * 2. Filter for relevant events (pull_request opened/synchronize)
 * 3. Extract PR metadata
 * 4. Enqueue a review job
 */

/**
 * Verify the webhook signature using HMAC SHA-256.
 *
 * @param {Buffer} rawBody - The raw request body
 * @param {string} signature - The X-Hub-Signature-256 header value
 * @returns {boolean} Whether the signature is valid
 */
export function verifyWebhookSignature(rawBody, signature) {
  if (!signature) {
    logger.warn('Webhook signature missing');
    return false;
  }

  const expected = `sha256=${crypto
    .createHmac('sha256', config.GITHUB_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex')}`;

  // Constant-time comparison to prevent timing attacks
  try {
    return crypto.timingSafeEqual(
      Buffer.from(signature, 'utf-8'),
      Buffer.from(expected, 'utf-8'),
    );
  } catch {
    return false;
  }
}

/**
 * The set of PR actions we care about.
 * - opened: New PR created
 * - synchronize: New commits pushed to an existing PR
 * - reopened: Closed PR reopened
 */
const RELEVANT_ACTIONS = new Set(['opened', 'synchronize', 'reopened']);

/**
 * Handle an incoming webhook event.
 *
 * @param {object} params
 * @param {string} params.event - The X-GitHub-Event header
 * @param {string} params.deliveryId - The X-GitHub-Delivery header
 * @param {object} params.payload - The parsed JSON payload
 * @returns {Promise<{ status: string, jobId?: string }>}
 */
export async function handleWebhookEvent({ event, deliveryId, payload }) {
  logger.info('Webhook event received', {
    event,
    deliveryId,
    action: payload.action,
  });

  // Only handle pull_request events
  if (event !== 'pull_request') {
    logger.debug('Ignoring non-PR event', { event });
    return { status: 'ignored', reason: `Event type '${event}' not handled` };
  }

  // Only handle relevant actions
  if (!RELEVANT_ACTIONS.has(payload.action)) {
    logger.debug('Ignoring PR action', { action: payload.action });
    return { status: 'ignored', reason: `Action '${payload.action}' not handled` };
  }

  // Don't review bot PRs (avoid infinite loops)
  const prAuthor = payload.pull_request?.user?.login || '';
  if (prAuthor.endsWith('[bot]')) {
    logger.info('Ignoring bot PR', { author: prAuthor });
    return { status: 'ignored', reason: 'Bot PR' };
  }

  // Extract PR metadata
  const pr = payload.pull_request;
  const repo = payload.repository;

  const jobData = {
    owner: repo.owner.login,
    repo: repo.name,
    prNumber: pr.number,
    installationId: payload.installation.id,
    action: payload.action,
    headSha: pr.head.sha,
    baseSha: pr.base.sha,
    baseBranch: pr.base.ref,
    headBranch: pr.head.ref,
    author: pr.user.login,
    title: pr.title,
    body: pr.body || '',
    deliveryId,
  };

  logger.info('Enqueuing PR review job', {
    owner: jobData.owner,
    repo: jobData.repo,
    prNumber: jobData.prNumber,
    action: jobData.action,
  });

  // Enqueue the review job — processing happens asynchronously
  const job = await enqueueReviewJob(jobData);

  logger.info('Review job enqueued', {
    jobId: job.id,
    prNumber: jobData.prNumber,
  });

  return { status: 'queued', jobId: job.id };
}
