import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import DueRows, { FEE_LABEL } from "../DueRows";
import { TickBar } from "../TickBar";
import { useApp } from "../context";
import { formatDate } from "../dates";
import Baht from "../Baht";
import {
  activeFeeDues,
  activeInstallments,
  collectedBetween,
  contractRules,
  overdueRow,
  type DashboardRow,
} from "../db";
import {
  contractFlag,
  formatBaht,
  installmentState,
  monthCollection,
  outstanding,
  overdueCount,
  todayIso,
} from "../money";
import Icon from "../Icon";

/** First and last day of the month containing `today`, as ISO dates. */
function monthBounds(today: string): [string, string] {
  const [year, month] = today.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return [`${year}-${pad(month)}-01`, `${year}-${pad(month)}-${pad(lastDay)}`];
}

/**
 * The overdue list, folded by contract. One client behind on six installments
 * used to fill six rows and bury everyone else; now they are one row that
 * opens.
 */
function GroupedRows({ items }: { items: DashboardRow[] }) {
  const { t } = useApp();
  const [open, setOpen] = useState<number[]>([]);
  const today = todayIso();

  const groups = new Map<number, DashboardRow[]>();
  for (const row of items) {
    const list = groups.get(row.contract_id) ?? [];
    list.push(row);
    groups.set(row.contract_id, list);
  }

  const owed = (list: DashboardRow[]) =>
    list.reduce((sum, i) => sum + outstanding(i.amount_due, i.late_fee, i.paid_total), 0);

  return (
    <table>
      <thead>
        <tr>
          <th>{t("due_date")}</th>
          <th>{t("client")}</th>
          <th>{t("car")}</th>
          <th className="num">{t("balance")}</th>
          <th>{t("status")}</th>
        </tr>
      </thead>
      <tbody>
        {[...groups.values()].map((list) => {
          const head = list[0];
          // A contract behind on one thing has nothing more to open: its
          // only row would repeat the one above.
          const many = list.length > 1;
          const shown = many && open.includes(head.contract_id);
          return (
            <Fragment key={head.contract_id}>
              <tr
                className={many ? "clickable" : undefined}
                onClick={(event) => {
                  if (!many || (event.target as HTMLElement).closest("a")) return;
                  setOpen((ids) =>
                    shown
                      ? ids.filter((id) => id !== head.contract_id)
                      : [...ids, head.contract_id],
                  );
                }}
              >
                <td>
                  {many && (
                    <span className={`caret${shown ? " on" : ""}`} aria-hidden="true">
                      <Icon name="right" size={14} />
                    </span>
                  )}
                  {formatDate(head.due_date)}
                </td>
                <td>
                  <Link to={`/contracts/${head.contract_id}`}>
                    {head.first_name} {head.last_name}
                  </Link>
                </td>
                <td>
                  {head.brand}{" "}
                  {head.plate_number && <span className="plate-badge">{head.plate_number}</span>}
                </td>
                <td className="num">{formatBaht(owed(list))}</td>
                <td>
                  <span className="tag OVERDUE">
                    {t("OVERDUE")}
                    {many ? ` × ${list.length}` : ""}
                  </span>
                </td>
              </tr>
              {shown &&
                list.map((i, n) => (
                  // The installments arrive one after another rather than all
                  // at once, so the eye reads them as rows that came out of
                  // the one above. Capped: a long group must not crawl.
                  <tr
                    key={i.id}
                    className="child"
                    style={{ animationDelay: `${Math.min(n, 4) * 35}ms` }}
                  >
                    <td>{formatDate(i.due_date)}</td>
                    <td>{i.kind ? t(FEE_LABEL[i.kind]) : `${t("seq")} ${i.seq}`}</td>
                    <td />
                    <td className="num">
                      {formatBaht(outstanding(i.amount_due, i.late_fee, i.paid_total))}
                    </td>
                    <td>
                      <span
                        className={`tag ${installmentState(
                          i.amount_due,
                          i.late_fee,
                          i.paid_total,
                          i.due_date,
                          today,
                        )}`}
                      >
                        {t(
                          installmentState(
                            i.amount_due,
                            i.late_fee,
                            i.paid_total,
                            i.due_date,
                            today,
                          ),
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
            </Fragment>
          );
        })}
        {items.length === 0 && (
          <tr>
            <td colSpan={5}>{t("none_yet")}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

export default function Dashboard() {
  const { db, t } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<DashboardRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [counts, setCounts] = useState({ clients: 0, cars: 0, contracts: 0 });
  const [collected, setCollected] = useState(0);
  const [feeRows, setFeeRows] = useState<DashboardRow[]>([]);
  const sectionParam = searchParams.get("section");
  const [open, setOpen] = useState<string | null>(
    sectionParam === "flagged" || sectionParam === "overdue" || sectionParam === "due"
      ? sectionParam
      : null,
  );
  const [userPicked, setUserPicked] = useState(Boolean(sectionParam));
  const today = todayIso();

  useEffect(() => {
    if (sectionParam === "flagged" || sectionParam === "overdue" || sectionParam === "due") {
      setOpen(sectionParam);
      setUserPicked(true);
    }
  }, [sectionParam]);

  const toggleSection = (key: string) => {
    const next = open === key ? null : key;
    setUserPicked(true);
    setOpen(next);
    if (next) setSearchParams({ section: next }, { replace: true });
    else setSearchParams({}, { replace: true });
  };

  useEffect(() => {
    activeInstallments(db).then((data) => {
      setRows(data);
      setLoaded(true);
    });
    const one = async (sql: string) => (await db.select<{ c: number }>(sql))[0]?.c ?? 0;
    Promise.all([
      one("SELECT COUNT(*) AS c FROM clients"),
      one("SELECT COUNT(*) AS c FROM cars WHERE status = 'available'"),
      one("SELECT COUNT(*) AS c FROM contracts WHERE status = 'active'"),
    ]).then(([clients, cars, contracts]) => setCounts({ clients, cars, contracts }));
    const [start, end] = monthBounds(today);
    collectedBetween(db, start, end).then(setCollected, () => setCollected(0));
    activeFeeDues(db).then(setFeeRows, () => setFeeRows([]));
  }, [db, today]);

  const { dueThisMonth, dueThisMonthAll, overdue, flagged, flaggedOwing } = useMemo(() => {
    const [start, end] = monthBounds(today);
    const owing = (r: DashboardRow) => outstanding(r.amount_due, r.late_fee, r.paid_total) > 0;

    const byContract = new Map<number, DashboardRow[]>();
    for (const row of rows) {
      const list = byContract.get(row.contract_id) ?? [];
      list.push(row);
      byContract.set(row.contract_id, list);
    }

    const inMonth = rows.filter((r) => r.due_date >= start && r.due_date <= end);
    const flaggedLists = [...byContract.values()].filter(
      (list) =>
        contractFlag(overdueCount(list.map(overdueRow), today), contractRules(list[0])) ===
        "REPOSSESS_ELIGIBLE",
    );
    return {
      dueThisMonthAll: inMonth,
      dueThisMonth: inMonth.filter(owing),
      // Fees fall overdue as months do: a late down payment or insurance is a
      // call to make too.
      overdue: [...rows, ...feeRows]
        .filter((r) => r.due_date < today && owing(r))
        .sort((a, b) => a.due_date.localeCompare(b.due_date)),
      // list is ordered by due date, so list[0] is installment #1 and is
      // usually long paid. Show the oldest one still owing money.
      flagged: flaggedLists.map((list) => list.find(owing) ?? list[0]),
      // The card's sum is everything these contracts are behind on, not just
      // the one row shown for each.
      flaggedOwing: flaggedLists.flat().filter((r) => r.due_date < today && owing(r)),
    };
  }, [rows, feeRows, today]);

  const monthPaidCount = dueThisMonthAll.length - dueThisMonth.length;
  const activeCount = Math.max(1, counts.contracts);
  const sumOwing = (list: DashboardRow[]) =>
    list.reduce((sum, r) => sum + outstanding(r.amount_due, r.late_fee, r.paid_total), 0);

  // Open the highest-priority non-empty queue automatically on initial load so
  // counter staff immediately see who to call without an extra click.
  useEffect(() => {
    if (!loaded || userPicked || open !== null) return;
    if (overdue.length > 0) setOpen("overdue");
    else if (flagged.length > 0) setOpen("flagged");
    else if (dueThisMonth.length > 0) setOpen("due");
  }, [loaded, userPicked, open, overdue.length, flagged.length, dueThisMonth.length]);

  const sections = [
    {
      key: "flagged",
      label: t("repossess_eligible"),
      caption: t("contracts"),
      items: flagged,
      total: sumOwing(flaggedOwing),
      tone: "alarm" as const,
      filled: flagged.length > 0 ? Math.max(1, Math.round((flagged.length / activeCount) * 14)) : 0,
    },
    {
      key: "overdue",
      label: t("overdue"),
      caption: t("installments"),
      items: overdue,
      total: sumOwing(overdue),
      tone: "warn" as const,
      filled:
        overdue.length > 0
          ? Math.max(1, Math.round((overdue.length / Math.max(1, rows.length)) * 14))
          : 0,
    },
    {
      key: "due",
      label: t("due_this_month"),
      caption: t("installments"),
      items: dueThisMonth,
      total: sumOwing(dueThisMonth),
      tone: "good" as const,
      filled:
        dueThisMonthAll.length > 0
          ? Math.round((monthPaidCount / dueThisMonthAll.length) * 14)
          : 0,
    },
  ];
  const shown = sections.find((s) => s.key === open) ?? null;
  // Keep the last open section mounted while the accordion glides shut so the
  // table folds cleanly instead of vanishing on the first frame.
  const [lastKey, setLastKey] = useState<string | null>(open);
  useEffect(() => {
    if (open) setLastKey(open);
  }, [open]);
  const panelSection = shown ?? sections.find((s) => s.key === lastKey) ?? null;

  // The headline answers the one question the staff open the app with: how
  // many people to ring, and how much money is waiting on them.
  const toCall = new Set([...overdue, ...flagged].map((r) => r.contract_id)).size;
  const waiting = sumOwing(overdue);
  const month = monthCollection(collected, [...rows, ...feeRows], monthBounds(today)[1]);
  const [headCalls, headWaiting] = [
    toCall > 0 ? t(toCall === 1 ? "dash_call" : "dash_calls").replace("{n}", String(toCall)) : t("dash_calls_none"),
    waiting > 0 ? t("dash_waiting").split("{amount}") : [t("dash_waiting_none")],
  ];

  return (
    <>
      <section className="bento" aria-label={t("dashboard")}>
        <div className="card hero">
          <span className="micro live">
            <Icon name="live" size={10} />
            {t("dash_today")} · {formatDate(today)}
          </span>
          <h1 className="headline">
            {headCalls}
            <span>
              {headWaiting.length > 1 ? (
                <>
                  {headWaiting[0]}
                  <Baht value={waiting} animate />
                  {headWaiting[1]}
                </>
              ) : (
                headWaiting[0]
              )}
            </span>
          </h1>
          <div className="hero-actions">
            <Link className="button ghost" to="/calendar">
              <Icon name="calendar" />
              {t("calendar")}
            </Link>
            <Link className="button" to="/contracts/new">
              <Icon name="plus" />
              {t("create_contract")}
            </Link>
          </div>
        </div>
        <div className="card focus-card">
          <span className="micro">{t("collected_month")}</span>
          <strong className="figure">
            <Baht value={collected} animate />
          </strong>
          <small className="faint">
            {t("collected_of").split("{amount}")[0]}
            <Baht value={month.target} />
            {t("collected_of").split("{amount}")[1]}
            {month.target > 0 && ` · ${Math.round(month.share * 100)}% ${t("collection_rate")}`}
          </small>
          <TickBar
            total={32}
            filled={month.share * 32}
            tone="accent"
            label={t("collection_rate")}
          />
          <div className="subtiles">
            <Link to="/clients">
              <span className="micro">{t("clients")}</span>
              <b>{counts.clients}</b>
            </Link>
            <Link to="/cars">
              <span className="micro">{t("available")}</span>
              <b>{counts.cars}</b>
            </Link>
            <Link to="/contracts">
              <span className="micro">{t("active")}</span>
              <b>{counts.contracts}</b>
            </Link>
          </div>
        </div>
      </section>

      {/* The three lists that matter, folded into the same card the counts
          wear. Only one is open at a time: the staff are answering one
          question — who to call today — not reading three tables. */}
      <ul className="counts sections">
        {sections.map((s) => (
          <li key={s.key} className={`count section${open === s.key ? " on" : ""}`}>
            <button type="button" onClick={() => toggleSection(s.key)}>
              <span className="head">
                <span className={`tag ${s.tone === "alarm" ? "REPOSSESS_ELIGIBLE" : s.tone === "warn" ? "OVERDUE" : "PAID"} dot`}>
                  {s.label}
                </span>
                <span className="icon">
                  <Icon name="down" size={16} />
                </span>
              </span>
              <strong>{s.items.length}</strong>
              <TickBar total={14} filled={s.filled} tone={s.tone} label={s.label} />
              <span className="section-foot">
                <small>{s.caption}</small>
                {s.total > 0 && <Baht className="section-sum" value={s.total} animate />}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className={`panel-accordion${shown ? " open" : ""}`} aria-hidden={!shown} inert={!shown}>
        <div className="panel-accordion-inner">
          {panelSection && (
            /* Keyed on the section so moving from one list to the next opens
               again, instead of the rows changing under a panel that never
               moved. */
            <div className="panel" key={panelSection.key}>
              {panelSection.key === "overdue" ? (
                <GroupedRows items={panelSection.items} />
              ) : panelSection.key === "flagged" ? (
                /* Opens on the rows its sum is made of, one line per contract,
                   so the card and the table can be checked against each other. */
                <GroupedRows items={flaggedOwing} />
              ) : (
                <DueRows items={panelSection.items} />
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
