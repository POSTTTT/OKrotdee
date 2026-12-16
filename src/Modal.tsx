import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import Icon from "./Icon";
import { useApp } from "./context";

// How many drawers are open: the page narrows while any one is, so the last to
// close, not the first, takes the class away.
let openDrawers = 0;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * A native dialog, so Escape, focus trapping and the backdrop come from the
 * browser rather than from code we would have to keep right. Used where a
 * short task — recording a payment — should not cost the staff their place on
 * the contract.
 */
export default function Modal({
  onClose,
  children,
  className = "",
  locked = false,
}: {
  onClose: () => void;
  children: ReactNode;
  /** "drawer" slides it in from the window's right edge, beside the page. */
  className?: string;
  /** While set, the dialog can't be closed: work it started is still running. */
  locked?: boolean;
}) {
  const { t } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  // Read by the Escape handler, which is set up once.
  const lockedNow = useRef(locked);
  lockedNow.current = locked;
  const [closing, setClosing] = useState(false);
  // Escape fires cancel and then close; the parent hears about it once.
  const closed = useRef(false);
  const closeTimer = useRef<number | null>(null);
  const drawerCounted = useRef(false);
  const side = className.split(" ").includes("drawer");

  const releaseDrawerSlot = () => {
    if (!drawerCounted.current) return;
    drawerCounted.current = false;
    openDrawers = Math.max(0, openDrawers - 1);
    if (openDrawers === 0) document.documentElement.classList.remove("drawer-open");
  };

  const finishClose = () => {
    if (closed.current) return;
    closed.current = true;
    releaseDrawerSlot();
    onClose();
  };

  const requestClose = () => {
    if (lockedNow.current || closed.current || closeTimer.current !== null) return;
    if (prefersReducedMotion()) {
      finishClose();
      return;
    }
    setClosing(true);
    // Let the page widen back in step with the drawer sliding out.
    if (side) releaseDrawerSlot();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      finishClose();
    }, side ? 200 : 160);
  };

  // The "!" beside a label is help, not the way in: opening on it popped its
  // tip over the form. The caret goes to the field instead.
  // A date box first in line opened lit up, as if staff had picked the day.
  // The dialog holds focus instead, so Tab still starts at the top.
  const skipInfo = () => {
    const active = document.activeElement;
    if (active?.closest(".date-input") && ref.current) {
      ref.current.tabIndex = -1;
      ref.current.focus();
      return;
    }
    if (!active?.classList.contains("info")) return;
    ref.current?.querySelector<HTMLElement>("input:not([type=hidden]), textarea")?.focus();
  };

  useEffect(() => {
    if (!side) {
      // showModal, not the open attribute: only showModal gives the top layer,
      // the backdrop, and Escape. StrictMode runs this twice in development,
      // and showModal on a dialog already open throws.
      if (!ref.current?.open) ref.current?.showModal();
      skipInfo();
      return () => {
        if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
      };
    }
    // A drawer sits beside the page rather than over it: the page narrows to
    // make room and stays in use. So no showModal, and Escape is ours to keep;
    // a question dialog open over it takes its own Escape first.
    ref.current?.show();
    skipInfo();
    openDrawers += 1;
    drawerCounted.current = true;
    document.documentElement.classList.add("drawer-open");
    const escape = (event: KeyboardEvent) => {
      // Any other open dialog is a question over the drawer; :modal would say
      // so directly, but older Macs' web views do not know it.
      const above = [...document.querySelectorAll("dialog[open]")].some((d) => d !== ref.current);
      if (event.key === "Escape" && !above) requestClose();
    };
    document.addEventListener("keydown", escape);
    return () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
      releaseDrawerSlot();
      document.removeEventListener("keydown", escape);
    };
    // Set up once, when it opens: onClose is a new function every render.
  }, []);

  // React passes these events up to a dialog this one was opened from; only
  // its own may close it, or Escape on a question would close the form too.
  const onCancelOwn = (event: SyntheticEvent) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    requestClose();
  };

  const onCloseOwn = (event: SyntheticEvent) => {
    if (event.target === event.currentTarget) finishClose();
  };

  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      data-closing={closing ? "true" : undefined}
      onCancel={onCancelOwn}
      onClose={onCloseOwn}
      // A dialog opened from a table row is not a click on that row.
      onClick={(event) => event.stopPropagation()}
    >
      {children}
      {/* Last in the DOM so opening the dialog puts the caret in the first
          field, not on the way out. Placed in the corner by the stylesheet. */}
      <button
        type="button"
        className="ghost close"
        onClick={requestClose}
        disabled={locked}
        aria-label={t("close")}
      >
        <Icon name="x" />
      </button>
    </dialog>
  );
}
