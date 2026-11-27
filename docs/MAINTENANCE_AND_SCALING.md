# Supabase Performance, Security & Maintenance Guide

This document describes the server architecture, Supabase integration, caching rules, PostgreSQL indexing standards, error handling contract, and testing workflow for long-term scalability and maintenance.

---

## 1. Environment Configuration

Configure these server-only environment variables in **Settings -> Secrets** (or `.env` locally; never commit `.env` to Git):

| Variable | Required | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | Yes (for live DB) | Your Supabase project URL (`https://<ref>.supabase.co`). |
| `SUPABASE_ANON_KEY` | Yes (for live DB) | Public anon key used strictly on the server with caller JWT propagation. |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional | Admin-only background operations; never exposed to browser or user routes. |
| `ALLOWED_ORIGINS` | Optional | Comma-separated CORS allowlist for non-same-origin clients. |
| `CACHE_MAX_ENTRIES` | Optional | Max LRU cache slots (default `500`). |
| `CACHE_DEFAULT_TTL_MS` | Optional | Default cache TTL in milliseconds (default `60000`). |
| `RATE_LIMIT_WINDOW_MS` | Optional | Sliding-window duration in ms (default `60000`). |
| `RATE_LIMIT_MAX_REQUESTS` | Optional | Max requests per IP per window (default `120`). |
| `SUPABASE_TIMEOUT_MS` | Optional | Per-request Supabase timeout in ms (default `8000`). |

---

## 2. Caching & Invalidation Rules (`src/server/cache.ts`)

- **User-Scoped Isolation**: Always construct cache keys with `buildCacheKey({ namespace, userScope, query })`. Caller user IDs are SHA-256 hashed into the key so Row-Level Security data can never leak across tenants.
- **Single-Flight Coalescing**: Use `cache.getOrSet(key, loader, { ttlMs, tags })` so concurrent requests for the same cold key trigger exactly one Supabase database call.
- **Write Invalidation**: Every `POST`, `PUT`, `PATCH`, or `DELETE` handler must invalidate affected namespaces via `cache.invalidateByTag('table:<name>')` or `cache.invalidateByTag('user:<id>')`.
- **Scaling to Multi-Instance Deployments**: `LruCache` exposes a clean async `getOrSet` / `invalidateByTag` boundary so a Redis adapter can replace in-memory storage without touching route handlers.

---

## 3. Database Indexing & RLS Standards (`supabase/migrations/`)

1. **Index Every Foreign Key & RLS Column**: Always index `user_id`, `organization_id`, and join keys using `CREATE INDEX CONCURRENTLY IF NOT EXISTS`.
2. **Use Keyset Cursor Pagination**: Avoid deep `OFFSET` queries. Combine equality filters with sort keys `(user_id, created_at DESC, id DESC)` and `INCLUDE` frequently projected columns.
3. **Eliminate `SELECT *`**: Route handlers enforce `validateColumnList()` to reject wildcard `*` projections and cap page sizes at `100` rows.
4. **Optimize RLS Policies**: Wrap `auth.uid()` in `(SELECT auth.uid())` so PostgreSQL evaluates the caller identity once per query via an initPlan instead of per row.

---

## 4. API Security & Error Contract (`src/server/errors.ts`, `src/server/app.ts`)

All API errors return a uniform JSON envelope with a unique `requestId` (`X-Request-Id` header):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed.",
    "statusCode": 400,
    "requestId": "c0a80101-...",
    "timestamp": "2026-11-27T12:00:00.000Z",
    "retryable": false,
    "details": [{ "field": "limit", "issue": "limit must be an integer between 1 and 100." }]
  }
}
```

- PostgreSQL and PostgREST error codes (`42501`, `PGRST301`, `23505`, `57014`, etc.) are automatically translated by `normalizeSupabaseError()` so internal SQL schema details are never leaked.
- Transient upstream errors (`5xx`, connection resets, timeouts) are automatically retried with bounded exponential backoff on idempotent reads via `withRetry()` + `withTimeout()`.

---

## 5. Development, Testing & Verification Commands

```bash
# Run full unit + Express integration test suite
npm test

# Type-check entire client + server codebase
npm run lint

# Build production frontend bundle
npm run build

# Start development server (Express API + Vite middleware on port 3000)
npm run dev

# Start production server
npm start
```

---

## 6. Integrating Your `OmarElsiry/web` Domain Tables

Once `OmarElsiry/web` tables are connected to this Supabase project:
1. Pass your explicit table allowlist into `createApiApp({ allowedTables: ['profiles', 'projects', ...] })`.
2. Update `supabase/migrations/001_performance_indexes.sql` and `002_rls_security_policies.sql` with your exact table names and apply them in the Supabase SQL Editor.
3. Open the **Supabase Performance & Connectivity Console** and click **Run Full Server Check** to verify live Auth health, PostgREST reachability, JWT rejection, and cold-vs-warm LRU latency.
