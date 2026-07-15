import { Router } from 'express';
import { verifyWebhookSignature, handleWebhookEvent } from '../../github/webhookHandler.js';
import logger from '../../utils/logger.js';

const router = Router();

/**
 * POST /api/webhooks/github
 *
 * Receives webhook events from GitHub.
 *
 * Security: Verifies the webhook signature before processing.
 * The raw body is needed for signature verification, which is why
 * the Express JSON parser stores it in req.rawBody (see app.js).
 */
router.post('/api/webhooks/github', async (req, res) => {
  try {
    // ── 1. Verify signature ───────────────────────────
    const signature = req.headers['x-hub-signature-256'];
    const rawBody = req.rawBody;

    if (!rawBody) {
      logger.error('Raw body not available for webhook verification');
      return res.status(400).json({
        error: { message: 'Request body is required' },
      });
    }

    if (!verifyWebhookSignature(rawBody, signature)) {
      logger.warn('Invalid webhook signature', {
        deliveryId: req.headers['x-github-delivery'],
      });
      return res.status(401).json({
        error: { message: 'Invalid webhook signature' },
      });
    }

    // ── 2. Process the event ──────────────────────────
    const event = req.headers['x-github-event'];
    const deliveryId = req.headers['x-github-delivery'];

    const result = await handleWebhookEvent({
      event,
      deliveryId,
      payload: req.body,
    });

    // ── 3. Respond immediately ────────────────────────
    // Always respond 200 to GitHub quickly — actual processing
    // happens asynchronously in the BullMQ worker.
    res.status(200).json(result);
  } catch (error) {
    logger.error('Webhook processing error', {
      error: error.message,
      stack: error.stack,
    });
    // Still return 200 so GitHub doesn't retry
    // (we log the error for debugging)
    res.status(500).json({
      error: { message: 'Internal webhook processing error' },
    });
  }
});

export default router;
