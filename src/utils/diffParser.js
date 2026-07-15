/**
 * Unified diff parser utility.
 *
 * Parses standard unified diff format into a structured representation
 * that agents can work with. Maps file changes to exact line numbers
 * for precise review comments.
 */
import parseDiff from 'parse-diff';

/**
 * Parse a unified diff string into structured file/hunk data.
 *
 * @param {string} diffText - Raw unified diff text
 * @returns {Array<{
 *   filePath: string,
 *   oldPath: string,
 *   status: string,
 *   hunks: Array<{
 *     oldStart: number,
 *     newStart: number,
 *     oldLines: number,
 *     newLines: number,
 *     changes: Array<{
 *       type: 'add'|'del'|'normal',
 *       content: string,
 *       lineNumber: number,
 *       oldLineNumber: number|null,
 *     }>,
 *   }>,
 *   additions: number,
 *   deletions: number,
 * }>}
 */
export function parsePRDiff(diffText) {
  if (!diffText || typeof diffText !== 'string') {
    return [];
  }

  const files = parseDiff(diffText);

  return files.map((file) => {
    // Determine file path (handle renames)
    const filePath = file.to === '/dev/null' ? file.from : file.to;
    const oldPath = file.from === '/dev/null' ? null : file.from;

    // Determine change status
    let status = 'modified';
    if (file.from === '/dev/null') status = 'added';
    if (file.to === '/dev/null') status = 'deleted';
    if (file.from !== file.to && file.from !== '/dev/null' && file.to !== '/dev/null') {
      status = 'renamed';
    }

    return {
      filePath,
      oldPath,
      status,
      hunks: file.chunks.map((chunk) => ({
        oldStart: chunk.oldStart,
        newStart: chunk.newStart,
        oldLines: chunk.oldLines,
        newLines: chunk.newLines,
        changes: chunk.changes.map((change) => ({
          type: change.type === 'add' ? 'add' : change.type === 'del' ? 'del' : 'normal',
          content: change.content,
          // For added lines, use ln (new line number)
          // For deleted lines, use ln (old line number)
          // For normal lines, use ln2 (new line number)
          lineNumber: change.type === 'add'
            ? change.ln
            : change.type === 'del'
              ? change.ln
              : change.ln2,
          oldLineNumber: change.type === 'del' ? change.ln : (change.ln1 || null),
        })),
      })),
      additions: file.additions,
      deletions: file.deletions,
    };
  });
}

/**
 * Extract only the added/modified code from a parsed diff.
 * Useful for sending just the new code to agents.
 *
 * @param {Array} parsedFiles - Output from parsePRDiff
 * @returns {Array<{ filePath: string, addedCode: string, lineRange: { start: number, end: number } }>}
 */
export function extractAddedCode(parsedFiles) {
  const results = [];

  for (const file of parsedFiles) {
    if (file.status === 'deleted') continue;

    for (const hunk of file.hunks) {
      const addedLines = hunk.changes
        .filter((c) => c.type === 'add')
        .map((c) => ({
          line: c.lineNumber,
          content: c.content.replace(/^\+/, ''), // Remove leading '+'
        }));

      if (addedLines.length > 0) {
        results.push({
          filePath: file.filePath,
          addedCode: addedLines.map((l) => l.content).join('\n'),
          lineRange: {
            start: addedLines[0].line,
            end: addedLines[addedLines.length - 1].line,
          },
        });
      }
    }
  }

  return results;
}

/**
 * Create a concise summary of what changed in a diff.
 * Used as input for the diff analyzer agent.
 *
 * @param {Array} parsedFiles
 * @returns {string}
 */
export function createDiffSummary(parsedFiles) {
  const lines = [];
  let totalAdded = 0;
  let totalDeleted = 0;

  for (const file of parsedFiles) {
    const statusIcon = {
      added: '➕',
      deleted: '🗑️',
      modified: '📝',
      renamed: '📛',
    }[file.status] || '📄';

    lines.push(`${statusIcon} ${file.filePath} (+${file.additions}/-${file.deletions})`);
    totalAdded += file.additions;
    totalDeleted += file.deletions;
  }

  lines.unshift(`**${parsedFiles.length} files changed** (+${totalAdded}/-${totalDeleted})\n`);
  return lines.join('\n');
}
