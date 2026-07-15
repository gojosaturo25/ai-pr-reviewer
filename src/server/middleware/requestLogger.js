import logger from '../../utils/logger.js';

/**
 * HTTP request logging middleware.
 * Logs method, URL, status code, and response time for every request.
 */
export function requestLogger(req, res, next) {
  const start = Date.now();

  // Log when the response finishes
  res.on('finish', () => {
    const duration = Date.now() - start;
    const logData = {
      method: req.method,
      url: req.originalUrl,
      status: res.statusCode,
      duration: `${duration}ms`,
      contentLength: res.get('content-length') || 0,
    };

    // Use appropriate log level based on status code
    if (res.statusCode >= 500) {
      logger.error('Request completed', logData);
    } else if (res.statusCode >= 400) {
      logger.warn('Request completed', logData);
    } else {
      logger.http('Request completed', logData);
    }
  });

  next();
}
