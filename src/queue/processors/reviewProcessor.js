import { createJobLogger } from '../../utils/logger.js';
import { fetchPRDiff, fetchPRDetails } from '../../github/diffFetcher.js';
import { postReview } from '../../github/reviewPoster.js';
import { runReviewPipeline } from '../../agents/graph.js';
import Review from '../../models/Review.js';
import AgentLog from '../../models/AgentLog.js';

/**
 * PR Review job processor.
 *
 * This is the main orchestrator that ties together the full pipeline:
 * 1. Fetch the PR diff from GitHub
 * 2. Run the multi-agent LangGraph pipeline
 * 3. Post review comments back to GitHub
 * 4. Save the review record to MongoDB
 *
 * Error handling strategy:
 * - If fetching the diff fails → job fails (BullMQ retries)
 * - If the agent pipeline partially fails → still post whatever results we have
 * - If posting to GitHub fails → save the review anyway, mark as "post_failed"
 * - If saving to MongoDB fails → log the error (non-critical)
 */

/**
 * Process a PR review job.
 *
 * @param {import('bullmq').Job} job - The BullMQ job
 * @returns {Promise<object>} Processing result
 */
export async function processReviewJob(job) {
  const { owner, repo, prNumber, installationId, headSha } = job.data;
  const log = createJobLogger(job.id, { owner, repo, prNumber });
  const startTime = Date.now();

  log.info('Starting PR review', { action: job.data.action });

  try {
    // ── Step 1: Fetch PR data from GitHub ───────────
    log.info('Fetching PR diff and details...');
    await job.updateProgress(10);

    const [diff, details] = await Promise.all([
      fetchPRDiff({ installationId, owner, repo, prNumber }),
      fetchPRDetails({ installationId, owner, repo, prNumber }),
    ]);

    log.info('PR data fetched', {
      diffLength: diff.length,
      filesChanged: details.changedFiles,
      additions: details.additions,
      deletions: details.deletions,
    });
    await job.updateProgress(20);

    // ── Step 2: Run multi-agent review pipeline ─────
    log.info('Running multi-agent review pipeline...');

    const pipelineResult = await runReviewPipeline({
      diff,
      metadata: {
        owner,
        repo,
        prNumber,
        installationId,
        author: details.author || job.data.author,
        title: details.title || job.data.title,
        body: details.body || job.data.body,
        baseBranch: details.baseBranch || job.data.baseBranch,
        headBranch: details.headBranch || job.data.headBranch,
      },
      files: details.files,
    });

    log.info('Review pipeline completed', {
      commentCount: pipelineResult.reviewComments.length,
      classification: pipelineResult.changeClassification,
      agentErrors: pipelineResult.agentErrors.length,
      duration: `${pipelineResult.duration}ms`,
    });
    await job.updateProgress(70);

    // ── Step 3: Post review to GitHub ───────────────
    let postResult = null;
    let postStatus = 'not_posted';

    try {
      log.info('Posting review to GitHub...');
      postResult = await postReview({
        installationId,
        owner,
        repo,
        prNumber,
        commitSha: headSha || details.headSha,
        comments: pipelineResult.reviewComments,
        summary: pipelineResult.reviewSummary,
      });

      postStatus = 'posted';
      log.info('Review posted to GitHub', {
        reviewId: postResult.reviewId,
        htmlUrl: postResult.htmlUrl,
      });
    } catch (postError) {
      postStatus = 'post_failed';
      log.error('Failed to post review to GitHub', {
        error: postError.message,
      });
      // Don't throw — we still want to save the review record
    }
    await job.updateProgress(90);

    // ── Step 4: Save to MongoDB ────────────────────
    try {
      const review = await Review.create({
        jobId: job.id,
        owner,
        repo,
        prNumber,
        headSha: headSha || details.headSha,
        author: details.author || job.data.author,
        title: details.title || job.data.title,
        changeClassification: pipelineResult.changeClassification,
        reviewComments: pipelineResult.reviewComments,
        reviewSummary: pipelineResult.reviewSummary,
        conventionIssuesCount: pipelineResult.conventionIssues?.length || 0,
        riskIssuesCount: pipelineResult.riskIssues?.length || 0,
        agentErrorsCount: pipelineResult.agentErrors?.length || 0,
        postStatus,
        githubReviewId: postResult?.reviewId || null,
        githubReviewUrl: postResult?.htmlUrl || null,
        durationMs: Date.now() - startTime,
      });

      // Save agent logs
      if (pipelineResult.agentErrors.length > 0) {
        await AgentLog.create({
          reviewId: review._id,
          jobId: job.id,
          owner,
          repo,
          prNumber,
          errors: pipelineResult.agentErrors,
          changeAnalysis: pipelineResult.changeAnalysis?.slice(0, 5000),
          conventionIssues: pipelineResult.conventionIssues,
          riskIssues: pipelineResult.riskIssues,
        });
      }

      log.info('Review record saved to MongoDB', { reviewId: review._id });
    } catch (dbError) {
      log.error('Failed to save review to MongoDB (non-critical)', {
        error: dbError.message,
      });
    }

    await job.updateProgress(100);

    const totalDuration = Date.now() - startTime;
    log.info('PR review completed', {
      duration: `${totalDuration}ms`,
      commentCount: pipelineResult.reviewComments.length,
      postStatus,
    });

    return {
      prNumber,
      owner,
      repo,
      commentCount: pipelineResult.reviewComments.length,
      classification: pipelineResult.changeClassification,
      postStatus,
      duration: totalDuration,
    };
  } catch (error) {
    log.error('PR review failed', {
      error: error.message,
      stack: error.stack,
    });
    throw error; // BullMQ will handle retry
  }
}
