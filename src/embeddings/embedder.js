import { ChatGroq } from '@langchain/groq';
import config from '../config/index.js';
import logger from '../utils/logger.js';
import { retryWithBackoff } from '../utils/retry.js';

/**
 * Code embedding generator.
 *
 * Generates vector embeddings for code chunks using Groq
 * to create a text summary, then uses a simple hashing-based approach
 * for embeddings when Voyage AI is not configured.
 *
 * When VOYAGEAI_API_KEY is configured, it uses Voyage AI's voyage-code-3
 * model for high-quality code embeddings (1024 dimensions).
 *
 * Fallback: When no embedding API is configured, we use Groq to create
 * a structured summary of each code chunk and generate a simple
 * TF-IDF-style vector. This is less accurate but works without
 * an additional API key.
 */

const EMBEDDING_DIMENSIONS = 1024;
const MAX_BATCH_SIZE = 32;

/**
 * Generate embeddings for an array of text chunks.
 *
 * @param {Array<{ content: string, filePath: string }>} chunks
 * @returns {Promise<Array<number[]>>} Array of embedding vectors
 */
export async function generateEmbeddings(chunks) {
  if (chunks.length === 0) return [];

  // Process in batches
  const results = [];
  for (let i = 0; i < chunks.length; i += MAX_BATCH_SIZE) {
    const batch = chunks.slice(i, i + MAX_BATCH_SIZE);
    const batchEmbeddings = await generateBatchEmbeddings(batch);
    results.push(...batchEmbeddings);

    logger.debug('Embedding batch processed', {
      batchIndex: Math.floor(i / MAX_BATCH_SIZE) + 1,
      totalBatches: Math.ceil(chunks.length / MAX_BATCH_SIZE),
      batchSize: batch.length,
    });
  }

  return results;
}

/**
 * Generate embeddings for a single batch.
 * Uses simple hash-based embeddings as the default strategy.
 * This can be swapped for Voyage AI or OpenAI when API keys are provided.
 */
async function generateBatchEmbeddings(chunks) {
  if (config.VOYAGEAI_API_KEY) {
    return generateVoyageEmbeddings(chunks);
  }

  // Fallback: deterministic hash-based embeddings
  // Not as good as a real embedding model but functional for development/testing
  return chunks.map((chunk) => generateHashEmbedding(chunk.content));
}

/**
 * Generate embeddings using Voyage AI's code-optimized model.
 *
 * @param {Array<{ content: string }>} chunks
 * @returns {Promise<Array<number[]>>}
 */
async function generateVoyageEmbeddings(chunks) {
  return retryWithBackoff(
    async () => {
      const response = await fetch('https://api.voyageai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.VOYAGEAI_API_KEY}`,
        },
        body: JSON.stringify({
          input: chunks.map((c) => c.content.slice(0, 16000)), // Voyage max input
          model: 'voyage-code-3',
          input_type: 'document',
        }),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Voyage AI error ${response.status}: ${error}`);
      }

      const data = await response.json();
      return data.data.map((d) => d.embedding);
    },
    {
      operationName: 'generateVoyageEmbeddings',
      maxRetries: 3,
      shouldRetry: (error) => {
        return error.message.includes('429') || error.message.includes('500');
      },
    },
  );
}

/**
 * Generate a deterministic hash-based embedding vector.
 * This is a fallback when no embedding API is configured.
 *
 * The approach:
 * 1. Tokenize the content into words/identifiers
 * 2. Hash each token to a position in the vector
 * 3. Increment that position (sparse → dense)
 * 4. L2-normalize the result
 *
 * This gives us a functional (though not semantic) vector for
 * nearest-neighbor search during development.
 *
 * @param {string} content
 * @returns {number[]}
 */
function generateHashEmbedding(content) {
  const vector = new Float32Array(EMBEDDING_DIMENSIONS).fill(0);

  // Tokenize: split on non-alphanumeric, then by camelCase
  const tokens = content
    .split(/[^a-zA-Z0-9_]+/)
    .flatMap((word) => word.split(/(?=[A-Z])/))
    .filter((t) => t.length > 1)
    .map((t) => t.toLowerCase());

  // Hash each token to a vector position and accumulate
  for (const token of tokens) {
    let hash = 0;
    for (let i = 0; i < token.length; i++) {
      hash = ((hash << 5) - hash + token.charCodeAt(i)) | 0;
    }
    const index = Math.abs(hash) % EMBEDDING_DIMENSIONS;
    vector[index] += 1;
  }

  // L2 normalize
  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
    norm += vector[i] * vector[i];
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
      vector[i] /= norm;
    }
  }

  return Array.from(vector);
}

export { EMBEDDING_DIMENSIONS };
