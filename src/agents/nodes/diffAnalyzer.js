import { ChatGroq } from '@langchain/groq';
import config from '../../config/index.js';
import { parsePRDiff, createDiffSummary } from '../../utils/diffParser.js';
import { DIFF_ANALYZER_SYSTEM, DIFF_ANALYZER_USER } from '../prompts/diffAnalyzer.prompt.js';
import logger from '../../utils/logger.js';

/**
 * Diff Analyzer Agent Node
 *
 * First agent in the pipeline. Responsibilities:
 * 1. Parse the raw unified diff into structured data
 * 2. Classify the type of change (bug fix, feature, refactor, etc.)
 * 3. Identify key areas that need review attention
 *
 * This agent combines deterministic parsing (parse-diff library)
 * with AI-powered analysis (Groq) for classification and understanding.
 */

const model = new ChatGroq({
  model: config.GROQ_MODEL,
  temperature: 0,
  maxTokens: 2048,
});

/**
 * LangGraph node function.
 * Reads: prDiff, prMetadata
 * Writes: parsedFiles, changeClassification, changeAnalysis
 *
 * @param {object} state - Current graph state
 * @returns {object} State updates
 */
export async function diffAnalyzerNode(state) {
  const nodeLogger = logger.child({ agent: 'diffAnalyzer' });
  nodeLogger.info('Starting diff analysis');

  try {
    // ── Step 1: Deterministic diff parsing ──────────
    const parsedFiles = parsePRDiff(state.prDiff);

    nodeLogger.info('Diff parsed', {
      fileCount: parsedFiles.length,
      totalAdditions: parsedFiles.reduce((sum, f) => sum + f.additions, 0),
      totalDeletions: parsedFiles.reduce((sum, f) => sum + f.deletions, 0),
    });

    // If the diff is empty, short-circuit
    if (parsedFiles.length === 0) {
      return {
        parsedFiles: [],
        changeClassification: 'unknown',
        changeAnalysis: 'Empty diff — no changes to analyze.',
      };
    }

    // ── Step 2: AI-powered analysis ─────────────────
    const diffSummary = createDiffSummary(parsedFiles);
    const prTitle = state.prMetadata?.title || 'Untitled PR';
    const prBody = state.prMetadata?.body || '';

    const response = await model.invoke([
      { role: 'system', content: DIFF_ANALYZER_SYSTEM },
      { role: 'user', content: DIFF_ANALYZER_USER(diffSummary, prTitle, prBody) },
    ]);

    // Parse the AI response
    let analysis;
    try {
      // Extract JSON from the response (handle potential markdown wrapping)
      const jsonStr = response.content
        .replace(/```json\n?/g, '')
        .replace(/```\n?/g, '')
        .trim();
      analysis = JSON.parse(jsonStr);
    } catch (parseError) {
      nodeLogger.warn('Failed to parse AI response as JSON, using raw text', {
        error: parseError.message,
      });
      analysis = {
        classification: 'unknown',
        summary: response.content,
        keyChanges: [],
        concerns: [],
      };
    }

    nodeLogger.info('Diff analysis complete', {
      classification: analysis.classification,
      keyChanges: analysis.keyChanges?.length || 0,
      concerns: analysis.concerns?.length || 0,
    });

    return {
      parsedFiles,
      changeClassification: analysis.classification || 'unknown',
      changeAnalysis: JSON.stringify(analysis, null, 2),
    };
  } catch (error) {
    nodeLogger.error('Diff analyzer failed', {
      error: error.message,
      stack: error.stack,
    });

    // Graceful degradation: do what we can without AI
    let parsedFiles = [];
    try {
      parsedFiles = parsePRDiff(state.prDiff);
    } catch {
      // Even parsing failed
    }

    return {
      parsedFiles,
      changeClassification: 'unknown',
      changeAnalysis: 'Analysis failed — diff was parsed but AI classification unavailable.',
      agentErrors: [{
        agent: 'diffAnalyzer',
        error: error.message,
        timestamp: new Date().toISOString(),
      }],
    };
  }
}
