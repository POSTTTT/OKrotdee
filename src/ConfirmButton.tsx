import { useEffect, useRef, useState, type ReactNode } from "react";

import Modal from "./Modal";
import { useApp } from "./context";
import { errorMessage } from "./errors";

const HOLD_MS = 900;
const HOLD_TICKS = 20;

/** Whether a point lies on a box: a hold dragged off the button lets go. */
export function pointInside(
  box: { left: number; right: number; top: number; bottom: number },
  x: number,
  y: number,
): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/**
 * Run the confirmed action, handing a failure to `fail` rather than letting it
 * escape as an unhandled rejection.
 */
export async function runConfirmed(
  onConfirm: () => void | Promise<void>,
  fail: (e: unknown) => void,
): Promise<void> {
  try {
    await onConfirm();
  } catch (e) {
    fail(e);
  }
}

/**
 * A button that asks before it acts. Destructive ("danger") actions require a
 * short press-and-hold across segmented ticks so busy counter staff never wipe
 * a record on an accidental double click.
 */
export default function ConfirmButton({
  question,
  onConfirm,
  children,
  className = "danger",
  disabled = false,
  ariaLabel,
  title,
  confirmLabel,
  extra,
  blocked = false,
  onOpen,
}: {
  question: string;
  onConfirm: () => void | Promise<void>;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  confirmLabel?: ReactNode;
  /** Something to fill in with the answer, under the question. */
  extra?: ReactNode;
  /** While set, the answer cannot be given: what is filled in is not valid. */
  blocked?: boolean;
  /** Told as the question opens, to start `extra` afresh. */
  onOpen?: () => void;
}) {
  const { t } = useApp();
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  // What went wrong, when the action failed and its caller did not say.
  const [failed, setFailed] = useState<string | null>(null);
  const rafRef = useRef(0);
  const doneRef = useRef(false);

  const isDanger = className.split(/\s+/).includes("danger");

  const stopHold = () => {
    cancelAnimationFrame(rafRef.current);
    setHolding(false);
    if (!doneRef.current) setProgress(0);
  };

  useEffect(() => {
    if (!asking) {
      cancelAnimationFrame(rafRef.current);
      doneRef.current = false;
      setHolding(false);
      setProgress(0);
    }
    return () => cancelAnimationFrame(rafRef.current);
  }, [asking]);

  const startHold = () => {
    if (doneRef.current) return;
    cancelAnimationFrame(rafRef.current);
    const start = performance.now();
    setHolding(true);

    const step = (now: number) => {
      const next = Math.min(1, (now - start) / HOLD_MS);
      setProgress(next);
      if (next >= 1) {
        doneRef.current = true;
        setHolding(false);
        setAsking(false);
        void confirm();
        return;
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  };

  const confirm = () => runConfirmed(onConfirm, (e) => setFailed(errorMessage(e, t)));

  const litCount = Math.round(progress * HOLD_TICKS);

  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        aria-label={ariaLabel}
        title={title ?? ariaLabel}
        // Rows that open on click should not also open while being asked.
        onClick={(event) => {
          event.stopPropagation();
          onOpen?.();
          setAsking(true);
        }}
      >
        {children}
      </button>
      {asking && (
        <Modal onClose={() => setAsking(false)}>
          {isDanger ? (
            <div className="confirm-hold-card">
              <div className="confirm-hold-head">
                <span className="confirm-hold-icon" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6" />
                  </svg>
                </span>
                <p className="ask">{question}</p>
              </div>
              {extra}
              <button
                type="button"
                disabled={blocked}
                className={`hold-btn${holding ? " holding" : ""}${progress >= 0.42 ? " half" : ""}`}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  // Only the main button holds: a right-click opens no hold.
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  startHold();
                }}
                // Captured, the button keeps the pointer wherever it goes, so
                // leaving it is checked by hand: off the button, the hold stops.
                onPointerMove={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  if (!pointInside(box, event.clientX, event.clientY)) stopHold();
                }}
                // A key held down while focus moves away never gets its keyup here.
                onBlur={stopHold}
                onPointerUp={(event) => {
                  event.stopPropagation();
                  stopHold();
                }}
                onPointerCancel={stopHold}
                onKeyDown={(event) => {
                  if (event.key === " " || event.key === "Enter") {
                    // The repeats of a held key are swallowed too, or each
                    // could act on the button as a press of its own.
                    event.preventDefault();
                    if (!event.repeat) startHold();
                  }
                }}
                onKeyUp={(event) => {
                  if (event.key === " " || event.key === "Enter") stopHold();
                }}
              >
                <span className="hold-ticks" aria-hidden="true">
                  {Array.from({ length: HOLD_TICKS }, (_, i) => (
                    <span key={i} className={i < litCount ? "lit" : ""} />
                  ))}
                </span>
                <span className="hold-label">
                  {holding ? t("keep_holding") : `${t("hold_to_confirm")} · `}
                  {!holding && (confirmLabel ?? children)}
                </span>
              </button>
              <div className="confirm-hold-foot">
                <small>{t("hold_hint")}</small>
                <button
                  type="button"
                  className="ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    setAsking(false);
                  }}
                >
                  {t("cancel")}
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="ask">{question}</p>
              {extra}
              <div className="toolbar">
                <button
                  type="button"
                  disabled={blocked}
                  className={className === "" ? "" : "danger"}
                  onClick={async (event) => {
                    event.stopPropagation();
                    setAsking(false);
                    await confirm();
                  }}
                >
                  {confirmLabel ?? children}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    setAsking(false);
                  }}
                >
                  {t("cancel")}
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
      {failed && (
        <Modal onClose={() => setFailed(null)}>
          <p className="flash">{failed}</p>
          <div className="toolbar">
            <button type="button" onClick={() => setFailed(null)}>
              {t("close")}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
