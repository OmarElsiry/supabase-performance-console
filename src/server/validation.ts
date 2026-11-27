import { z } from 'zod';
import { ValidationError } from './errors';

const IDENTIFIER_REGEX = /^[a-z_][a-z0-9_]{0,62}$/;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 25;

export const paginationQuerySchema = z.object({
  limit: z
    .union([z.string(), z.number()])
    .optional()
    .transform((val) => (val === undefined || val === '' ? DEFAULT_LIMIT : Number(val)))
    .refine((val) => Number.isInteger(val) && val >= 1 && val <= MAX_LIMIT, {
      message: `limit must be an integer between 1 and ${MAX_LIMIT}.`,
    }),
  cursor: z
    .string()
    .trim()
    .max(128, 'cursor must not exceed 128 characters.')
    .optional(),
  orderBy: z
    .string()
    .trim()
    .regex(IDENTIFIER_REGEX, 'orderBy must be a valid snake_case column identifier.')
    .default('created_at'),
  ascending: z
    .union([z.string(), z.boolean()])
    .optional()
    .transform((val) => val === true || val === 'true'),
  select: z.string().trim().max(512).optional(),
});

export const probeRequestSchema = z.object({
  endpointId: z
    .enum([
      'express-health',
      'supabase-auth-health',
      'supabase-rest-reachability',
      'jwt-auth-guard',
      'cache-roundtrip',
      'rls-isolation',
    ]),
});

export const cacheInvalidateSchema = z
  .object({
    scope: z.enum(['all', 'tag', 'prefix']),
    value: z.string().trim().max(128).optional(),
  })
  .refine(
    (data) => data.scope === 'all' || (typeof data.value === 'string' && data.value.length > 0),
    {
      message: 'A non-empty value is required when invalidating by tag or prefix.',
      path: ['value'],
    },
  );

export const cacheWarmSchema = z.object({
  namespace: z
    .string()
    .trim()
    .regex(/^[a-z0-9_-]{2,48}$/i, 'namespace must be 2-48 alphanumeric, underscore, or hyphen characters.')
    .default('diagnostics-sample'),
  ttlMs: z.number().int().min(1000).max(600_000).default(60_000),
});

/**
 * Validates PostgreSQL table names to prevent injection and enforce safe identifier boundaries.
 */
export function validateTableName(table: string, allowedTables?: readonly string[]): string {
  const trimmed = table.trim();
  if (!IDENTIFIER_REGEX.test(trimmed)) {
    throw new ValidationError('Invalid table identifier. Use lowercase snake_case alphanumeric names only.', [
      { field: 'table', issue: 'Must match ^[a-z_][a-z0-9_]{0,62}$' },
    ]);
  }
  if (allowedTables && allowedTables.length > 0 && !allowedTables.includes(trimmed)) {
    throw new ValidationError(`Table "${trimmed}" is not in the permitted API allowlist.`, [
      { field: 'table', issue: 'Not permitted by server allowlist' },
    ]);
  }
  return trimmed;
}

/**
 * Enforces explicit column projections (rejecting SELECT * to minimize I/O and prevent PII over-fetching).
 */
export function validateColumnList(selectParam?: string, fallbackColumns: readonly string[] = ['id', 'created_at']): string[] {
  if (!selectParam || selectParam.trim() === '') {
    return [...fallbackColumns];
  }

  const rawCols = selectParam
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);

  if (rawCols.length === 0) {
    return [...fallbackColumns];
  }

  if (rawCols.length > 25) {
    throw new ValidationError('Column projection exceeds maximum of 25 fields per request.', [
      { field: 'select', issue: 'Maximum 25 columns permitted' },
    ]);
  }

  for (const col of rawCols) {
    if (col === '*') {
      throw new ValidationError('Wildcard "*" projections are disabled for performance and security. Specify explicit column names.', [
        { field: 'select', issue: 'Wildcard projection disallowed' },
      ]);
    }
    if (!IDENTIFIER_REGEX.test(col)) {
      throw new ValidationError(`Invalid column identifier "${col}".`, [
        { field: 'select', issue: `Column "${col}" is not a valid snake_case identifier` },
      ]);
    }
  }

  return Array.from(new Set(rawCols));
}

export function validatePagination(query: Record<string, unknown>) {
  const parsed = paginationQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw new ValidationError(
      'Invalid pagination or query parameters.',
      parsed.error.issues.map((i) => ({
        field: i.path.join('.') || undefined,
        issue: i.message,
      })),
    );
  }
  const columns = validateColumnList(parsed.data.select);
  return {
    limit: parsed.data.limit,
    cursor: parsed.data.cursor,
    orderBy: parsed.data.orderBy,
    ascending: parsed.data.ascending,
    columns,
  };
}

/**
 * Extracts a strict Bearer JWT from an Authorization header.
 */
export function extractBearerToken(authorizationHeader?: string): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/.exec(
    authorizationHeader.trim(),
  );
  return match ? match[1] : null;
}

/**
 * Checks whether an incoming Origin header is permitted by the configured allowlist.
 * Never allows wildcard "*" on authenticated endpoints.
 */
export function isOriginAllowed(origin: string | undefined, allowedOrigins: readonly string[]): boolean {
  if (!origin) {
    // Same-origin non-CORS or server-to-server requests do not send Origin
    return true;
  }
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const normalized = parsed.origin;
    return allowedOrigins.some((allowed) => {
      try {
        return new URL(allowed).origin === normalized;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

export interface LatencySummary {
  count: number;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

/**
 * Computes accurate latency percentile telemetry from measured durations (ms).
 */
export function computeLatencyPercentiles(samples: readonly number[]): LatencySummary {
  const clean = samples.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (clean.length === 0) {
    return { count: 0, minMs: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
  }

  const sum = clean.reduce((acc, v) => acc + v, 0);
  const percentile = (p: number) => {
    const idx = Math.min(clean.length - 1, Math.max(0, Math.ceil((p / 100) * clean.length) - 1));
    return Math.round(clean[idx] * 10) / 10;
  };

  return {
    count: clean.length,
    minMs: Math.round(clean[0] * 10) / 10,
    avgMs: Math.round((sum / clean.length) * 10) / 10,
    p50Ms: percentile(50),
    p95Ms: percentile(95),
    maxMs: Math.round(clean[clean.length - 1] * 10) / 10,
  };
}
