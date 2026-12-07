/**
 * Segmented tick-bar progress meters: discrete hairline bars that read fast at
 * counter distance without loud gradients or shadows.
 */
export function TickBar({
  total = 16,
  filled = 0,
  late = 0,
  tone = "good",
  label,
}: {
  total?: number;
  filled: number;
  late?: number;
  tone?: "good" | "warn" | "alarm" | "info" | "accent";
  label?: string;
}) {
  const safeTotal = Math.max(1, total);
  const clampedFill = Math.max(0, Math.min(safeTotal, Math.round(filled)));
  const clampedLate = Math.max(0, Math.min(safeTotal - clampedFill, Math.round(late)));

  return (
    <span
      className="tick-bar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeTotal}
      aria-valuenow={clampedFill}
    >
      {Array.from({ length: safeTotal }, (_, i) => {
        const cls = i < clampedFill ? tone : i < clampedFill + clampedLate ? "alarm" : "";
        return (
          <span
            key={i}
            className={`tick${cls ? ` ${cls}` : ""}`}
            style={cls ? { animationDelay: `${Math.min(i, 20) * 12}ms` } : undefined}
          />
        );
      })}
    </span>
  );
}

/** Compact inline tick progress for contract and dashboard ledger rows. */
export function MiniTicks({
  paid,
  overdue = 0,
  total,
}: {
  paid: number;
  overdue?: number;
  total: number;
}) {
  const slots = 10;
  const safeTotal = Math.max(1, total);
  const paidSlots = Math.min(slots, Math.round((paid / safeTotal) * slots));
  const lateSlots =
    overdue > 0
      ? Math.min(slots - paidSlots, Math.max(1, Math.round((overdue / safeTotal) * slots)))
      : 0;

  return (
    <span className="progress-cell">
      <span className="mini-ticks" aria-hidden="true">
        {Array.from({ length: slots }, (_, i) => {
          const cls = i < paidSlots ? "on" : i < paidSlots + lateSlots ? "late" : "";
          return <span key={i} className={cls} />;
        })}
      </span>
      <span className="progress-ratio">
        {paid}/{total}
      </span>
    </span>
  );
}
