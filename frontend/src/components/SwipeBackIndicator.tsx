import { ArrowLeft } from "lucide-react";
import type { EdgeSwipeVisualState } from "../hooks/useEdgeSwipeBack";

interface SwipeBackIndicatorProps {
  swipe: EdgeSwipeVisualState;
}

export function SwipeBackIndicator({ swipe }: SwipeBackIndicatorProps) {
  if (!swipe.isSwiping || swipe.dragX <= 0) {
    return null;
  }

  const progress = Math.min(1, swipe.dragX / 72);
  const clampedTop =
    typeof window !== "undefined"
      ? Math.max(76, Math.min(window.innerHeight - 96, swipe.startY - 22))
      : 200;
  const translateX = Math.min(54, swipe.dragX * 0.55) - 14;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed left-0 z-50 flex items-center gap-2 transition-transform duration-75"
      style={{
        top: `${clampedTop}px`,
        transform: `translate3d(${translateX}px, 0, 0)`,
        opacity: Math.max(0.35, progress),
      }}
    >
      <div
        className={`flex h-11 items-center gap-1.5 rounded-full border px-3 shadow-xl backdrop-blur-md transition-colors ${
          swipe.readyToTrigger
            ? "border-cyan-400/70 bg-cyan-500/25 text-cyan-200 shadow-cyan-500/25"
            : "border-slate-700/90 bg-slate-900/90 text-slate-300"
        }`}
      >
        <ArrowLeft
          className={`h-4 w-4 transition-transform ${
            swipe.readyToTrigger ? "scale-110 text-cyan-300" : ""
          }`}
        />
        <span className="text-[11px] font-semibold whitespace-nowrap">
          {swipe.readyToTrigger ? "Release to go back" : "Back"}
        </span>
      </div>
    </div>
  );
}
