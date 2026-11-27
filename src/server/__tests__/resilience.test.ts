import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseError, UpstreamTimeoutError, ValidationError } from '../errors';
import { isTransientError, withRetry, withTimeout } from '../resilience';

test('withTimeout resolves fast tasks and rejects stalled tasks with UpstreamTimeoutError', async () => {
  const fast = await withTimeout('fast-op', 500, async () => 'ok');
  assert.equal(fast, 'ok');

  await assert.rejects(
    () =>
      withTimeout('slow-op', 30, async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        return 'late';
      }),
    UpstreamTimeoutError,
  );
});

test('isTransientError classifies retryable vs non-retryable failures accurately', () => {
  assert.equal(isTransientError(new DatabaseError('busy', true)), true);
  assert.equal(isTransientError(new ValidationError('bad')), false);
  assert.equal(isTransientError(new Error('fetch failed: ECONNRESET')), true);
  assert.equal(isTransientError(new Error('unexpected syntax bug')), false);
});

test('withRetry retries transient errors with exponential backoff and fails fast on 4xx', async () => {
  let transientCalls = 0;
  const delays: number[] = [];

  const recovered = await withRetry(
    async () => {
      transientCalls += 1;
      if (transientCalls < 3) {
        throw new DatabaseError('transient overload', true);
      }
      return 'recovered';
    },
    {
      maxAttempts: 4,
      baseDelayMs: 50,
      sleep: async (ms) => {
        delays.push(ms);
      },
    },
  );

  assert.equal(recovered.result, 'recovered');
  assert.equal(recovered.attempts, 3);
  assert.deepEqual(delays, [50, 100]);

  let validationCalls = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          validationCalls += 1;
          throw new ValidationError('invalid');
        },
        { maxAttempts: 3, baseDelayMs: 10, sleep: async () => {} },
      ),
    ValidationError,
  );
  assert.equal(validationCalls, 1);
});
