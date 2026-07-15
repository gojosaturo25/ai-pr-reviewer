import { getQdrantClient } from '../config/qdrant.js';
import { EMBEDDING_DIMENSIONS } from './embedder.js';
import logger from '../utils/logger.js';
import crypto from 'crypto';

/**
 * Qdrant vector store operations.
 *
 * Manages collections, upserting code chunk vectors, and querying
 * for similar code. Each repository gets its own collection.
 */

const COLLECTION_PREFIX = 'repo_';

/**
 * Get the Qdrant collection name for a repository.
 *
 * @param {string} repoId - e.g., "owner/repo"
 * @returns {string} Sanitized collection name
 */
export function getCollectionName(repoId) {
  // Qdrant collection names can't contain slashes
  return COLLECTION_PREFIX + repoId.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Ensure a collection exists for a repository.
 * Creates it if it doesn't exist.
 *
 * @param {string} repoId
 * @returns {Promise<void>}
 */
export async function ensureCollection(repoId) {
  const client = getQdrantClient();
  const collectionName = getCollectionName(repoId);

  try {
    // Check if collection exists
    const collections = await client.getCollections();
    const exists = collections.collections.some((c) => c.name === collectionName);

    if (exists) {
      logger.debug('Qdrant collection already exists', { collectionName });
      return;
    }

    // Create the collection
    await client.createCollection(collectionName, {
      vectors: {
        size: EMBEDDING_DIMENSIONS,
        distance: 'Cosine',
      },
      // Optimize for our workload
      optimizers_config: {
        default_segment_number: 2,
      },
    });

    // Create a payload index on filePath for filtered queries
    await client.createPayloadIndex(collectionName, {
      field_name: 'filePath',
      field_schema: 'keyword',
    });

    await client.createPayloadIndex(collectionName, {
      field_name: 'language',
      field_schema: 'keyword',
    });

    logger.info('Qdrant collection created', {
      collectionName,
      dimensions: EMBEDDING_DIMENSIONS,
    });
  } catch (error) {
    logger.error('Failed to ensure Qdrant collection', {
      collectionName,
      error: error.message,
    });
    throw error;
  }
}

/**
 * Generate a deterministic point ID from file path and content.
 * Qdrant requires numeric or UUID point IDs.
 *
 * @param {string} filePath
 * @param {number} startLine
 * @returns {string} UUID v5-style ID
 */
function generatePointId(filePath, startLine) {
  const input = `${filePath}:${startLine}`;
  const hash = crypto.createHash('md5').update(input).digest('hex');
  // Format as UUID
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    hash.slice(12, 16),
    hash.slice(16, 20),
    hash.slice(20, 32),
  ].join('-');
}

/**
 * Upsert code chunk vectors into Qdrant.
 *
 * @param {string} repoId
 * @param {Array<{
 *   content: string,
 *   filePath: string,
 *   language: string,
 *   chunkType: string,
 *   startLine: number,
 *   endLine: number,
 * }>} chunks
 * @param {Array<number[]>} vectors - Corresponding embedding vectors
 * @returns {Promise<void>}
 */
export async function upsertVectors(repoId, chunks, vectors) {
  if (chunks.length !== vectors.length) {
    throw new Error(`Chunk count (${chunks.length}) != vector count (${vectors.length})`);
  }

  const client = getQdrantClient();
  const collectionName = getCollectionName(repoId);

  // Upsert in batches of 100
  const batchSize = 100;
  for (let i = 0; i < chunks.length; i += batchSize) {
    const batchChunks = chunks.slice(i, i + batchSize);
    const batchVectors = vectors.slice(i, i + batchSize);

    const points = batchChunks.map((chunk, idx) => ({
      id: generatePointId(chunk.filePath, chunk.startLine),
      vector: batchVectors[idx],
      payload: {
        content: chunk.content,
        filePath: chunk.filePath,
        language: chunk.language,
        chunkType: chunk.chunkType,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        repoId: chunk.repoId,
      },
    }));

    await client.upsert(collectionName, {
      wait: true,
      points,
    });

    logger.debug('Vectors upserted', {
      collectionName,
      batchStart: i,
      batchSize: points.length,
    });
  }

  logger.info('Vectors upserted to Qdrant', {
    repoId,
    totalChunks: chunks.length,
  });
}

/**
 * Query Qdrant for code chunks similar to a query vector.
 *
 * @param {string} repoId
 * @param {number[]} queryVector
 * @param {object} [options]
 * @param {number} [options.limit=5] - Number of results to return
 * @param {string} [options.language] - Filter by programming language
 * @param {number} [options.scoreThreshold=0.3] - Minimum similarity score
 * @returns {Promise<Array<{
 *   content: string,
 *   filePath: string,
 *   language: string,
 *   chunkType: string,
 *   score: number,
 * }>>}
 */
export async function querySimilarCode(repoId, queryVector, options = {}) {
  const { limit = 5, language, scoreThreshold = 0.3 } = options;
  const client = getQdrantClient();
  const collectionName = getCollectionName(repoId);

  try {
    // Build filter conditions
    const filter = { must: [] };
    if (language) {
      filter.must.push({
        key: 'language',
        match: { value: language },
      });
    }

    const results = await client.query(collectionName, {
      query: queryVector,
      limit,
      with_payload: true,
      score_threshold: scoreThreshold,
      ...(filter.must.length > 0 ? { filter } : {}),
    });

    return results.map((point) => ({
      content: point.payload.content,
      filePath: point.payload.filePath,
      language: point.payload.language,
      chunkType: point.payload.chunkType,
      startLine: point.payload.startLine,
      endLine: point.payload.endLine,
      score: point.score,
    }));
  } catch (error) {
    // If collection doesn't exist, return empty results instead of crashing
    if (error.message?.includes('Not found') || error.status === 404) {
      logger.warn('Qdrant collection not found — no embeddings indexed yet', { repoId });
      return [];
    }
    throw error;
  }
}

/**
 * Delete all vectors for a specific file (used during incremental updates).
 *
 * @param {string} repoId
 * @param {string} filePath
 * @returns {Promise<void>}
 */
export async function deleteFileVectors(repoId, filePath) {
  const client = getQdrantClient();
  const collectionName = getCollectionName(repoId);

  try {
    await client.delete(collectionName, {
      wait: true,
      filter: {
        must: [
          { key: 'filePath', match: { value: filePath } },
        ],
      },
    });

    logger.debug('Vectors deleted for file', { repoId, filePath });
  } catch (error) {
    if (error.message?.includes('Not found') || error.status === 404) {
      return; // Collection doesn't exist yet, nothing to delete
    }
    throw error;
  }
}
