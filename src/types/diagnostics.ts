export type ProbeStatus = 'passing' | 'warning' | 'failing' | 'unconfigured';

export interface SupabaseConfigStatus {
  configured: boolean;
  hasUrl: boolean;
  hasAnonKey: boolean;
  hasServiceRoleKey: boolean;
  projectHost: string | null;
  timeoutMs: number;
}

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

export interface LatencySummary {
  count: number;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

export interface CacheEntryMetadata {
  key: string;
  tags: string[];
  createdAt: number;
  expiresAt: number;
  ttlRemainingMs: number;
  hits: number;
  sizeBytes: number;
}

export interface CacheStats {
  size: number;
  maxEntries: number;
  defaultTtlMs: number;
  hits: number;
  misses: number;
  coalesced: number;
  evictions: number;
  invalidations: number;
  hitRatePercent: number;
  estimatedMemoryBytes: number;
  entries: CacheEntryMetadata[];
}

export interface SecurityControlCheck {
  id: string;
  control: string;
  layer: string;
  enforcement: string;
  status: 'active' | 'requires-env';
}

export interface DiagnosticsSnapshot {
  supabase: SupabaseConfigStatus;
  probes: EndpointProbeResult[];
  latencySummary: LatencySummary;
  cache: CacheStats;
  securityPosture: SecurityControlCheck[];
  lastRunAt: string | null;
}

export interface SqlBlueprintItem {
  id: string;
  category: 'indexes' | 'rls' | 'diagnostics';
  title: string;
  target: string;
  impact: string;
  rationale: string;
  sql: string;
}

export interface SqlCatalogResponse {
  items: SqlBlueprintItem[];
  securityPosture: SecurityControlCheck[];
}

export interface CacheWarmResponse {
  key: string;
  cacheStatus: 'HIT' | 'MISS' | 'COALESCED';
  durationMs: number;
  stats: CacheStats;
}

export interface CacheInvalidateResponse {
  scope: 'all' | 'tag' | 'prefix';
  value: string | null;
  removedEntries: number;
  stats: CacheStats;
}

export type WorkspaceView = 'overview' | 'cache' | 'database' | 'docs';
