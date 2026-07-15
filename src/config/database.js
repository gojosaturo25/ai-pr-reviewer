import mongoose from 'mongoose';
import config from './index.js';
import logger from '../utils/logger.js';

/**
 * MongoDB connection manager.
 * Handles initial connection, reconnection, and graceful shutdown.
 */

let isConnected = false;

export async function connectDatabase() {
  if (isConnected) {
    logger.debug('MongoDB already connected');
    return;
  }

  try {
    const conn = await mongoose.connect(config.MONGODB_URI, {
      // Connection pool settings for production workloads
      maxPoolSize: 10,
      minPoolSize: 2,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });

    isConnected = true;
    logger.info(`MongoDB connected: ${conn.connection.host}:${conn.connection.port}/${conn.connection.name}`);

    // Log connection events
    mongoose.connection.on('error', (err) => {
      logger.error('MongoDB connection error', { error: err.message });
    });

    mongoose.connection.on('disconnected', () => {
      isConnected = false;
      logger.warn('MongoDB disconnected');
    });

    mongoose.connection.on('reconnected', () => {
      isConnected = true;
      logger.info('MongoDB reconnected');
    });
  } catch (error) {
    logger.error('MongoDB connection failed', {
      error: error.message,
      uri: config.MONGODB_URI.replace(/\/\/.*@/, '//***@'), // Mask credentials in logs
    });
    throw error;
  }
}

export async function disconnectDatabase() {
  if (!isConnected) return;
  await mongoose.disconnect();
  isConnected = false;
  logger.info('MongoDB disconnected gracefully');
}
