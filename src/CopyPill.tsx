import { useEffect, useRef, useState, type MouseEvent } from "react";

import Icon from "./Icon";
import { copyText } from "./clipboard";
import { useApp } from "./context";

/**
 * Click-to-copy badge for counter data (phone numbers, license plates).
 * Morphs its SVG icon from copy to check with brief inline confirmation so
 * staff never leave the row or deal with a modal.
 */
export default function CopyPill({
  value,
  display,
  className = "",
}: {
  value: string;
  display?: string;
  className?: string;
}) {
  const { t } = useApp();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const onCopy = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
    if (!(await copyText(value))) return;
    setCopied(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <button
      type="button"
      className={`copy-pill${copied ? " copied" : ""}${className ? ` ${className}` : ""}`}
      onClick={onCopy}
      title={copied ? t("copied") : `${t("copy")} ${value}`}
      aria-label={`${t("copy")} ${value}`}
    >
      <span className="copy-ico-stack" aria-hidden="true">
        <span className="ico-copy">
          <Icon name="copy" size={13} />
        </span>
        <span className="ico-check">
          <Icon name="check" size={13} />
        </span>
      </span>
      <span className="copy-text">{copied ? t("copied") : (display ?? value)}</span>
    </button>
  );
}
