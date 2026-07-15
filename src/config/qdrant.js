import { QdrantClient } from '@qdrant/js-client-rest';
import config from './index.js';
import logger from '../utils/logger.js';

/**
 * Qdrant vector database client.
 * Lazily initialized singleton — the connection is established on first use.
 */

let client = null;

export function getQdrantClient() {
  if (client) return client;

  const options = {
    url: config.QDRANT_URL,
  };

  // Only add API key if provided (not needed for local Docker instance)
  if (config.QDRANT_API_KEY) {
    options.apiKey = config.QDRANT_API_KEY;
  }

  client = new QdrantClient(options);
  logger.info('Qdrant client initialized', { url: config.QDRANT_URL });

  return client;
}

/**
 * Verify Qdrant is reachable. Used for health checks.
 * @returns {Promise<boolean>}
 */
export async function checkQdrantHealth() {
  try {
    const qdrant = getQdrantClient();
    const result = await qdrant.getCollections();
    return !!result;
  } catch (error) {
    logger.error('Qdrant health check failed', { error: error.message });
    return false;
  }
}
