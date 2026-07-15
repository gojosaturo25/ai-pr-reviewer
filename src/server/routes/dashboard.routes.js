import { Router } from 'express';
import Review from '../../models/Review.js';
import AgentLog from '../../models/AgentLog.js';
import { apiRateLimiter } from '../middleware/rateLimiter.js';
import logger from '../../utils/logger.js';

const router = Router();

// Apply rate limiting to all dashboard routes
router.use('/api', apiRateLimiter);

/**
 * GET /api/reviews
 * List past reviews with pagination.
 *
 * Query params:
 *   - page (default: 1)
 *   - limit (default: 20, max: 100)
 *   - owner (optional filter)
 *   - repo (optional filter)
 */
router.get('/api/reviews', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    // Build filter
    const filter = {};
    if (req.query.owner) filter.owner = req.query.owner;
    if (req.query.repo) filter.repo = req.query.repo;

    const [reviews, total] = await Promise.all([
      Review.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select('-reviewComments') // Exclude comments from list view for performance
        .lean(),
      Review.countDocuments(filter),
    ]);

    res.json({
      data: reviews,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/reviews/:id
 * Get a single review with full details.
 */
router.get('/api/reviews/:id', async (req, res, next) => {
  try {
    const review = await Review.findById(req.params.id).lean();

    if (!review) {
      return res.status(404).json({
        error: { message: 'Review not found' },
      });
    }

    res.json({ data: review });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/reviews/:id/logs
 * Get agent logs for a specific review.
 */
router.get('/api/reviews/:id/logs', async (req, res, next) => {
  try {
    const logs = await AgentLog.find({ reviewId: req.params.id })
      .sort({ createdAt: -1 })
      .lean();

    res.json({ data: logs });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/stats
 * Aggregate statistics for the dashboard.
 */
router.get('/api/stats', async (req, res, next) => {
  try {
    const [
      totalReviews,
      avgDuration,
      classificationBreakdown,
      issueStats,
      recentActivity,
    ] = await Promise.all([
      // Total reviews
      Review.countDocuments(),

      // Average review duration
      Review.aggregate([
        { $match: { durationMs: { $gt: 0 } } },
        { $group: { _id: null, avgDuration: { $avg: '$durationMs' } } },
      ]),

      // Change classification breakdown
      Review.aggregate([
        { $group: { _id: '$changeClassification', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),

      // Issue statistics
      Review.aggregate([
        {
          $group: {
            _id: null,
            totalConventionIssues: { $sum: '$conventionIssuesCount' },
            totalRiskIssues: { $sum: '$riskIssuesCount' },
            totalComments: { $sum: { $size: '$reviewComments' } },
            avgCommentsPerReview: { $avg: { $size: '$reviewComments' } },
          },
        },
      ]),

      // Recent activity (reviews per day, last 30 days)
      Review.aggregate([
        {
          $match: {
            createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: { format: '%Y-%m-%d', date: '$createdAt' },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
      ]),
    ]);

    res.json({
      data: {
        totalReviews,
        avgReviewDurationMs: avgDuration[0]?.avgDuration || 0,
        classificationBreakdown: classificationBreakdown.reduce((acc, item) => {
          acc[item._id || 'unknown'] = item.count;
          return acc;
        }, {}),
        issues: {
          totalConventionIssues: issueStats[0]?.totalConventionIssues || 0,
          totalRiskIssues: issueStats[0]?.totalRiskIssues || 0,
          totalComments: issueStats[0]?.totalComments || 0,
          avgCommentsPerReview: Math.round((issueStats[0]?.avgCommentsPerReview || 0) * 10) / 10,
        },
        recentActivity: recentActivity.map((day) => ({
          date: day._id,
          reviews: day.count,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
