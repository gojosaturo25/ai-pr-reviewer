import IORedis from 'ioredis';
import config from './index.js';
import logger from '../utils/logger.js';

/**
 * Redis connection factory.
 * BullMQ requires separate connections for Queue and Worker instances.
 * This module provides a factory and a shared connection for general use.
 */

/**
 * Create a new Redis connection with standard options.
 * Each BullMQ Queue and Worker should get its own connection.
 *
 * @param {string} [name='default'] - Connection name for logging
 * @returns {IORedis} Redis connection instance
 */
export function createRedisConnection(name = 'default') {
  const connection = new IORedis({
    host: config.REDIS_HOST,
    port: config.REDIS_PORT,
    password: config.REDIS_PASSWORD || undefined,
    maxRetriesPerRequest: null, // Required by BullMQ
    enableReadyCheck: false,    // Required by BullMQ
    retryStrategy: (times) => {
      if (times > 10) {
        logger.error(`Redis connection (${name}): max retries exceeded`);
        return null; // Stop retrying
      }
      const delay = Math.min(times * 200, 5000);
      logger.warn(`Redis connection (${name}): retry #${times} in ${delay}ms`);
      return delay;
    },
  });

  connection.on('connect', () => {
    logger.info(`Redis connected (${name})`, { host: config.REDIS_HOST, port: config.REDIS_PORT });
  });

  connection.on('error', (err) => {
    logger.error(`Redis error (${name})`, { error: err.message });
  });

  return connection;
}

/**
 * Shared Redis connection for non-BullMQ use cases (health checks, etc.).
 * Lazily initialized.
 */
let sharedConnection = null;

export function getRedisConnection() {
  if (!sharedConnection) {
    sharedConnection = createRedisConnection('shared');
  }
  return sharedConnection;
}

export async function disconnectRedis() {
  if (sharedConnection) {
    await sharedConnection.quit();
    sharedConnection = null;
    logger.info('Redis shared connection closed');
  }
}
