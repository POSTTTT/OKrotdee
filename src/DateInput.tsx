import { useLayoutEffect, useRef, useState } from "react";

import Select from "./Select";
import Icon from "./Icon";
import { useApp } from "./context";
import { ceYear, daysInMonth, parts, toIso } from "./dates";

type Part = "day" | "month" | "year";

/**
 * A date field staff can read: Thai month names and Buddhist Era years. The
 * chosen date is written to a field of its own as an ISO string, so forms
 * keep reading it out of FormData like any other field.
 *
 * Each part is typed into, moving on by itself once it is whole, and its ▾
 * opens a list to pick from instead.
 */
export default function DateInput({
  name,
  defaultValue = "",
  required = false,
  onChange,
}: {
  name: string;
  defaultValue?: string | null;
  required?: boolean;
  onChange?: (iso: string) => void;
}) {
  const { t, lang } = useApp();
  // Months by name, so 1/2 reads as a date and not two numbers.
  const monthName = new Intl.DateTimeFormat(lang === "th" ? "th-TH" : "en-GB", {
    month: "short",
    timeZone: "UTC",
  });
  const thisYear = new Date().getFullYear();
  const [iso, set] = useState(defaultValue ?? "");
  // What each part holds as typed, half a date included. An empty date still
  // shows this month's month and year, as the dropdowns always did.
  const [text, setText] = useState(() => {
    const p = parts(defaultValue ?? "");
    return {
      day: p ? String(p.day) : "",
      month: String(p?.month ?? 1),
      year: String(p?.year ?? thisYear),
    };
  });
  const [typingMonth, setTypingMonth] = useState(false);
  // Focus selects the month's name, which then turns into its number: select
  // the number, or the digit typed next lands after it ("4" then "5" is "45").
  useLayoutEffect(() => {
    if (typingMonth) inputs.current.month?.select();
  }, [typingMonth]);
  const field = useRef<HTMLSpanElement>(null);
  const hidden = useRef<HTMLInputElement>(null);
  const inputs = useRef<Partial<Record<Part, HTMLInputElement | null>>>({});

  const update = (next: typeof text) => {
    setText(next);
    const [d, m] = [Number(next.day), Number(next.month)];
    const y = ceYear(Number(next.year));
    // Four digits that make a year of four: "0025" would be written as "25-…".
    const whole =
      next.year.length === 4 && y >= 1000 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
    const value = whole ? toIso(y, m, d) : "";
    // Half a date blocks the save, rather than saving no date. All three
    // typed but no such day, such as 31 February, says so.
    const full = m >= 1 && m <= 12 && y >= 1000 && next.year.length === 4;
    hidden.current?.setCustomValidity(
      next.day && !whole ? t(full ? "date_no_such_day" : "date_incomplete") : "",
    );
    set(value);
    onChange?.(value);
  };

  // A window wide enough for a 72-month contract and for looking back at old ones.
  const years: number[] = [];
  for (let y = thisYear - 10; y <= thisYear + 15; y++) years.push(y);
  // In the Christian Era, as daysInMonth counts leap years: 2567 BE is 2024,
  // a leap year, though 2567 is not.
  const year = ceYear(Number(text.year) || thisYear);
  const month = Number(text.month) || 1;

  // A month or year picked from its list moves the day back to the last one
  // that month has: 31 January, then February, is 28 or 29 February.
  const pick = (key: "month" | "year", value: string) => {
    const next = { ...text, [key]: value };
    const last = daysInMonth(ceYear(Number(next.year) || thisYear), Number(next.month) || 1);
    if (Number(next.day) > last) next.day = String(last);
    update(next);
  };

  const typed = (key: Part, value: string, done: (v: string) => boolean, then?: Part) => {
    const digits = value.replace(/\D/g, "");
    update({ ...text, [key]: digits });
    if (then && done(digits)) inputs.current[then]?.focus();
  };

  const box = (
    key: Part,
    size: number,
    onType: (v: string) => void,
    shown = text[key],
  ) => (
    <input
      ref={(el) => {
        inputs.current[key] = el;
      }}
      className="date-part"
      aria-label={t(key)}
      inputMode="numeric"
      maxLength={size}
      value={shown}
      onChange={(e) => onType(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
    />
  );
  // See .date-hint: a placeholder sits higher than a value in WebKit.
  const hint = (shown: string, label: string) =>
    shown === "" && <span className="date-hint" aria-hidden="true">{label}</span>;

  return (
    <span className="date-input" ref={field}>
      {/* What the form reads. Invisible but not hidden, so `required` is
          still checked; the browser's prompt then points at the day. */}
      <input
        ref={hidden}
        className="select-field"
        tabIndex={-1}
        aria-hidden="true"
        name={name}
        value={iso}
        required={required}
        onChange={() => {}}
        onFocus={() => inputs.current.day?.focus()}
      />
      <span className="date-part-box">
        {/* Whole once no more digits could follow: 4 can only be the 4th. */}
        {box("day", 2, (v) => typed("day", v, (d) => d.length === 2 || Number(d) > 3, "month"))}
        {hint(text.day, t("day"))}
        <Select
          arrowOnly
          anchor=".date-part-box"
          aria-label={t("day")}
          value={text.day}
          onChange={(v) => update({ ...text, day: v })}
          options={[
            { value: "", label: t("day") },
            ...Array.from({ length: daysInMonth(year, month) }, (_, i) => ({
              value: String(i + 1),
              label: String(i + 1),
            })),
          ]}
        />
      </span>
      <span className="date-part-box">
        {/* By name, until it is being typed: then as the number typed. */}
        <span onFocus={() => setTypingMonth(true)} onBlur={() => setTypingMonth(false)}>
          {box(
            "month",
            typingMonth ? 2 : 10,
            (v) => typed("month", v, (m) => m.length === 2 || Number(m) > 1, "year"),
            typingMonth || !(month >= 1 && month <= 12)
              ? text.month
              : monthName.format(Date.UTC(2000, month - 1, 1)),
          )}
        </span>
        <Select
          arrowOnly
          anchor=".date-part-box"
          aria-label={t("month")}
          value={text.month}
          onChange={(v) => pick("month", v)}
          options={Array.from({ length: 12 }, (_, i) => ({
            value: String(i + 1),
            label: monthName.format(Date.UTC(2000, i, 1)),
          }))}
        />
      </span>
      <span className="date-part-box">
        {box("year", 4, (v) => typed("year", v, () => false))}
        <Select
          arrowOnly
          anchor=".date-part-box"
          aria-label={t("year")}
          value={text.year}
          onChange={(v) => pick("year", v)}
          options={years.map((y) => ({ value: String(y), label: String(y) }))}
        />
      </span>
      {/* Half a date can be cleared too: the day is what makes it a date. */}
      {!required && text.day && (
        <button
          type="button"
          className="ghost icon-action"
          onClick={() => update({ ...text, day: "" })}
          aria-label={t("clear")}
          title={t("clear")}
        >
          <Icon name="x" size={14} />
        </button>
      )}
    </span>
  );
}
