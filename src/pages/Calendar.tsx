import { useEffect, useMemo, useRef, useState } from "react";

import DueRows, { FEE_LABEL, rowState } from "../DueRows";
import { useApp } from "../context";
import { SlidingPill, useSlidingRect } from "../SlidingIndicator";
import { daysInMonth, formatDate, monthYear, toIso } from "../dates";
import {
  activeFeeDues,
  activeInstallments,
  insuranceExpiries,
  type DashboardRow,
} from "../db";
import {
  formatBaht,
  outstanding,
  todayIso,
  type InstallmentState,
} from "../money";
import Icon from "../Icon";

type View = "day" | "week" | "month" | "year";

const VIEWS: View[] = ["day", "week", "month", "year"];

/** An ISO date `n` days from another. Negative goes back. */
function addDays(iso: string, n: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + n)).toISOString().slice(0, 10);
}

/** The Sunday of the week a date falls in. */
function weekStart(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return addDays(iso, -new Date(Date.UTC(year, month - 1, day)).getUTCDay());
}

function intl(lang: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(lang === "th" ? "th-TH-u-ca-gregory" : "en-GB", {
    timeZone: "UTC",
    ...options,
  });
}

/** Sunday-first weekday names in the reader's language. */
function weekdayNames(lang: string): string[] {
  const format = intl(lang, { weekday: "short" });
  // 2024-01-07 was a Sunday; any Sunday would do.
  return [0, 1, 2, 3, 4, 5, 6].map((i) => format.format(Date.UTC(2024, 0, 7 + i)));
}

/**
 * When the money comes in, read as time rather than as a list. The dashboard
 * answers "who owes now"; this answers "what does the day, the week, the
 * month or the year ahead look like".
 */
export default function Calendar() {
  const { db, t, lang } = useApp();
  const [rows, setRows] = useState<DashboardRow[]>([]);
  const today = todayIso();
  const [at, setAt] = useState(today);
  const [view, setView] = useState<View>("month");
  // Which view a day (or a month) was opened from, so there is a way back out
  // of it. Null once the reader picks a view themselves.
  const [from, setFrom] = useState<View | null>(null);
  // Which way the last move through time went, so the sheet arrives from the
  // side it came from. Cleared by anything that is not a step.
  const [dir, setDir] = useState("");
  // List categories the reader has folded away.
  const [folded, setFolded] = useState<Set<string>>(new Set());
  // A date clicked in month/week view narrows the list underneath without
  // leaving the grid.
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const viewsRef = useRef<HTMLSpanElement>(null);
  const calGridRef = useRef<HTMLDivElement>(null);
  const { rect: calRing, animated: calRingAnimated } = useSlidingRect(
    calGridRef,
    ".day.pick.selected",
    [selectedDay, view, at],
  );

  useEffect(() => {
    Promise.all([activeInstallments(db), activeFeeDues(db), insuranceExpiries(db)]).then(
      (lists) => setRows(lists.flat().sort((a, b) => a.due_date.localeCompare(b.due_date))),
    );
  }, [db]);

  const [year, mon] = at.split("-").map(Number);
  const month = at.slice(0, 7);

  /** The days on screen, and how many empty cells come before the first. */
  const [days, blanks] = useMemo<[string[], number]>(() => {
    if (view === "day") return [[at], 0];
    if (view === "week") {
      const start = weekStart(at);
      return [Array.from({ length: 7 }, (_, i) => addDays(start, i)), 0];
    }
    const first = `${month}-01`;
    const count = daysInMonth(year, mon);
    return [
      Array.from({ length: count }, (_, i) => addDays(first, i)),
      new Date(Date.UTC(year, mon - 1, 1)).getUTCDay(),
    ];
  }, [at, month, year, mon, view]);

  /** Every installment and fee on the screen, filed under the day it falls due. */
  const byDay = useMemo(() => {
    const map = new Map<string, DashboardRow[]>();
    for (const row of rows) map.set(row.due_date, [...(map.get(row.due_date) ?? []), row]);
    return map;
  }, [rows]);

  /** A year is read as twelve totals, not as 365 cells. */
  const byMonth = useMemo(() => {
    const map = new Map<string, DashboardRow[]>();
    for (const row of rows) {
      const key = row.due_date.slice(0, 7);
      map.set(key, [...(map.get(key) ?? []), row]);
    }
    return map;
  }, [rows]);

  /* Whatever is on the grid, read as a list underneath: the same slice of
     time, in the order the money falls due. */
  const listed = useMemo(() => {
    if ((view === "month" || view === "week") && selectedDay) {
      return rows.filter((r) => r.due_date === selectedDay);
    }
    const [from, to] =
      view === "year"
        ? [`${year}-01-01`, `${year}-12-31`]
        : [days[0], days[days.length - 1]];
    return rows.filter((r) => r.due_date >= from && r.due_date <= to);
  }, [rows, days, year, view, selectedDay]);

  /* The list read one kind of money at a time, each under a heading that
     folds it away. An empty slice still says so under the installments. */
  const labelOf = (r: DashboardRow) => (r.kind ? FEE_LABEL[r.kind] : "installments");
  const categories = ["installments", ...Object.values(FEE_LABEL)]
    .map((label) => [label, listed.filter((r) => labelOf(r) === label)] as const)
    .filter(([label, rows]) => rows.length > 0 || (label === "installments" && listed.length === 0));
  const fold = (label: string) => {
    const next = new Set(folded);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    setFolded(next);
  };
  const sections = categories.map(([label, rows]) => (
    <section key={label}>
      <h2>
        <button
          type="button"
          className="ghost disclose"
          aria-expanded={!folded.has(label)}
          onClick={() => fold(label)}
        >
          <span className={`caret${!folded.has(label) ? " on" : ""}`} aria-hidden="true">
            <Icon name="right" size={14} />
          </span>
          {t(label)}
          <span className="disclose-count">{rows.length}</span>
        </button>
      </h2>
      {!folded.has(label) && (
        <div className="scroll">
          <DueRows items={rows} />
        </div>
      )}
    </section>
  ));

  // The month rarely ends on a Saturday; without the tail the last week is a
  // hole in the grid rather than a row of days that have not come yet.
  const tail = view === "month" ? (7 - ((blanks + days.length) % 7)) % 7 : 0;

  const step = (by: number) => {
    setDir(by > 0 ? "next" : "prev");
    setSelectedDay(null);
    setAt((iso) => {
      if (view === "day") return addDays(iso, by);
      if (view === "week") return addDays(iso, by * 7);
      const [y, m, d] = iso.split("-").map(Number);
      const total = y * 12 + (m - 1) + (view === "month" ? by : by * 12);
      return toIso(Math.floor(total / 12), (total % 12) + 1, d);
    });
  };

  const heading =
    view === "year"
      ? String(year)
      : view === "month"
        ? monthYear(`${month}-01`, lang)
        : view === "week"
          ? `${formatDate(days[0])} – ${formatDate(days[6])}`
          : intl(lang, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(
              Date.UTC(year, mon - 1, Number(at.slice(8))),
            );

  /* A cell in a week or a month says how many payments land on it, in the
     colour of the worst of them. The list underneath carries the names and
     the figures, so the grid stays a shape the eye can count. */
  // One count per kind of money, so a down payment is not read as an installment.
  const badge = (iso: string) => {
    const list = byDay.get(iso) ?? [];
    if (list.length === 0) return null;
    const kinds = new Map<string, DashboardRow[]>();
    for (const r of list) {
      const label = r.kind ? FEE_LABEL[r.kind] : "installments";
      kinds.set(label, [...(kinds.get(label) ?? []), r]);
    }
    const rank: InstallmentState[] = ["OVERDUE", "PARTIAL", "UPCOMING", "PAID"];
    return (
      <span className="counts">
        {[...kinds].map(([label, rows]) => {
          const states = rows.map((r) => rowState(r, today));
          const worst = rank.find((state) => states.includes(state)) ?? "PAID";
          return (
            <span key={label} className={`tag count ${worst}`}>
              {rows.length} {t(label)}
            </span>
          );
        })}
      </span>
    );
  };

  return (
    <>
      <div className="pagehead">
        {from && (
          <span className="lead">
            <button
              className="ghost"
              onClick={() => {
                setDir("");
                setView(from);
                setFrom(null);
              }}
            >
              <Icon name="back" />
              {t("back")}
            </button>
          </span>
        )}
        <h1>{t("calendar")}</h1>
        {/* The slice of time on screen, up beside the title where the eye
            lands first, rather than as a small heading over the grid. */}
        <span className="period">{heading}</span>
        <span className="actions">
          <span className="views" ref={viewsRef}>
            <SlidingPill containerRef={viewsRef} activeKey={view} />
            {VIEWS.map((v) => (
              <button
                key={v}
                className={`ghost${v === view ? " on" : ""}`}
                onClick={() => {
                  if (v === "day") setAt(selectedDay ?? today);
                  setDir("");
                  setFrom(null);
                  setSelectedDay(null);
                  setView(v);
                }}
              >
                {t(v)}
              </button>
            ))}
          </span>
          <span className="views stepper">
            <button className="ghost" onClick={() => step(-1)} aria-label={t("previous")}>
              <Icon name="left" />
            </button>
            <button
              className="ghost"
              onClick={() => {
                setDir("");
                setSelectedDay(null);
                setAt(today);
              }}
            >
              {t("today")}
            </button>
            <button className="ghost" onClick={() => step(1)} aria-label={t("next")}>
              <Icon name="right" />
            </button>
          </span>
        </span>
      </div>
      {/* Everything that belongs to the slice of time on screen, keyed on it:
          stepping a month draws a new sheet, arriving from the side it came
          from, so the change is seen and not read off the heading. */}
      <div className={`sheet ${dir}`} key={`${view}-${at}`}>
        {view === "year" ? (
          <div className="calendar year">
            {Array.from({ length: 12 }, (_, i) => {
              const key = `${year}-${String(i + 1).padStart(2, "0")}`;
              const list = byMonth.get(key) ?? [];
              const owed = list.reduce(
                (sum, r) => sum + outstanding(r.amount_due, r.late_fee, r.paid_total),
                0,
              );
              return (
                <button
                  key={key}
                  className={`day ghost${key === today.slice(0, 7) ? " today" : ""}`}
                  onClick={() => {
                    setDir("");
                    setFrom("year");
                    setAt(`${key}-01`);
                    setView("month");
                  }}
                >
                  <span className="n">{intl(lang, { month: "long" }).format(Date.UTC(year, i, 1))}</span>
                  <strong>{formatBaht(owed)}</strong>
                  <small>
                    {list.filter((r) => r.kind !== "expiry").length} {t("installments")}
                  </small>
                </button>
              );
            })}
          </div>
        ) : view === "day" ? (
          /* One day is a list, not a grid of one cell: the same rows the week
             and month end in, each with its client, car, balance and state. */
          sections
        ) : (
          <div className="calendar" ref={calGridRef}>
            {calRing.visible && (
              <span
                className={`cal-ring${calRingAnimated ? " animated" : ""}`}
                aria-hidden="true"
                style={{
                  width: `${calRing.w}px`,
                  height: `${calRing.h}px`,
                  transform: `translate3d(${calRing.x}px, ${calRing.y}px, 0)`,
                }}
              />
            )}
            {weekdayNames(lang).map((name) => (
              <div key={name} className="weekday">
                {name}
              </div>
            ))}
            {Array.from({ length: blanks }, (_, i) => (
              <div key={`blank${i}`} className="day blank" />
            ))}
            {days.map((iso) => {
              const openDay = () => {
                setDir("");
                setFrom(view);
                setSelectedDay(null);
                setAt(iso);
                setView("day");
              };
              const selectDay = () => {
                setSelectedDay((cur) => (cur === iso ? null : iso));
              };
              return (
                <div
                  key={iso}
                  className={`day pick${iso === today ? " today" : ""}${iso < today ? " past" : ""}${[0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay()) ? " weekend" : ""}${iso === selectedDay ? " selected" : ""}`}
                  role="button"
                  tabIndex={0}
                  aria-pressed={iso === selectedDay}
                  onClick={(event) => {
                    // A payment inside the cell opens its contract instead.
                    if ((event.target as HTMLElement).closest("a")) return;
                    selectDay();
                  }}
                  onDoubleClick={(event) => {
                    if ((event.target as HTMLElement).closest("a")) return;
                    openDay();
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    selectDay();
                  }}
                >
                  <span className="n">{Number(iso.slice(8))}</span>
                  {badge(iso)}
                </div>
              );
            })}
            {Array.from({ length: tail }, (_, i) => (
              <div key={`tail${i}`} className="day blank" />
            ))}
          </div>
        )}

        {(view === "month" || view === "week") && selectedDay && (
          <div className="cal-day-bar">
            <strong>{formatDate(selectedDay)}</strong>
            <span className="cal-day-actions">
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setDir("");
                  setFrom(view);
                  setAt(selectedDay);
                  setSelectedDay(null);
                  setView("day");
                }}
              >
                {t("open_day")}
              </button>
              <button type="button" className="ghost" onClick={() => setSelectedDay(null)}>
                {t("clear_day")}
              </button>
            </span>
          </div>
        )}

        {/* A single day is already this list, above. */}
        {view !== "day" && sections}
      </div>
    </>
  );
}
