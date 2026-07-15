import { ChatGroq } from '@langchain/groq';
import config from '../../config/index.js';
import { COMMENT_COMPOSER_SYSTEM, COMMENT_COMPOSER_USER } from '../prompts/commentComposer.prompt.js';
import logger from '../../utils/logger.js';

/**
 * Comment Composer Agent Node
 *
 * Final agent in the pipeline. Responsibilities:
 * 1. Aggregate findings from Convention Checker and Risk Scanner
 * 2. Compose clear, specific, non-condescending review comments
 * 3. Map each comment to exact file/line for GitHub inline comments
 * 4. Generate an overall review summary
 *
 * This agent is the "voice" of the bot — its output is what the PR
 * author actually reads. Tone and helpfulness are critical.
 */

const model = new ChatGroq({
  model: config.GROQ_MODEL,
  temperature: 0.3, // Slightly higher temp for more natural writing
  maxTokens: 4096,
});

/**
 * LangGraph node function.
 * Reads: changeAnalysis, changeClassification, conventionIssues, riskIssues, parsedFiles, agentErrors
 * Writes: reviewComments, reviewSummary
 *
 * @param {object} state - Current graph state
 * @returns {object} State updates
 */
export async function commentComposerNode(state) {
  const nodeLogger = logger.child({ agent: 'commentComposer' });
  nodeLogger.info('Starting comment composition');

  try {
    const {
      changeAnalysis,
      changeClassification,
      conventionIssues,
      riskIssues,
      parsedFiles,
      agentErrors,
    } = state;

    // If there are no findings at all, generate a simple LGTM
    const totalIssues = (conventionIssues?.length || 0) + (riskIssues?.length || 0);

    if (totalIssues === 0 && (!agentErrors || agentErrors.length === 0)) {
      nodeLogger.info('No issues found — generating LGTM review');
      return {
        reviewComments: [],
        reviewSummary: generateLGTMSummary(changeClassification, changeAnalysis, parsedFiles),
      };
    }

    // ── Compose comments using Groq ───────────────
    const response = await model.invoke([
      { role: 'system', content: COMMENT_COMPOSER_SYSTEM },
      {
        role: 'user',
        content: COMMENT_COMPOSER_USER(
          changeAnalysis || 'No analysis available.',
          conventionIssues || [],
          riskIssues || [],
          changeClassification || 'unknown',
        ),
      },
    ]);

    // Parse the AI response
    let result;
    try {
      const jsonStr = response.content
        .replace(/```json\n?/g, '')
        .replace(/```\n?/g, '')
        .trim();
      result = JSON.parse(jsonStr);
    } catch {
      nodeLogger.warn('Failed to parse comment composer response as JSON');
      // Fall back to creating comments manually from the findings
      result = {
        comments: createFallbackComments(conventionIssues, riskIssues),
        summary: createFallbackSummary(conventionIssues, riskIssues, changeClassification),
      };
    }

    // Validate and clean comments
    const validComments = (result.comments || [])
      .filter((comment) => {
        // Must have a path and line number
        if (!comment.path || !comment.line || !comment.body) return false;
        // Line must be a positive integer
        if (typeof comment.line !== 'number' || comment.line < 1) return false;
        // Path must match a file in the diff
        const fileExists = parsedFiles?.some((f) => f.filePath === comment.path);
        if (!fileExists) {
          nodeLogger.debug('Dropping comment for non-existent file', { path: comment.path });
          return false;
        }
        return true;
      })
      .map((comment) => ({
        path: comment.path,
        line: comment.line,
        side: comment.side || 'RIGHT',
        body: comment.body,
      }))
      .slice(0, 15); // Max 15 comments as specified in prompt

    // Add agent error notice to summary if any agents failed
    let summary = result.summary || 'Review completed.';
    if (agentErrors && agentErrors.length > 0) {
      const errorNotice = agentErrors
        .map((e) => `- ${e.agent}: ${e.error}`)
        .join('\n');
      summary += `\n\n---\n⚠️ *Some review agents encountered errors. The review may be incomplete:*\n${errorNotice}`;
    }

    nodeLogger.info('Comment composition complete', {
      commentCount: validComments.length,
      summaryLength: summary.length,
    });

    return {
      reviewComments: validComments,
      reviewSummary: summary,
    };
  } catch (error) {
    nodeLogger.error('Comment composer failed', {
      error: error.message,
      stack: error.stack,
    });

    // Last resort: create a basic summary from whatever data we have
    return {
      reviewComments: [],
      reviewSummary: `Review completed with errors. The AI review pipeline encountered an issue: ${error.message}. Please review this PR manually.`,
      agentErrors: [{
        agent: 'commentComposer',
        error: error.message,
        timestamp: new Date().toISOString(),
      }],
    };
  }
}

/**
 * Generate a friendly LGTM summary when no issues are found.
 */
function generateLGTMSummary(classification, analysis, parsedFiles) {
  const fileCount = parsedFiles?.length || 0;
  const totalAdditions = parsedFiles?.reduce((s, f) => s + f.additions, 0) || 0;
  const totalDeletions = parsedFiles?.reduce((s, f) => s + f.deletions, 0) || 0;

  return `## ✅ AI Review — Looks Good!

**Change type:** ${classification || 'General change'}
**Files changed:** ${fileCount} (+${totalAdditions}/-${totalDeletions})

This PR looks clean — no convention violations, security risks, or notable issues were detected by the automated review.

> 💡 *This automated review checks for common issues but doesn't replace human review. A team member should still review the business logic and overall approach.*`;
}

/**
 * Create basic comments from raw findings when Groq fails to compose.
 */
function createFallbackComments(conventionIssues, riskIssues) {
  const comments = [];

  for (const issue of (conventionIssues || [])) {
    if (issue.file && issue.line) {
      comments.push({
        path: issue.file,
        line: issue.line,
        side: 'RIGHT',
        body: `📝 **Convention:** ${issue.issue}\n\n${issue.suggestion || ''}`,
      });
    }
  }

  for (const issue of (riskIssues || [])) {
    if (issue.file && issue.line) {
      const icon = issue.severity === 'error' ? '⚠️' : '💡';
      comments.push({
        path: issue.file,
        line: issue.line,
        side: 'RIGHT',
        body: `${icon} **${issue.category}:** ${issue.risk}\n\n${issue.explanation || ''}`,
      });
    }
  }

  return comments.slice(0, 15);
}

/**
 * Create a basic summary from raw findings when Groq fails to compose.
 */
function createFallbackSummary(conventionIssues, riskIssues, classification) {
  const conventionCount = conventionIssues?.length || 0;
  const riskCount = riskIssues?.length || 0;

  return `## AI Review Summary

**Change type:** ${classification || 'Unknown'}
**Convention issues:** ${conventionCount}
**Risk issues:** ${riskCount}

${conventionCount + riskCount > 0
    ? 'Please review the inline comments for details.'
    : 'No issues detected.'}

> *Automated review by AI PR Reviewer*`;
}
