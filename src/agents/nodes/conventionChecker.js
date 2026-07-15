import { ChatGroq } from '@langchain/groq';
import config from '../../config/index.js';
import { extractAddedCode } from '../../utils/diffParser.js';
import { generateEmbeddings } from '../../embeddings/embedder.js';
import { querySimilarCode } from '../../embeddings/qdrantStore.js';
import { CONVENTION_CHECKER_SYSTEM, CONVENTION_CHECKER_USER } from '../prompts/conventionChecker.prompt.js';
import logger from '../../utils/logger.js';

/**
 * Convention Checker Agent Node
 *
 * Second agent in the pipeline (runs in parallel with Risk Scanner).
 * Responsibilities:
 * 1. Extract new/modified code from the diff
 * 2. Query Qdrant for similar existing code in the repository
 * 3. Compare new code against existing patterns using Groq
 * 4. Report convention violations with references to existing code
 *
 * This is the agent that makes the bot "understand" your codebase —
 * it knows your naming conventions, error handling patterns, and
 * structural patterns because it queries the vector store.
 */

const model = new ChatGroq({
  model: config.GROQ_MODEL,
  temperature: 0,
  maxTokens: 3000,
});

/**
 * LangGraph node function.
 * Reads: parsedFiles, prMetadata
 * Writes: conventionIssues
 *
 * @param {object} state - Current graph state
 * @returns {object} State updates
 */
export async function conventionCheckerNode(state) {
  const nodeLogger = logger.child({ agent: 'conventionChecker' });
  nodeLogger.info('Starting convention check');

  try {
    const { parsedFiles, prMetadata } = state;

    // Skip if no files to check or if it's a docs/config change
    if (!parsedFiles || parsedFiles.length === 0) {
      nodeLogger.info('No files to check — skipping');
      return { conventionIssues: [] };
    }

    // Extract added code blocks
    const addedCodeBlocks = extractAddedCode(parsedFiles);
    if (addedCodeBlocks.length === 0) {
      nodeLogger.info('No added code found — skipping');
      return { conventionIssues: [] };
    }

    // Limit the code we send to avoid token overflows
    const codeToCheck = addedCodeBlocks
      .slice(0, 10) // Max 10 code blocks
      .map((block) => `### ${block.filePath} (lines ${block.lineRange.start}-${block.lineRange.end})\n\`\`\`\n${block.addedCode.slice(0, 2000)}\n\`\`\``)
      .join('\n\n');

    // ── Query Qdrant for similar existing code ──────
    const repoId = `${prMetadata.owner}/${prMetadata.repo}`;
    let similarCodeText = '';

    try {
      // Generate embedding for the new code to query against
      const queryChunks = addedCodeBlocks.slice(0, 3).map((b) => ({
        content: b.addedCode.slice(0, 2000),
        filePath: b.filePath,
      }));

      const embeddings = await generateEmbeddings(queryChunks);

      // Query for similar code for each block
      const allSimilarCode = [];
      for (let i = 0; i < embeddings.length; i++) {
        const results = await querySimilarCode(repoId, embeddings[i], {
          limit: 3,
          scoreThreshold: 0.2,
        });

        // Filter out results from the same file (we want DIFFERENT files with similar patterns)
        const filteredResults = results.filter(
          (r) => r.filePath !== addedCodeBlocks[i].filePath,
        );

        allSimilarCode.push(...filteredResults);
      }

      // Deduplicate and format
      const seen = new Set();
      const uniqueSimilar = allSimilarCode.filter((code) => {
        const key = `${code.filePath}:${code.startLine}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      if (uniqueSimilar.length > 0) {
        similarCodeText = uniqueSimilar
          .slice(0, 5) // Max 5 similar code blocks
          .map((code) =>
            `### ${code.filePath} (lines ${code.startLine}-${code.endLine}) [similarity: ${(code.score * 100).toFixed(0)}%]\n\`\`\`\n${code.content.slice(0, 1500)}\n\`\`\``,
          )
          .join('\n\n');
      }

      nodeLogger.info('Similar code found in Qdrant', {
        queryCount: queryChunks.length,
        resultsCount: uniqueSimilar.length,
      });
    } catch (qdrantError) {
      nodeLogger.warn('Qdrant query failed — proceeding without similar code', {
        error: qdrantError.message,
      });
      similarCodeText = 'No similar code available (vector store query failed).';
    }

    // ── Ask Groq to compare conventions ──────────
    const response = await model.invoke([
      { role: 'system', content: CONVENTION_CHECKER_SYSTEM },
      { role: 'user', content: CONVENTION_CHECKER_USER(codeToCheck, similarCodeText) },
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
      nodeLogger.warn('Failed to parse convention checker response as JSON');
      result = { issues: [], conventions_followed: [] };
    }

    const issues = (result.issues || []).map((issue) => ({
      file: issue.file || 'unknown',
      line: issue.line || 0,
      severity: issue.severity || 'info',
      issue: issue.issue || 'Convention deviation detected',
      suggestion: issue.suggestion || '',
      existingPattern: issue.existingPattern || '',
    }));

    nodeLogger.info('Convention check complete', {
      issuesFound: issues.length,
      conventionsFollowed: result.conventions_followed?.length || 0,
    });

    return { conventionIssues: issues };
  } catch (error) {
    nodeLogger.error('Convention checker failed', {
      error: error.message,
      stack: error.stack,
    });

    return {
      conventionIssues: [],
      agentErrors: [{
        agent: 'conventionChecker',
        error: error.message,
        timestamp: new Date().toISOString(),
      }],
    };
  }
}
