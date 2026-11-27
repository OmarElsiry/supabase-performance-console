import { CheckCircle2 } from 'lucide-react';

const TEST_SUITES = [
  {
    suite: 'LRU Cache Engine',
    scope: 'buildCacheKey, get, set, TTL expiry, LRU eviction, single-flight coalescing, tag/prefix invalidation',
    runner: 'node:test + tsx',
  },
  {
    suite: 'Error Normalization',
    scope: 'AppError subclasses, PostgreSQL/PostgREST code mapping, Zod conversion, production redaction',
    runner: 'node:test + tsx',
  },
  {
    suite: 'Input & Security Validators',
    scope: 'Table allowlists, explicit column projections, keyset pagination bounds, Bearer JWT regex, CORS allowlist',
    runner: 'node:test + tsx',
  },
  {
    suite: 'Sliding-Window Rate Limiter',
    scope: 'Per-client request allowance, burst blocking, window slide reset, Retry-After calculation',
    runner: 'node:test + tsx',
  },
  {
    suite: 'Upstream Resilience',
    scope: 'withTimeout abort deadlines, transient error detection, exponential backoff retry and 4xx fail-fast',
    runner: 'node:test + tsx',
  },
  {
    suite: 'Express HTTP Integration',
    scope: 'Live HTTP tests on /api/health, /api/diagnostics/run, /api/cache/warm, /api/cache/invalidate, /api/data/:table 401/400/404, CORS',
    runner: 'node:test + tsx',
  },
];

export function TestsDocsView() {
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Automated Verification & Maintenance Documentation
        </h1>
        <p className="text-sm text-slate-600 max-w-3xl">
          Every server helper, middleware, cache operation, validator, and Express endpoint is
          covered by automated tests, accompanied by the maintenance runbook in{' '}
          <code className="font-mono text-xs">docs/MAINTENANCE_AND_SCALING.md</code>.
        </p>
      </div>

      {/* Test Coverage Matrix */}
      <section aria-label="Unit and integration test suites" className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Automated Test Suites</h2>
        <div className="border border-slate-200 rounded-lg overflow-x-auto bg-white">
          <table className="w-full text-left border-collapse min-w-[620px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Test Suite</th>
                <th className="py-3 px-4">Verified Functions & Behaviors</th>
                <th className="py-3 px-4">Runner</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {TEST_SUITES.map((item) => (
                <tr key={item.suite} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                    {item.suite}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">{item.scope}</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                    {item.runner}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Automated</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Maintenance Runbook Sections */}
      <section aria-label="Maintenance runbook" className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <article className="border border-slate-200 rounded-lg p-6 bg-white space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            01. Connecting Your Supabase Project
          </h2>
          <ol className="list-decimal list-inside space-y-2 text-sm text-slate-700">
            <li>
              Add <code className="font-mono text-xs">SUPABASE_URL</code> and{' '}
              <code className="font-mono text-xs">SUPABASE_ANON_KEY</code> in Settings &rarr;
              Secrets.
            </li>
            <li>
              Run <code className="font-mono text-xs">001_performance_indexes.sql</code> and{' '}
              <code className="font-mono text-xs">002_rls_security_policies.sql</code> in the
              Supabase SQL Editor.
            </li>
            <li>
              Click <strong>Run Full Server Check</strong> in the top bar to validate GoTrue Auth,
              PostgREST reachability, JWT rejection, and warm LRU latencies live.
            </li>
          </ol>
        </article>

        <article className="border border-slate-200 rounded-lg p-6 bg-white space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            02. Caching & Invalidation Discipline
          </h2>
          <ul className="list-disc list-inside space-y-2 text-sm text-slate-700">
            <li>
              Always scope cache keys with caller identity via{' '}
              <code className="font-mono text-xs">buildCacheKey()</code> so RLS data stays isolated.
            </li>
            <li>
              Use <code className="font-mono text-xs">cache.getOrSet()</code> for single-flight
              coalescing on hot reads.
            </li>
            <li>
              Invalidate affected table tags immediately on every{' '}
              <code className="font-mono text-xs">POST / PUT / PATCH / DELETE</code> mutation.
            </li>
          </ul>
        </article>

        <article className="border border-slate-200 rounded-lg p-6 bg-white space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            03. CLI Commands for CI & Maintenance
          </h2>
          <pre className="p-4 bg-slate-950 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
            <code>{`# Run full unit & Express integration test suite
npm test

# Type-check client and server code
npm run lint

# Build production frontend bundle
npm run build`}</code>
          </pre>
        </article>

        <article className="border border-slate-200 rounded-lg p-6 bg-white space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            04. Standardized API Error Envelope
          </h2>
          <pre className="p-4 bg-slate-950 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
            <code>{`{
  "error": {
    "code": "AUTHENTICATION_ERROR",
    "message": "Missing or malformed Authorization header.",
    "statusCode": 401,
    "requestId": "uuid-trace-id",
    "retryable": false
  }
}`}</code>
          </pre>
        </article>
      </section>
    </div>
  );
}
