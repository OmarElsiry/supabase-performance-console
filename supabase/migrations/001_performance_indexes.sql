-- ============================================================================
-- Migration 001: High-Performance PostgreSQL / Supabase Index Blueprint
-- ============================================================================
-- Notes:
-- 1. Execute CREATE INDEX CONCURRENTLY outside a transaction block in the
--    Supabase SQL Editor so live reads and writes are never locked.
-- 2. Replace `public.records` with your domain tables once imported.
-- ============================================================================

-- 1. Foreign-key & Row-Level Security predicate B-Tree indexes
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_user_id
  ON public.records (user_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_org_user
  ON public.records (organization_id, user_id);

-- 2. Composite keyset pagination covering index (replaces slow OFFSET scans)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_user_created_desc
  ON public.records (user_id, created_at DESC, id DESC)
  INCLUDE (title, status, updated_at);

-- 3. Partial index keeping only active hot rows inside shared_buffers
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_active_recent
  ON public.records (created_at DESC)
  WHERE deleted_at IS NULL AND status = 'active';

-- 4. Full-text search & JSONB containment GIN indexes
ALTER TABLE public.records
  ADD COLUMN IF NOT EXISTS search_vector tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))
  ) STORED;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_search_gin
  ON public.records USING GIN (search_vector);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_records_metadata_gin
  ON public.records USING GIN (metadata jsonb_path_ops);

-- 5. Refresh planner statistics immediately after index creation
ANALYZE public.records;
