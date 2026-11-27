import { Flame, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { CacheStats, CacheWarmResponse } from '../types/diagnostics';

interface CacheEndpointsViewProps {
  cache: CacheStats | null;
  busy: boolean;
  lastWarmResult: CacheWarmResponse | null;
  onWarmCache: (namespace: string, ttlMs: number) => Promise<void>;
  onInvalidateCache: (scope: 'all' | 'tag' | 'prefix', value?: string) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function CacheEndpointsView({
  cache,
  busy,
  lastWarmResult,
  onWarmCache,
  onInvalidateCache,
}: CacheEndpointsViewProps) {
  const [namespace, setNamespace] = useState('orders-feed');
  const [ttlSeconds, setTtlSeconds] = useState('60');
  const [formError, setFormError] = useState<string | null>(null);

  const handleWarmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = namespace.trim();
    const parsedTtl = Number(ttlSeconds);

    if (!/^[a-z0-9_-]{2,48}$/i.test(cleaned)) {
      setFormError('Namespace must be 2-48 alphanumeric, underscore, or hyphen characters.');
      return;
    }
    if (!Number.isFinite(parsedTtl) || parsedTtl < 1 || parsedTtl > 600) {
      setFormError('TTL must be between 1 and 600 seconds.');
      return;
    }

    setFormError(null);
    await onWarmCache(cleaned, Math.round(parsedTtl * 1000));
  };

  const utilizationPct = cache
    ? Math.min(100, Math.round((cache.size / Math.max(1, cache.maxEntries)) * 100))
    : 0;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Server LRU Cache & Query Throughput
        </h1>
        <p className="text-sm text-slate-600 max-w-3xl">
          Bounded in-memory LRU cache with per-entry TTL, single-flight request coalescing, and
          user-scoped key isolation. Trigger live cache reads twice to verify cold MISS to warm HIT
          speedups, or invalidate by tag and namespace.
        </p>
      </div>

      {/* Telemetry Summary */}
      <section
        aria-label="LRU cache telemetry"
        className="grid grid-cols-2 lg:grid-cols-5 border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200 bg-white"
      >
        <div className="p-4 space-y-1">
          <div className="text-xs text-slate-500">Hit Rate</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900">
            {cache ? `${cache.hitRatePercent}%` : '—'}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500">
            {cache ? `${cache.hits} hits / ${cache.misses} misses` : 'Loading'}
          </div>
        </div>

        <div className="p-4 space-y-1">
          <div className="text-xs text-slate-500">Active Entries</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900">
            {cache ? `${cache.size} / ${cache.maxEntries}` : '—'}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500">
            {utilizationPct}% capacity used
          </div>
        </div>

        <div className="p-4 space-y-1">
          <div className="text-xs text-slate-500">Coalesced Reads</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900">
            {cache ? cache.coalesced : '—'}
          </div>
          <div className="text-xs text-slate-500">Stampedes prevented</div>
        </div>

        <div className="p-4 space-y-1">
          <div className="text-xs text-slate-500">Invalidations</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900">
            {cache ? cache.invalidations : '—'}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500">
            {cache ? `${cache.evictions} LRU evictions` : '—'}
          </div>
        </div>

        <div className="p-4 space-y-1 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">Estimated Footprint</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900">
            {cache ? formatBytes(cache.estimatedMemoryBytes) : '—'}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500">
            Default TTL {cache ? `${Math.round(cache.defaultTtlMs / 1000)}s` : '60s'}
          </div>
        </div>
      </section>

      {/* Live Cache Controls */}
      <section
        aria-label="Live cache operations"
        className="border border-slate-200 rounded-lg p-6 bg-white space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Interactive Cache Read & Invalidation Tester
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click Warm Read once for a cold MISS, click again to measure a sub-millisecond LRU HIT.
            </p>
          </div>
          <button
            type="button"
            disabled={busy || !cache || cache.size === 0}
            onClick={() => onInvalidateCache('all')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Invalidate All Cache</span>
          </button>
        </div>

        <form onSubmit={handleWarmSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-6 space-y-1">
            <label htmlFor="cache-namespace" className="block text-xs font-medium text-slate-700">
              Cache Namespace
            </label>
            <input
              id="cache-namespace"
              type="text"
              value={namespace}
              onChange={(e) => setNamespace(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              placeholder="orders-feed"
            />
          </div>

          <div className="sm:col-span-3 space-y-1">
            <label htmlFor="cache-ttl" className="block text-xs font-medium text-slate-700">
              TTL (seconds)
            </label>
            <input
              id="cache-ttl"
              type="number"
              min={1}
              max={600}
              value={ttlSeconds}
              onChange={(e) => setTtlSeconds(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
            />
          </div>

          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
            >
              <Flame className="w-4 h-4" aria-hidden="true" />
              <span>Execute Warm Read</span>
            </button>
          </div>
        </form>

        {formError && (
          <p role="alert" className="text-xs text-red-700">
            {formError}
          </p>
        )}

        {lastWarmResult && (
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-mono tabular-nums text-slate-700">
            <span>
              Last response:{' '}
              <strong
                className={
                  lastWarmResult.cacheStatus === 'HIT' ? 'text-emerald-700' : 'text-amber-700'
                }
              >
                X-Cache: {lastWarmResult.cacheStatus}
              </strong>
            </span>
            <span>Duration: {lastWarmResult.durationMs.toFixed(1)} ms</span>
            <span className="truncate max-w-md">Key: {lastWarmResult.key}</span>
          </div>
        )}
      </section>

      {/* Active Cache Entry Table */}
      <section aria-label="Cached keys table" className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Active Server Cache Entries</h2>
        <div className="border border-slate-200 rounded-lg overflow-x-auto bg-white">
          <table className="w-full text-left border-collapse min-w-[680px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Cache Key</th>
                <th className="py-3 px-4">Tags</th>
                <th className="py-3 px-4 text-right">Hits</th>
                <th className="py-3 px-4 text-right">TTL Left</th>
                <th className="py-3 px-4 text-right">Size</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {!cache || cache.entries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center text-sm text-slate-500">
                    Cache is currently empty. Execute a Warm Read above or run the full server check
                    to populate live entries.
                  </td>
                </tr>
              ) : (
                cache.entries.map((entry) => (
                  <tr key={entry.key} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-slate-900">{entry.key}</td>
                    <td className="py-3 px-4 text-slate-600">
                      {entry.tags.length > 0 ? entry.tags.join(' · ') : 'untagged'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                      {entry.hits}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {Math.ceil(entry.ttlRemainingMs / 1000)}s
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatBytes(entry.sizeBytes)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onInvalidateCache('prefix', entry.key)}
                        aria-label={`Evict cache key ${entry.key}`}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 whitespace-nowrap"
                      >
                        Evict
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
