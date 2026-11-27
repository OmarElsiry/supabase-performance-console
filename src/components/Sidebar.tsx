import { Activity, BookOpen, Database, Layers, X } from 'lucide-react';
import type { SupabaseConfigStatus, WorkspaceView } from '../types/diagnostics';

interface SidebarProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  supabaseStatus: SupabaseConfigStatus | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: WorkspaceView;
  label: string;
  description: string;
  icon: typeof Activity;
}> = [
  {
    id: 'overview',
    label: 'Overview & Health',
    description: 'Server connectivity & probes',
    icon: Activity,
  },
  {
    id: 'cache',
    label: 'Endpoints & Cache',
    description: 'LRU hit ratio & invalidation',
    icon: Layers,
  },
  {
    id: 'database',
    label: 'Indexes & Security',
    description: 'PostgreSQL DDL & RLS audit',
    icon: Database,
  },
  {
    id: 'docs',
    label: 'Tests & Docs',
    description: 'Unit suites & runbook',
    icon: BookOpen,
  },
];

export function Sidebar({
  activeView,
  onSelectView,
  supabaseStatus,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const handleSelect = (view: WorkspaceView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex h-full flex-col justify-between bg-slate-50 border-r border-slate-200">
      <div>
        <div className="flex items-center justify-between px-6 h-16 border-b border-slate-200">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Supabase Ops
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-2 -mr-2 text-slate-500 hover:text-slate-900 rounded-md focus-visible:outline-2 focus-visible:outline-emerald-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav aria-label="Workspace navigation" className="p-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleSelect(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-emerald-600 ${
                  isActive
                    ? 'bg-white text-slate-900 border border-slate-200 font-medium'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80 border border-transparent'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="block text-sm leading-tight truncate">{item.label}</span>
                  <span className="block text-xs text-slate-500 truncate mt-0.5">
                    {item.description}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-5 border-t border-slate-200 text-xs text-slate-600 space-y-1.5">
        <div className="font-medium text-slate-900">Supabase Target</div>
        <div className="font-mono text-slate-600 truncate">
          {supabaseStatus?.configured
            ? supabaseStatus.projectHost
            : 'Not configured yet'}
        </div>
        <div className="text-slate-500">
          {supabaseStatus?.configured
            ? 'Live PostgREST & Auth enabled'
            : 'Set secrets in Settings -> Secrets'}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed 256px rail */}
      <aside className="hidden lg:block w-64 shrink-0 min-h-screen">{navContent}</aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <button
            type="button"
            aria-label="Dismiss navigation backdrop"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-slate-900/30"
          />
          <aside className="relative z-50 w-64 max-w-[80vw] h-full">{navContent}</aside>
        </div>
      )}
    </>
  );
}
