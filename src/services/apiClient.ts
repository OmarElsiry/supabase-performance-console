import type {
  CacheInvalidateResponse,
  CacheStats,
  CacheWarmResponse,
  DiagnosticsSnapshot,
  EndpointProbeResult,
  SqlCatalogResponse,
} from '../types/diagnostics';

export class ApiClientError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly requestId?: string;
  public readonly retryable: boolean;

  constructor(params: {
    message: string;
    code: string;
    statusCode: number;
    requestId?: string;
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.code = params.code;
    this.statusCode = params.statusCode;
    this.requestId = params.requestId;
    this.retryable = params.retryable ?? false;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    const response = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      const errObj = data && typeof data === 'object' && 'error' in data ? data.error : null;
      throw new ApiClientError({
        message: errObj?.message || `Request failed with HTTP ${response.status}`,
        code: errObj?.code || 'HTTP_ERROR',
        statusCode: response.status,
        requestId: errObj?.requestId || response.headers.get('x-request-id') || undefined,
        retryable: Boolean(errObj?.retryable),
      });
    }

    return data as T;
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError({
        message: 'Server request timed out after 12 seconds.',
        code: 'CLIENT_TIMEOUT',
        statusCode: 504,
        retryable: true,
      });
    }
    throw new ApiClientError({
      message: err instanceof Error ? err.message : 'Network error communicating with server.',
      code: 'NETWORK_ERROR',
      statusCode: 0,
      retryable: true,
    });
  } finally {
    clearTimeout(timer);
  }
}

export function fetchDiagnosticsStatus(): Promise<DiagnosticsSnapshot> {
  return requestJson<DiagnosticsSnapshot>('/api/diagnostics/status');
}

export function runFullDiagnostics(): Promise<DiagnosticsSnapshot> {
  return requestJson<DiagnosticsSnapshot>('/api/diagnostics/run', { method: 'POST' });
}

export function runSingleEndpointProbe(
  endpointId: EndpointProbeResult['id'],
): Promise<{ probe: EndpointProbeResult; cache: CacheStats }> {
  return requestJson<{ probe: EndpointProbeResult; cache: CacheStats }>('/api/diagnostics/probe', {
    method: 'POST',
    body: JSON.stringify({ endpointId }),
  });
}

export function warmServerCache(namespace: string, ttlMs = 60_000): Promise<CacheWarmResponse> {
  return requestJson<CacheWarmResponse>('/api/cache/warm', {
    method: 'POST',
    body: JSON.stringify({ namespace, ttlMs }),
  });
}

export function invalidateServerCache(
  scope: 'all' | 'tag' | 'prefix',
  value?: string,
): Promise<CacheInvalidateResponse> {
  return requestJson<CacheInvalidateResponse>('/api/cache/invalidate', {
    method: 'POST',
    body: JSON.stringify({ scope, value }),
  });
}

export function fetchSqlCatalog(): Promise<SqlCatalogResponse> {
  return requestJson<SqlCatalogResponse>('/api/sql-catalog');
}
