import { jest } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parsePRDiff, extractAddedCode, createDiffSummary } from '../../src/utils/diffParser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load the sample diff fixture
const sampleDiff = fs.readFileSync(
  path.join(__dirname, '../fixtures/sampleDiff.txt'),
  'utf-8',
);

describe('diffParser', () => {
  describe('parsePRDiff', () => {
    it('should parse a valid unified diff into structured data', () => {
      const result = parsePRDiff(sampleDiff);

      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBe(2); // Two files in the fixture
    });

    it('should correctly identify file statuses', () => {
      const result = parsePRDiff(sampleDiff);

      // First file is new (added)
      const newFile = result.find((f) => f.filePath === 'src/utils/calculator.js');
      expect(newFile).toBeDefined();
      expect(newFile.status).toBe('added');

      // Second file is modified
      const modifiedFile = result.find((f) => f.filePath === 'src/services/userService.js');
      expect(modifiedFile).toBeDefined();
      expect(modifiedFile.status).toBe('modified');
    });

    it('should count additions and deletions correctly', () => {
      const result = parsePRDiff(sampleDiff);

      const newFile = result.find((f) => f.filePath === 'src/utils/calculator.js');
      expect(newFile.additions).toBe(35);
      expect(newFile.deletions).toBe(0);

      const modifiedFile = result.find((f) => f.filePath === 'src/services/userService.js');
      expect(modifiedFile.additions).toBeGreaterThan(0);
      expect(modifiedFile.deletions).toBeGreaterThan(0);
    });

    it('should include hunk data with changes', () => {
      const result = parsePRDiff(sampleDiff);
      const file = result[0];

      expect(file.hunks).toBeDefined();
      expect(file.hunks.length).toBeGreaterThan(0);

      const hunk = file.hunks[0];
      expect(hunk.changes).toBeDefined();
      expect(hunk.changes.length).toBeGreaterThan(0);

      // Each change should have type, content, and lineNumber
      const change = hunk.changes[0];
      expect(change).toHaveProperty('type');
      expect(change).toHaveProperty('content');
      expect(change).toHaveProperty('lineNumber');
    });

    it('should handle empty diff gracefully', () => {
      expect(parsePRDiff('')).toEqual([]);
      expect(parsePRDiff(null)).toEqual([]);
      expect(parsePRDiff(undefined)).toEqual([]);
    });

    it('should handle malformed diff without throwing', () => {
      expect(() => parsePRDiff('not a real diff')).not.toThrow();
    });
  });

  describe('extractAddedCode', () => {
    it('should extract only added lines from parsed files', () => {
      const parsedFiles = parsePRDiff(sampleDiff);
      const addedCode = extractAddedCode(parsedFiles);

      expect(Array.isArray(addedCode)).toBe(true);
      expect(addedCode.length).toBeGreaterThan(0);

      // Each block should have filePath, addedCode, and lineRange
      const block = addedCode[0];
      expect(block).toHaveProperty('filePath');
      expect(block).toHaveProperty('addedCode');
      expect(block).toHaveProperty('lineRange');
      expect(block.lineRange).toHaveProperty('start');
      expect(block.lineRange).toHaveProperty('end');
    });

    it('should not include deleted-only files', () => {
      // Create a minimal deleted file
      const deletedDiff = `diff --git a/deleted.js b/deleted.js
deleted file mode 100644
--- a/deleted.js
+++ /dev/null
@@ -1,3 +0,0 @@
-const x = 1;
-const y = 2;
-const z = 3;`;

      const parsed = parsePRDiff(deletedDiff);
      const addedCode = extractAddedCode(parsed);
      expect(addedCode.length).toBe(0);
    });
  });

  describe('createDiffSummary', () => {
    it('should create a human-readable summary', () => {
      const parsedFiles = parsePRDiff(sampleDiff);
      const summary = createDiffSummary(parsedFiles);

      expect(typeof summary).toBe('string');
      expect(summary).toContain('files changed');
      expect(summary).toContain('calculator.js');
      expect(summary).toContain('userService.js');
    });

    it('should handle empty files array', () => {
      const summary = createDiffSummary([]);
      expect(summary).toContain('0 files changed');
    });
  });
});
