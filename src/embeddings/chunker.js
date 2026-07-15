import logger from '../utils/logger.js';

/**
 * Code-aware chunking module.
 *
 * STRATEGY: Semantic chunking by function/class/module boundaries.
 *
 * Why not split by lines?
 * Arbitrary line-based splitting (e.g., every 100 lines) breaks semantic units.
 * If a function spans lines 95-130, a line-based splitter puts half the function
 * in one chunk and half in another. When the convention checker queries
 * "how does this repo handle errors?", it would retrieve half-functions — useless.
 *
 * Why regex-based instead of a full AST parser?
 * Full AST parsing (e.g., Tree-sitter) would be ideal but adds heavy native
 * dependencies and language-specific parsers. Regex-based heuristics cover
 * 90%+ of common patterns in JS/TS/Python/Java/Go with zero native deps.
 * For a V1, this is the right tradeoff.
 *
 * How it works:
 * 1. Detect file language from extension
 * 2. Split into semantic blocks using language-aware regex patterns
 * 3. Each chunk gets metadata: file path, language, chunk type, line range
 * 4. Chunks that are too large (>2000 tokens ≈ 8000 chars) are sub-split
 *    at nested function/method boundaries
 * 5. Tiny chunks (<50 chars) are merged with adjacent chunks
 */

// Approximate max chunk size in characters (~2000 tokens)
const MAX_CHUNK_CHARS = 8000;
const MIN_CHUNK_CHARS = 50;

// Files/directories to always skip
const SKIP_PATTERNS = [
  /node_modules/,
  /\.git\//,
  /dist\//,
  /build\//,
  /coverage\//,
  /vendor\//,
  /\.min\./,
  /\.bundle\./,
  /package-lock\.json/,
  /yarn\.lock/,
  /pnpm-lock\.yaml/,
  /\.map$/,
  /\.ico$/,
  /\.png$/,
  /\.jpg$/,
  /\.jpeg$/,
  /\.gif$/,
  /\.svg$/,
  /\.woff/,
  /\.ttf$/,
  /\.eot$/,
  /\.pdf$/,
  /\.zip$/,
  /\.tar/,
  /\.gz$/,
];

// Supported file extensions → language
const LANGUAGE_MAP = {
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.py': 'python',
  '.java': 'java',
  '.go': 'go',
  '.rb': 'ruby',
  '.rs': 'rust',
  '.c': 'c',
  '.cpp': 'cpp',
  '.h': 'c',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.php': 'php',
  '.swift': 'swift',
  '.kt': 'kotlin',
  '.scala': 'scala',
  '.md': 'markdown',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.json': 'json',
  '.toml': 'toml',
  '.sql': 'sql',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.dockerfile': 'dockerfile',
};

/**
 * Language-specific regex patterns for identifying semantic boundaries.
 * Each pattern matches the START of a new semantic block.
 */
const BOUNDARY_PATTERNS = {
  javascript: [
    /^(?:export\s+)?(?:async\s+)?function\s+\w+/m,
    /^(?:export\s+)?(?:const|let|var)\s+\w+\s*=\s*(?:async\s+)?(?:\([^)]*\)|[^=])\s*=>/m,
    /^(?:export\s+)?class\s+\w+/m,
    /^(?:export\s+)?(?:const|let|var)\s+\w+\s*=\s*function/m,
    /^module\.exports/m,
    /^(?:export\s+default)/m,
    /^(?:describe|it|test)\s*\(/m,
  ],
  typescript: [
    /^(?:export\s+)?(?:async\s+)?function\s+\w+/m,
    /^(?:export\s+)?(?:const|let|var)\s+\w+\s*(?::\s*\w+[<[\]>]*\s*)?=\s*(?:async\s+)?(?:\([^)]*\)|[^=])\s*=>/m,
    /^(?:export\s+)?class\s+\w+/m,
    /^(?:export\s+)?interface\s+\w+/m,
    /^(?:export\s+)?type\s+\w+/m,
    /^(?:export\s+)?enum\s+\w+/m,
    /^(?:export\s+default)/m,
  ],
  python: [
    /^(?:async\s+)?def\s+\w+/m,
    /^class\s+\w+/m,
    /^@\w+/m,  // Decorators (group with the function they decorate)
  ],
  java: [
    /^(?:\s*)(?:public|private|protected|static|final|abstract|synchronized|native)[\s\w]*(?:class|interface|enum)\s+\w+/m,
    /^(?:\s*)(?:public|private|protected|static|final|abstract|synchronized|native)[\s\w<>,[\]]*\s+\w+\s*\(/m,
  ],
  go: [
    /^func\s+(?:\(\w+\s+\*?\w+\)\s+)?\w+/m,
    /^type\s+\w+\s+(?:struct|interface)/m,
  ],
  // Fallback for languages without specific patterns
  default: [
    /^(?:export\s+)?(?:async\s+)?function\s+\w+/m,
    /^class\s+\w+/m,
    /^def\s+\w+/m,
    /^func\s+\w+/m,
  ],
};

/**
 * Check if a file path should be skipped.
 *
 * @param {string} filePath
 * @returns {boolean}
 */
export function shouldSkipFile(filePath) {
  return SKIP_PATTERNS.some((pattern) => pattern.test(filePath));
}

/**
 * Detect the programming language from a file extension.
 *
 * @param {string} filePath
 * @returns {string|null} Language name or null if unsupported
 */
export function detectLanguage(filePath) {
  const ext = '.' + filePath.split('.').pop().toLowerCase();
  return LANGUAGE_MAP[ext] || null;
}

/**
 * Chunk a source code file into semantic blocks.
 *
 * @param {string} content - File contents
 * @param {string} filePath - Relative file path
 * @param {string} repoId - Repository identifier (owner/repo)
 * @returns {Array<{
 *   content: string,
 *   filePath: string,
 *   language: string,
 *   chunkType: string,
 *   startLine: number,
 *   endLine: number,
 *   repoId: string,
 * }>} Array of chunks
 */
export function chunkFile(content, filePath, repoId) {
  if (!content || content.trim().length < MIN_CHUNK_CHARS) {
    return [];
  }

  const language = detectLanguage(filePath);
  if (!language) {
    // For unsupported file types, return the whole file as one chunk if small enough
    if (content.length <= MAX_CHUNK_CHARS) {
      return [{
        content,
        filePath,
        language: 'unknown',
        chunkType: 'file',
        startLine: 1,
        endLine: content.split('\n').length,
        repoId,
      }];
    }
    return [];
  }

  const lines = content.split('\n');
  const patterns = BOUNDARY_PATTERNS[language] || BOUNDARY_PATTERNS.default;

  // Find all boundary line indices
  const boundaries = [0]; // Always start at the beginning
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const isBoundary = patterns.some((pattern) => pattern.test(line));
    if (isBoundary) {
      boundaries.push(i);
    }
  }
  boundaries.push(lines.length); // End boundary

  // Create chunks from boundary pairs
  const chunks = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const startLine = boundaries[i];
    const endLine = boundaries[i + 1];
    const chunkLines = lines.slice(startLine, endLine);
    const chunkContent = chunkLines.join('\n').trim();

    if (chunkContent.length < MIN_CHUNK_CHARS) {
      // Merge tiny chunks with the previous one
      if (chunks.length > 0) {
        const prev = chunks[chunks.length - 1];
        prev.content += '\n' + chunkContent;
        prev.endLine = endLine;
      }
      continue;
    }

    if (chunkContent.length > MAX_CHUNK_CHARS) {
      // Sub-split oversized chunks by method/function boundaries within classes
      const subChunks = subSplitChunk(chunkContent, startLine, filePath, language, repoId);
      chunks.push(...subChunks);
    } else {
      chunks.push({
        content: chunkContent,
        filePath,
        language,
        chunkType: classifyChunk(chunkContent, language),
        startLine: startLine + 1, // 1-indexed
        endLine,
        repoId,
      });
    }
  }

  logger.debug('File chunked', {
    filePath,
    language,
    totalLines: lines.length,
    chunkCount: chunks.length,
  });

  return chunks;
}

/**
 * Sub-split an oversized chunk into smaller pieces.
 * Falls back to splitting at blank lines if no semantic boundaries found.
 */
function subSplitChunk(content, baseLineOffset, filePath, language, repoId) {
  const lines = content.split('\n');
  const halfPoint = Math.floor(lines.length / 2);

  // Try to find a good split point near the middle
  let splitAt = halfPoint;
  const patterns = BOUNDARY_PATTERNS[language] || BOUNDARY_PATTERNS.default;

  // Search for a boundary near the middle (±20% of the chunk)
  const searchRange = Math.floor(lines.length * 0.2);
  for (let offset = 0; offset <= searchRange; offset++) {
    for (const tryAt of [halfPoint + offset, halfPoint - offset]) {
      if (tryAt > 0 && tryAt < lines.length && patterns.some((p) => p.test(lines[tryAt]))) {
        splitAt = tryAt;
        break;
      }
    }
    if (splitAt !== halfPoint) break;
  }

  // If no boundary found, split at the nearest blank line
  if (splitAt === halfPoint) {
    for (let offset = 0; offset <= searchRange; offset++) {
      for (const tryAt of [halfPoint + offset, halfPoint - offset]) {
        if (tryAt > 0 && tryAt < lines.length && lines[tryAt].trim() === '') {
          splitAt = tryAt;
          break;
        }
      }
      if (splitAt !== halfPoint) break;
    }
  }

  const firstHalf = lines.slice(0, splitAt).join('\n').trim();
  const secondHalf = lines.slice(splitAt).join('\n').trim();

  const chunks = [];

  if (firstHalf.length >= MIN_CHUNK_CHARS) {
    chunks.push({
      content: firstHalf,
      filePath,
      language,
      chunkType: classifyChunk(firstHalf, language),
      startLine: baseLineOffset + 1,
      endLine: baseLineOffset + splitAt,
      repoId,
    });
  }

  if (secondHalf.length >= MIN_CHUNK_CHARS) {
    // Recursively sub-split if still too large
    if (secondHalf.length > MAX_CHUNK_CHARS) {
      chunks.push(...subSplitChunk(secondHalf, baseLineOffset + splitAt, filePath, language, repoId));
    } else {
      chunks.push({
        content: secondHalf,
        filePath,
        language,
        chunkType: classifyChunk(secondHalf, language),
        startLine: baseLineOffset + splitAt + 1,
        endLine: baseLineOffset + lines.length,
        repoId,
      });
    }
  }

  return chunks;
}

/**
 * Classify what kind of code a chunk contains.
 */
function classifyChunk(content, language) {
  const firstLine = content.split('\n')[0].trim();

  if (/class\s+\w+/.test(firstLine)) return 'class';
  if (/(?:function|def|func)\s+\w+/.test(firstLine)) return 'function';
  if (/interface\s+\w+/.test(firstLine)) return 'interface';
  if (/type\s+\w+/.test(firstLine)) return 'type';
  if (/enum\s+\w+/.test(firstLine)) return 'enum';
  if (/(?:import|from|require)/.test(firstLine)) return 'imports';
  if (/(?:export\s+default|module\.exports)/.test(firstLine)) return 'export';
  if (/(?:describe|it|test)\s*\(/.test(firstLine)) return 'test';

  return 'block';
}
