-- ============================================================================
-- Migration 002: Strict Row-Level Security & Least-Privilege Grants
-- ============================================================================
-- Notes:
-- 1. Wraps auth.uid() in a scalar subquery `(SELECT auth.uid())` so Postgres
--    caches the JWT user ID once per statement (initPlan optimization) rather
--    than re-evaluating it per row.
-- 2. Enforces FORCE ROW LEVEL SECURITY and revokes wildcard PUBLIC grants.
-- ============================================================================

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

ALTER TABLE public.records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.records FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.records FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.records TO authenticated;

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
  USING ((SELECT auth.uid()) = user_id);
