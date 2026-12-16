import { Fragment, useState } from "react";
import { Link } from "react-router-dom";

import RowLink from "./RowLink";
import { useApp } from "./context";
import { formatDate } from "./dates";
import type { DashboardRow } from "./db";
import {
  formatBaht,
  installmentState,
  outstanding,
  todayIso,
  type InstallmentState,
} from "./money";
import Icon from "./Icon";

// The state a group shows is its worst one: one overdue month makes the
// contract overdue, however many are paid.
const WORST_FIRST: InstallmentState[] = ["OVERDUE", "PARTIAL", "UPCOMING", "PAID"];

/** What a fee row is for, beside its date. */
export const FEE_LABEL = {
  down: "down_payment",
  insurance: "insurance_fee",
  officer: "officer_fee",
  expiry: "insurance_expires_on",
};

/** Where a row stands. An insurance expiry owes nothing: it is due, or past. */
export function rowState(i: DashboardRow, today: string): InstallmentState {
  if (i.kind === "expiry") return i.due_date < today ? "OVERDUE" : "UPCOMING";
  return installmentState(i.amount_due, i.late_fee, i.paid_total, i.due_date, today);
}

/**
 * A list of installments, read as money owed: when, by whom, on what, how
 * much, and where it stands. The dashboard and the calendar both end in one.
 * A contract with several installments in the list is one row, opened to
 * show them, so a year of one client's months does not bury everyone else.
 */
export default function DueRows({ items }: { items: DashboardRow[] }) {
  const { t } = useApp();
  const today = todayIso();
  const [open, setOpen] = useState<Set<number>>(new Set());
  const state = (i: DashboardRow) => rowState(i, today);
  const owed = (i: DashboardRow) => outstanding(i.amount_due, i.late_fee, i.paid_total);

  // Grouped by contract, each group where its first installment fell. An
  // insurance expiry stands alone: its car may have no contract.
  const groups = new Map<number, DashboardRow[]>();
  for (const i of items) {
    const key = i.kind === "expiry" ? i.id : i.contract_id;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  const link = (i: DashboardRow) =>
    i.kind === "expiry" ? `/cars/${i.car_id}` : `/contracts/${i.contract_id}`;

  const toggle = (id: number) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };

  const row = (i: DashboardRow, inGroup: boolean) => (
    <RowLink
      key={i.id}
      to={link(i)}
      className={inGroup ? "in-group" : undefined}
    >
      <td>
        {formatDate(i.due_date)}
        {i.kind && <small> · {t(FEE_LABEL[i.kind])}</small>}
      </td>
      <td>
        {!inGroup && i.contract_id > 0 && (
          <Link to={`/contracts/${i.contract_id}`}>
            {i.first_name} {i.last_name}
          </Link>
        )}
      </td>
      <td>
        {!inGroup &&
          (i.contract_id > 0 ? (
            <>
              {i.brand}{" "}
              {i.plate_number && <span className="plate-badge">{i.plate_number}</span>}
            </>
          ) : (
            // A car with no contract has no client to link: the car is the
            // way in from the keyboard.
            <Link to={link(i)}>
              {i.brand}{" "}
              {i.plate_number && <span className="plate-badge">{i.plate_number}</span>}
            </Link>
          ))}
      </td>
      <td className="num">{i.kind === "expiry" ? "-" : formatBaht(owed(i))}</td>
      <td>
        <span className={`tag ${state(i)}`}>
          {t(i.kind === "expiry" ? "insurance_expires_on" : state(i))}
        </span>
      </td>
    </RowLink>
  );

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
        {[...groups].map(([contractId, list]) => {
          if (list.length === 1) return row(list[0], false);
          const [first] = list;
          const isOpen = open.has(contractId);
          const worst = WORST_FIRST.find((s) => list.some((i) => state(i) === s))!;
          // Named by what is in it: two fees are not "2 installments".
          const counts = new Map<string, number>();
          for (const i of list) {
            const name = t(i.kind ? FEE_LABEL[i.kind] : "installments");
            counts.set(name, (counts.get(name) ?? 0) + 1);
          }
          const what = [...counts]
            .map(([name, n]) => (n > 1 || name === t("installments") ? `${n} ${name}` : name))
            .join(" · ");
          return (
            <Fragment key={`c${contractId}`}>
              <tr
                className="group clickable"
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("a")) return;
                  toggle(contractId);
                }}
              >
                <td>
                  <button
                    type="button"
                    className="ghost disclose"
                    aria-expanded={isOpen}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggle(contractId);
                    }}
                  >
                    <Icon name={isOpen ? "down" : "right"} size={14} /> {what}
                  </button>
                </td>
                <td>
                  <Link to={`/contracts/${contractId}`}>
                    {first.first_name} {first.last_name}
                  </Link>
                </td>
                <td>
                  {first.brand}{" "}
                  {first.plate_number && <span className="plate-badge">{first.plate_number}</span>}
                </td>
                <td className="num">{formatBaht(list.reduce((sum, i) => sum + owed(i), 0))}</td>
                <td>
                  <span className={`tag ${worst}`}>{t(worst)}</span>
                </td>
              </tr>
              {isOpen && list.map((i) => row(i, true))}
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
