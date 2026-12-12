/**
 * Delegated micro-motion listeners: pointer-reactive specular coordinates on
 * elevated cards, origin-anchored press ripples on tactile action buttons, and
 * whether the staff are on the mouse or the keyboard, for the focus ring.
 * Runs outside React so hover/click feedback never triggers re-renders.
 */

const SPECULAR_SELECTOR =
  ".bento > .card, ul.counts > li.section, .route > dl.facts > div:not(.stacked), .route > dl.facts > .stacked > div, .update-ver-card";

const RIPPLE_SELECTOR =
  ".hero-actions .button, .toolbar.action-bar button, .pay-submit-btn, .quick-chip, ul.counts .section button, .update-ver-card, button.add-more";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function hasFinePointer(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches
  );
}

let installed = false;

export function installMotionListeners(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;

  // An opening dialog focuses its first button, and WebKit rings it even when
  // the mouse opened it. The stylesheet drops that ring while this says pointer.
  const root = document.documentElement;
  root.dataset.input = "pointer";
  document.addEventListener("pointerdown", () => (root.dataset.input = "pointer"), true);
  document.addEventListener(
    "keydown",
    (event) => {
      // A shortcut, such as taking a screenshot, is not moving around the page.
      if (event.metaKey || /^(Shift|Control|Alt|Meta)$/.test(event.key)) return;
      root.dataset.input = "keyboard";
    },
    true,
  );

  let frame = 0;
  let pendingTarget: HTMLElement | null = null;
  let pendingX = 0;
  let pendingY = 0;

  document.addEventListener(
    "pointermove",
    (event: PointerEvent) => {
      if (prefersReducedMotion() || !hasFinePointer()) return;
      const el = (event.target as HTMLElement | null)?.closest<HTMLElement>(SPECULAR_SELECTOR);
      if (!el) return;
      pendingTarget = el;
      pendingX = event.clientX;
      pendingY = event.clientY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pendingTarget) return;
        const rect = pendingTarget.getBoundingClientRect();
        pendingTarget.style.setProperty("--mx", `${Math.round(pendingX - rect.left)}px`);
        pendingTarget.style.setProperty("--my", `${Math.round(pendingY - rect.top)}px`);
        pendingTarget = null;
      });
    },
    { passive: true },
  );

  document.addEventListener(
    "pointerdown",
    (event: PointerEvent) => {
      if (event.button !== 0 || prefersReducedMotion()) return;
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>(RIPPLE_SELECTOR);
      if (!target || target.hasAttribute("disabled") || target.getAttribute("aria-disabled") === "true") {
        return;
      }
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const wave = document.createElement("span");
      const size = Math.max(rect.width, rect.height) * 0.85;
      wave.className = "tap-ripple";
      wave.setAttribute("aria-hidden", "true");
      wave.style.width = `${size}px`;
      wave.style.height = `${size}px`;
      wave.style.left = `${event.clientX - rect.left}px`;
      wave.style.top = `${event.clientY - rect.top}px`;
      target.appendChild(wave);

      const cleanup = () => wave.remove();
      wave.addEventListener("animationend", cleanup, { once: true });
      window.setTimeout(cleanup, 380);
    },
    { passive: true },
  );
}
