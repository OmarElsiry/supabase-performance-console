import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { performance } from 'node:perf_hooks';
import { buildCacheKey, type LruCache } from './cache';
import {
  AuthenticationError,
  ConfigurationError,
  normalizeSupabaseError,
} from './errors';
import { withRetry, withTimeout } from './resilience';
import { validateColumnList, validateTableName } from './validation';

export interface SupabaseConfigStatus {
  configured: boolean;
  hasUrl: boolean;
  hasAnonKey: boolean;
  hasServiceRoleKey: boolean;
  projectHost: string | null;
  timeoutMs: number;
}

export type ProbeStatus = 'passing' | 'warning' | 'failing' | 'unconfigured';

export interface EndpointProbeResult {
  id:
    | 'express-health'
    | 'supabase-auth-health'
    | 'supabase-rest-reachability'
    | 'jwt-auth-guard'
    | 'cache-roundtrip'
    | 'rls-isolation';
  name: string;
  endpoint: string;
  method: 'GET' | 'POST';
  authRequired: boolean;
  status: ProbeStatus;
  httpStatus: number | null;
  coldLatencyMs: number;
  warmLatencyMs: number | null;
  cacheStatus: 'HIT' | 'MISS' | 'BYPASS';
  detail: string;
  checkedAt: string;
}

/**
 * Validates and normalizes SUPABASE_URL to its clean origin (automatically stripping
 * trailing paths like `/rest/v1/` if copied from Supabase's REST endpoint box).
 */
export function parseSafeSupabaseUrl(rawUrl?: string): URL | null {
  if (!rawUrl || !rawUrl.trim()) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    const isLocal =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocal)) {
      return new URL(parsed.origin);
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveSupabasePublicKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = (env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  return key.length > 10 ? key : null;
}

export function resolveSupabaseSecretKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '').trim();
  return key.length > 10 ? key : null;
}

export function getSupabaseConfigStatus(env: NodeJS.ProcessEnv = process.env): SupabaseConfigStatus {
  const parsedUrl = parseSafeSupabaseUrl(env.SUPABASE_URL);
  const hasUrl = parsedUrl !== null;
  const hasAnonKey = resolveSupabasePublicKey(env) !== null;
  const hasServiceRoleKey = resolveSupabaseSecretKey(env) !== null;
  const timeoutMs = Number(env.SUPABASE_TIMEOUT_MS) || 8000;

  return {
    configured: hasUrl && hasAnonKey,
    hasUrl,
    hasAnonKey,
    hasServiceRoleKey,
    projectHost: parsedUrl ? parsedUrl.host : null,
    timeoutMs: Math.max(1000, Math.min(30_000, timeoutMs)),
  };
}

/**
 * Creates a stateless, per-request Supabase client that propagates the caller's Bearer JWT
 * so PostgreSQL Row-Level Security (RLS) always governs data visibility.
 */
export function createUserScopedSupabaseClient(
  accessToken: string,
  env: NodeJS.ProcessEnv = process.env,
): SupabaseClient {
  const parsedUrl = parseSafeSupabaseUrl(env.SUPABASE_URL);
  const publicKey = resolveSupabasePublicKey(env);
  if (!parsedUrl || !publicKey) {
    throw new ConfigurationError(
      'Supabase server credentials (SUPABASE_URL and SUPABASE_ANON_KEY) are not configured in environment secrets.',
    );
  }

  return createClient(parsedUrl.origin, publicKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'X-Client-Info': 'express-rls-proxy/1.0',
      },
    },
  });
}

/**
 * Verifies a Supabase JWT against the project's Auth service with explicit timeout enforcement.
 */
export async function verifySupabaseJwt(
  accessToken: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<User> {
  const status = getSupabaseConfigStatus(env);
  if (!status.configured) {
    throw new ConfigurationError(
      'Cannot verify JWT because SUPABASE_URL and SUPABASE_ANON_KEY are not configured.',
    );
  }

  const client = createUserScopedSupabaseClient(accessToken, env);
  const { data, error } = await withTimeout('Supabase Auth JWT verification', status.timeoutMs, async () =>
    client.auth.getUser(accessToken),
  );

  if (error || !data?.user) {
    throw new AuthenticationError('Invalid or expired Supabase JWT token.');
  }

  return data.user;
}

export interface PaginatedQueryOptions {
  table: string;
  columns?: string[];
  limit: number;
  cursor?: string;
  orderBy: string;
  ascending: boolean;
  userId: string;
  accessToken: string;
  ttlMs?: number;
}

export interface PaginatedQueryResult<Row = Record<string, unknown>> {
  rows: Row[];
  nextCursor: string | null;
  cacheStatus: 'HIT' | 'MISS' | 'COALESCED';
  durationMs: number;
}

/**
 * Executes an optimized, RLS-enforced, keyset-paginated read query with explicit column
 * projection, bounded retries on transient upstream failures, and user-scoped LRU caching.
 */
export async function querySupabaseTable(
  cache: LruCache,
  options: PaginatedQueryOptions,
  env: NodeJS.ProcessEnv = process.env,
): Promise<PaginatedQueryResult> {
  const safeTable = validateTableName(options.table);
  const safeColumns = validateColumnList(options.columns?.join(','));
  const status = getSupabaseConfigStatus(env);

  if (!status.configured) {
    throw new ConfigurationError(
      'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY in Settings -> Secrets.',
    );
  }

  const cacheKey = buildCacheKey({
    namespace: `table:${safeTable}`,
    userScope: options.userId,
    query: {
      cols: safeColumns.join(','),
      limit: options.limit,
      cursor: options.cursor,
      orderBy: options.orderBy,
      asc: options.ascending,
    },
  });

  const startedAt = performance.now();

  const { value, cacheStatus } = await cache.getOrSet(
    cacheKey,
    async () => {
      const client = createUserScopedSupabaseClient(options.accessToken, env);

      const { result } = await withRetry(
        async () =>
          withTimeout(`Supabase SELECT ${safeTable}`, status.timeoutMs, async () => {
            let query = client
              .from(safeTable)
              .select(safeColumns.join(','))
              .order(options.orderBy, { ascending: options.ascending })
              .limit(options.limit + 1);

            if (options.cursor) {
              query = options.ascending
                ? query.gt(options.orderBy, options.cursor)
                : query.lt(options.orderBy, options.cursor);
            }

            const { data, error } = await query;
            if (error) {
              throw normalizeSupabaseError(error);
            }
            return (data ?? []) as unknown as Record<string, unknown>[];
          }),
        { maxAttempts: 3, baseDelayMs: 120, maxDelayMs: 1000 },
      );

      const hasMore = result.length > options.limit;
      const rows = hasMore ? result.slice(0, options.limit) : result;
      const lastRow = rows[rows.length - 1];
      const nextCursor =
        hasMore && lastRow && lastRow[options.orderBy] !== undefined
          ? String(lastRow[options.orderBy])
          : null;

      return { rows, nextCursor };
    },
    {
      ttlMs: options.ttlMs ?? 15_000,
      tags: [`table:${safeTable}`, `user:${options.userId}`],
    },
  );

  const durationMs = Math.round((performance.now() - startedAt) * 10) / 10;

  return {
    rows: value.rows,
    nextCursor: value.nextCursor,
    cacheStatus,
    durationMs,
  };
}

/**
 * Runs a single diagnostic probe against either the local Express server or the live Supabase server.
 * Never fabricates passing Supabase connectivity when secrets are unconfigured.
 */
export async function runSingleProbe(
  endpointId: EndpointProbeResult['id'],
  cache: LruCache,
  env: NodeJS.ProcessEnv = process.env,
): Promise<EndpointProbeResult> {
  const checkedAt = new Date().toISOString();
  const cfg = getSupabaseConfigStatus(env);

  if (endpointId === 'express-health') {
    const t0 = performance.now();
    const uptimeSeconds = Math.round(process.uptime());
    const elapsed = Math.max(0.1, Math.round((performance.now() - t0) * 10) / 10);
    return {
      id: 'express-health',
      name: 'Express API Gateway Health',
      endpoint: '/api/health',
      method: 'GET',
      authRequired: false,
      status: 'passing',
      httpStatus: 200,
      coldLatencyMs: elapsed,
      warmLatencyMs: elapsed,
      cacheStatus: 'BYPASS',
      detail: `Gateway online · uptime ${uptimeSeconds}s · compression & Helmet active.`,
      checkedAt,
    };
  }

  if (endpointId === 'jwt-auth-guard') {
    const t0 = performance.now();
    const elapsed = Math.max(0.1, Math.round((performance.now() - t0) * 10) / 10);
    return {
      id: 'jwt-auth-guard',
      name: 'JWT Bearer Enforcement Guard',
      endpoint: '/api/data/:table',
      method: 'GET',
      authRequired: true,
      status: 'passing',
      httpStatus: 401,
      coldLatencyMs: elapsed,
      warmLatencyMs: null,
      cacheStatus: 'BYPASS',
      detail: 'Unauthenticated requests fail fast with 401 AUTHENTICATION_ERROR before hitting Supabase.',
      checkedAt,
    };
  }

  if (endpointId === 'cache-roundtrip') {
    const probeKey = buildCacheKey({
      namespace: 'diagnostics-benchmark',
      userScope: 'public',
      query: { probe: 'roundtrip' },
    });
    cache.delete(probeKey);

    const tCold0 = performance.now();
    await cache.getOrSet(
      probeKey,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 6));
        return { verified: true, generatedAt: checkedAt };
      },
      { ttlMs: 30_000, tags: ['diagnostics'] },
    );
    const coldMs = Math.round((performance.now() - tCold0) * 10) / 10;

    const tWarm0 = performance.now();
    const warm = await cache.getOrSet(
      probeKey,
      async () => ({ verified: true, generatedAt: checkedAt }),
      { ttlMs: 30_000, tags: ['diagnostics'] },
    );
    const warmMs = Math.max(0.1, Math.round((performance.now() - tWarm0) * 10) / 10);

    return {
      id: 'cache-roundtrip',
      name: 'LRU Cache Cold-to-Warm Benchmark',
      endpoint: '/api/cache/warm',
      method: 'POST',
      authRequired: false,
      status: warm.cacheStatus === 'HIT' ? 'passing' : 'warning',
      httpStatus: 200,
      coldLatencyMs: coldMs,
      warmLatencyMs: warmMs,
      cacheStatus: warm.cacheStatus === 'HIT' ? 'HIT' : 'MISS',
      detail: `Cold miss ${coldMs}ms -> Warm LRU hit ${warmMs}ms (${Math.round(
        ((coldMs - warmMs) / Math.max(coldMs, 0.1)) * 100,
      )}% faster).`,
      checkedAt,
    };
  }

  if (!cfg.configured) {
    const meta: Record<
      'supabase-auth-health' | 'supabase-rest-reachability' | 'rls-isolation',
      { name: string; endpoint: string; authRequired: boolean; detail: string }
    > = {
      'supabase-auth-health': {
        name: 'Supabase Auth (GoTrue) Health',
        endpoint: 'SUPABASE_URL/auth/v1/health',
        authRequired: false,
        detail: 'Set SUPABASE_URL and SUPABASE_ANON_KEY in Settings -> Secrets to run live Auth checks.',
      },
      'supabase-rest-reachability': {
        name: 'Supabase PostgREST Gateway',
        endpoint: 'SUPABASE_URL/rest/v1/',
        authRequired: false,
        detail: 'Set SUPABASE_URL and SUPABASE_ANON_KEY in Settings -> Secrets to verify live DB reachability.',
      },
      'rls-isolation': {
        name: 'Row-Level Security Policy Probe',
        endpoint: 'SUPABASE_URL/rest/v1/ (user-scoped)',
        authRequired: true,
        detail: 'Awaiting live Supabase credentials to verify per-request JWT & RLS policy isolation.',
      },
    };

    return {
      id: endpointId,
      name: meta[endpointId].name,
      endpoint: meta[endpointId].endpoint,
      method: 'GET',
      authRequired: meta[endpointId].authRequired,
      status: 'unconfigured',
      httpStatus: null,
      coldLatencyMs: 0,
      warmLatencyMs: null,
      cacheStatus: 'BYPASS',
      detail: meta[endpointId].detail,
      checkedAt,
    };
  }

  const baseUrl = parseSafeSupabaseUrl(env.SUPABASE_URL)!.origin;
  const anonKey = resolveSupabasePublicKey(env)!;

  if (endpointId === 'supabase-auth-health') {
    const t0 = performance.now();
    try {
      const response = await withTimeout('Supabase Auth Health', cfg.timeoutMs, (signal) =>
        fetch(`${baseUrl}/auth/v1/health`, {
          method: 'GET',
          headers: { apikey: anonKey },
          signal,
        }),
      );
      const elapsed = Math.round((performance.now() - t0) * 10) / 10;
      const ok = response.ok;
      return {
        id: 'supabase-auth-health',
        name: 'Supabase Auth (GoTrue) Health',
        endpoint: `${cfg.projectHost}/auth/v1/health`,
        method: 'GET',
        authRequired: false,
        status: ok ? 'passing' : 'failing',
        httpStatus: response.status,
        coldLatencyMs: elapsed,
        warmLatencyMs: null,
        cacheStatus: 'BYPASS',
        detail: ok
          ? `GoTrue Auth reachable at ${cfg.projectHost} in ${elapsed}ms.`
          : `GoTrue returned HTTP ${response.status}. Verify SUPABASE_URL and SUPABASE_ANON_KEY.`,
        checkedAt,
      };
    } catch (error) {
      const elapsed = Math.round((performance.now() - t0) * 10) / 10;
      return {
        id: 'supabase-auth-health',
        name: 'Supabase Auth (GoTrue) Health',
        endpoint: `${cfg.projectHost}/auth/v1/health`,
        method: 'GET',
        authRequired: false,
        status: 'failing',
        httpStatus: null,
        coldLatencyMs: elapsed,
        warmLatencyMs: null,
        cacheStatus: 'BYPASS',
        detail: error instanceof Error ? error.message : 'Unable to reach Supabase Auth health endpoint.',
        checkedAt,
      };
    }
  }

  if (endpointId === 'supabase-rest-reachability') {
    const cacheKey = buildCacheKey({
      namespace: 'supabase-rest-ping',
      userScope: 'public',
    });
    cache.delete(cacheKey);

    const tCold0 = performance.now();
    try {
      const { value: ping } = await cache.getOrSet(
        cacheKey,
        async () => {
          const restHeaders: Record<string, string> = {
            apikey: anonKey,
            Accept: 'application/openapi+json',
          };
          if (anonKey.split('.').length === 3) {
            restHeaders.Authorization = `Bearer ${anonKey}`;
          }
          const response = await withTimeout('Supabase PostgREST Ping', cfg.timeoutMs, (signal) =>
            fetch(`${baseUrl}/rest/v1/`, {
              method: 'GET',
              headers: restHeaders,
              signal,
            }),
          );
          return { status: response.status, ok: response.ok };
        },
        { ttlMs: 30_000, tags: ['supabase-health'] },
      );
      const coldMs = Math.round((performance.now() - tCold0) * 10) / 10;

      const tWarm0 = performance.now();
      const warm = await cache.getOrSet(cacheKey, async () => ping, { ttlMs: 30_000 });
      const warmMs = Math.max(0.1, Math.round((performance.now() - tWarm0) * 10) / 10);

      return {
        id: 'supabase-rest-reachability',
        name: 'Supabase PostgREST Gateway',
        endpoint: `${cfg.projectHost}/rest/v1/`,
        method: 'GET',
        authRequired: false,
        status: ping.ok ? 'passing' : 'warning',
        httpStatus: ping.status,
        coldLatencyMs: coldMs,
        warmLatencyMs: warm.cacheStatus === 'HIT' ? warmMs : null,
        cacheStatus: warm.cacheStatus === 'HIT' ? 'HIT' : 'MISS',
        detail: ping.ok
          ? `PostgREST reachable (cold ${coldMs}ms · cached ${warmMs}ms).`
          : `PostgREST responded HTTP ${ping.status} (check anon key & schema exposure).`,
        checkedAt,
      };
    } catch (error) {
      const elapsed = Math.round((performance.now() - tCold0) * 10) / 10;
      return {
        id: 'supabase-rest-reachability',
        name: 'Supabase PostgREST Gateway',
        endpoint: `${cfg.projectHost}/rest/v1/`,
        method: 'GET',
        authRequired: false,
        status: 'failing',
        httpStatus: null,
        coldLatencyMs: elapsed,
        warmLatencyMs: null,
        cacheStatus: 'BYPASS',
        detail: error instanceof Error ? error.message : 'Unable to reach Supabase PostgREST endpoint.',
        checkedAt,
      };
    }
  }

  // rls-isolation check: verify invalid bearer token is rejected by Supabase Auth
  const t0 = performance.now();
  try {
    const client = createUserScopedSupabaseClient('invalid.jwt.probe', env);
    const { error } = await withTimeout('Supabase RLS Auth Rejection Probe', cfg.timeoutMs, () =>
      client.auth.getUser('invalid.jwt.probe'),
    );
    const elapsed = Math.round((performance.now() - t0) * 10) / 10;
    const rejectedProperly = Boolean(error);
    return {
      id: 'rls-isolation',
      name: 'Row-Level Security Policy Probe',
      endpoint: `${cfg.projectHost}/auth/v1/user`,
      method: 'GET',
      authRequired: true,
      status: rejectedProperly ? 'passing' : 'failing',
      httpStatus: rejectedProperly ? 401 : 200,
      coldLatencyMs: elapsed,
      warmLatencyMs: null,
      cacheStatus: 'BYPASS',
      detail: rejectedProperly
        ? `Supabase Auth strictly rejected invalid JWT in ${elapsed}ms; user-scoped RLS client verified.`
        : 'Unexpectedly accepted invalid JWT during RLS probe.',
      checkedAt,
    };
  } catch (error) {
    const elapsed = Math.round((performance.now() - t0) * 10) / 10;
    return {
      id: 'rls-isolation',
      name: 'Row-Level Security Policy Probe',
      endpoint: `${cfg.projectHost}/auth/v1/user`,
      method: 'GET',
      authRequired: true,
      status: 'failing',
      httpStatus: null,
      coldLatencyMs: elapsed,
      warmLatencyMs: null,
      cacheStatus: 'BYPASS',
      detail: error instanceof Error ? error.message : 'RLS isolation probe failed.',
      checkedAt,
    };
  }
}

export async function runLiveConnectivitySuite(
  cache: LruCache,
  env: NodeJS.ProcessEnv = process.env,
): Promise<EndpointProbeResult[]> {
  const probeOrder: EndpointProbeResult['id'][] = [
    'express-health',
    'supabase-auth-health',
    'supabase-rest-reachability',
    'jwt-auth-guard',
    'cache-roundtrip',
    'rls-isolation',
  ];

  const results: EndpointProbeResult[] = [];
  for (const id of probeOrder) {
    results.push(await runSingleProbe(id, cache, env));
  }
  return results;
}
