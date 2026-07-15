import { createInstallationClient } from './githubClient.js';
import { retryWithBackoff } from '../utils/retry.js';
import logger from '../utils/logger.js';

/**
 * GitHub Review Poster
 *
 * Posts the composed review comments back to the pull request
 * using the GitHub API's "Create a review" endpoint.
 *
 * Uses octokit.pulls.createReview() which posts all inline comments
 * atomically as a single review (not individual comments).
 *
 * The review event is always COMMENT (informational) — the bot
 * should inform, not approve or request changes.
 */

/**
 * Post a review to a GitHub pull request.
 *
 * @param {object} params
 * @param {number} params.installationId
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {number} params.prNumber
 * @param {string} params.commitSha - The head commit SHA to review against
 * @param {Array<{ path: string, line: number, side: string, body: string }>} params.comments
 * @param {string} params.summary - Overall review body
 * @returns {Promise<{ reviewId: number, htmlUrl: string }>}
 */
export async function postReview({
  installationId,
  owner,
  repo,
  prNumber,
  commitSha,
  comments,
  summary,
}) {
  const octokit = createInstallationClient(installationId);
  const postLogger = logger.child({ operation: 'postReview', prNumber, repo: `${owner}/${repo}` });

  postLogger.info('Posting PR review', {
    commentCount: comments.length,
    summaryLength: summary.length,
  });

  try {
    // Format comments for the GitHub API
    const reviewComments = comments
      .map((comment) => {
        const formatted = {
          path: comment.path,
          body: comment.body,
          side: comment.side || 'RIGHT',
        };

        // GitHub API requires either `line` (single-line) or `start_line` + `line` (multi-line)
        if (comment.line && comment.line > 0) {
          formatted.line = comment.line;
        }

        return formatted;
      })
      .filter((c) => c.path && c.body); // Safety filter

    // Build the review body with a header
    const reviewBody = formatReviewBody(summary);

    // Post the review
    const result = await retryWithBackoff(
      async () => {
        const response = await octokit.pulls.createReview({
          owner,
          repo,
          pull_number: prNumber,
          commit_id: commitSha,
          body: reviewBody,
          event: 'COMMENT', // Informational only — never approve or request changes
          comments: reviewComments.length > 0 ? reviewComments : undefined,
        });
        return response.data;
      },
      {
        operationName: `postReview(${owner}/${repo}#${prNumber})`,
        maxRetries: 3,
        baseDelay: 2000,
        shouldRetry: (error) => {
          const status = error.status || error.response?.status;
          // Retry on rate limits and server errors
          if (status === 403 || status === 429 || status >= 500) return true;
          // Don't retry on 422 (validation errors like invalid line numbers)
          if (status === 422) {
            postLogger.warn('Review validation error — retrying without inline comments', {
              error: error.message,
            });
            return false;
          }
          return false;
        },
      },
    );

    postLogger.info('PR review posted successfully', {
      reviewId: result.id,
      htmlUrl: result.html_url,
    });

    return {
      reviewId: result.id,
      htmlUrl: result.html_url,
    };
  } catch (error) {
    // If posting with inline comments fails (e.g., invalid line numbers),
    // fall back to posting just the summary as a regular comment
    if (error.status === 422 && comments.length > 0) {
      postLogger.warn('Inline comments failed — posting summary-only review');
      return postSummaryOnly({
        installationId, owner, repo, prNumber, commitSha, summary, comments,
      });
    }

    postLogger.error('Failed to post PR review', {
      error: error.message,
      status: error.status,
    });
    throw error;
  }
}

/**
 * Fallback: Post just the summary as a review without inline comments.
 * This handles cases where line numbers are invalid (e.g., the diff
 * has changed since we analyzed it).
 */
async function postSummaryOnly({
  installationId, owner, repo, prNumber, commitSha, summary, comments,
}) {
  const octokit = createInstallationClient(installationId);

  // Include the inline comments as a list in the summary body
  let body = formatReviewBody(summary);

  if (comments.length > 0) {
    body += '\n\n---\n### Inline Comments\n\n';
    body += '*Could not post inline comments (diff may have changed). Listing here instead:*\n\n';
    for (const comment of comments) {
      body += `**\`${comment.path}\`** (line ${comment.line}):\n${comment.body}\n\n`;
    }
  }

  const response = await octokit.pulls.createReview({
    owner,
    repo,
    pull_number: prNumber,
    commit_id: commitSha,
    body,
    event: 'COMMENT',
  });

  logger.info('Summary-only review posted', {
    reviewId: response.data.id,
    htmlUrl: response.data.html_url,
  });

  return {
    reviewId: response.data.id,
    htmlUrl: response.data.html_url,
  };
}

/**
 * Format the review summary with a branded header.
 */
function formatReviewBody(summary) {
  return `## 🤖 AI PR Review

${summary}

---
*Powered by [AI PR Reviewer](https://github.com) — automated code review using multi-agent AI*`;
}
