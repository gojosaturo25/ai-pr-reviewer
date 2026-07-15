import { Annotation } from '@langchain/langgraph';

/**
 * LangGraph shared state definition.
 *
 * This defines the data that flows through the entire multi-agent pipeline.
 * Each agent node reads what it needs from state and writes its results back.
 *
 * State management strategy:
 * - Each agent has its own output fields that only it writes to
 * - agentErrors accumulates errors from any agent (graceful degradation)
 * - The comment composer reads from all agent outputs to compose the final review
 */

/**
 * State annotation for the LangGraph pipeline.
 * Using Annotation.Root to define the graph state schema.
 */
const ReviewState = Annotation.Root({
  // ── Input (set once at the start) ──────────────────
  /** Raw unified diff from GitHub */
  prDiff: Annotation({
    reducer: (_, next) => next,
    default: () => '',
  }),

  /** PR metadata (repo, number, author, title, etc.) */
  prMetadata: Annotation({
    reducer: (_, next) => next,
    default: () => ({}),
  }),

  /** Detailed file information from GitHub API */
  prFiles: Annotation({
    reducer: (_, next) => next,
    default: () => [],
  }),

  // ── Diff Analyzer Output ──────────────────────────
  /** Parsed and structured diff data */
  parsedFiles: Annotation({
    reducer: (_, next) => next,
    default: () => [],
  }),

  /** Classification of the overall change */
  changeClassification: Annotation({
    reducer: (_, next) => next,
    default: () => 'unknown',
  }),

  /** AI analysis of what the change does */
  changeAnalysis: Annotation({
    reducer: (_, next) => next,
    default: () => '',
  }),

  // ── Convention Checker Output ─────────────────────
  /** Convention violations found */
  conventionIssues: Annotation({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),

  // ── Risk Scanner Output ───────────────────────────
  /** Risk issues found */
  riskIssues: Annotation({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),

  // ── Comment Composer Output ───────────────────────
  /** Final review comments ready for GitHub API */
  reviewComments: Annotation({
    reducer: (_, next) => next,
    default: () => [],
  }),

  /** Overall review summary */
  reviewSummary: Annotation({
    reducer: (_, next) => next,
    default: () => '',
  }),

  // ── Error Tracking ────────────────────────────────
  /** Errors from any agent — enables graceful degradation */
  agentErrors: Annotation({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
});

export default ReviewState;
