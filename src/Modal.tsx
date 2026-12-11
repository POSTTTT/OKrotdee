import { useEffect, useRef, type ReactNode, type SyntheticEvent } from "react";
import Icon from "./Icon";

// How many drawers are open: the page narrows while any one is, so the last to
// close, not the first, takes the class away.
let openDrawers = 0;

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
}: {
  onClose: () => void;
  children: ReactNode;
  /** "drawer" slides it in from the window's right edge, beside the page. */
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Escape fires cancel and then close; the parent hears about it once.
  const closed = useRef(false);
  const closeOnce = () => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  };

  const side = className.split(" ").includes("drawer");

  useEffect(() => {
    if (!side) {
      // showModal, not the open attribute: only showModal gives the top layer,
      // the backdrop, and Escape.
      ref.current?.showModal();
      return;
    }
    // A drawer sits beside the page rather than over it: the page narrows to
    // make room and stays in use. So no showModal, and Escape is ours to keep;
    // a question dialog open over it takes its own Escape first.
    ref.current?.show();
    openDrawers += 1;
    document.documentElement.classList.add("drawer-open");
    const escape = (event: KeyboardEvent) => {
      // Any other open dialog is a question over the drawer; :modal would say
      // so directly, but older Macs' web views do not know it.
      const above = [...document.querySelectorAll("dialog[open]")].some((d) => d !== ref.current);
      if (event.key === "Escape" && !above) closeOnce();
    };
    document.addEventListener("keydown", escape);
    return () => {
      openDrawers -= 1;
      if (openDrawers === 0) document.documentElement.classList.remove("drawer-open");
      document.removeEventListener("keydown", escape);
    };
    // Set up once, when it opens: onClose is a new function every render.
  }, []);

  // React passes these events up to a dialog this one was opened from; only
  // its own may close it, or Escape on a question would close the form too.
  const closeOwn = (event: SyntheticEvent) => {
    if (event.target === event.currentTarget) closeOnce();
  };

  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      onCancel={closeOwn}
      onClose={closeOwn}
      // A dialog opened from a table row is not a click on that row.
      onClick={(event) => event.stopPropagation()}
    >
      {children}
      {/* Last in the DOM so opening the dialog puts the caret in the first
          field, not on the way out. Placed in the corner by the stylesheet. */}
      <button type="button" className="ghost close" onClick={closeOnce} aria-label="close">
        <Icon name="x" />
      </button>
    </dialog>
  );
}
