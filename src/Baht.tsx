import { formatBaht } from "./money";
import RollingText from "./RollingNumber";

/**
 * An amount as the eye reads it at the counter: the baht sign, the whole baht
 * in the ink, and the satang after it quieter, since it is rarely the point.
 */
export default function Baht({
  value,
  className,
  animate = false,
}: {
  value: number;
  className?: string;
  animate?: boolean;
}) {
  const formatted = formatBaht(value);
  const [whole, satang] = formatted.split(".");
  return (
    <span className={className ? `baht ${className}` : "baht"}>
      {animate ? (
        <RollingText text={`฿${whole}`} ariaLabel={`฿${formatted}`} />
      ) : (
        <>฿{whole}</>
      )}
      <span className="satang" aria-hidden={animate || undefined}>
        .{satang}
      </span>
    </span>
  );
}
