import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
}

/**
 * Measures the active element matching `selector` inside `containerRef` and
 * returns GPU-friendly coordinates so a background pill or focus ring glides
 * smoothly between tabs, filters, rail buttons, or calendar days.
 */
export function useSlidingRect(
  containerRef: RefObject<HTMLElement | null>,
  selector: string,
  deps: readonly unknown[],
) {
  const [rect, setRect] = useState<Rect>({ x: 0, y: 0, w: 0, h: 0, visible: false });
  const readyRef = useRef(false);
  // React attaches a parent's ref after its children's layout effects, so a
  // pill inside its container finds none on the first pass. Measured again once
  // mounted, it is there to slide from on the first click, not the second.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const target = container.querySelector<HTMLElement>(selector);
      if (!target) {
        setRect((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      const next: Rect = {
        x: target.offsetLeft,
        y: target.offsetTop,
        w: target.offsetWidth,
        h: target.offsetHeight,
        visible: target.offsetWidth > 0 && target.offsetHeight > 0,
      };
      setRect((prev) =>
        prev.x === next.x &&
        prev.y === next.y &&
        prev.w === next.w &&
        prev.h === next.h &&
        prev.visible === next.visible
          ? prev
          : next,
      );
      if (next.visible) {
        requestAnimationFrame(() => {
          readyRef.current = true;
        });
      }
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, mounted]);

  return { rect, animated: readyRef.current };
}

/** Gliding background pill for segmented controls and view switchers. */
export function SlidingPill({
  containerRef,
  activeKey,
  selector = ".on",
  className = "seg-indicator",
}: {
  containerRef: RefObject<HTMLElement | null>;
  activeKey: string | number | boolean | null;
  selector?: string;
  className?: string;
}) {
  const { rect, animated } = useSlidingRect(containerRef, selector, [activeKey]);
  if (!rect.visible) return null;
  return (
    <span
      className={`${className}${animated ? " animated" : ""}`}
      aria-hidden="true"
      style={{
        width: `${rect.w}px`,
        height: `${rect.h}px`,
        transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
      }}
    />
  );
}
