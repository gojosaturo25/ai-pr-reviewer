import { Octokit } from '@octokit/rest';
import { createAppAuth } from '@octokit/auth-app';
import { retry } from '@octokit/plugin-retry';
import { throttling } from '@octokit/plugin-throttling';
import config from '../config/index.js';
import logger from '../utils/logger.js';

/**
 * GitHub API client factory.
 *
 * Creates Octokit instances authenticated as a GitHub App installation.
 * Each installation (repo where the app is installed) gets its own
 * short-lived token.
 *
 * Includes:
 * - Automatic retry on 5xx errors and rate limit hits
 * - Throttling to stay within GitHub's rate limits
 * - Request logging
 */

// Extend Octokit with retry and throttling plugins
const SmartOctokit = Octokit.plugin(retry, throttling);

/**
 * Decode the private key from base64 (how we store it in env vars)
 * or use it directly if it's already PEM-formatted.
 */
function getPrivateKey() {
  const key = config.GITHUB_APP_PRIVATE_KEY;

  // If it starts with '-----BEGIN', it's already PEM
  if (key.startsWith('-----BEGIN')) {
    return key;
  }

  // Otherwise, decode from base64
  return Buffer.from(key, 'base64').toString('utf-8');
}

/**
 * Create an Octokit instance authenticated as a specific GitHub App installation.
 *
 * @param {number} installationId - The GitHub App installation ID
 * @returns {Octokit} Authenticated Octokit instance
 */
export function createInstallationClient(installationId) {
  const octokit = new SmartOctokit({
    authStrategy: createAppAuth,
    auth: {
      appId: config.GITHUB_APP_ID,
      privateKey: getPrivateKey(),
      installationId,
    },
    throttle: {
      onRateLimit: (retryAfter, options, octokit, retryCount) => {
        logger.warn('GitHub API rate limit hit', {
          method: options.method,
          url: options.url,
          retryAfter,
          retryCount,
        });
        // Retry twice on rate limit
        if (retryCount < 2) {
          logger.info(`Retrying GitHub API call after ${retryAfter}s`);
          return true;
        }
        return false;
      },
      onSecondaryRateLimit: (retryAfter, options, octokit, retryCount) => {
        logger.warn('GitHub API secondary rate limit hit', {
          method: options.method,
          url: options.url,
          retryAfter,
        });
        if (retryCount < 1) {
          return true;
        }
        return false;
      },
    },
    request: {
      retries: 3,
      retryAfter: 1,
    },
    log: {
      debug: () => {},
      info: () => {},
      warn: (msg) => logger.warn(`Octokit: ${msg}`),
      error: (msg) => logger.error(`Octokit: ${msg}`),
    },
  });

  return octokit;
}

/**
 * Create an Octokit instance authenticated as the GitHub App itself
 * (not as an installation). Used for app-level operations.
 *
 * @returns {Octokit}
 */
export function createAppClient() {
  return new SmartOctokit({
    authStrategy: createAppAuth,
    auth: {
      appId: config.GITHUB_APP_ID,
      privateKey: getPrivateKey(),
    },
  });
}
