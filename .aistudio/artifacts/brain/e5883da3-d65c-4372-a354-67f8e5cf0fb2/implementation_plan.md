# Supabase Performance, Security & Full-Stack Reliability Plan

A complete engineering blueprint to optimize `OmarElsiry/web` for peak throughput, verified end-to-end Supabase connectivity, strict API and Row-Level Security enforcement, resilient error handling, full unit and endpoint testing, and clear maintenance documentation.

## User Review & Critical Decisions

> [!IMPORTANT]
> **Repository & Environment Prerequisites Before Execution**
> - **Repository Visibility**: `OmarElsiry/web` is still private (returns 404 anonymously) and the workspace currently holds the blank starter template. Before clicking **Proceed**, please either make `OmarElsiry/web` briefly public so it can be pulled directly or import its source into the workspace. If the repo remains private when proceeding, we will build the complete drop-in Express + Supabase server architecture, SQL index/RLS migration templates, LRU cache engine, full test suite, and live diagnostics console ready to bind directly to your tables and routes.
> - **Supabase Secrets**: Configure `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and (only if admin-only server tasks require it) `SUPABASE_SERVICE_ROLE_KEY` in AI Studio **Settings → Secrets** so live connectivity tests execute against your real Supabase project.
> - **Token Hygiene**: Ensure the GitHub personal access token pasted earlier has been revoked and rotated.

- **Confirmed Decision 1 — Repository Access**: Import via AI Studio or briefly set `OmarElsiry/web` to public prior to execution.
- **Confirmed Decision 2 — Query Caching Strategy**: Server-side in-memory LRU cache with configurable TTL, single-flight request coalescing, and deterministic mutation-driven invalidation.
- **Confirmed Decision 3 — API Security & Supabase Access**: Express API proxy enforcing Supabase JWT verification (`Authorization: Bearer`) and propagating user context into PostgreSQL Row-Level Security (RLS).
- **Confirmed Decision 4 — Testing & Verification Scope**: Full unit test suite covering every helper, middleware, cache, and service function, paired with live Supabase server connectivity and endpoint benchmark checks.
- **Open Choice — Target Latency & Cache TTL Defaults**: Recommended default is a 60-second TTL for hot read endpoints, 15-second TTL for user-scoped queries, 500-entry bounded LRU capacity, and a 250 ms p95 latency target on warm responses. Let us know if your domain requires stricter freshness or higher capacity.

---

## 1. Overview & Core Concept

- **What It Does**: Upgrades the application's backend, database layer, and operational tooling into a hardened, high-speed Supabase-powered platform. Every API request flows through a validated, rate-limited Express proxy that authenticates callers, serves repeat reads from a bounded server-side LRU cache, executes index-backed PostgreSQL queries under Row-Level Security, and surfaces real-time connectivity and endpoint verification in an interactive Operations & Connectivity Console.
- **Target Audience / Persona**: Full-stack engineers and maintainers of `OmarElsiry/web` who need guaranteed Supabase server reliability, fast query performance under load, airtight data access controls, and fast regression feedback before every release.
- **Key Value**: Eliminates redundant database round-trips, stops unindexed sequential table scans before they degrade production latency, enforces consistent authentication and structured error contracts across every route, and proves live Supabase connectivity and endpoint health continuously.

---

## 2. User Experience & Visual Design

When integrated with `OmarElsiry/web`, existing product screens retain their exact functionality while gaining faster load times, graceful retryable error states, and an accompanying **Supabase Performance & Connectivity Console** (accessible as a dedicated operations view) for running live server checks, inspecting cache hit rates, and reviewing index and security posture.

### Key User Flows

1. **Initial Connectivity Check (Zero-State → Live Verification)**:
   - On launch, the console displays current environment readiness (configured vs. missing Supabase secrets, never exposing key values) and a single primary action: **Run Full Server Check**.
   - Clicking **Run Full Server Check** probes the Express health endpoint, Supabase PostgREST reachability, Auth/JWKS verification, RLS isolation check, and cold-vs-warm cache latency in sequence, updating each row live with exact millisecond timings and pass/fail status text.
2. **Endpoint & Cache Performance Inspection**:
   - Maintainers switch to the **Endpoints & Cache** workspace view to inspect per-route latency (cold DB vs. warm LRU hit), cache hit ratio, active entry count, and eviction telemetry.
   - Operators can trigger a targeted **Warm Cache**, **Run Endpoint Probe**, or **Invalidate Namespace** action and immediately observe the refreshed cache counters and response headers.
3. **Database Index & Security Audit View**:
   - In the **Database & Security** view, maintainers review generated PostgreSQL index migration scripts (B-Tree, composite, partial, and GIN indexes), RLS policy verification status, rate-limit thresholds, and structured error code mappings—with one-click copy for applying SQL migrations directly in the Supabase SQL Editor.
4. **Test Suite & Documentation Hub**:
   - The **Verification & Docs** view displays the latest automated test matrix (unit tests per module + live endpoint integration results) and links directly to the structured maintenance runbook, API contract reference, and troubleshooting guide.

### Visual Identity & Theme

- **Aesthetic Direction**: Utilitarian developer & monitoring console—crisp, high-density, calm authority with generous whitespace and hairline structural dividers instead of heavy nested cards.
- **Color Palette & Mood** (60-30-10 discipline, light-first neutral canvas with optional dark surface parity):
  - *Dominant Neutral Canvas (60%)*: `--background` crisp white (`#FFFFFF`) with cool slate canvas (`#F8FAFC`) for secondary navigation rails.
  - *Structural Surfaces (30%)*: `--surface` subtle neutral panels and hairline borders (`#E2E8F0`), slate ink (`#0F172A`) primary typography, muted slate (`#475569`) secondary copy.
  - *Accent & Semantic States (10%)*: Deep emerald (`#059669`) reserved strictly for primary actions and active workspace focus; semantic status hues (`#16A34A` Nominal, `#D97706` Degraded/Warning, `#DC2626` Error/Blocked) always paired with explicit text labels—never color alone.
- **Typography & Hierarchy**:
  - *Display & Navigation*: `Plus Jakarta Sans` (SemiBold 600 / Bold 700, balanced wrapping, zero all-caps shouting).
  - *Body & Dense Tables*: `DM Sans` (Regular 400 / Medium 500, 14px–15px body, 13px compact table cells).
  - *Data, Latencies & SQL*: `JetBrains Mono` with strict `tabular-nums` (`font-variant-numeric: tabular-nums`) so millisecond timings, HTTP status codes, and hit percentages align vertically without jitter.
- **Component Styling & Layout**:
  - Desktop-first `1440px` workspace featuring a `256px` left sidebar navigation, a single-row top bar with contextual breadcrumb trail on the left and a single primary CTA (**Run Full Server Check**) on the right, and a flat single-elevation main viewport (`border border-slate-200`, zero cards-inside-cards, zero static pill badges—inline metadata uses `·` separators).
  - Compact data grids (`40px` rows, left-aligned text, right-aligned numeric columns) with live client-side search and segmented status filter buttons (`All`, `Passing`, `Warning`, `Failing`).

### Interactive Feedback & Motion

- Sub-200ms compositor-only transitions (`opacity`, `transform`) for tab switches, drawer expansions, and button feedback.
- Geometry-matched skeleton rows during live probe execution; clear empty states with a single guided action when Supabase credentials are not yet configured; inline retryable error banners displaying the normalized error code, request trace ID, and remediation hint.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Server-Side Bounded LRU Cache with Single-Flight Coalescing**
  - *Chosen Approach*: Implement a zero-dependency, strongly typed in-memory LRU cache supporting per-key TTL, namespace/tag invalidation on writes (`POST`/`PUT`/`PATCH`/`DELETE`), memory-safe max capacity eviction, and in-flight promise deduplication so concurrent identical misses trigger only one Supabase query.
  - *Why*: Delivers sub-millisecond warm reads, prevents thundering-herd spikes against Supabase connection pools, and requires no external infrastructure to boot and verify immediately.
  - *Alternatives Considered*: External Redis adds deployment latency and credentials overhead; pure client-side caching cannot protect Supabase from bursts across multiple users. The cache interface will remain adapter-clean so Redis can be swapped in later without changing route handlers.

- **Decision 2 — Express Security Proxy with User-Scoped Supabase RLS Propagation**
  - *Chosen Approach*: Route all browser data calls through the Express API gateway, verify incoming Supabase JWTs on every protected endpoint, validate payloads and query params with strict schema validation, enforce per-IP/per-user rate limiting, and instantiate per-request Supabase clients carrying the caller's bearer token so PostgreSQL RLS policies remain the ultimate enforcement layer.
  - *Why*: Provides defense in depth—even if a route bug occurs, Postgres RLS prevents cross-tenant data leakage; private secrets and service-role keys never reach the browser.
  - *Alternatives Considered*: Direct browser-to-Supabase calls skip centralized caching, rate limiting, and uniform error normalization; using a service-role key for user routes bypasses RLS and creates high blast-radius risk.

- **Decision 3 — Targeted PostgreSQL Index Strategy & Query Hygiene**
  - *Chosen Approach*: Audit every query pattern once `OmarElsiry/web` is imported (and provide a complete, idempotent SQL migration blueprint covering B-Tree foreign keys, composite `(tenant_id, created_at DESC)` pagination indexes, partial indexes on active/filtered rows, and GIN indexes for full-text/JSONB filters), enforce explicit column projections (eliminating `SELECT *`), and use keyset/cursor pagination instead of deep `OFFSET` scans.
  - *Why*: Cuts database CPU and I/O dramatically, removes sequential scans on hot tables, and trims serialized JSON payloads over the wire.
  - *Alternatives Considered*: Blanket indexing every column slows down writes and bloats storage; indexes are chosen strictly to match real `WHERE`, `JOIN`, and `ORDER BY` clauses.

- **Decision 4 — Unified Structured Error Handling & Resilience**
  - *Chosen Approach*: Normalize all Express, validation, auth, timeout, and PostgREST/Supabase errors into a single typed `AppError` envelope (`{ error: { code, message, statusCode, requestId, details? } }`) with safe redaction of stack traces/SQL internals in production, plus bounded retry-with-backoff for transient network/5xx errors on idempotent reads and explicit request timeouts.
  - *Why*: Eliminates unhandled promise rejections, prevents sensitive schema leaks, and gives frontend components deterministic error codes to render clear recovery prompts.

- **Decision 5 — Exhaustive Unit Testing + Live Server Connectivity Harness**
  - *Chosen Approach*: Isolate every pure function (cache engine, rate limiter, input validators, query builders, error normalizer, auth token extractor, retry/timeout wrapper, latency stats calculator) and cover 100% of functions with fast `node:test` unit suites, paired with an automated live connectivity and endpoint verification runner that exercises real HTTP routes and Supabase connectivity end-to-end.
  - *Why*: Guarantees deterministic logic correctness in milliseconds while separately verifying real network, TLS, auth, RLS, and query latency against the live Supabase server.

- **Decision 6 — Maintainable, Self-Contained Documentation**
  - *Chosen Approach*: Produce concise, structured maintenance documentation covering architecture overview, environment setup, SQL index & RLS migration workflow, caching and invalidation conventions, API error contract, and testing/deployment commands.
  - *Why*: Keeps onboarding fast and prevents performance regressions as new endpoints and tables are added over time.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                       Browser Client (React + Tailwind)                      │
│  ┌────────────────────────────┐   ┌───────────────────────────────────────┐  │
│  │  App Views (OmarElsiry/web │   │  Supabase Performance & Connectivity  │  │
│  │  routes & data hooks)      │   │  Console (Health · Cache · DB · Docs) │  │
│  └─────────────┬──────────────┘   └───────────────────┬───────────────────┘  │
└────────────────┼──────────────────────────────────────┼──────────────────────┘
                 │  HTTPS / JSON + Authorization: Bearer <JWT>
                 ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                     Express API Gateway & Security Layer                     │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ Request ID → Security Headers & CORS → Rate Limiter → Input Validator │  │
│  └───────────────────────────────────┬────────────────────────────────────┘  │
│                                      ▼                                       │
│  ┌──────────────────────┐   ┌───────────────────────┐   ┌─────────────────┐  │
│  │ Auth Middleware      │   │ Bounded LRU Cache     │   │ Central Error   │  │
│  │ (JWT Verification +  │──▶│ (TTL · Single-Flight  │──▶│ Handler & Safe  │  │
│  │  User Context)       │   │  · Tag Invalidation)  │   │ Envelope        │  │
│  └──────────┬───────────┘   └──────────┬────────────┘   └─────────────────┘  │
│             │                          │ Cache Miss / Write Invalidation     │
│             ▼                          ▼                                     │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │  Supabase Service Layer (User-Scoped Client · Timeouts · Read Retries) │  │
│  └───────────────────────────────────┬────────────────────────────────────┘  │
└──────────────────────────────────────┼───────────────────────────────────────┘
                                       │ Parameterized PostgREST / Auth Calls
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                         Supabase Server (PostgreSQL)                         │
│  ┌────────────────────┐   ┌─────────────────────────┐   ┌─────────────────┐  │
│  │ Supabase Auth      │   │ Indexed Tables          │   │ Row-Level       │  │
│  │ (JWT / Sessions)   │   │ (B-Tree · Composite ·   │   │ Security (RLS)  │  │
│  │                    │   │  Partial · GIN Indexes) │   │ Policies        │  │
│  └────────────────────┘   └─────────────────────────┘   └─────────────────┘  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Data Model & State

- **Cache Entry State**: Keyed by deterministic namespace + user scope + canonicalized query params, storing serialized payload, creation timestamp, expiry TTL, hit count, and invalidation tags; maintains global hit/miss/eviction counters.
- **Endpoint Health & Benchmark Record**: Stores route path, HTTP method, authentication requirement, connectivity state (`nominal`, `degraded`, `error`, `unconfigured`), cold latency (ms), warm cached latency (ms), HTTP status, and last-checked timestamp.
- **Database Index & Policy Blueprint**: Structured catalog of recommended SQL migrations (index name, target table, index type, query rationale, idempotent `CREATE INDEX CONCURRENTLY IF NOT EXISTS` DDL) and RLS policy verification checks.
- **Normalized Error Envelope**: Consistent shape containing machine-readable `code`, human-friendly `message`, HTTP `statusCode`, unique `requestId`, and optional field-level validation issues.

### Interactive Component & State Mapping

- **Sidebar Navigation & Top Bar**: Switches cleanly between **Overview & Health**, **Endpoints & Cache**, **Indexes & Security**, and **Tests & Docs** views while keeping the single primary **Run Full Server Check** button wired to execute the full diagnostic pipeline and disable with a pending indicator during active runs.
- **Live Probe Table**: Supports live text search and segmented status filtering (`All`, `Passing`, `Warning`, `Failing`), plus per-row **Re-test** triggers that execute real requests against the corresponding Express route and update latency and status in place.
- **Cache Controls**: Live **Warm Read**, **Inspect Entry**, and **Invalidate Cache** controls call real server admin/diagnostic endpoints, immediately reflecting updated hit ratios, memory slot counts, and `X-Cache: HIT | MISS` response telemetry.
- **SQL Migration & Policy Viewer**: Interactive tabbed viewer with one-click **Copy SQL** (with confirmed visual feedback) for database indexes and RLS policies, dynamically tailored to the repository's actual schema once `OmarElsiry/web` is imported.
- **Error Recovery & Empty States**: If Supabase credentials are unset, the UI clearly reports `Unconfigured` status with exact secret names to add in AI Studio Settings—never fabricating passing live DB checks.

### Security & Verification Safeguards

- **Secrets & Credential Boundaries**: All Supabase credentials (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, optional `SUPABASE_SERVICE_ROLE_KEY`) remain strictly in server-side environment variables with clean placeholders documented in `.env.example`; no secrets are hardcoded or exposed to the browser bundle.
- **Parameterized Queries & Input Validation**: All database reads and mutations use Supabase's parameterized query builder with strict server-side schema validation on request bodies, route params, and query strings—blocking injection, unexpected operator payloads, and mass-assignment fields.
- **Authenticated Access & Origin Protection**: Protected endpoints verify caller JWTs on the server, forward user identity so PostgreSQL Row-Level Security enforces row ownership, apply per-client rate limiting, and restrict CORS origins without wildcard allowances on authenticated routes.
- **Automated Verification Pipeline**: Every pure module (cache, rate limiter, validators, error handler, retry wrapper, query/header helpers) is unit-tested via Node's native test runner, complemented by end-to-end live server connectivity and endpoint health tests verifying real Express-to-Supabase round-trips.
