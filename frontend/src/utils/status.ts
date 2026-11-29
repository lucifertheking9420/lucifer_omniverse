import type { AnimeStatus } from "../types/media";

export const STATUS_STYLES: Record<
  AnimeStatus,
  {
    badge: string;
    bar: string;
    dot: string;
  }
> = {
  Ongoing: {
    badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
    bar: "bg-gradient-to-r from-cyan-400 to-sky-500",
    dot: "bg-cyan-400",
  },
  Completed: {
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    bar: "bg-gradient-to-r from-emerald-400 to-teal-500",
    dot: "bg-emerald-400",
  },
  "Plan to Watch": {
    badge: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    bar: "bg-gradient-to-r from-indigo-400 to-violet-500",
    dot: "bg-indigo-400",
  },
  "On Hold": {
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    bar: "bg-gradient-to-r from-amber-400 to-orange-500",
    dot: "bg-amber-400",
  },
  Dropped: {
    badge: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    bar: "bg-gradient-to-r from-rose-400 to-red-500",
    dot: "bg-rose-400",
  },
};

export function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "AN";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}
