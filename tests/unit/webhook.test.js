import { jest } from '@jest/globals';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { verifyWebhookSignature, handleWebhookEvent } from '../../src/github/webhookHandler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load the sample PR fixture
const samplePR = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../fixtures/samplePR.json'), 'utf-8'),
);

// Mock the queue module to prevent real Redis connections
jest.unstable_mockModule('../../src/queue/queues.js', () => ({
  enqueueReviewJob: jest.fn().mockResolvedValue({ id: 'test-job-123' }),
}));

describe('webhookHandler', () => {
  describe('verifyWebhookSignature', () => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET || 'test-webhook-secret';
    const body = Buffer.from(JSON.stringify({ test: true }));

    it('should verify a valid signature', () => {
      const hmac = crypto.createHmac('sha256', secret).update(body).digest('hex');
      const signature = `sha256=${hmac}`;

      expect(verifyWebhookSignature(body, signature)).toBe(true);
    });

    it('should reject an invalid signature', () => {
      expect(verifyWebhookSignature(body, 'sha256=invalid')).toBe(false);
    });

    it('should reject a missing signature', () => {
      expect(verifyWebhookSignature(body, null)).toBe(false);
      expect(verifyWebhookSignature(body, undefined)).toBe(false);
      expect(verifyWebhookSignature(body, '')).toBe(false);
    });
  });

  describe('handleWebhookEvent', () => {
    it('should ignore non-PR events', async () => {
      const result = await handleWebhookEvent({
        event: 'push',
        deliveryId: 'test-delivery-1',
        payload: {},
      });

      expect(result.status).toBe('ignored');
    });

    it('should ignore irrelevant PR actions', async () => {
      const result = await handleWebhookEvent({
        event: 'pull_request',
        deliveryId: 'test-delivery-2',
        payload: { action: 'closed', pull_request: { user: { login: 'user' } } },
      });

      expect(result.status).toBe('ignored');
    });

    it('should ignore bot PRs', async () => {
      const botPayload = {
        ...samplePR,
        pull_request: {
          ...samplePR.pull_request,
          user: { login: 'dependabot[bot]' },
        },
      };

      const result = await handleWebhookEvent({
        event: 'pull_request',
        deliveryId: 'test-delivery-3',
        payload: botPayload,
      });

      expect(result.status).toBe('ignored');
      expect(result.reason).toContain('Bot');
    });

    it('should enqueue a job for valid opened PR events', async () => {
      const result = await handleWebhookEvent({
        event: 'pull_request',
        deliveryId: 'test-delivery-4',
        payload: samplePR,
      });

      expect(result.status).toBe('queued');
      expect(result.jobId).toBeDefined();
    });
  });
});
