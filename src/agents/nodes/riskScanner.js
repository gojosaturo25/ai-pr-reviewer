import { ChatGroq } from '@langchain/groq';
import config from '../../config/index.js';
import { RISK_SCANNER_SYSTEM, RISK_SCANNER_USER } from '../prompts/riskScanner.prompt.js';
import logger from '../../utils/logger.js';

/**
 * Risk Scanner Agent Node
 *
 * Third agent in the pipeline (runs in parallel with Convention Checker).
 * Responsibilities:
 * 1. Analyze new code for potential bugs and security issues
 * 2. Check for missing error handling
 * 3. Identify potential null/undefined access
 * 4. Flag security concerns (hardcoded secrets, injection, etc.)
 * 5. Note missing test coverage
 *
 * This agent focuses purely on correctness and safety — it doesn't
 * care about conventions or style.
 */

const model = new ChatGroq({
  model: config.GROQ_MODEL,
  temperature: 0,
  maxTokens: 3000,
});

/**
 * LangGraph node function.
 * Reads: parsedFiles, changeAnalysis, prDiff
 * Writes: riskIssues
 *
 * @param {object} state - Current graph state
 * @returns {object} State updates
 */
export async function riskScannerNode(state) {
  const nodeLogger = logger.child({ agent: 'riskScanner' });
  nodeLogger.info('Starting risk scan');

  try {
    const { parsedFiles, changeAnalysis, prDiff } = state;

    if (!parsedFiles || parsedFiles.length === 0) {
      nodeLogger.info('No files to scan — skipping');
      return { riskIssues: [] };
    }

    // Build a focused diff content string showing only added/modified code
    // with enough context for meaningful analysis
    const diffContent = buildDiffContent(parsedFiles, prDiff);

    if (!diffContent || diffContent.trim().length === 0) {
      nodeLogger.info('No meaningful code changes to scan');
      return { riskIssues: [] };
    }

    // ── Ask Groq to scan for risks ────────────────
    const response = await model.invoke([
      { role: 'system', content: RISK_SCANNER_SYSTEM },
      { role: 'user', content: RISK_SCANNER_USER(diffContent, changeAnalysis || 'No analysis available.') },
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
      nodeLogger.warn('Failed to parse risk scanner response as JSON');
      result = { issues: [], overall_risk: 'unknown', positive_observations: [] };
    }

    const issues = (result.issues || []).map((issue) => ({
      file: issue.file || 'unknown',
      line: issue.line || 0,
      severity: issue.severity || 'info',
      category: issue.category || 'unknown',
      risk: issue.risk || 'Potential risk detected',
      explanation: issue.explanation || '',
    }));

    nodeLogger.info('Risk scan complete', {
      issuesFound: issues.length,
      overallRisk: result.overall_risk || 'unknown',
      positiveObservations: result.positive_observations?.length || 0,
    });

    return { riskIssues: issues };
  } catch (error) {
    nodeLogger.error('Risk scanner failed', {
      error: error.message,
      stack: error.stack,
    });

    return {
      riskIssues: [],
      agentErrors: [{
        agent: 'riskScanner',
        error: error.message,
        timestamp: new Date().toISOString(),
      }],
    };
  }
}

/**
 * Build a focused diff content string for the risk scanner.
 * Includes file context and only the changed portions,
 * truncated to avoid token limits.
 *
 * @param {Array} parsedFiles
 * @param {string} rawDiff
 * @returns {string}
 */
function buildDiffContent(parsedFiles, rawDiff) {
  const MAX_TOTAL_CHARS = 15000; // Keep within Groq's sweet spot
  const parts = [];
  let totalChars = 0;

  for (const file of parsedFiles) {
    if (file.status === 'deleted') continue; // Skip deleted files

    const fileHeader = `\n### File: ${file.filePath} (${file.status})\n`;

    for (const hunk of file.hunks) {
      const hunkContent = hunk.changes
        .map((change) => {
          const prefix = change.type === 'add' ? '+' : change.type === 'del' ? '-' : ' ';
          return `${prefix} ${change.content.replace(/^[+-]/, '')}`;
        })
        .join('\n');

      const block = `${fileHeader}Lines ${hunk.newStart}-${hunk.newStart + hunk.newLines}:\n\`\`\`diff\n${hunkContent}\n\`\`\`\n`;

      if (totalChars + block.length > MAX_TOTAL_CHARS) {
        parts.push('\n... (remaining changes truncated for token limit)');
        return parts.join('');
      }

      parts.push(block);
      totalChars += block.length;
    }
  }

  // If we couldn't build structured content, fall back to raw diff
  if (parts.length === 0 && rawDiff) {
    return rawDiff.slice(0, MAX_TOTAL_CHARS);
  }

  return parts.join('');
}
