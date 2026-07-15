import mongoose from 'mongoose';

/**
 * Review model — stores the result of each PR review.
 * One document per review job (per PR + commit combination).
 */

const reviewSchema = new mongoose.Schema(
  {
    jobId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    owner: {
      type: String,
      required: true,
    },
    repo: {
      type: String,
      required: true,
    },
    prNumber: {
      type: Number,
      required: true,
    },
    headSha: {
      type: String,
      required: true,
    },
    author: {
      type: String,
      default: '',
    },
    title: {
      type: String,
      default: '',
    },
    changeClassification: {
      type: String,
      enum: [
        'bug_fix', 'feature', 'refactor', 'performance',
        'security', 'docs', 'test', 'config', 'style', 'unknown',
      ],
      default: 'unknown',
    },
    reviewComments: [{
      path: String,
      line: Number,
      side: { type: String, default: 'RIGHT' },
      body: String,
    }],
    reviewSummary: {
      type: String,
      default: '',
    },
    conventionIssuesCount: {
      type: Number,
      default: 0,
    },
    riskIssuesCount: {
      type: Number,
      default: 0,
    },
    agentErrorsCount: {
      type: Number,
      default: 0,
    },
    postStatus: {
      type: String,
      enum: ['posted', 'post_failed', 'not_posted'],
      default: 'not_posted',
    },
    githubReviewId: {
      type: Number,
      default: null,
    },
    githubReviewUrl: {
      type: String,
      default: null,
    },
    durationMs: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt
  },
);

// Compound index for querying reviews by repo + PR
reviewSchema.index({ owner: 1, repo: 1, prNumber: 1 });
// Index for dashboard queries
reviewSchema.index({ createdAt: -1 });

const Review = mongoose.model('Review', reviewSchema);

export default Review;
