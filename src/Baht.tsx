import { formatBaht } from "./money";

/**
 * An amount as the eye reads it at the counter: the baht sign, the whole baht
 * in the ink, and the satang after it quieter, since it is rarely the point.
 */
export default function Baht({ value, className }: { value: number; className?: string }) {
  const [whole, satang] = formatBaht(value).split(".");
  return (
    <span className={className ? `baht ${className}` : "baht"}>
      ฿{whole}
      <span className="satang">.{satang}</span>
    </span>
  );
}
