import { Check, CheckCircle2, Clock, Copy } from 'lucide-react';
import { useState } from 'react';
import type { SecurityControlCheck, SqlBlueprintItem } from '../types/diagnostics';

interface DatabaseSecurityViewProps {
  sqlItems: SqlBlueprintItem[];
  securityPosture: SecurityControlCheck[];
  loading: boolean;
}

type SqlTab = 'indexes' | 'rls' | 'diagnostics';

export function DatabaseSecurityView({
  sqlItems,
  securityPosture,
  loading,
}: DatabaseSecurityViewProps) {
  const [activeTab, setActiveTab] = useState<SqlTab>('indexes');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const visibleSql = sqlItems.filter((item) => item.category === activeTab);

  const handleCopy = async (id: string, sql: string) => {
    try {
      await navigator.clipboard.writeText(sql);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 2000);
    } catch {
      setCopiedId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          PostgreSQL Indexes, RLS Policies & API Security
        </h1>
        <p className="text-sm text-slate-600 max-w-3xl">
          Zero-lock PostgreSQL index migrations, initPlan-optimized Row-Level Security templates,
          query audit statements, and verified Express gateway protections.
        </p>
      </div>

      {/* Security Controls Table */}
      <section aria-label="Verified API security controls" className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Enforced Security Safeguards</h2>
        <div className="border border-slate-200 rounded-lg overflow-x-auto bg-white">
          <table className="w-full text-left border-collapse min-w-[640px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Control</th>
                <th className="py-3 px-4">Layer</th>
                <th className="py-3 px-4">Enforcement</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {securityPosture.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-medium text-slate-900">{item.control}</td>
                  <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                    {item.layer}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">{item.enforcement}</td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {item.status === 'active' ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Active</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Awaiting Secrets</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* SQL Migration Blueprint Viewer */}
      <section aria-label="SQL optimization scripts" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Supabase SQL Editor Blueprints
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Also saved under <code className="font-mono">supabase/migrations/</code> for versioned
              deployment.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="SQL script categories"
            className="inline-flex items-center p-1 bg-slate-100 rounded-lg"
          >
            {(
              [
                ['indexes', 'Performance Indexes'],
                ['rls', 'RLS Policies'],
                ['diagnostics', 'Query Diagnostics'],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={activeTab === tabId}
                onClick={() => setActiveTab(tabId)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                  activeTab === tabId
                    ? 'bg-white text-slate-900 ring-1 ring-slate-200/80 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading && visibleSql.length === 0 ? (
          <div className="border border-slate-200 rounded-lg p-6 space-y-3">
            <div className="h-5 w-60 bg-slate-100 rounded animate-pulse" />
            <div className="h-28 w-full bg-slate-100 rounded animate-pulse" />
          </div>
        ) : (
          <div className="space-y-5">
            {visibleSql.map((item) => {
              const isCopied = copiedId === item.id;
              return (
                <article
                  key={item.id}
                  className="border border-slate-200 rounded-lg bg-white overflow-hidden"
                >
                  <div className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200">
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                      <div className="text-xs text-slate-500">
                        <span>{item.target}</span>
                        <span className="mx-1.5" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-emerald-700 font-medium">{item.impact}</span>
                      </div>
                      <p className="text-xs text-slate-600 pt-1 max-w-3xl">{item.rationale}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.id, item.sql)}
                      aria-label={`Copy SQL for ${item.title}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copy SQL</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
                    <code>{item.sql}</code>
                  </pre>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
