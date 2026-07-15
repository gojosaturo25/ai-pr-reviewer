import { Router } from 'express';
import mongoose from 'mongoose';
import { getRedisConnection } from '../../config/redis.js';
import { checkQdrantHealth } from '../../config/qdrant.js';

const router = Router();

/**
 * GET /health
 * Returns the health status of all service dependencies.
 * Used by Docker health checks and monitoring systems.
 */
router.get('/health', async (req, res) => {
  const checks = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    services: {},
  };

  // MongoDB
  try {
    checks.services.mongodb = mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
  } catch {
    checks.services.mongodb = 'error';
  }

  // Redis
  try {
    const redis = getRedisConnection();
    await redis.ping();
    checks.services.redis = 'connected';
  } catch {
    checks.services.redis = 'error';
  }

  // Qdrant
  try {
    const healthy = await checkQdrantHealth();
    checks.services.qdrant = healthy ? 'connected' : 'error';
  } catch {
    checks.services.qdrant = 'error';
  }

  // Overall status: degraded if any service is down
  const allHealthy = Object.values(checks.services).every((s) => s === 'connected');
  if (!allHealthy) {
    checks.status = 'degraded';
  }

  const statusCode = allHealthy ? 200 : 503;
  res.status(statusCode).json(checks);
});

export default router;
