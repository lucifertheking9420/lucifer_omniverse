import { useEffect, useRef, useState } from "react";
import {
  evaluateSwipeMove,
  isEdgeSwipeEligible,
  type SwipeLockState,
} from "../utils/navigationStack";

interface UseEdgeSwipeBackOptions {
  enabled: boolean;
  onBack: () => void;
}

export interface EdgeSwipeVisualState {
  isSwiping: boolean;
  dragX: number;
  readyToTrigger: boolean;
  startY: number;
}

function hasScrolledHorizontalAncestor(target: EventTarget | null): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.body) {
    if (node.dataset.noSwipeBack === "true") {
      return true;
    }
    const style = window.getComputedStyle(node);
    const overflowX = style.overflowX;
    if (
      (overflowX === "auto" || overflowX === "scroll") &&
      node.scrollWidth > node.clientWidth + 2 &&
      node.scrollLeft > 0
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

export function useEdgeSwipeBack({
  enabled,
  onBack,
}: UseEdgeSwipeBackOptions): EdgeSwipeVisualState {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const [visual, setVisual] = useState<EdgeSwipeVisualState>({
    isSwiping: false,
    dragX: 0,
    readyToTrigger: false,
    startY: 200,
  });

  useEffect(() => {
    let active = false;
    let startX = 0;
    let startY = 0;
    let lock: SwipeLockState = "pending";
    let readyToTrigger = false;

    const reset = () => {
      active = false;
      lock = "pending";
      readyToTrigger = false;
      setVisual((prev) =>
        prev.isSwiping
          ? { isSwiping: false, dragX: 0, readyToTrigger: false, startY: prev.startY }
          : prev
      );
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (!enabledRef.current || e.touches.length !== 1) {
        reset();
        return;
      }
      const touch = e.touches[0];
      const isTouchCapable =
        navigator.maxTouchPoints > 0 || "ontouchstart" in window;
      if (!isEdgeSwipeEligible(touch.clientX, window.innerWidth, isTouchCapable)) {
        reset();
        return;
      }
      if (hasScrolledHorizontalAncestor(e.target)) {
        reset();
        return;
      }

      active = true;
      startX = touch.clientX;
      startY = touch.clientY;
      lock = "pending";
      readyToTrigger = false;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const evalResult = evaluateSwipeMove(
        startX,
        startY,
        touch.clientX,
        touch.clientY,
        lock
      );
      lock = evalResult.lock;
      readyToTrigger = evalResult.readyToTrigger;

      if (lock === "cancelled") {
        reset();
        return;
      }

      if (lock === "horizontal") {
        if (e.cancelable) {
          e.preventDefault();
        }
        setVisual({
          isSwiping: true,
          dragX: evalResult.dragX,
          readyToTrigger: evalResult.readyToTrigger,
          startY,
        });
      }
    };

    const handleTouchEnd = () => {
      if (!active) return;
      const shouldGoBack = lock === "horizontal" && readyToTrigger && enabledRef.current;
      reset();
      if (shouldGoBack) {
        onBackRef.current();
      }
    };

    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: false });
    window.addEventListener("touchend", handleTouchEnd, { passive: true });
    window.addEventListener("touchcancel", reset, { passive: true });

    return () => {
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("touchend", handleTouchEnd);
      window.removeEventListener("touchcancel", reset);
    };
  }, []);

  return visual;
}
