import fs from 'fs/promises';
import path from 'path';
import simpleGit from 'simple-git';
import { chunkFile, shouldSkipFile, detectLanguage } from './chunker.js';
import { generateEmbeddings } from './embedder.js';
import { ensureCollection, upsertVectors, deleteFileVectors } from './qdrantStore.js';
import logger from '../utils/logger.js';

/**
 * Codebase indexing orchestrator.
 *
 * Clones (or pulls) a repository, walks through all source files,
 * chunks them semantically, generates embeddings, and stores them in Qdrant.
 *
 * Supports:
 * - Full indexing: process all files in the repo
 * - Incremental indexing: only process files changed since last index
 */

const CLONE_BASE_DIR = '/tmp/ai-pr-reviewer/repos';

/**
 * Full index of a repository: clone → chunk → embed → store.
 *
 * @param {object} params
 * @param {string} params.repoUrl - Git clone URL
 * @param {string} params.repoId - Repository identifier (e.g., "owner/repo")
 * @param {string} [params.branch='main'] - Branch to index
 * @param {string} [params.accessToken] - GitHub access token for private repos
 * @returns {Promise<{ chunksIndexed: number, filesProcessed: number }>}
 */
export async function indexRepository({ repoUrl, repoId, branch = 'main', accessToken }) {
  const startTime = Date.now();
  logger.info('Starting repository indexing', { repoId, branch });

  // ── 1. Clone or update the repository ──────────────
  const repoDir = path.join(CLONE_BASE_DIR, repoId.replace('/', '_'));
  await cloneOrPull({ repoUrl, repoDir, branch, accessToken });

  // ── 2. Ensure Qdrant collection exists ─────────────
  await ensureCollection(repoId);

  // ── 3. Walk files and chunk ────────────────────────
  const allChunks = [];
  const files = await walkDirectory(repoDir);

  logger.info('Files discovered', { repoId, fileCount: files.length });

  let filesProcessed = 0;
  for (const filePath of files) {
    const relativePath = path.relative(repoDir, filePath);

    if (shouldSkipFile(relativePath)) continue;
    if (!detectLanguage(relativePath)) continue;

    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const chunks = chunkFile(content, relativePath, repoId);
      allChunks.push(...chunks);
      filesProcessed++;
    } catch (error) {
      // Skip files that can't be read (binary, permissions, etc.)
      logger.debug('Skipping unreadable file', { filePath: relativePath, error: error.message });
    }
  }

  logger.info('Chunking complete', {
    repoId,
    filesProcessed,
    totalChunks: allChunks.length,
  });

  // ── 4. Generate embeddings ────────────────────────
  if (allChunks.length === 0) {
    logger.warn('No chunks to embed', { repoId });
    return { chunksIndexed: 0, filesProcessed };
  }

  logger.info('Generating embeddings...', { chunkCount: allChunks.length });
  const vectors = await generateEmbeddings(allChunks);

  // ── 5. Store in Qdrant ────────────────────────────
  logger.info('Upserting to Qdrant...', { vectorCount: vectors.length });
  await upsertVectors(repoId, allChunks, vectors);

  const duration = Date.now() - startTime;
  logger.info('Repository indexing complete', {
    repoId,
    filesProcessed,
    chunksIndexed: allChunks.length,
    duration: `${duration}ms`,
  });

  return { chunksIndexed: allChunks.length, filesProcessed };
}

/**
 * Incremental index: only process files that changed.
 *
 * @param {object} params
 * @param {string} params.repoId
 * @param {string[]} params.changedFiles - List of changed file paths
 * @param {string} params.repoDir - Path to the cloned repo
 * @returns {Promise<{ chunksIndexed: number, filesProcessed: number }>}
 */
export async function indexChangedFiles({ repoId, changedFiles, repoDir }) {
  logger.info('Incremental indexing', { repoId, fileCount: changedFiles.length });

  await ensureCollection(repoId);

  const allChunks = [];
  let filesProcessed = 0;

  for (const relativePath of changedFiles) {
    // Delete existing vectors for this file
    await deleteFileVectors(repoId, relativePath);

    const fullPath = path.join(repoDir, relativePath);

    if (shouldSkipFile(relativePath)) continue;
    if (!detectLanguage(relativePath)) continue;

    try {
      // Check if file still exists (might have been deleted in the PR)
      await fs.access(fullPath);
      const content = await fs.readFile(fullPath, 'utf-8');
      const chunks = chunkFile(content, relativePath, repoId);
      allChunks.push(...chunks);
      filesProcessed++;
    } catch {
      // File was deleted or unreadable — vectors already deleted above
      logger.debug('File not found for indexing (may have been deleted)', { relativePath });
    }
  }

  if (allChunks.length > 0) {
    const vectors = await generateEmbeddings(allChunks);
    await upsertVectors(repoId, allChunks, vectors);
  }

  logger.info('Incremental indexing complete', {
    repoId,
    filesProcessed,
    chunksIndexed: allChunks.length,
  });

  return { chunksIndexed: allChunks.length, filesProcessed };
}

// ── Internal helpers ──────────────────────────────────

/**
 * Clone a repo or pull latest changes if already cloned.
 */
async function cloneOrPull({ repoUrl, repoDir, branch, accessToken }) {
  const git = simpleGit();

  // Inject access token into the clone URL for private repos
  let authUrl = repoUrl;
  if (accessToken && repoUrl.startsWith('https://')) {
    authUrl = repoUrl.replace('https://', `https://x-access-token:${accessToken}@`);
  }

  try {
    await fs.access(path.join(repoDir, '.git'));
    // Repo already cloned — pull latest
    const repoGit = simpleGit(repoDir);
    await repoGit.fetch('origin', branch);
    await repoGit.checkout(branch);
    await repoGit.pull('origin', branch);
    logger.info('Repository updated', { repoDir, branch });
  } catch {
    // Not cloned yet — clone it
    await fs.mkdir(repoDir, { recursive: true });
    await git.clone(authUrl, repoDir, ['--branch', branch, '--depth', '1']);
    logger.info('Repository cloned', { repoDir, branch });
  }
}

/**
 * Recursively walk a directory and return all file paths.
 */
async function walkDirectory(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      // Skip hidden directories and common non-code dirs
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'vendor') {
        continue;
      }
      files.push(...(await walkDirectory(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files;
}
