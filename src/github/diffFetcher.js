import { createInstallationClient } from './githubClient.js';
import logger from '../utils/logger.js';
import { retryWithBackoff } from '../utils/retry.js';

/**
 * Fetch the diff for a pull request from the GitHub API.
 *
 * Uses the PR diff endpoint with `Accept: application/vnd.github.diff`
 * to get the standard unified diff format.
 *
 * Also fetches PR metadata (title, body, files changed) for context.
 */

/**
 * Fetch the unified diff for a PR.
 *
 * @param {object} params
 * @param {number} params.installationId
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {number} params.prNumber
 * @returns {Promise<string>} Raw unified diff text
 */
export async function fetchPRDiff({ installationId, owner, repo, prNumber }) {
  const octokit = createInstallationClient(installationId);

  const diff = await retryWithBackoff(
    async () => {
      const response = await octokit.pulls.get({
        owner,
        repo,
        pull_number: prNumber,
        mediaType: {
          format: 'diff',
        },
      });
      return response.data;
    },
    {
      operationName: `fetchPRDiff(${owner}/${repo}#${prNumber})`,
      maxRetries: 3,
      shouldRetry: (error) => {
        // Retry on 5xx, rate limits, and network errors
        const status = error.status || error.response?.status;
        return !status || status >= 500 || status === 403 || status === 429;
      },
    },
  );

  logger.info('PR diff fetched', {
    owner,
    repo,
    prNumber,
    diffLength: diff.length,
  });

  return diff;
}

/**
 * Fetch detailed PR metadata including the list of changed files.
 *
 * @param {object} params
 * @param {number} params.installationId
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {number} params.prNumber
 * @returns {Promise<object>} PR metadata
 */
export async function fetchPRDetails({ installationId, owner, repo, prNumber }) {
  const octokit = createInstallationClient(installationId);

  const [prResponse, filesResponse] = await Promise.all([
    retryWithBackoff(
      () => octokit.pulls.get({ owner, repo, pull_number: prNumber }),
      { operationName: `fetchPRDetails(${owner}/${repo}#${prNumber})` },
    ),
    retryWithBackoff(
      () => octokit.pulls.listFiles({ owner, repo, pull_number: prNumber, per_page: 100 }),
      { operationName: `fetchPRFiles(${owner}/${repo}#${prNumber})` },
    ),
  ]);

  const pr = prResponse.data;
  const files = filesResponse.data;

  return {
    title: pr.title,
    body: pr.body || '',
    author: pr.user.login,
    baseBranch: pr.base.ref,
    headBranch: pr.head.ref,
    baseSha: pr.base.sha,
    headSha: pr.head.sha,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changed_files,
    files: files.map((f) => ({
      filename: f.filename,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      patch: f.patch || '',
    })),
  };
}
