import { Fragment, useState, type FormEvent } from "react";

import { useApp } from "../context";
import { formatDate } from "../dates";
import DateInput from "../DateInput";
import Modal from "../Modal";
import {
  addFeePayment,
  addPayment,
  getFee,
  nowIso,
  saveFee,
  saveLateFeePayment,
  syncContractStatus,
  type Fee,
  type InstallmentRow,
  type LateFeeKind,
} from "../db";
import { errorMessage, errorText } from "../errors";
import { formatBaht, splitPayment, toSatang, todayIso } from "../money";
import { payment as validatePayment, ValidationError } from "../validate";
import Icon from "../Icon";
import { shortcut } from "../keys";

/** Something on the contract that still has money owing on it. */
type Owed =
  /** Paid by picking which of its parts: the months, the down payment's
   *  promised parts, or which insurance or officer fees. */
  | { key: "installments" | "down" | "insurance" | "officer"; label: string }
  | { key: string; label: string; amount: number; save: (paidOn: string, amount: number, at: string) => Promise<void> };

/** One part a picker offers: a month, or a promised part of the down payment. */
interface PickRow {
  id: string;
  label: string;
  balance: number;
  /** The month's number, which is all several picked ones are listed by. */
  seq?: number;
  /** The day it falls due, as an ISO date. */
  due: string;
}

/**
 * What the "all due" chip fills in: every month, promised part and fee that
 * fell due before today, and the late fees owing. `sums` are the things paid
 * as one amount (a down payment in one sum, each late fee). Returns which rows
 * to tick, the money for each choice, and the total.
 */
export function allDuePick(
  groups: Record<string, PickRow[]>,
  sums: { key: string; amount: number; due?: string }[],
  today: string,
): { ticked: Record<string, string[]>; amounts: Record<string, number>; total: number } {
  const ticked: Record<string, string[]> = {};
  const amounts: Record<string, number> = {};
  for (const [key, rows] of Object.entries(groups)) {
    const due = rows.filter((r) => r.due < today && r.balance > 0);
    if (due.length === 0) continue;
    ticked[key] = due.map((r) => r.id);
    amounts[key] = due.reduce((sum, r) => sum + r.balance, 0);
  }
  for (const s of sums) {
    if (s.amount > 0 && (s.due === undefined || s.due < today)) amounts[s.key] = s.amount;
  }
  return { ticked, amounts, total: Object.values(amounts).reduce((sum, n) => sum + n, 0) };
}

/**
 * What ⌘/Ctrl+Enter does in the drawer: ask the question, or answer it once
 * open. A held key sends repeats; they do nothing, or the first press would
 * open the question and the next would answer it unread.
 */
export function shortcutAction(
  key: { metaKey: boolean; ctrlKey: boolean; key: string; repeat: boolean },
  busy: boolean,
  asking: boolean,
): "ask" | "answer" | null {
  if (!(key.metaKey || key.ctrlKey) || key.key !== "Enter" || key.repeat || busy) return null;
  return asking ? "answer" : "ask";
}

/**
 * Recording money from the contract page without first finding the row it
 * belongs to: the date and the money handed over on top, then what it pays
 * for, with how much of it goes to each.
 */
export default function PaymentDrawer({
  contractId,
  installments,
  fees,
  downOwing,
  downParts,
  lateOwing,
  onPartlySaved,
  onDone,
}: {
  contractId: number;
  /** Each unpaid installment with what is still owing on it. */
  installments: { row: InstallmentRow; balance: number }[];
  fees: Fee[];
  downOwing: number;
  /** The down payment's promised parts still short, oldest first. */
  downParts: { due_on: string; balance: number }[];
  lateOwing: Record<LateFeeKind, number>;
  /** Some of the money was written before a failure: what is owed has changed. */
  onPartlySaved: () => void;
  onDone: () => void;
}) {
  const { db, t, toast } = useApp();
  const [paidOn, setPaidOn] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  // Nothing is ticked on opening: what the money pays is chosen, not assumed.
  const [ticked, setTicked] = useState<Record<string, string[]>>({});

  const late = (kind: LateFeeKind) => (paidOn: string, amount: number, at: string) =>
    saveLateFeePayment(db, contractId, kind, { paid_on: paidOn, amount, note: null }, null, at);

  // Read again before writing: the insurance and the officer fee share one row,
  // so paying both at once must not have the second put back the first.
  const markFee = async (f: Fee, paid: Partial<Fee>) =>
    saveFee(db, contractId, { ...((await getFee(db, f.id)) ?? f), ...paid }, f.id);

  const down = fees.find((f) => f.type === "down");
  const payDown = (paidOn: string, amount: number, at: string) =>
    down ? addFeePayment(db, down.id, paidOn, amount, null, at) : Promise.resolve();
  // What each picker offers. A down payment split into promised parts is paid
  // the way the months are, by picking which; in one sum it is a plain row.
  const groups: Record<string, PickRow[]> = {
    installments: installments.map((i) => ({
      id: String(i.row.id),
      label: `${t("seq")} ${i.row.seq} · ${formatDate(i.row.due_date)}`,
      balance: i.balance,
      seq: i.row.seq,
      due: i.row.due_date,
    })),
    down: downParts.length > 1
      ? downParts.map((p, n) => ({ id: String(n), label: formatDate(p.due_on), balance: p.balance, due: p.due_on }))
      : [],
    // A contract has an insurance fee each year, each with its officer fee:
    // which of them is being paid is picked, as with the months.
    insurance: fees
      .filter((f) => f.type === "insurance" && f.amount > 0 && !f.paid_on)
      .sort((a, b) => a.due_on.localeCompare(b.due_on))
      .map((f) => ({ id: String(f.id), label: formatDate(f.due_on), balance: f.amount, due: f.due_on })),
    officer: fees
      .filter((f) => f.type === "insurance" && f.officer_amount && !f.officer_paid_on)
      .sort((a, b) => (a.officer_due_on ?? a.due_on).localeCompare(b.officer_due_on ?? b.due_on))
      .map((f) => ({
        id: String(f.id),
        label: formatDate(f.officer_due_on ?? f.due_on),
        balance: f.officer_amount!,
        due: f.officer_due_on ?? f.due_on,
      })),
  };
  const options: Owed[] = [
    ...(installments.length > 0 ? [{ key: "installments", label: t("installments") } as const] : []),
    ...(down && downOwing > 0
      ? [groups.down.length > 0
          ? ({ key: "down", label: t("down_payment") } as const)
          : { key: "down", label: t("down_payment"), amount: downOwing, save: payDown }]
      : []),
    ...(groups.insurance.length > 0 ? [{ key: "insurance", label: t("insurance_fee") } as const] : []),
    ...(groups.officer.length > 0 ? [{ key: "officer", label: t("officer_fee") } as const] : []),
    // Both late fees are always offered, owing or not: the staff sometimes
    // take a fine the schedule has not worked out yet.
    { key: "late-installment", label: t("late_fee_installments"), amount: Math.max(lateOwing.installment, 0), save: late("installment") },
    { key: "late-down", label: t("late_fee_down"), amount: Math.max(lateOwing.down, 0), save: late("down") },
  ];

  // Several things can be paid with one sum: what the client hands over is
  // typed at the top, and the staff say how much of it goes to each.
  const [chosen, setPicked] = useState<string[]>([]);
  // The drawer stays open while the page behind it changes: something paid
  // there is no longer offered here, and what was picked for it goes too, or
  // it would be paid a second time.
  const picked = chosen.filter((key) => options.some((o) => o.key === key));
  const [receivedText, setReceivedText] = useState("");
  const [parts, setParts] = useState<Record<string, string>>({});
  const tickedIn = (key: string, now = ticked) =>
    (groups[key] ?? []).filter((r) => (now[key] ?? []).includes(r.id));
  // An insurance or officer fee keeps only the day it was paid, so each is
  // paid in full: its part is the sum of those picked, not typed.
  const isFixed = (key: string) => key === "insurance" || key === "officer";
  const balanceOf = (key: string, now = ticked) => {
    const o = options.find((o) => o.key === key);
    return !o ? 0 : "amount" in o ? o.amount : tickedIn(key, now).reduce((sum, r) => sum + r.balance, 0);
  };
  const satang = (text: string) => {
    try {
      return text.trim() ? toSatang(text) : 0;
    } catch {
      return NaN;
    }
  };
  const received = satang(receivedText);
  const partOf = (key: string) => (isFixed(key) ? balanceOf(key) : satang(parts[key] ?? ""));
  const assigned = picked.reduce((sum, key) => sum + partOf(key), 0);
  const left = received - assigned;

  /** What a newly ticked thing is given: what it owes, or what is left of the
   *  money if that is less. An insurance or officer fee is only paid in full. */
  const suggest = (key: string, balance: number, others: number) => {
    if (isFixed(key)) return "";
    const free = Number.isNaN(received) || !receivedText.trim() ? balance : received - others;
    return formatBaht(Math.max(0, Math.min(balance, free)));
  };
  const othersThan = (key: string) =>
    picked.filter((k) => k !== key).reduce((sum, k) => sum + partOf(k), 0);

  /** Whether what is picked here already takes all the money handed over:
   *  the money given to it, not what it owes, so a sum can be split. */
  const isCovered = (key: string) =>
    received > 0 && partOf(key) + othersThan(key) >= received;
  const pickedLabel = (rows: PickRow[]) =>
    rows.length > 1 && rows[0].seq
      ? `${t("seq")} ${rows.map((r) => r.seq).join(", ")}`
      : rows.map((r) => r.label).join(", ");

  const toggle = (key: string, on: boolean) => {
    setPicked((now) => (on ? [...now, key] : now.filter((k) => k !== key)));
    // A fee with only one left owing needs no picking.
    if (on && isFixed(key) && groups[key].length === 1 && !(ticked[key] ?? []).length) {
      setTicked((now) => ({ ...now, [key]: [groups[key][0].id] }));
    }
    setParts((now) => ({ ...now, [key]: on ? suggest(key, balanceOf(key), othersThan(key)) : "" }));
  };

  const tick = (key: string, id: string, on: boolean) => {
    const was = ticked[key] ?? [];
    const next = { ...ticked, [key]: on ? [...was, id] : was.filter((i) => i !== id) };
    setTicked(next);
    setParts((now) => ({ ...now, [key]: suggest(key, balanceOf(key, next), othersThan(key)) }));
  };

  /** Each payment to write, the months oldest first: a sum over several is
   *  spread the way the schedule fills them, an overpayment on the last. */
  const entries = () =>
    picked.flatMap((key) => {
      const amount = partOf(key);
      const o = options.find((o) => o.key === key);
      if (o && "save" in o) return [{ label: o.label, amount, fixed: isFixed(key), save: o.save }];
      // The down payment is one sum on the books: the money fills its parts in
      // date order, whichever were picked, so it is written once.
      if (isFixed(key)) {
        return tickedIn(key).map((r) => {
          const f = fees.find((f) => String(f.id) === r.id)!;
          return {
            label: `${t(key === "insurance" ? "insurance_fee" : "officer_fee")} · ${r.label}`,
            amount: r.balance,
            fixed: true,
            save: (paidOn: string) =>
              markFee(f, key === "insurance" ? { paid_on: paidOn } : { officer_paid_on: paidOn }),
          };
        });
      }
      if (key === "down") {
        const dates = tickedIn("down").map((r) => r.label).join(", ");
        return [{ label: `${t("down_payment")} · ${dates}`, amount, fixed: false, save: payDown }];
      }
      const rows = tickedIn("installments");
      const split = splitPayment(amount, rows.map((r) => r.balance));
      return rows.map((r, n) => ({
        label: r.label,
        amount: split[n],
        fixed: false,
        save: (paidOn: string, amount: number, at: string) =>
          addPayment(db, Number(r.id), paidOn, amount, null, null, at),
      }));
    });

  // What will be written, held while the staff are asked to confirm it.
  const [asking, setAsking] = useState<ReturnType<typeof entries> | null>(null);

  // Checked first, so the question is only put about a payment that can be saved.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    try {
      const amount = toSatang(receivedText);
      validatePayment(amount, paidOn, todayIso());
      // Money for "installments" with none picked would be written nowhere.
      if (picked.some((key) => groups[key]?.length && tickedIn(key).length === 0)) {
        throw new ValidationError("err_payment_pick");
      }
      if (picked.some((key) => !(partOf(key) >= 0))) throw new ValidationError("err_invalid_amount");
      if (assigned !== amount) throw new ValidationError("err_payment_unassigned");
      setAsking(entries());
    } catch (e) {
      setError(errorMessage(e, t));
    }
  };

  const save = async (list: ReturnType<typeof entries>) => {
    setAsking(null);
    setBusy(true);
    let written = false;
    // One time for all of it, so the history keeps it together as one payment.
    const at = nowIso();
    try {
      for (const entry of list) {
        // A fixed fee is marked paid in full; the rest skip a zero.
        if (entry.amount > 0 || entry.fixed) {
          await entry.save(paidOn, entry.amount, at);
          written = true;
        }
      }
      await syncContractStatus(db, contractId);
      const totalSaved = list.reduce((sum, entry) => sum + entry.amount, 0);
      setSavedOk(true);
      toast(`${t("payment_saved")} · ฿${formatBaht(totalSaved)}`);
      await new Promise((resolve) => window.setTimeout(resolve, 320));
      onDone();
    } catch (e) {
      const message = errorMessage(e, t);
      setError(written ? `${errorText("err_payment_partly_saved", t)} — ${message}` : message);
      if (written) {
        // Emptied, so pressing save again cannot record the same money twice.
        setPicked([]);
        setTicked({});
        setParts({});
        setReceivedText("");
        onPartlySaved();
      }
    } finally {
      setBusy(false);
    }
  };

  const today = todayIso();
  const overdueInsts = installments.filter((i) => i.row.due_date < today);
  const overdueSum = overdueInsts.reduce((sum, i) => sum + i.balance, 0);

  const presets: {
    key: string;
    label: string;
    amount: number;
    apply: () => void;
  }[] = [];

  if (overdueInsts.length >= 2) {
    presets.push({
      key: "overdue",
      label: `${t("quick_overdue")} (${overdueInsts.length}) · ${formatBaht(overdueSum)}`,
      amount: overdueSum,
      apply: () => {
        setReceivedText(formatBaht(overdueSum));
        setPicked(["installments"]);
        setTicked((now) => ({
          ...now,
          installments: overdueInsts.map((i) => String(i.row.id)),
        }));
        setParts({ installments: formatBaht(overdueSum) });
      },
    });
  }

  // Everything owing that is due, not only the months: the down payment, the
  // insurance and officer fees, and both late fees. A down payment in one sum
  // is due when its one part still owing is, not on the fee's first date.
  const all = allDuePick(
    groups,
    options.flatMap((o) =>
      "amount" in o
        ? [{ key: o.key, amount: o.amount, due: o.key === "down" ? (downParts[0]?.due_on ?? down?.due_on) : undefined }]
        : [],
    ),
    today,
  );
  // Only the months is the chip above.
  if (Object.keys(all.amounts).some((key) => key !== "installments")) {
    presets.push({
      key: "full",
      label: `${t("quick_all_due")} · ${formatBaht(all.total)}`,
      amount: all.total,
      apply: () => {
        setReceivedText(formatBaht(all.total));
        setPicked(options.map((o) => o.key).filter((key) => key in all.amounts));
        setTicked(all.ticked);
        setParts(
          Object.fromEntries(
            Object.entries(all.amounts).map(([key, n]) => [key, isFixed(key) ? "" : formatBaht(n)]),
          ),
        );
      },
    });
  }

  return (
    <form
      className="drawer-form"
      onSubmit={onSubmit}
      onKeyDown={(event) => {
        const act = shortcutAction(event, busy, asking !== null);
        if (act === null) return;
        event.preventDefault();
        // The question is open (its dialog sits inside this form): the shortcut
        // answers it, rather than asking it again.
        if (act === "answer") save(asking!);
        // Not requestSubmit(): older Macs' web views lack it (see ConfirmForm).
        // It also checked the fields, so that is asked for first: a date half
        // typed must stop the save as the button would.
        else if (picked.length > 0 && event.currentTarget.reportValidity()) {
          event.currentTarget.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        }
      }}
    >
      <h1>{t("record_payment")}</h1>

      <section className="paybox stack pay-top-card">
        <label>
          {t("payment_date")}
          <DateInput name="paid_on" defaultValue={paidOn} onChange={setPaidOn} required />
        </label>
        <label>
          {t("amount_received")}
          <span className="amount-field">
            <span className="amount-currency" aria-hidden="true">฿</span>
            <input
              name="amount"
              className="num amount-input"
              value={receivedText}
              onChange={(e) => setReceivedText(e.target.value)}
              required
            />
          </span>
        </label>
        {presets.length > 0 && (
          <div className="quick-chips" role="group" aria-label={t("amount_received")}>
            {presets.map((p) => (
              <button
                key={p.key}
                type="button"
                className={`quick-chip${received === p.amount && received > 0 ? " on" : ""}`}
                onClick={p.apply}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="paybox">
        <h2>{t("pay_for")}</h2>
        <div className="pay-options">
          {options.map((o) => (
            <Fragment key={o.key}>
              <label className="pay-option">
                <input
                  type="checkbox"
                  checked={picked.includes(o.key)}
                  onChange={(e) => toggle(o.key, e.target.checked)}
                />
                <span>
                  {o.label}
                  {"amount" in o && (
                    <small className="owing">
                      {t("balance")} {formatBaht(o.amount)}
                    </small>
                  )}
                </span>
                {/* How much of the money goes here: typed, or the whole fee
                    where a fee is only ever paid in full. */}
                {picked.includes(o.key) && (
                  <input
                    className="num part"
                    aria-label={`${t("amount")} ${o.label}`}
                    value={isFixed(o.key) ? formatBaht(balanceOf(o.key)) : (parts[o.key] ?? "")}
                    readOnly={isFixed(o.key)}
                    onChange={(e) => setParts((now) => ({ ...now, [o.key]: e.target.value }))}
                  />
                )}
              </label>
              {/* Right under its choice, so what it picks among sits with it. A
                  dropdown, not the whole schedule: a long contract has dozens of
                  unpaid months, and the oldest one or two are the usual pick. */}
              {!("amount" in o) && picked.includes(o.key) && (
                <div className="pick-installments">
                  {/* Not the Menu: that closes on a press outside, and the choice
                      pressed below the list would move away before the click. */}
                  <details className="menu">
                    <summary className="button">
                      {/* Reads as the row picked in the list, or the parts and
                          their total for several. */}
                      <span className="pick-label">
                        {tickedIn(o.key).length === 0
                          ? t("pay_which")
                          : pickedLabel(tickedIn(o.key))}
                      </span>
                      {tickedIn(o.key).length > 0 && (
                        <span className="num">{formatBaht(balanceOf(o.key))}</span>
                      )}
                      <Icon name="down" size={14} />
                    </summary>
                    <div className="menu-items">
                      {groups[o.key].map((r) => (
                        <label key={r.id} className="pay-option">
                          <input
                            type="checkbox"
                            checked={(ticked[o.key] ?? []).includes(r.id)}
                            // No more months than the money reaches.
                            disabled={!(ticked[o.key] ?? []).includes(r.id) && isCovered(o.key)}
                            onChange={(e) => tick(o.key, r.id, e.target.checked)}
                          />
                          <span>{r.label}</span>
                          <span className="num">{formatBaht(r.balance)}</span>
                        </label>
                      ))}
                    </div>
                  </details>
                </div>
              )}
            </Fragment>
          ))}
        </div>
      </section>

      {/* By the button that was pressed: at the top of a long drawer it was
          scrolled out of sight, and the save looked to do nothing. */}
      {error && (
        <p className="flash alarm" role="alert">
          {error}
        </p>
      )}
      <div className="form-end drawer-footer">
        {/* Live allocation bar: glides smoothly from amber (unassigned) to
            emerald (exact match) or alarm (over-assigned). Along the top of
            the footer, which stays in view however far the choices scroll. */}
        {received > 0 && !Number.isNaN(received) && !Number.isNaN(assigned) && (
          <div className="alloc-meter" aria-hidden="true">
            <span
              className={`alloc-fill${left === 0 && picked.length > 0 ? " exact" : left < 0 ? " over" : ""}${savedOk ? " shimmer" : ""}`}
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, assigned / received))})` }}
            />
          </div>
        )}
        <span className="drawer-footer-status">
          {picked.length > 0 && !Number.isNaN(left) && (
            <span className={`total-inline${left !== 0 ? " off" : " ok"}`}>
              {t("pay_left")} <strong>{formatBaht(left)}</strong>
            </span>
          )}
        </span>
        <button
          type="submit"
          className={`pay-submit-btn${savedOk ? " saved" : ""}`}
          disabled={busy || savedOk || picked.length === 0}
        >
          {savedOk ? (
            <span className="morph-label">
              <Icon name="check" size={16} className="check-draw" />
              {t("saved")}
            </span>
          ) : (
            <>
              <span>
                {t("save")}
                {received > 0 ? ` · ${formatBaht(received)}` : ""}
              </span>
              <kbd className="kbd-hint">{shortcut("Enter")}</kbd>
            </>
          )}
        </button>
      </div>

      {asking !== null && (
        <Modal onClose={() => setAsking(null)}>
          <p className="ask">
            <span className="ask-head">{t("confirm_payment")}</span>
            <strong>
              {formatBaht(asking.reduce((sum, entry) => sum + entry.amount, 0))} · {formatDate(paidOn)}
            </strong>
          </p>
          {/* Where each baht goes, so a split the staff did not mean is caught here. */}
          <table className="pay-split">
            <tbody>
              {asking.map((entry, n) => (
                <tr key={n}>
                  <td>{entry.label}</td>
                  <td className="num">{formatBaht(entry.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="toolbar">
            <button type="button" onClick={() => save(asking)}>
              {t("save")}
            </button>
            <button type="button" className="ghost" onClick={() => setAsking(null)}>
              {t("cancel")}
            </button>
          </div>
        </Modal>
      )}
    </form>
  );
}
