const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/**
 * Odometer-style rolling digits with tabular alignment, and the number once
 * as hidden text so screen readers and copying get it whole.
 */
export default function RollingText({
  text,
  ariaLabel,
  className,
}: {
  text: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <span className={className ? `roll-num ${className}` : "roll-num"}>
      {/* The figure as plain text, for screen readers and for copying: a
          label on a plain span is not read, and the reels hold every digit. */}
      <span className="roll-label">{ariaLabel ?? text}</span>
      {[...text].map((ch, idx) => {
        if (!/\d/.test(ch)) {
          return (
            <span key={`s-${idx}`} aria-hidden="true">
              {ch}
            </span>
          );
        }
        const digit = Number(ch);
        // Key by position from right so digit columns stay stable when figures grow.
        const posFromRight = text.length - idx;
        return (
          <span key={`d-${posFromRight}`} className="roll-digit-col" aria-hidden="true">
            {/* Unseen, in the flow: gives the column its width and the text's
                own baseline, so it lines up with the satang beside it. */}
            <span className="roll-digit-ghost">{ch}</span>
            <span
              className="roll-digit-track"
              style={{ transform: `translate3d(0, ${-digit * 1.25}em, 0)` }}
            >
              {DIGITS.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}
