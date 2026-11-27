import assert from 'node:assert/strict';
import test from 'node:test';
import { SlidingWindowRateLimiter } from '../rateLimit';

test('SlidingWindowRateLimiter allows up to maxRequests and blocks excess until window slides', () => {
  let clock = 10_000;
  const limiter = new SlidingWindowRateLimiter({
    windowMs: 5_000,
    maxRequests: 3,
    now: () => clock,
  });

  const r1 = limiter.consume('client-1');
  const r2 = limiter.consume('client-1');
  const r3 = limiter.consume('client-1');
  const r4 = limiter.consume('client-1');

  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 2);
  assert.equal(r2.remaining, 1);
  assert.equal(r3.remaining, 0);
  assert.equal(r4.allowed, false);
  assert.equal(r4.remaining, 0);
  assert.ok(r4.retryAfterSeconds >= 1);

  // Separate client is unaffected
  assert.equal(limiter.consume('client-2').allowed, true);
  assert.equal(limiter.getTrackedClientCount(), 2);

  // Advance past window
  clock += 5_001;
  const afterWindow = limiter.consume('client-1');
  assert.equal(afterWindow.allowed, true);
  assert.equal(afterWindow.remaining, 2);

  limiter.reset('client-1');
  assert.equal(limiter.getTrackedClientCount(), 1);
  limiter.reset();
  assert.equal(limiter.getTrackedClientCount(), 0);
});
