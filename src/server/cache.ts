import crypto from 'node:crypto';

export interface CacheEntryMetadata {
  key: string;
  tags: string[];
  createdAt: number;
  expiresAt: number;
  ttlRemainingMs: number;
  hits: number;
  sizeBytes: number;
}

export interface CacheStats {
  size: number;
  maxEntries: number;
  defaultTtlMs: number;
  hits: number;
  misses: number;
  coalesced: number;
  evictions: number;
  invalidations: number;
  hitRatePercent: number;
  estimatedMemoryBytes: number;
  entries: CacheEntryMetadata[];
}

export interface LruCacheOptions {
  maxEntries?: number;
  defaultTtlMs?: number;
  now?: () => number;
}

export interface SetOptions {
  ttlMs?: number;
  tags?: string[];
}

interface InternalEntry<T> {
  value: T;
  tags: Set<string>;
  createdAt: number;
  expiresAt: number;
  hits: number;
  sizeBytes: number;
}

function estimateSizeBytes(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
  } catch {
    return 128;
  }
}

/**
 * Builds a deterministic, RLS-safe cache key that isolates entries per authenticated caller
 * (or anonymous scope) and canonicalizes query parameters regardless of key order.
 */
export function buildCacheKey(params: {
  namespace: string;
  userScope: string;
  query?: Record<string, string | number | boolean | undefined>;
}): string {
  const scopeHash =
    params.userScope === 'anon' || params.userScope === 'public'
      ? params.userScope
      : crypto.createHash('sha256').update(params.userScope).digest('hex').slice(0, 16);

  const sortedQuery = Object.entries(params.query ?? {})
    .filter(([, val]) => val !== undefined && val !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');

  return sortedQuery
    ? `${params.namespace}:${scopeHash}:${sortedQuery}`
    : `${params.namespace}:${scopeHash}`;
}

/**
 * Bounded in-memory LRU cache with per-entry TTL, tag/prefix invalidation,
 * and single-flight request coalescing to prevent cache stampedes against Supabase.
 */
export class LruCache<T = unknown> {
  private readonly store = new Map<string, InternalEntry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly now: () => number;

  private hits = 0;
  private misses = 0;
  private coalesced = 0;
  private evictions = 0;
  private invalidations = 0;

  constructor(options: LruCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 500);
    this.defaultTtlMs = Math.max(100, options.defaultTtlMs ?? 60_000);
    this.now = options.now ?? (() => Date.now());
  }

  public get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }

    if (this.now() >= entry.expiresAt) {
      this.store.delete(key);
      this.misses += 1;
      return undefined;
    }

    // Refresh recency order in Map (least-recently-used stays first)
    this.store.delete(key);
    entry.hits += 1;
    this.store.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  public set(key: string, value: T, options: SetOptions = {}): void {
    const ttlMs = Math.max(100, options.ttlMs ?? this.defaultTtlMs);
    const current = this.now();

    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      this.evictOldest();
    }

    this.store.set(key, {
      value,
      tags: new Set(options.tags ?? []),
      createdAt: current,
      expiresAt: current + ttlMs,
      hits: 0,
      sizeBytes: estimateSizeBytes(value),
    });
  }

  /**
   * Single-flight read-through helper. Concurrent misses for the same key share
   * a single upstream fetch promise, eliminating thundering-herd DB spikes.
   */
  public async getOrSet<V extends T>(
    key: string,
    loader: () => Promise<V>,
    options: SetOptions = {},
  ): Promise<{ value: V; cacheStatus: 'HIT' | 'MISS' | 'COALESCED' }> {
    const existing = this.get(key);
    if (existing !== undefined) {
      return { value: existing as V, cacheStatus: 'HIT' };
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      this.coalesced += 1;
      const value = (await pending) as V;
      return { value, cacheStatus: 'COALESCED' };
    }

    const promise = loader()
      .then((loaded) => {
        this.set(key, loaded, options);
        return loaded;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    const value = await promise;
    return { value, cacheStatus: 'MISS' };
  }

  public delete(key: string): boolean {
    const existed = this.store.delete(key);
    if (existed) {
      this.invalidations += 1;
    }
    return existed;
  }

  public invalidateByTag(tag: string): number {
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (entry.tags.has(tag)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    this.invalidations += removed;
    return removed;
  }

  public invalidateByPrefix(prefix: string): number {
    let removed = 0;
    for (const key of Array.from(this.store.keys())) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    this.invalidations += removed;
    return removed;
  }

  public clear(): number {
    const count = this.store.size;
    this.store.clear();
    this.invalidations += count;
    return count;
  }

  public pruneExpired(): number {
    const current = this.now();
    let pruned = 0;
    for (const [key, entry] of this.store.entries()) {
      if (current >= entry.expiresAt) {
        this.store.delete(key);
        pruned += 1;
      }
    }
    return pruned;
  }

  public getStats(): CacheStats {
    this.pruneExpired();
    const current = this.now();
    const totalLookups = this.hits + this.misses;
    const hitRatePercent =
      totalLookups > 0 ? Math.round((this.hits / totalLookups) * 1000) / 10 : 0;

    let estimatedMemoryBytes = 0;
    const entries: CacheEntryMetadata[] = [];

    for (const [key, entry] of this.store.entries()) {
      estimatedMemoryBytes += entry.sizeBytes;
      entries.push({
        key,
        tags: Array.from(entry.tags),
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
        ttlRemainingMs: Math.max(0, entry.expiresAt - current),
        hits: entry.hits,
        sizeBytes: entry.sizeBytes,
      });
    }

    // Most recently used first for operator visibility
    entries.reverse();

    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      defaultTtlMs: this.defaultTtlMs,
      hits: this.hits,
      misses: this.misses,
      coalesced: this.coalesced,
      evictions: this.evictions,
      invalidations: this.invalidations,
      hitRatePercent,
      estimatedMemoryBytes,
      entries,
    };
  }

  private evictOldest(): void {
    const oldestKey = this.store.keys().next().value;
    if (oldestKey !== undefined) {
      this.store.delete(oldestKey);
      this.evictions += 1;
    }
  }
}
