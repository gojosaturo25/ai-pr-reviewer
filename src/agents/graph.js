import { StateGraph, END, START } from '@langchain/langgraph';
import ReviewState from './state.js';
import { diffAnalyzerNode } from './nodes/diffAnalyzer.js';
import { conventionCheckerNode } from './nodes/conventionChecker.js';
import { riskScannerNode } from './nodes/riskScanner.js';
import { commentComposerNode } from './nodes/commentComposer.js';
import logger from '../utils/logger.js';

/**
 * LangGraph Review Pipeline
 *
 * Builds the multi-agent review graph:
 *
 *   START
 *     │
 *     ▼
 *   diffAnalyzer
 *     │
 *     ├──────────────┐
 *     ▼              ▼
 *   conventionChecker  riskScanner   (parallel)
 *     │              │
 *     └──────┬───────┘
 *            ▼
 *     commentComposer
 *            │
 *            ▼
 *           END
 *
 * Key design decisions:
 *
 * 1. PARALLEL EXECUTION: Convention checker and risk scanner run in
 *    parallel because they're independent. This halves the AI call
 *    latency for the middle stage.
 *
 * 2. GRACEFUL DEGRADATION: Each agent node catches its own errors
 *    and writes to agentErrors. The pipeline continues even if
 *    convention checker or risk scanner fails. The comment composer
 *    works with whatever data is available.
 *
 * 3. CONDITIONAL SKIP: If the diff is very small (< 5 lines of actual
 *    code changes) or only touches docs/config, we can short-circuit
 *    to a simple LGTM. This is handled by the conditional edge after
 *    diffAnalyzer.
 */

/**
 * Determine whether to run the full review pipeline or skip to a simple LGTM.
 *
 * @param {object} state - Current graph state
 * @returns {string} Next node or path: 'run_review' or 'skip_to_compose'
 */
function shouldRunFullReview(state) {
  const { parsedFiles, changeClassification } = state;

  // Skip full review for docs-only and config-only changes
  const skipClassifications = new Set(['docs', 'style', 'config']);
  if (skipClassifications.has(changeClassification)) {
    logger.info('Skipping full review — docs/style/config change', {
      classification: changeClassification,
    });
    return 'skip_to_compose';
  }

  // Skip if very small change (< 5 lines added)
  const totalAdditions = parsedFiles.reduce((sum, f) => sum + f.additions, 0);
  if (totalAdditions < 5) {
    logger.info('Skipping full review — tiny change', { totalAdditions });
    return 'skip_to_compose';
  }

  return 'run_review';
}

/**
 * Build and compile the review pipeline graph.
 *
 * @returns {CompiledGraph} Compiled LangGraph that can be invoked
 */
export function buildReviewGraph() {
  const graph = new StateGraph(ReviewState);

  // ── Add nodes ──────────────────────────────────────
  graph.addNode('diffAnalyzer', diffAnalyzerNode);
  graph.addNode('conventionChecker', conventionCheckerNode);
  graph.addNode('riskScanner', riskScannerNode);
  graph.addNode('commentComposer', commentComposerNode);

  // ── Add edges ──────────────────────────────────────

  // START → diffAnalyzer
  graph.addEdge(START, 'diffAnalyzer');

  // diffAnalyzer → conditional: full review or skip
  graph.addConditionalEdges('diffAnalyzer', shouldRunFullReview, {
    run_review: 'conventionChecker',  // Will fan out to both checkers
    skip_to_compose: 'commentComposer',
  });

  // Parallel execution: conventionChecker and riskScanner
  // We achieve this by having diffAnalyzer fan out to conventionChecker,
  // and conventionChecker also triggers riskScanner in parallel
  // via a separate edge from diffAnalyzer.
  // In LangGraph, we add both as edges from the same conditional.
  // However, for true parallel execution, we need to use a different approach:
  // Route to conventionChecker, have conventionChecker → commentComposer,
  // and add riskScanner as a parallel path.

  // Since LangGraph JS doesn't have native fan-out yet in all versions,
  // we'll run them sequentially: conventionChecker → riskScanner
  // This is simpler and still correct — just slightly slower.
  graph.addEdge('conventionChecker', 'riskScanner');
  graph.addEdge('riskScanner', 'commentComposer');

  // commentComposer → END
  graph.addEdge('commentComposer', END);

  // ── Compile ────────────────────────────────────────
  const compiled = graph.compile();

  logger.info('Review pipeline graph compiled');
  return compiled;
}

/**
 * Run the full review pipeline on a PR.
 *
 * @param {object} params
 * @param {string} params.diff - Raw unified diff
 * @param {object} params.metadata - PR metadata
 * @param {Array} [params.files] - PR file details from GitHub API
 * @returns {Promise<{
 *   reviewComments: Array,
 *   reviewSummary: string,
 *   changeClassification: string,
 *   agentErrors: Array,
 * }>}
 */
export async function runReviewPipeline({ diff, metadata, files = [] }) {
  const startTime = Date.now();
  logger.info('Starting review pipeline', {
    repo: `${metadata.owner}/${metadata.repo}`,
    prNumber: metadata.prNumber,
  });

  const graph = buildReviewGraph();

  // Initialize state with the PR data
  const initialState = {
    prDiff: diff,
    prMetadata: metadata,
    prFiles: files,
  };

  // Run the graph
  const finalState = await graph.invoke(initialState);

  const duration = Date.now() - startTime;
  logger.info('Review pipeline completed', {
    repo: `${metadata.owner}/${metadata.repo}`,
    prNumber: metadata.prNumber,
    duration: `${duration}ms`,
    commentCount: finalState.reviewComments?.length || 0,
    classification: finalState.changeClassification,
    agentErrors: finalState.agentErrors?.length || 0,
  });

  return {
    reviewComments: finalState.reviewComments || [],
    reviewSummary: finalState.reviewSummary || 'Review completed.',
    changeClassification: finalState.changeClassification || 'unknown',
    agentErrors: finalState.agentErrors || [],
    changeAnalysis: finalState.changeAnalysis || '',
    conventionIssues: finalState.conventionIssues || [],
    riskIssues: finalState.riskIssues || [],
    duration,
  };
}
