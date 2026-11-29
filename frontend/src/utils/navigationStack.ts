import type { AnimeStatus } from "../types/media";

export type NavTab = "dashboard" | "watchlist" | "discover" | "health";
export type ActiveDomainId = "anime" | "movies";

export interface NavViewSnapshot {
  domain: ActiveDomainId;
  tab: NavTab;
  watchlistFilter: AnimeStatus | "All";
}

export interface NavigationContextState extends NavViewSnapshot {
  formOpen: boolean;
  authModalOpen: boolean;
  dashboardQuery: string;
  watchlistQuery: string;
  stack: NavViewSnapshot[];
}

export type BackResolution =
  | { type: "close_form_modal" }
  | { type: "close_auth_modal" }
  | { type: "clear_dashboard_search" }
  | { type: "clear_watchlist_search" }
  | { type: "pop_view"; next: NavViewSnapshot; remainingStack: NavViewSnapshot[] }
  | { type: "reset_root" }
  | { type: "none" };

export const EDGE_SWIPE_MAX_START_X = 28;
export const EDGE_SWIPE_LOCK_MIN_DX = 12;
export const EDGE_SWIPE_TRIGGER_PX = 72;
export const EDGE_SWIPE_MAX_DRAG_PX = 140;

export function areNavSnapshotsEqual(a: NavViewSnapshot, b: NavViewSnapshot): boolean {
  return (
    a.domain === b.domain &&
    a.tab === b.tab &&
    a.watchlistFilter === b.watchlistFilter
  );
}

export function pushNavSnapshot(
  stack: NavViewSnapshot[],
  current: NavViewSnapshot,
  maxSize = 25
): NavViewSnapshot[] {
  const last = stack[stack.length - 1];
  if (last && areNavSnapshotsEqual(last, current)) {
    return stack;
  }
  const next = [...stack, current];
  return next.length > maxSize ? next.slice(next.length - maxSize) : next;
}

export function resolveBackAction(state: NavigationContextState): BackResolution {
  if (state.formOpen) {
    return { type: "close_form_modal" };
  }
  if (state.authModalOpen) {
    return { type: "close_auth_modal" };
  }
  if (
    state.domain === "anime" &&
    state.tab === "dashboard" &&
    state.dashboardQuery.trim().length > 0
  ) {
    return { type: "clear_dashboard_search" };
  }
  if (
    state.domain === "anime" &&
    state.tab === "watchlist" &&
    state.watchlistQuery.trim().length > 0
  ) {
    return { type: "clear_watchlist_search" };
  }
  if (state.stack.length > 0) {
    const next = state.stack[state.stack.length - 1];
    return {
      type: "pop_view",
      next,
      remainingStack: state.stack.slice(0, -1),
    };
  }
  if (state.domain !== "anime" || state.tab !== "dashboard") {
    return { type: "reset_root" };
  }
  return { type: "none" };
}

export function canNavigateBack(state: NavigationContextState): boolean {
  return resolveBackAction(state).type !== "none";
}

export function isEdgeSwipeEligible(
  clientX: number,
  viewportWidth: number,
  isTouchCapable: boolean
): boolean {
  if (clientX < 0 || clientX > EDGE_SWIPE_MAX_START_X) return false;
  return viewportWidth < 768 || isTouchCapable;
}

export type SwipeLockState = "pending" | "horizontal" | "cancelled";

export interface SwipeEvaluation {
  lock: SwipeLockState;
  dragX: number;
  readyToTrigger: boolean;
}

export function evaluateSwipeMove(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  currentLock: SwipeLockState
): SwipeEvaluation {
  if (currentLock === "cancelled") {
    return { lock: "cancelled", dragX: 0, readyToTrigger: false };
  }

  const dx = currentX - startX;
  const dy = currentY - startY;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  let nextLock = currentLock;
  if (currentLock === "pending") {
    if (dx < -6 || (absDy >= 8 && absDy > absDx * 0.85)) {
      return { lock: "cancelled", dragX: 0, readyToTrigger: false };
    }
    if (dx >= EDGE_SWIPE_LOCK_MIN_DX && dx > absDy * 1.25) {
      nextLock = "horizontal";
    }
  }

  if (nextLock !== "horizontal") {
    return { lock: nextLock, dragX: 0, readyToTrigger: false };
  }

  const clampedDrag = Math.max(0, Math.min(EDGE_SWIPE_MAX_DRAG_PX, dx));
  return {
    lock: "horizontal",
    dragX: clampedDrag,
    readyToTrigger: dx >= EDGE_SWIPE_TRIGGER_PX,
  };
}
