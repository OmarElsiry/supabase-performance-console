import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCacheKey, LruCache } from '../cache';

test('buildCacheKey produces deterministic keys regardless of query parameter order', () => {
  const keyA = buildCacheKey({
    namespace: 'table:orders',
    userScope: 'user-123',
    query: { limit: 25, orderBy: 'created_at', ascending: false },
  });
  const keyB = buildCacheKey({
    namespace: 'table:orders',
    userScope: 'user-123',
    query: { ascending: false, limit: 25, orderBy: 'created_at' },
  });
  assert.equal(keyA, keyB);
});

test('buildCacheKey isolates entries across distinct authenticated users for RLS safety', () => {
  const keyUserA = buildCacheKey({ namespace: 'table:orders', userScope: 'user-aaa', query: { limit: 10 } });
  const keyUserB = buildCacheKey({ namespace: 'table:orders', userScope: 'user-bbb', query: { limit: 10 } });
  assert.notEqual(keyUserA, keyUserB);
  assert.ok(!keyUserA.includes('user-aaa'), 'raw user id should be hashed in cache key');
});

test('LruCache stores, retrieves, and expires entries based on TTL', () => {
  let clock = 1_000;
  const cache = new LruCache<string>({ maxEntries: 10, defaultTtlMs: 500, now: () => clock });

  cache.set('k1', 'value-1');
  assert.equal(cache.get('k1'), 'value-1');

  clock += 499;
  assert.equal(cache.get('k1'), 'value-1');

  clock += 1;
  assert.equal(cache.get('k1'), undefined);
});

test('LruCache evicts least-recently-used key when maxEntries is exceeded', () => {
  const cache = new LruCache<number>({ maxEntries: 2, defaultTtlMs: 10_000 });

  cache.set('a', 1);
  cache.set('b', 2);
  // Touch 'a' so 'b' becomes least-recently-used
  assert.equal(cache.get('a'), 1);

  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.getStats().evictions, 1);
});

test('LruCache.getOrSet coalesces concurrent cache misses (single-flight)', async () => {
  const cache = new LruCache<{ count: number }>({ maxEntries: 10, defaultTtlMs: 10_000 });
  let loaderCalls = 0;

  const loader = async () => {
    loaderCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 25));
    return { count: loaderCalls };
  };

  const [r1, r2, r3] = await Promise.all([
    cache.getOrSet('hot-key', loader, { tags: ['hot'] }),
    cache.getOrSet('hot-key', loader, { tags: ['hot'] }),
    cache.getOrSet('hot-key', loader, { tags: ['hot'] }),
  ]);

  assert.equal(loaderCalls, 1);
  assert.equal(r1.value.count, 1);
  assert.equal(r2.value.count, 1);
  assert.equal(r3.value.count, 1);
  assert.equal(r1.cacheStatus, 'MISS');
  assert.equal(r2.cacheStatus, 'COALESCED');
  assert.equal(r3.cacheStatus, 'COALESCED');

  const warm = await cache.getOrSet('hot-key', loader);
  assert.equal(warm.cacheStatus, 'HIT');
  assert.equal(loaderCalls, 1);
});

test('LruCache invalidates by tag, prefix, delete, and clear accurately', () => {
  const cache = new LruCache<string>({ maxEntries: 20, defaultTtlMs: 10_000 });
  cache.set('table:orders:u1', 'o1', { tags: ['table:orders', 'user:u1'] });
  cache.set('table:orders:u2', 'o2', { tags: ['table:orders', 'user:u2'] });
  cache.set('table:profiles:u1', 'p1', { tags: ['table:profiles', 'user:u1'] });
  cache.set('metrics:global', 'm1', { tags: ['metrics'] });

  assert.equal(cache.invalidateByTag('table:orders'), 2);
  assert.equal(cache.get('table:orders:u1'), undefined);
  assert.equal(cache.get('table:profiles:u1'), 'p1');

  assert.equal(cache.invalidateByPrefix('table:'), 1);
  assert.equal(cache.get('table:profiles:u1'), undefined);

  assert.equal(cache.delete('metrics:global'), true);
  assert.equal(cache.delete('nonexistent'), false);

  cache.set('x', '1');
  cache.set('y', '2');
  assert.equal(cache.clear(), 2);
  assert.equal(cache.getStats().size, 0);
});
