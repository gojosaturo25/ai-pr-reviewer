import logger from './logger.js';

/**
 * Generic retry utility with exponential backoff and jitter.
 *
 * Used for:
 * - GitHub API calls (rate limits, transient errors)
 * - Anthropic API calls (overloaded, rate limits)
 * - Any external service call that may transiently fail
 *
 * @param {Function} fn - Async function to retry
 * @param {object} options
 * @param {number} options.maxRetries - Maximum number of retry attempts (default: 3)
 * @param {number} options.baseDelay - Base delay in ms (default: 1000)
 * @param {number} options.maxDelay - Maximum delay in ms (default: 30000)
 * @param {Function} options.shouldRetry - Predicate: (error) => boolean (default: always retry)
 * @param {string} options.operationName - Name for logging (default: 'operation')
 * @returns {Promise<*>} Result of the function
 */
export async function retryWithBackoff(fn, options = {}) {
  const {
    maxRetries = 3,
    baseDelay = 1000,
    maxDelay = 30000,
    shouldRetry = () => true,
    operationName = 'operation',
  } = options;

  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (attempt === maxRetries || !shouldRetry(error)) {
        logger.error(`${operationName} failed after ${attempt + 1} attempt(s)`, {
          error: error.message,
          attempt: attempt + 1,
          maxRetries,
        });
        throw error;
      }

      // Exponential backoff with jitter
      const exponentialDelay = baseDelay * Math.pow(2, attempt);
      const jitter = Math.random() * baseDelay;
      const delay = Math.min(exponentialDelay + jitter, maxDelay);

      logger.warn(`${operationName} failed, retrying in ${Math.round(delay)}ms`, {
        error: error.message,
        attempt: attempt + 1,
        nextAttempt: attempt + 2,
        delay: Math.round(delay),
      });

      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}
