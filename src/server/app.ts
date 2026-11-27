import compression from 'compression';
import crypto from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { buildCacheKey, LruCache } from './cache';
import {
  AuthenticationError,
  errorHandlerMiddleware,
  notFoundMiddleware,
  ValidationError,
} from './errors';
import { createRateLimitMiddleware, SlidingWindowRateLimiter } from './rateLimit';
import { buildSecurityPosture, SQL_BLUEPRINT_CATALOG } from './sqlCatalog';
import {
  getSupabaseConfigStatus,
  querySupabaseTable,
  runLiveConnectivitySuite,
  runSingleProbe,
  verifySupabaseJwt,
  type EndpointProbeResult,
} from './supabase';
import {
  cacheInvalidateSchema,
  cacheWarmSchema,
  computeLatencyPercentiles,
  extractBearerToken,
  isOriginAllowed,
  probeRequestSchema,
  validatePagination,
  validateTableName,
} from './validation';

export interface ApiAppOptions {
  cache?: LruCache;
  rateLimiter?: SlidingWindowRateLimiter;
  allowedTables?: readonly string[];
  env?: NodeJS.ProcessEnv;
}

export interface ApiAppContext {
  app: Express;
  cache: LruCache;
  rateLimiter: SlidingWindowRateLimiter;
}

function getAllowedOrigins(env: NodeJS.ProcessEnv): string[] {
  const origins = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);
  if (env.APP_URL && env.APP_URL !== 'MY_APP_URL') {
    origins.add(env.APP_URL.trim());
  }
  if (env.ALLOWED_ORIGINS) {
    for (const raw of env.ALLOWED_ORIGINS.split(',')) {
      const trimmed = raw.trim();
      if (trimmed) {
        origins.add(trimmed);
      }
    }
  }
  return Array.from(origins);
}

/**
 * Creates the hardened Express API router/application with request tracing, compression,
 * security headers, origin validation, sliding-window rate limiting, bounded LRU caching,
 * Supabase RLS data proxy, and live diagnostics endpoints.
 */
export function createApiApp(options: ApiAppOptions = {}): ApiAppContext {
  const env = options.env ?? process.env;
  const cache =
    options.cache ??
    new LruCache({
      maxEntries: Number(env.CACHE_MAX_ENTRIES) || 500,
      defaultTtlMs: Number(env.CACHE_DEFAULT_TTL_MS) || 60_000,
    });

  const rateLimiter =
    options.rateLimiter ??
    new SlidingWindowRateLimiter({
      windowMs: Number(env.RATE_LIMIT_WINDOW_MS) || 60_000,
      maxRequests: Number(env.RATE_LIMIT_MAX_REQUESTS) || 120,
    });

  const allowedOrigins = getAllowedOrigins(env);
  let lastProbeRun: EndpointProbeResult[] = [];
  let lastRunAt: string | null = null;

  const app = express();
  app.set('trust proxy', 1);

  // Request tracing ID & timing header
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = crypto.randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  // Security headers configured to allow preview iframe embedding safely
  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // Response payload compression (gzip/deflate)
  app.use(compression({ threshold: 512 }));

  // Bounded JSON payload parser (blocks memory exhaustion via oversized bodies)
  app.use(express.json({ limit: '100kb' }));

  // Strict CORS enforcement on /api routes (no wildcard on authenticated endpoints)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      let isSameHost = false;
      if (typeof host === 'string') {
        try {
          isSameHost = new URL(origin).host === host;
        } catch {
          isSameHost = false;
        }
      }

      if (isSameHost || isOriginAllowed(origin, allowedOrigins)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-Id');
      } else {
        next(new ValidationError('Origin is not permitted by server CORS policy.'));
        return;
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Apply sliding-window rate limiter across all /api routes
  app.use('/api', createRateLimitMiddleware(rateLimiter));

  // 1. Express Gateway Health Check
  app.get('/api/health', (_req: Request, res: Response) => {
    const supabase = getSupabaseConfigStatus(env);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      service: 'supabase-express-gateway',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      supabase: {
        configured: supabase.configured,
        projectHost: supabase.projectHost,
      },
    });
  });

  // 2. Environment & Diagnostics Snapshot
  app.get('/api/diagnostics/status', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const supabase = getSupabaseConfigStatus(env);
      if (lastProbeRun.length === 0) {
        lastProbeRun = await runLiveConnectivitySuite(cache, env);
        lastRunAt = new Date().toISOString();
      }

      const warmLatencies = lastProbeRun
        .map((p) => p.warmLatencyMs ?? p.coldLatencyMs)
        .filter((ms) => ms > 0);

      res.json({
        supabase,
        probes: lastProbeRun,
        latencySummary: computeLatencyPercentiles(warmLatencies),
        cache: cache.getStats(),
        securityPosture: buildSecurityPosture(supabase.configured),
        lastRunAt,
      });
    } catch (error) {
      next(error);
    }
  });

  // 3. Run Full Live Connectivity & Endpoint Suite
  app.post('/api/diagnostics/run', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const supabase = getSupabaseConfigStatus(env);
      lastProbeRun = await runLiveConnectivitySuite(cache, env);
      lastRunAt = new Date().toISOString();

      const warmLatencies = lastProbeRun
        .map((p) => p.warmLatencyMs ?? p.coldLatencyMs)
        .filter((ms) => ms > 0);

      res.json({
        supabase,
        probes: lastProbeRun,
        latencySummary: computeLatencyPercentiles(warmLatencies),
        cache: cache.getStats(),
        securityPosture: buildSecurityPosture(supabase.configured),
        lastRunAt,
      });
    } catch (error) {
      next(error);
    }
  });

  // 4. Re-test a Single Endpoint Probe
  app.post('/api/diagnostics/probe', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = probeRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(
          'Invalid endpoint probe request.',
          parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
        );
      }

      const result = await runSingleProbe(parsed.data.endpointId, cache, env);
      const existingIdx = lastProbeRun.findIndex((p) => p.id === result.id);
      if (existingIdx >= 0) {
        lastProbeRun[existingIdx] = result;
      } else {
        lastProbeRun.push(result);
      }
      lastRunAt = result.checkedAt;

      res.json({
        probe: result,
        cache: cache.getStats(),
      });
    } catch (error) {
      next(error);
    }
  });

  // 5. Server LRU Cache Telemetry & Controls
  app.get('/api/cache/stats', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(cache.getStats());
  });

  app.post('/api/cache/warm', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = cacheWarmSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          'Invalid cache warm payload.',
          parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
        );
      }

      const key = buildCacheKey({
        namespace: parsed.data.namespace,
        userScope: 'public',
        query: { view: 'summary' },
      });

      const started = performance.now();
      const { value, cacheStatus } = await cache.getOrSet(
        key,
        async () => {
          // Simulate upstream fetch latency only on cold cache miss
          await new Promise((resolve) => setTimeout(resolve, 12));
          return {
            namespace: parsed.data.namespace,
            cachedAt: new Date().toISOString(),
            sampleRows: 25,
          };
        },
        {
          ttlMs: parsed.data.ttlMs,
          tags: [parsed.data.namespace, 'diagnostics'],
        },
      );
      const durationMs = Math.max(0.1, Math.round((performance.now() - started) * 10) / 10);

      res.setHeader('X-Cache', cacheStatus);
      res.setHeader('X-Response-Time-Ms', String(durationMs));
      res.json({
        key,
        cacheStatus,
        durationMs,
        payload: value,
        stats: cache.getStats(),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/cache/invalidate', (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = cacheInvalidateSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          'Invalid cache invalidation request.',
          parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
        );
      }

      let removed = 0;
      if (parsed.data.scope === 'all') {
        removed = cache.clear();
      } else if (parsed.data.scope === 'tag') {
        removed = cache.invalidateByTag(parsed.data.value!);
      } else {
        removed = cache.invalidateByPrefix(parsed.data.value!);
      }

      res.json({
        scope: parsed.data.scope,
        value: parsed.data.value ?? null,
        removedEntries: removed,
        stats: cache.getStats(),
      });
    } catch (error) {
      next(error);
    }
  });

  // 6. SQL Index, RLS & Query Audit Catalog
  app.get('/api/sql-catalog', (_req: Request, res: Response) => {
    const supabase = getSupabaseConfigStatus(env);
    res.setHeader('Cache-Control', 'private, max-age=30');
    res.json({
      items: SQL_BLUEPRINT_CATALOG,
      securityPosture: buildSecurityPosture(supabase.configured),
    });
  });

  // 7. Authenticated, RLS-Enforced, Cached Supabase Table Proxy
  app.get('/api/data/:table', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tableParam = Array.isArray(req.params.table) ? req.params.table[0] : req.params.table;
      const safeTable = validateTableName(tableParam ?? '', options.allowedTables);
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        throw new AuthenticationError(
          'Missing or malformed Authorization: Bearer <supabase-jwt> header.',
        );
      }

      const pagination = validatePagination(req.query as Record<string, unknown>);
      const user = await verifySupabaseJwt(token, env);

      const queryResult = await querySupabaseTable(
        cache,
        {
          table: safeTable,
          columns: pagination.columns,
          limit: pagination.limit,
          cursor: pagination.cursor,
          orderBy: pagination.orderBy,
          ascending: pagination.ascending,
          userId: user.id,
          accessToken: token,
        },
        env,
      );

      res.setHeader('X-Cache', queryResult.cacheStatus);
      res.setHeader('X-Response-Time-Ms', String(queryResult.durationMs));
      res.setHeader('Cache-Control', 'private, max-age=15');
      res.json({
        table: safeTable,
        count: queryResult.rows.length,
        nextCursor: queryResult.nextCursor,
        cacheStatus: queryResult.cacheStatus,
        durationMs: queryResult.durationMs,
        data: queryResult.rows,
      });
    } catch (error) {
      next(error);
    }
  });

  // Explicit 404 & central error normalization for all /api/* routes
  app.use('/api', notFoundMiddleware);
  app.use('/api', errorHandlerMiddleware);

  return { app, cache, rateLimiter };
}
