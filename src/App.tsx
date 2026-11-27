/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AlertCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CacheEndpointsView } from './components/CacheEndpointsView';
import { DatabaseSecurityView } from './components/DatabaseSecurityView';
import { OverviewView } from './components/OverviewView';
import { Sidebar } from './components/Sidebar';
import { TestsDocsView } from './components/TestsDocsView';
import { TopBar } from './components/TopBar';
import {
  ApiClientError,
  fetchDiagnosticsStatus,
  fetchSqlCatalog,
  invalidateServerCache,
  runFullDiagnostics,
  runSingleEndpointProbe,
  warmServerCache,
} from './services/apiClient';
import type {
  CacheWarmResponse,
  DiagnosticsSnapshot,
  EndpointProbeResult,
  SqlBlueprintItem,
  WorkspaceView,
} from './types/diagnostics';

export default function App() {
  const [activeView, setActiveView] = useState<WorkspaceView>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null);
  const [sqlItems, setSqlItems] = useState<SqlBlueprintItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningSuite, setRunningSuite] = useState(false);
  const [retestingId, setRetestingId] = useState<string | null>(null);
  const [cacheBusy, setCacheBusy] = useState(false);
  const [lastWarmResult, setLastWarmResult] = useState<CacheWarmResponse | null>(null);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const [statusData, catalogData] = await Promise.all([
        fetchDiagnosticsStatus(),
        fetchSqlCatalog(),
      ]);
      setSnapshot(statusData);
      setSqlItems(catalogData.items);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorBanner({
          message: err.message,
          code: err.code,
          requestId: err.requestId,
        });
      } else {
        setErrorBanner({ message: 'Unable to load server diagnostics.' });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  const handleRunFullCheck = useCallback(async () => {
    setRunningSuite(true);
    setErrorBanner(null);
    try {
      const updated = await runFullDiagnostics();
      setSnapshot(updated);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorBanner({
          message: err.message,
          code: err.code,
          requestId: err.requestId,
        });
      } else {
        setErrorBanner({ message: 'Failed to run full server connectivity check.' });
      }
    } finally {
      setRunningSuite(false);
    }
  }, []);

  const handleRetestProbe = useCallback(async (endpointId: EndpointProbeResult['id']) => {
    setRetestingId(endpointId);
    setErrorBanner(null);
    try {
      const { probe, cache } = await runSingleEndpointProbe(endpointId);
      setSnapshot((prev) => {
        if (!prev) return prev;
        const nextProbes = prev.probes.map((p) => (p.id === probe.id ? probe : p));
        return {
          ...prev,
          probes: nextProbes,
          cache,
          lastRunAt: probe.checkedAt,
        };
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorBanner({
          message: err.message,
          code: err.code,
          requestId: err.requestId,
        });
      } else {
        setErrorBanner({ message: 'Failed to re-test endpoint.' });
      }
    } finally {
      setRetestingId(null);
    }
  }, []);

  const handleWarmCache = useCallback(async (namespace: string, ttlMs: number) => {
    setCacheBusy(true);
    setErrorBanner(null);
    try {
      const res = await warmServerCache(namespace, ttlMs);
      setLastWarmResult(res);
      setSnapshot((prev) => (prev ? { ...prev, cache: res.stats } : prev));
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorBanner({
          message: err.message,
          code: err.code,
          requestId: err.requestId,
        });
      } else {
        setErrorBanner({ message: 'Failed to execute warm cache read.' });
      }
    } finally {
      setCacheBusy(false);
    }
  }, []);

  const handleInvalidateCache = useCallback(
    async (scope: 'all' | 'tag' | 'prefix', value?: string) => {
      setCacheBusy(true);
      setErrorBanner(null);
      try {
        const res = await invalidateServerCache(scope, value);
        setSnapshot((prev) => (prev ? { ...prev, cache: res.stats } : prev));
      } catch (err) {
        if (err instanceof ApiClientError) {
          setErrorBanner({
            message: err.message,
            code: err.code,
            requestId: err.requestId,
          });
        } else {
          setErrorBanner({ message: 'Failed to invalidate cache entries.' });
        }
      } finally {
        setCacheBusy(false);
      }
    },
    [],
  );

  return (
    <div className="min-h-screen flex bg-white text-slate-900">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        supabaseStatus={snapshot?.supabase ?? null}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeView={activeView}
          running={runningSuite}
          onRunFullCheck={handleRunFullCheck}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-8 py-8">
          {errorBanner && (
            <div
              role="alert"
              className="mb-6 border border-red-200 bg-red-50 rounded-lg p-4 flex items-start justify-between gap-4"
            >
              <div className="flex items-start gap-2.5 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <div className="font-medium">{errorBanner.message}</div>
                  {(errorBanner.code || errorBanner.requestId) && (
                    <div className="text-xs font-mono text-red-700 mt-1">
                      {errorBanner.code ? `Code: ${errorBanner.code}` : ''}
                      {errorBanner.code && errorBanner.requestId ? ' · ' : ''}
                      {errorBanner.requestId ? `Request ID: ${errorBanner.requestId}` : ''}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={loadInitialData}
                className="px-3 py-1 text-xs font-medium text-red-800 bg-white border border-red-200 rounded-md hover:bg-red-100/50 whitespace-nowrap shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {activeView === 'overview' && (
            <OverviewView
              snapshot={snapshot}
              loading={loading}
              retestingId={retestingId}
              onRetestProbe={handleRetestProbe}
            />
          )}

          {activeView === 'cache' && (
            <CacheEndpointsView
              cache={snapshot?.cache ?? null}
              busy={cacheBusy}
              lastWarmResult={lastWarmResult}
              onWarmCache={handleWarmCache}
              onInvalidateCache={handleInvalidateCache}
            />
          )}

          {activeView === 'database' && (
            <DatabaseSecurityView
              sqlItems={sqlItems}
              securityPosture={snapshot?.securityPosture ?? []}
              loading={loading}
            />
          )}

          {activeView === 'docs' && <TestsDocsView />}
        </main>
      </div>
    </div>
  );
}
