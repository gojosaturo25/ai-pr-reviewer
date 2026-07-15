import mongoose from 'mongoose';

/**
 * AgentLog model — stores detailed per-agent execution data
 * for debugging and observability.
 */

const agentLogSchema = new mongoose.Schema(
  {
    reviewId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Review',
      required: true,
    },
    jobId: {
      type: String,
      required: true,
    },
    owner: String,
    repo: String,
    prNumber: Number,
    errors: [{
      agent: String,
      error: String,
      timestamp: String,
    }],
    changeAnalysis: {
      type: String,
      default: '',
    },
    conventionIssues: [{
      file: String,
      line: Number,
      severity: String,
      issue: String,
      suggestion: String,
      existingPattern: String,
    }],
    riskIssues: [{
      file: String,
      line: Number,
      severity: String,
      category: String,
      risk: String,
      explanation: String,
    }],
  },
  {
    timestamps: true,
  },
);

agentLogSchema.index({ reviewId: 1 });
agentLogSchema.index({ jobId: 1 });

const AgentLog = mongoose.model('AgentLog', agentLogSchema);

export default AgentLog;
