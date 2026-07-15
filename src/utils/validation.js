import { z } from 'zod';

/**
 * Shared Zod validation schemas used across the application.
 * Centralizing validation schemas prevents duplication and ensures
 * consistent validation rules.
 */

// ── PR Metadata ─────────────────────────────────────────────
export const prMetadataSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  prNumber: z.number().int().positive(),
  installationId: z.number().int().positive(),
  action: z.enum(['opened', 'synchronize', 'reopened']),
  headSha: z.string().min(1),
  baseSha: z.string().min(1),
  baseBranch: z.string().min(1),
  headBranch: z.string().min(1),
  author: z.string().min(1),
  title: z.string(),
  body: z.string().optional().default(''),
});

// ── Review Comment ──────────────────────────────────────────
export const reviewCommentSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().positive(),
  side: z.enum(['LEFT', 'RIGHT']).default('RIGHT'),
  body: z.string().min(1),
});

// ── Review Result ───────────────────────────────────────────
export const reviewResultSchema = z.object({
  comments: z.array(reviewCommentSchema),
  summary: z.string().min(1),
  changeClassification: z.string(),
  issueCount: z.number().int().min(0),
  reviewDurationMs: z.number().int().min(0),
});

/**
 * Validate data against a Zod schema.
 * Returns { success: true, data } or { success: false, errors }.
 *
 * @param {z.ZodSchema} schema
 * @param {*} data
 * @returns {{ success: boolean, data?: *, errors?: string[] }}
 */
export function validate(schema, data) {
  const result = schema.safeParse(data);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return {
    success: false,
    errors: result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    ),
  };
}
