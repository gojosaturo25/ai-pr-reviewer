import { jest } from '@jest/globals';
import { retryWithBackoff } from '../../src/utils/retry.js';

describe('retryWithBackoff', () => {
  it('should return the result on first success', async () => {
    const fn = jest.fn().mockResolvedValue('success');
    const result = await retryWithBackoff(fn, { maxRetries: 3 });

    expect(result).toBe('success');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should retry on failure and eventually succeed', async () => {
    const fn = jest.fn()
      .mockRejectedValueOnce(new Error('fail 1'))
      .mockRejectedValueOnce(new Error('fail 2'))
      .mockResolvedValue('success');

    const result = await retryWithBackoff(fn, {
      maxRetries: 3,
      baseDelay: 10, // Fast retries for testing
    });

    expect(result).toBe('success');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('should throw after max retries exhausted', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('persistent failure'));

    await expect(
      retryWithBackoff(fn, { maxRetries: 2, baseDelay: 10 }),
    ).rejects.toThrow('persistent failure');

    expect(fn).toHaveBeenCalledTimes(3); // Initial + 2 retries
  });

  it('should respect shouldRetry predicate', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('non-retryable'));

    await expect(
      retryWithBackoff(fn, {
        maxRetries: 3,
        baseDelay: 10,
        shouldRetry: () => false,
      }),
    ).rejects.toThrow('non-retryable');

    expect(fn).toHaveBeenCalledTimes(1); // No retries
  });

  it('should handle zero maxRetries', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('fail'));

    await expect(
      retryWithBackoff(fn, { maxRetries: 0, baseDelay: 10 }),
    ).rejects.toThrow('fail');

    expect(fn).toHaveBeenCalledTimes(1);
  });
});
