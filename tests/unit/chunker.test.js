import { jest } from '@jest/globals';
import { chunkFile, shouldSkipFile, detectLanguage } from '../../src/embeddings/chunker.js';

describe('chunker', () => {
  describe('shouldSkipFile', () => {
    it('should skip node_modules', () => {
      expect(shouldSkipFile('node_modules/express/index.js')).toBe(true);
    });

    it('should skip .git files', () => {
      expect(shouldSkipFile('.git/config')).toBe(true);
    });

    it('should skip binary files', () => {
      expect(shouldSkipFile('assets/logo.png')).toBe(true);
      expect(shouldSkipFile('fonts/arial.woff')).toBe(true);
      expect(shouldSkipFile('image.jpg')).toBe(true);
    });

    it('should skip lock files', () => {
      expect(shouldSkipFile('package-lock.json')).toBe(true);
      expect(shouldSkipFile('yarn.lock')).toBe(true);
    });

    it('should skip minified files', () => {
      expect(shouldSkipFile('bundle.min.js')).toBe(true);
    });

    it('should NOT skip regular source files', () => {
      expect(shouldSkipFile('src/index.js')).toBe(false);
      expect(shouldSkipFile('src/utils/helper.ts')).toBe(false);
      expect(shouldSkipFile('app.py')).toBe(false);
    });
  });

  describe('detectLanguage', () => {
    it('should detect JavaScript', () => {
      expect(detectLanguage('index.js')).toBe('javascript');
      expect(detectLanguage('component.jsx')).toBe('javascript');
    });

    it('should detect TypeScript', () => {
      expect(detectLanguage('index.ts')).toBe('typescript');
      expect(detectLanguage('component.tsx')).toBe('typescript');
    });

    it('should detect Python', () => {
      expect(detectLanguage('main.py')).toBe('python');
    });

    it('should detect Go', () => {
      expect(detectLanguage('main.go')).toBe('go');
    });

    it('should return null for unsupported extensions', () => {
      expect(detectLanguage('readme.txt')).toBeNull();
      expect(detectLanguage('data.csv')).toBeNull();
    });
  });

  describe('chunkFile', () => {
    const repoId = 'test/repo';

    it('should chunk a JavaScript file by function boundaries', () => {
      const content = `
import { something } from 'somewhere';

export function add(a, b) {
  return a + b;
}

export function subtract(a, b) {
  return a - b;
}

export class Calculator {
  constructor() {
    this.history = [];
  }

  multiply(a, b) {
    return a * b;
  }
}
`;

      const chunks = chunkFile(content, 'calculator.js', repoId);

      expect(chunks.length).toBeGreaterThanOrEqual(2);

      // Each chunk should have required metadata
      chunks.forEach((chunk) => {
        expect(chunk).toHaveProperty('content');
        expect(chunk).toHaveProperty('filePath', 'calculator.js');
        expect(chunk).toHaveProperty('language', 'javascript');
        expect(chunk).toHaveProperty('chunkType');
        expect(chunk).toHaveProperty('startLine');
        expect(chunk).toHaveProperty('endLine');
        expect(chunk).toHaveProperty('repoId', repoId);
        expect(chunk.content.length).toBeGreaterThan(0);
      });
    });

    it('should chunk a Python file by function/class boundaries', () => {
      const content = `
import os
import sys

def hello(name):
    print(f"Hello {name}")
    return name

class Greeter:
    def __init__(self):
        self.count = 0

    def greet(self, name):
        self.count += 1
        return f"Hello {name}"

def main():
    g = Greeter()
    g.greet("world")
`;

      const chunks = chunkFile(content, 'greeter.py', repoId);

      expect(chunks.length).toBeGreaterThanOrEqual(2);
      chunks.forEach((chunk) => {
        expect(chunk.language).toBe('python');
      });
    });

    it('should return empty array for empty content', () => {
      expect(chunkFile('', 'empty.js', repoId)).toEqual([]);
    });

    it('should return empty array for very small content', () => {
      expect(chunkFile('x', 'tiny.js', repoId)).toEqual([]);
    });

    it('should handle files with no recognized language', () => {
      const content = 'This is a plain text file with some content that is long enough.';
      const chunks = chunkFile(content, 'readme.txt', repoId);
      // Should return a single file-level chunk if small enough
      expect(chunks.length).toBeLessThanOrEqual(1);
    });

    it('should set correct chunkType for classes', () => {
      const content = `
class MyService {
  constructor(db) {
    this.db = db;
  }

  async getData() {
    return this.db.find();
  }
}
`;

      const chunks = chunkFile(content, 'service.js', repoId);
      const classChunk = chunks.find((c) => c.chunkType === 'class');
      expect(classChunk).toBeDefined();
    });

    it('should set correct chunkType for functions', () => {
      const content = `
function processData(input) {
  const result = input.map(x => x * 2);
  return result.filter(x => x > 0);
}

function validateInput(data) {
  if (!data) throw new Error('Invalid input');
  return true;
}
`;

      const chunks = chunkFile(content, 'utils.js', repoId);
      const funcChunks = chunks.filter((c) => c.chunkType === 'function');
      expect(funcChunks.length).toBeGreaterThanOrEqual(1);
    });
  });
});
