import { Activity, Compass, LayoutDashboard, ListVideo, Plus } from "lucide-react";

export type NavTab = "dashboard" | "watchlist" | "discover" | "health";

interface BottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenAdd: () => void;
}

export function BottomNav({ activeTab, onSelectTab, onOpenAdd }: BottomNavProps) {
  const itemClass = (isActive: boolean) =>
    `flex min-h-[44px] flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-medium transition ${
      isActive ? "text-cyan-300" : "text-slate-400 hover:text-slate-200"
    }`;

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-800/90 bg-[#0b0f17]/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-2xl items-center justify-around px-2 py-1.5">
        <button
          type="button"
          onClick={() => onSelectTab("dashboard")}
          className={itemClass(activeTab === "dashboard")}
        >
          <LayoutDashboard className="h-5 w-5" />
          <span>Dashboard</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab("watchlist")}
          className={itemClass(activeTab === "watchlist")}
        >
          <ListVideo className="h-5 w-5" />
          <span>Watchlist</span>
        </button>

        <button
          type="button"
          onClick={onOpenAdd}
          aria-label="Add Anime"
          className="mx-1 flex h-12 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-indigo-500 text-slate-950 shadow-lg shadow-cyan-500/25 transition active:scale-95"
        >
          <Plus className="h-6 w-6 stroke-[2.5]" />
        </button>

        <button
          type="button"
          onClick={() => onSelectTab("discover")}
          className={itemClass(activeTab === "discover")}
        >
          <Compass className="h-5 w-5" />
          <span>Discover</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab("health")}
          className={itemClass(activeTab === "health")}
        >
          <Activity className="h-5 w-5" />
          <span>Health</span>
        </button>
      </div>
    </nav>
  );
}
