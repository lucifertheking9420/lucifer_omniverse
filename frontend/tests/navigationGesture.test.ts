import assert from "node:assert/strict";
import test from "node:test";
import {
  canNavigateBack,
  evaluateSwipeMove,
  isEdgeSwipeEligible,
  pushNavSnapshot,
  resolveBackAction,
  type NavViewSnapshot,
} from "../src/utils/navigationStack.ts";

test("pushNavSnapshot deduplicates consecutive views and enforces max size", () => {
  const dash: NavViewSnapshot = { domain: "anime", tab: "dashboard", watchlistFilter: "All" };
  const watch: NavViewSnapshot = { domain: "anime", tab: "watchlist", watchlistFilter: "Ongoing" };

  let stack = pushNavSnapshot([], dash);
  stack = pushNavSnapshot(stack, dash);
  assert.equal(stack.length, 1);

  stack = pushNavSnapshot(stack, watch);
  assert.equal(stack.length, 2);

  let capped: NavViewSnapshot[] = [];
  for (let i = 0; i < 5; i += 1) {
    capped = pushNavSnapshot(
      capped,
      { domain: "anime", tab: i % 2 === 0 ? "dashboard" : "discover", watchlistFilter: "All" },
      3
    );
  }
  assert.equal(capped.length, 3);
});

test("resolveBackAction respects modal -> search -> history stack -> root without exiting app", () => {
  const dash: NavViewSnapshot = { domain: "anime", tab: "dashboard", watchlistFilter: "All" };

  // 1. Form modal takes highest priority
  assert.deepEqual(
    resolveBackAction({
      domain: "anime",
      tab: "watchlist",
      watchlistFilter: "All",
      formOpen: true,
      authModalOpen: true,
      dashboardQuery: "frieren",
      watchlistQuery: "dandadan",
      stack: [dash],
    }),
    { type: "close_form_modal" }
  );

  // 2. Auth modal next
  assert.deepEqual(
    resolveBackAction({
      domain: "anime",
      tab: "dashboard",
      watchlistFilter: "All",
      formOpen: false,
      authModalOpen: true,
      dashboardQuery: "frieren",
      watchlistQuery: "",
      stack: [],
    }),
    { type: "close_auth_modal" }
  );

  // 3. Dashboard search clears before popping view
  assert.deepEqual(
    resolveBackAction({
      domain: "anime",
      tab: "dashboard",
      watchlistFilter: "All",
      formOpen: false,
      authModalOpen: false,
      dashboardQuery: "frieren",
      watchlistQuery: "",
      stack: [{ domain: "anime", tab: "discover", watchlistFilter: "All" }],
    }),
    { type: "clear_dashboard_search" }
  );

  // 4. Watchlist search clears before popping view
  assert.deepEqual(
    resolveBackAction({
      domain: "anime",
      tab: "watchlist",
      watchlistFilter: "Ongoing",
      formOpen: false,
      authModalOpen: false,
      dashboardQuery: "",
      watchlistQuery: "solo",
      stack: [dash],
    }),
    { type: "clear_watchlist_search" }
  );

  // 5. Pops internal stack cleanly
  assert.deepEqual(
    resolveBackAction({
      domain: "anime",
      tab: "discover",
      watchlistFilter: "All",
      formOpen: false,
      authModalOpen: false,
      dashboardQuery: "",
      watchlistQuery: "",
      stack: [dash],
    }),
    { type: "pop_view", next: dash, remainingStack: [] }
  );

  // 6. Non-dashboard root falls back to dashboard
  assert.deepEqual(
    resolveBackAction({
      domain: "movies",
      tab: "dashboard",
      watchlistFilter: "All",
      formOpen: false,
      authModalOpen: false,
      dashboardQuery: "",
      watchlistQuery: "",
      stack: [],
    }),
    { type: "reset_root" }
  );

  // 7. At root dashboard with no modals/search -> returns none (never kicks user out)
  const rootState = {
    domain: "anime" as const,
    tab: "dashboard" as const,
    watchlistFilter: "All" as const,
    formOpen: false,
    authModalOpen: false,
    dashboardQuery: "",
    watchlistQuery: "",
    stack: [],
  };
  assert.deepEqual(resolveBackAction(rootState), { type: "none" });
  assert.equal(canNavigateBack(rootState), false);
});

test("edge swipe eligibility and gesture move respect vertical scroll and trigger threshold", () => {
  assert.equal(isEdgeSwipeEligible(12, 390, true), true);
  assert.equal(isEdgeSwipeEligible(60, 390, true), false);
  assert.equal(isEdgeSwipeEligible(10, 1280, false), false);
  assert.equal(isEdgeSwipeEligible(10, 1024, true), true);

  // Vertical scroll cancels swipe-back immediately
  const verticalMove = evaluateSwipeMove(10, 200, 14, 240, "pending");
  assert.equal(verticalMove.lock, "cancelled");
  assert.equal(verticalMove.readyToTrigger, false);

  // Horizontal right drag locks and triggers past 72px
  const lockStep = evaluateSwipeMove(10, 200, 30, 204, "pending");
  assert.equal(lockStep.lock, "horizontal");
  assert.equal(lockStep.dragX, 20);
  assert.equal(lockStep.readyToTrigger, false);

  const triggerStep = evaluateSwipeMove(10, 200, 92, 206, lockStep.lock);
  assert.equal(triggerStep.lock, "horizontal");
  assert.equal(triggerStep.dragX, 82);
  assert.equal(triggerStep.readyToTrigger, true);
});
