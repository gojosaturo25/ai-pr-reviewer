import winston from 'winston';
import config from '../config/index.js';

/**
 * Application-wide logger using Winston.
 *
 * - Production: JSON format for structured log ingestion (Datadog, CloudWatch, etc.)
 * - Development: Colorized, human-readable output
 *
 * Usage:
 *   import logger from './utils/logger.js';
 *   logger.info('Webhook received', { prNumber: 42, repo: 'owner/repo' });
 *
 * For job-scoped logging, use createJobLogger() to attach a correlationId
 * that traces through the entire review pipeline.
 */

const { combine, timestamp, printf, colorize, json, errors } = winston.format;

// Human-readable format for development
const devFormat = combine(
  colorize({ all: true }),
  timestamp({ format: 'HH:mm:ss' }),
  errors({ stack: true }),
  printf(({ timestamp, level, message, stack, ...meta }) => {
    const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
    return `${timestamp} ${level}: ${stack || message}${metaStr}`;
  }),
);

// Structured JSON format for production
const prodFormat = combine(
  timestamp(),
  errors({ stack: true }),
  json(),
);

const logger = winston.createLogger({
  level: config.LOG_LEVEL,
  defaultMeta: { service: 'ai-pr-reviewer' },
  format: config.NODE_ENV === 'production' ? prodFormat : devFormat,
  transports: [
    new winston.transports.Console(),
  ],
  // Don't exit on uncaught exceptions — let the process manager handle it
  exitOnError: false,
});

/**
 * Create a child logger with a correlationId attached to every log line.
 * Use this inside BullMQ job processors so all logs for a single review
 * can be traced together.
 *
 * @param {string} jobId - The BullMQ job ID
 * @param {object} meta - Additional metadata (repo, prNumber, etc.)
 * @returns {winston.Logger} Child logger
 */
export function createJobLogger(jobId, meta = {}) {
  return logger.child({
    jobId,
    ...meta,
  });
}

export default logger;
