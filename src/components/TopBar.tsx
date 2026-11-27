import { Menu, RefreshCw } from 'lucide-react';
import type { WorkspaceView } from '../types/diagnostics';

interface TopBarProps {
  activeView: WorkspaceView;
  running: boolean;
  onRunFullCheck: () => void;
  onOpenMobileMenu: () => void;
}

const VIEW_TITLES: Record<WorkspaceView, string> = {
  overview: 'Overview & Health',
  cache: 'Endpoints & Cache',
  database: 'Indexes & Security',
  docs: 'Tests & Docs',
};

export function TopBar({
  activeView,
  running,
  onRunFullCheck,
  onOpenMobileMenu,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-20 h-16 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md focus-visible:outline-2 focus-visible:outline-emerald-600"
        >
          <Menu className="w-5 h-5" />
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
          <span className="hidden sm:inline text-slate-500 whitespace-nowrap shrink-0">
            Supabase Ops
          </span>
          <span className="hidden sm:inline text-slate-300" aria-hidden="true">
            /
          </span>
          <span className="font-medium text-slate-900 truncate">
            {VIEW_TITLES[activeView]}
          </span>
        </nav>
      </div>

      <button
        type="button"
        onClick={onRunFullCheck}
        disabled={running}
        className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-lg text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
      >
        <RefreshCw className={`w-4 h-4 ${running ? 'animate-spin' : ''}`} aria-hidden="true" />
        <span className="hidden sm:inline">
          {running ? 'Checking Server...' : 'Run Full Server Check'}
        </span>
        <span className="sm:hidden">{running ? 'Checking...' : 'Run Check'}</span>
      </button>
    </header>
  );
}
