#!/usr/bin/env node

/**
 * CLI script to index a repository into Qdrant.
 *
 * Usage:
 *   node scripts/indexRepo.js --repo owner/repo --branch main
 *   node scripts/indexRepo.js --repo owner/repo --url https://github.com/owner/repo.git
 *
 * Requires:
 *   - QDRANT_URL to be configured (or Qdrant running locally on :6333)
 *   - VOYAGEAI_API_KEY (optional, falls back to hash-based embeddings)
 *   - GITHUB_APP_PRIVATE_KEY + GITHUB_APP_ID (for private repos)
 */

import 'dotenv/config';
import { indexRepository } from '../src/embeddings/indexer.js';
import logger from '../src/utils/logger.js';

// Parse CLI args
const args = process.argv.slice(2);
const flags = {};

for (let i = 0; i < args.length; i += 2) {
  const key = args[i].replace('--', '');
  flags[key] = args[i + 1];
}

if (!flags.repo) {
  console.error('Usage: node scripts/indexRepo.js --repo owner/repo [--branch main] [--url clone-url]');
  process.exit(1);
}

const repoId = flags.repo;
const branch = flags.branch || 'main';
const repoUrl = flags.url || `https://github.com/${repoId}.git`;

async function main() {
  logger.info('Starting repository indexing via CLI', { repoId, branch, repoUrl });

  try {
    const result = await indexRepository({
      repoUrl,
      repoId,
      branch,
    });

    logger.info('Indexing complete!', result);
    console.log(`\n✅ Successfully indexed ${result.chunksIndexed} chunks from ${result.filesProcessed} files.`);
  } catch (error) {
    logger.error('Indexing failed', { error: error.message, stack: error.stack });
    console.error(`\n❌ Indexing failed: ${error.message}`);
    process.exit(1);
  }
}

main();
