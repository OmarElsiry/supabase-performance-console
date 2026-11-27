export interface SqlBlueprintItem {
  id: string;
  category: 'indexes' | 'rls' | 'diagnostics';
  title: string;
  target: string;
  impact: string;
  rationale: string;
  sql: string;
}

export const SQL_BLUEPRINT_CATALOG: readonly SqlBlueprintItem[] = [
  {
    id: 'idx-fk-btree',
    category: 'indexes',
    title: 'Foreign-Key B-Tree Indexes (Zero Lock)',
    target: 'user_id / organization_id joins & RLS predicates',
    impact: 'Eliminates sequential scans on RLS auth.uid() checks',
    rationale:
      'PostgreSQL does not automatically index foreign-key columns. Every Row-Level Security check comparing user_id = auth.uid() scans the full table unless a B-Tree index exists.',
    sql: `-- Apply concurrently to avoid blocking live reads/writes
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_user_id
  ON public.records (user_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_org_user
  ON public.records (organization_id, user_id);`,
  },
  {
    id: 'idx-composite-pagination',
    category: 'indexes',
    title: 'Composite Keyset Pagination Index',
    target: 'Feed / list queries ordered by created_at DESC',
    impact: 'O(log N) stable cursor pagination replacing slow OFFSET',
    rationale:
      'Combining the equality filter (user_id) with the sort order (created_at DESC, id DESC) allows PostgreSQL to satisfy keyset pagination with an index-only or backward index scan.',
    sql: `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_user_created_desc
  ON public.records (user_id, created_at DESC, id DESC)
  INCLUDE (title, status, updated_at);`,
  },
  {
    id: 'idx-partial-active',
    category: 'indexes',
    title: 'Partial Index for Active Non-Deleted Rows',
    target: 'Soft-deleted or status-filtered hot tables',
    impact: 'Up to 70% smaller index footprint in shared_buffers',
    rationale:
      'Indexing only active rows keeps the working set inside RAM and accelerates write throughput on archived records.',
    sql: `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_active_recent
  ON public.records (created_at DESC)
  WHERE deleted_at IS NULL AND status = 'active';`,
  },
  {
    id: 'idx-gin-search-jsonb',
    category: 'indexes',
    title: 'GIN Index for Full-Text Search & JSONB Metadata',
    target: 'Search bars and JSONB containment (@>) filters',
    impact: 'Sub-10ms search queries without ILIKE table scans',
    rationale:
      'Leading-wildcard ILIKE queries bypass standard B-Tree indexes. Generated tsvector + jsonb_path_ops GIN indexes serve complex filters rapidly.',
    sql: `ALTER TABLE public.records
  ADD COLUMN IF NOT EXISTS search_vector tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))
  ) STORED;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_search_gin
  ON public.records USING GIN (search_vector);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_metadata_gin
  ON public.records USING GIN (metadata jsonb_path_ops);`,
  },
  {
    id: 'rls-strict-ownership',
    category: 'rls',
    title: 'Strict Row-Level Security with Cached auth.uid()',
    target: 'All user-owned public tables',
    impact: 'Database-enforced tenant isolation with initPlan optimization',
    rationale:
      'Wrapping auth.uid() in a scalar subquery (SELECT auth.uid()) lets PostgreSQL evaluate the JWT subject once per statement instead of once per row.',
    sql: `ALTER TABLE public.records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.records FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "records_select_own" ON public.records;
CREATE POLICY "records_select_own"
  ON public.records
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "records_insert_own" ON public.records;
CREATE POLICY "records_insert_own"
  ON public.records
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "records_update_own" ON public.records;
CREATE POLICY "records_update_own"
  ON public.records
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "records_delete_own" ON public.records;
CREATE POLICY "records_delete_own"
  ON public.records
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);`,
  },
  {
    id: 'rls-least-privilege',
    category: 'rls',
    title: 'Revoke Public Schema Wildcard Grants',
    target: 'anon and authenticated roles',
    impact: 'Blocks unintended anonymous reads or unguarded RPC execution',
    rationale:
      'Explicitly revoking default PUBLIC privileges ensures only tables and columns with deliberate grants and RLS policies are reachable via PostgREST.',
    sql: `REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

-- Expose explicit safe columns only where anonymous reads are genuinely needed
REVOKE ALL ON TABLE public.records FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.records TO authenticated;`,
  },
  {
    id: 'diag-slow-queries',
    category: 'diagnostics',
    title: 'Inspect Top Slow Queries via pg_stat_statements',
    target: 'Supabase SQL Editor performance audit',
    impact: 'Pinpoints exact queries needing indexes or caching',
    rationale:
      'Ranks queries by cumulative execution time and cache hit ratio so indexing effort targets genuine bottlenecks.',
    sql: `SELECT
  calls,
  round(total_exec_time::numeric, 2) AS total_ms,
  round(mean_exec_time::numeric, 2) AS avg_ms,
  rows,
  round(100.0 * shared_blks_hit / nullif(shared_blks_hit + shared_blks_read, 0), 2) AS buffer_hit_pct,
  left(query, 140) AS query_snippet
FROM pg_stat_statements
WHERE query NOT ILIKE '%pg_stat_statements%'
ORDER BY total_exec_time DESC
LIMIT 20;`,
  },
  {
    id: 'diag-index-usage',
    category: 'diagnostics',
    title: 'Audit Missing vs. Unused Indexes & Seq Scans',
    target: 'All public tables',
    impact: 'Reveals sequential scan hotspots and dead indexes wasting write I/O',
    rationale:
      'Tables with high seq_scan and low idx_scan need targeted indexes; zero-scan indexes slow down INSERT/UPDATE operations and can be pruned.',
    sql: `SELECT
  relname AS table_name,
  seq_scan,
  idx_scan,
  round(100.0 * idx_scan / nullif(seq_scan + idx_scan, 0), 1) AS index_usage_pct,
  n_live_tup AS estimated_rows
FROM pg_stat_user_tables
WHERE schemaname = 'public'
ORDER BY seq_scan DESC;`,
  },
];

export interface SecurityControlCheck {
  id: string;
  control: string;
  layer: string;
  enforcement: string;
  status: 'active' | 'requires-env';
}

export function buildSecurityPosture(supabaseConfigured: boolean): SecurityControlCheck[] {
  return [
    {
      id: 'sec-secrets',
      control: 'Server-Only Credential Isolation',
      layer: 'Environment & Runtime',
      enforcement: 'SUPABASE_URL, ANON_KEY, and SERVICE_ROLE_KEY remain strictly in process.env; zero browser leakage.',
      status: supabaseConfigured ? 'active' : 'requires-env',
    },
    {
      id: 'sec-jwt-rls',
      control: 'Per-Request JWT Verification & RLS Propagation',
      layer: 'Express Auth + PostgreSQL',
      enforcement: 'Protected routes verify Bearer JWT via Supabase Auth and execute queries using a user-scoped client.',
      status: supabaseConfigured ? 'active' : 'requires-env',
    },
    {
      id: 'sec-cache-isolation',
      control: 'User-Scoped LRU Cache Key Partitioning',
      layer: 'Server Cache Engine',
      enforcement: 'Cache keys hash caller identity so RLS-filtered rows can never cross user boundaries.',
      status: 'active',
    },
    {
      id: 'sec-input-validation',
      control: 'Strict Zod Validation & Explicit Column Projections',
      layer: 'Express Request Pipeline',
      enforcement: 'Rejects wildcard SELECT *, validates snake_case table/column identifiers, caps limit <= 100.',
      status: 'active',
    },
    {
      id: 'sec-rate-limit',
      control: 'Sliding-Window Per-Client Rate Limiting',
      layer: 'Express Gateway',
      enforcement: 'Enforces bounded request windows with X-RateLimit-* and Retry-After headers.',
      status: 'active',
    },
    {
      id: 'sec-headers-cors',
      control: 'Helmet Security Headers & Origin Allowlist',
      layer: 'HTTP Transport',
      enforcement: 'Strict CORS origin checks without wildcard on authenticated routes; compression and 100KB JSON body cap.',
      status: 'active',
    },
    {
      id: 'sec-error-redaction',
      control: 'Normalized Error Envelopes & SQL Redaction',
      layer: 'Error Middleware',
      enforcement: 'Maps PostgREST/PostgreSQL error codes to safe client messages with requestId tracing.',
      status: 'active',
    },
  ];
}
