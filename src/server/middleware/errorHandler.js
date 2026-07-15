import logger from '../../utils/logger.js';

/**
 * Global error handling middleware.
 * Must be registered LAST in the middleware chain (4-argument signature).
 *
 * - Logs the full error with stack trace
 * - Returns a sanitized JSON error to the client
 * - Never leaks stack traces in production
 */
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  const statusCode = err.statusCode || err.status || 500;
  const isProduction = process.env.NODE_ENV === 'production';

  // Log the full error
  logger.error('Unhandled error', {
    method: req.method,
    url: req.originalUrl,
    statusCode,
    error: err.message,
    stack: err.stack,
  });

  res.status(statusCode).json({
    error: {
      message: isProduction && statusCode === 500
        ? 'Internal server error'
        : err.message,
      ...(isProduction ? {} : { stack: err.stack }),
    },
  });
}
