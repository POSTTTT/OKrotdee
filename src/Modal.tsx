import { useEffect, useRef, type ReactNode } from "react";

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
    document.documentElement.classList.add("drawer-open");
    const escape = (event: KeyboardEvent) => {
      // Any other open dialog is a question over the drawer; :modal would say
      // so directly, but older Macs' web views do not know it.
      const above = [...document.querySelectorAll("dialog[open]")].some((d) => d !== ref.current);
      if (event.key === "Escape" && !above) onClose();
    };
    document.addEventListener("keydown", escape);
    return () => {
      document.documentElement.classList.remove("drawer-open");
      document.removeEventListener("keydown", escape);
    };
    // Set up once, when it opens: onClose is a new function every render.
  }, []);

  return (
    <dialog ref={ref} className={`modal ${className}`} onCancel={onClose} onClose={onClose}>
      {children}
      {/* Last in the DOM so opening the dialog puts the caret in the first
          field, not on the way out. Placed in the corner by the stylesheet. */}
      <button className="ghost close" onClick={onClose} aria-label="close">
        ×
      </button>
    </dialog>
  );
}
