import { CheckCircle2, Clock, Flame, Layers, PlayCircle, Star } from "lucide-react";
import type { KPISummary } from "../types/media";

interface KpiStripProps {
  kpis: KPISummary;
}

export function KpiStrip({ kpis }: KpiStripProps) {
  const cards = [
    {
      label: "Total Seasons",
      value: kpis.total_seasons.toLocaleString(),
      accent: "from-cyan-400 to-sky-500",
      icon: Layers,
    },
    {
      label: "Completed",
      value: kpis.completed_anime.toLocaleString(),
      accent: "from-emerald-400 to-teal-500",
      icon: CheckCircle2,
    },
    {
      label: "Episodes",
      value: kpis.episodes_watched.toLocaleString(),
      accent: "from-indigo-400 to-violet-500",
      icon: PlayCircle,
    },
    {
      label: "Hours Watched",
      value: kpis.hours_watched.toFixed(1),
      accent: "from-sky-400 to-blue-500",
      icon: Clock,
    },
    {
      label: "Active Series",
      value: kpis.active_series.toLocaleString(),
      accent: "from-amber-400 to-orange-500",
      icon: Flame,
    },
    {
      label: "Avg Rating",
      value: kpis.average_rating > 0 ? kpis.average_rating.toFixed(2) : "—",
      accent: "from-fuchsia-400 to-pink-500",
      icon: Star,
    },
  ];

  return (
    <section aria-label="Executive KPIs" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className="relative overflow-hidden rounded-2xl border border-slate-800/90 bg-[#111827]/90 p-3.5 shadow-sm"
          >
            <div className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${card.accent}`} />
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-[11px] font-semibold uppercase tracking-wider">
                {card.label}
              </span>
              <Icon className="h-3.5 w-3.5 text-slate-500" />
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-slate-50 tabular-nums">
              {card.value}
            </div>
          </div>
        );
      })}
    </section>
  );
}
