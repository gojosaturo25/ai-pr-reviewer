import mongoose from 'mongoose';

/**
 * Repository model — tracks repos where the bot is installed.
 * Stores indexing state for incremental embedding updates.
 */

const repositorySchema = new mongoose.Schema(
  {
    owner: {
      type: String,
      required: true,
    },
    repo: {
      type: String,
      required: true,
    },
    installationId: {
      type: Number,
      required: true,
    },
    defaultBranch: {
      type: String,
      default: 'main',
    },
    lastIndexedSha: {
      type: String,
      default: null,
    },
    lastIndexedAt: {
      type: Date,
      default: null,
    },
    indexedChunks: {
      type: Number,
      default: 0,
    },
    indexedFiles: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  },
);

// Unique repo identifier
repositorySchema.index({ owner: 1, repo: 1 }, { unique: true });

const Repository = mongoose.model('Repository', repositorySchema);

export default Repository;
