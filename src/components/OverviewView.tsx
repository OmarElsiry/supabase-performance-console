import { AlertTriangle, CheckCircle2, Clock, RefreshCw, Search, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { DiagnosticsSnapshot, EndpointProbeResult, ProbeStatus } from '../types/diagnostics';

interface OverviewViewProps {
  snapshot: DiagnosticsSnapshot | null;
  loading: boolean;
  retestingId: string | null;
  onRetestProbe: (id: EndpointProbeResult['id']) => void;
}

type StatusFilter = 'all' | 'passing' | 'warning' | 'failing';

function formatStatusMeta(status: ProbeStatus): {
  label: string;
  colorClass: string;
  Icon: typeof CheckCircle2;
} {
  switch (status) {
    case 'passing':
      return { label: 'Passing', colorClass: 'text-emerald-700', Icon: CheckCircle2 };
    case 'warning':
      return { label: 'Warning', colorClass: 'text-amber-700', Icon: AlertTriangle };
    case 'failing':
      return { label: 'Failing', colorClass: 'text-red-700', Icon: XCircle };
    case 'unconfigured':
      return { label: 'Unconfigured', colorClass: 'text-amber-700', Icon: Clock };
  }
}

export function OverviewView({
  snapshot,
  loading,
  retestingId,
  onRetestProbe,
}: OverviewViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const probes = snapshot?.probes ?? [];

  const filteredProbes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return probes.filter((probe) => {
      const matchesFilter =
        statusFilter === 'all'
          ? true
          : statusFilter === 'warning'
            ? probe.status === 'warning' || probe.status === 'unconfigured'
            : probe.status === statusFilter;

      const matchesSearch =
        q.length === 0 ||
        probe.name.toLowerCase().includes(q) ||
        probe.endpoint.toLowerCase().includes(q) ||
        probe.detail.toLowerCase().includes(q);

      return matchesFilter && matchesSearch;
    });
  }, [probes, searchQuery, statusFilter]);

  const passingCount = probes.filter((p) => p.status === 'passing').length;
  const activeSecurityCount =
    snapshot?.securityPosture.filter((c) => c.status === 'active').length ?? 0;
  const totalSecurityCount = snapshot?.securityPosture.length ?? 0;

  return (
    <div className="space-y-8">
      {/* Section Header */}
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Server Connectivity & Performance Overview
        </h1>
        <p className="text-sm text-slate-600 max-w-3xl">
          Live diagnostics for the Express API proxy, server-side LRU cache, JWT/RLS security
          guards, and Supabase PostgREST connectivity.
        </p>
      </div>

      {/* Honest Environment Readiness Notice when Supabase secrets are unset */}
      {snapshot && !snapshot.supabase.configured && (
        <section
          aria-label="Supabase environment setup required"
          className="border border-amber-200 bg-amber-50/60 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900">
              Supabase project credentials are not configured yet
            </h2>
            <p className="text-sm text-slate-700">
              Add <code className="font-mono text-xs bg-white px-1.5 py-0.5 rounded border border-amber-200">SUPABASE_URL</code>{' '}
              and{' '}
              <code className="font-mono text-xs bg-white px-1.5 py-0.5 rounded border border-amber-200">SUPABASE_ANON_KEY</code>{' '}
              in Settings &rarr; Secrets, then click Run Full Server Check to verify live GoTrue
              Auth, PostgREST reachability, and RLS enforcement.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-700 shrink-0 space-y-1">
            <div>SUPABASE_URL: {snapshot.supabase.hasUrl ? 'Set' : 'Missing'}</div>
            <div>SUPABASE_ANON_KEY: {snapshot.supabase.hasAnonKey ? 'Set' : 'Missing'}</div>
            <div>SERVICE_ROLE_KEY: {snapshot.supabase.hasServiceRoleKey ? 'Set' : 'Optional'}</div>
          </div>
        </section>
      )}

      {/* 4-Column Flat Metric Strip */}
      <section aria-label="Key performance indicators" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-white">
        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-500">Probes Passing</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {loading && !snapshot ? '—' : `${passingCount} / ${probes.length}`}
          </div>
          <div className="text-xs text-slate-500">
            {snapshot?.supabase.configured ? 'Live Supabase verified' : 'Gateway local checks live'}
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-500">LRU Cache Hit Ratio</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {loading && !snapshot ? '—' : `${snapshot?.cache.hitRatePercent ?? 0}%`}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500">
            {snapshot
              ? `${snapshot.cache.hits} ${snapshot.cache.hits === 1 ? 'hit' : 'hits'} · ${snapshot.cache.misses} ${snapshot.cache.misses === 1 ? 'miss' : 'misses'}`
              : 'Waiting for telemetry'}
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-500">Warm Endpoint p95</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {loading && !snapshot ? '—' : `${snapshot?.latencySummary.p95Ms ?? 0} ms`}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500">
            {snapshot ? `p50 ${snapshot.latencySummary.p50Ms} ms · target < 250 ms` : 'Measuring round-trip'}
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-500">Security Controls Active</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {loading && !snapshot ? '—' : `${activeSecurityCount} / ${totalSecurityCount}`}
          </div>
          <div className="text-xs text-slate-500">
            JWT, RLS, Zod, rate limit & Helmet
          </div>
        </div>
      </section>

      {/* Endpoint Connectivity Table */}
      <section aria-label="Endpoint connectivity probe results" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Endpoint Connectivity & Latency Matrix
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {snapshot?.lastRunAt
                ? `Last verified ${new Date(snapshot.lastRunAt).toLocaleTimeString()} · ${probes.length} checks`
                : 'Executing initial server diagnostics'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="probe-search" className="sr-only">
                Filter endpoints
              </label>
              <input
                id="probe-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter endpoints..."
                className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-600 w-52"
              />
            </div>

            <div
              role="group"
              aria-label="Filter by probe status"
              className="inline-flex items-center p-1 bg-slate-100 rounded-lg"
            >
              {(
                [
                  ['all', 'All'],
                  ['passing', 'Passing'],
                  ['warning', 'Pending / Warn'],
                  ['failing', 'Failing'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setStatusFilter(value)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === value
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="border border-slate-200 rounded-lg overflow-x-auto bg-white">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Check & Endpoint</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">HTTP</th>
                <th className="py-3 px-4 text-right">Cold (ms)</th>
                <th className="py-3 px-4 text-right">Warm (ms)</th>
                <th className="py-3 px-4">Cache</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {loading && probes.length === 0 ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={idx} className="h-14">
                    <td className="py-3 px-4">
                      <div className="h-4 w-48 bg-slate-100 rounded animate-pulse" />
                      <div className="h-3 w-64 bg-slate-100 rounded mt-1.5 animate-pulse" />
                    </td>
                    <td className="py-3 px-4">
                      <div className="h-4 w-20 bg-slate-100 rounded animate-pulse" />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="h-4 w-10 bg-slate-100 rounded ml-auto animate-pulse" />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="h-4 w-12 bg-slate-100 rounded ml-auto animate-pulse" />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="h-4 w-12 bg-slate-100 rounded ml-auto animate-pulse" />
                    </td>
                    <td className="py-3 px-4">
                      <div className="h-4 w-14 bg-slate-100 rounded animate-pulse" />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="h-7 w-16 bg-slate-100 rounded ml-auto animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : filteredProbes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center text-sm text-slate-500">
                    No endpoint probes match the current search or status filter.
                  </td>
                </tr>
              ) : (
                filteredProbes.map((probe) => {
                  const meta = formatStatusMeta(probe.status);
                  const StatusIcon = meta.Icon;
                  const isRetesting = retestingId === probe.id;

                  return (
                    <tr key={probe.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 align-top">
                        <div className="font-medium text-slate-900">{probe.name}</div>
                        <div className="text-xs text-slate-500 font-mono mt-0.5 flex items-center gap-1.5 flex-wrap">
                          <span>{probe.method}</span>
                          <span>{probe.endpoint}</span>
                          <span aria-hidden="true">·</span>
                          <span>{probe.authRequired ? 'Auth required' : 'Public health'}</span>
                        </div>
                        <div className="text-xs text-slate-600 mt-1">{probe.detail}</div>
                      </td>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${meta.colorClass}`}>
                          <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{meta.label}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 align-top text-right font-mono tabular-nums text-xs text-slate-700">
                        {probe.httpStatus ?? '—'}
                      </td>
                      <td className="py-3 px-4 align-top text-right font-mono tabular-nums text-xs text-slate-900">
                        {probe.coldLatencyMs > 0 ? probe.coldLatencyMs.toFixed(1) : '—'}
                      </td>
                      <td className="py-3 px-4 align-top text-right font-mono tabular-nums text-xs text-emerald-700 font-medium">
                        {probe.warmLatencyMs !== null ? probe.warmLatencyMs.toFixed(1) : '—'}
                      </td>
                      <td className="py-3 px-4 align-top font-mono text-xs text-slate-600">
                        {probe.cacheStatus}
                      </td>
                      <td className="py-3 px-4 align-top text-right">
                        <button
                          type="button"
                          onClick={() => onRetestProbe(probe.id)}
                          disabled={isRetesting}
                          aria-label={`Re-test ${probe.name}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${isRetesting ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>Re-test</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
