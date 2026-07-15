import 'dotenv/config';
import { z } from 'zod';

/**
 * Central configuration — loaded once from environment variables.
 * Uses Zod for validation: the process will exit immediately if
 * any required variable is missing or invalid, preventing silent
 * misconfiguration in production.
 */

const envSchema = z.object({
  // Server
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'http', 'debug']).default('info'),

  // GitHub App
  GITHUB_APP_ID: z.string().min(1, 'GITHUB_APP_ID is required'),
  GITHUB_APP_PRIVATE_KEY: z.string().min(1, 'GITHUB_APP_PRIVATE_KEY is required'),
  GITHUB_WEBHOOK_SECRET: z.string().min(1, 'GITHUB_WEBHOOK_SECRET is required'),

  // Groq
  GROQ_API_KEY: z.string().min(1, 'GROQ_API_KEY is required'),
  GROQ_MODEL: z.string().default('llama-3.3-70b-versatile'),

  // Voyage AI (embeddings)
  VOYAGEAI_API_KEY: z.string().optional().default(''),

  // MongoDB
  MONGODB_URI: z.string().url().default('mongodb://localhost:27017/ai-pr-reviewer'),

  // Redis
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),

  // Qdrant
  QDRANT_URL: z.string().url().default('http://localhost:6333'),
  QDRANT_API_KEY: z.string().optional().default(''),

  // Rate limits
  API_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
});

/**
 * Parse and validate all environment variables.
 * In test/development mode, we allow some variables to be empty
 * by providing sensible defaults.
 */
function loadConfig() {
  // In test mode, supply dummy defaults for required secrets
  // so unit tests can run without a full .env file.
  const isTest = process.env.NODE_ENV === 'test';
  const defaults = isTest
    ? {
        GITHUB_APP_ID: 'test-app-id',
        GITHUB_APP_PRIVATE_KEY: 'test-private-key',
        GITHUB_WEBHOOK_SECRET: 'test-webhook-secret',
        ANTHROPIC_API_KEY: 'test-anthropic-key',
        MONGODB_URI: 'mongodb://localhost:27017/ai-pr-reviewer-test',
      }
    : {};

  const merged = { ...defaults, ...process.env };
  const result = envSchema.safeParse(merged);

  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    console.error(`\n❌ Invalid environment configuration:\n${formatted}\n`);
    console.error('Hint: Copy .env.example to .env and fill in the required values.\n');
    process.exit(1);
  }

  return Object.freeze(result.data);
}

const config = loadConfig();

export default config;
