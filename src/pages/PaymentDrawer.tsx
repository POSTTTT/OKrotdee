import { Fragment, useState, type FormEvent } from "react";

import { useApp } from "../context";
import { formatDate } from "../dates";
import DateInput from "../DateInput";
import Menu from "../Menu";
import Modal from "../Modal";
import {
  addFeePayment,
  addPayment,
  getFee,
  saveFee,
  saveLateFeePayment,
  syncContractStatus,
  type Fee,
  type InstallmentRow,
  type LateFeeKind,
} from "../db";
import { errorMessage } from "../errors";
import { formatBaht, splitPayment, toSatang, todayIso } from "../money";
import { payment as validatePayment, ValidationError } from "../validate";

/** Something on the contract that still has money owing on it. */
type Owed =
  | { key: "installments"; label: string }
  | { key: string; label: string; amount: number; save: (paidOn: string, amount: number) => Promise<void> };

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
  lateOwing,
  onDone,
}: {
  contractId: number;
  /** Each unpaid installment with what is still owing on it. */
  installments: { row: InstallmentRow; balance: number }[];
  fees: Fee[];
  downOwing: number;
  lateOwing: Record<LateFeeKind, number>;
  onDone: () => void;
}) {
  const { db, t } = useApp();
  const [paidOn, setPaidOn] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Nothing is ticked on opening: what the money pays is chosen, not assumed.
  const [ticked, setTicked] = useState<number[]>([]);

  const late = (kind: LateFeeKind) => (paidOn: string, amount: number) =>
    saveLateFeePayment(db, contractId, kind, { paid_on: paidOn, amount, note: null });

  // Read again before writing: the insurance and the officer fee share one row,
  // so paying both at once must not have the second put back the first.
  const markFee = async (f: Fee, paid: Partial<Fee>) =>
    saveFee(db, contractId, { ...((await getFee(db, f.id)) ?? f), ...paid }, f.id);

  const down = fees.find((f) => f.type === "down");
  const options: Owed[] = [
    ...(installments.length > 0 ? [{ key: "installments", label: t("installments") } as const] : []),
    ...(down && downOwing > 0
      ? [{
          key: "down",
          label: t("down_payment"),
          amount: downOwing,
          save: (paidOn: string, amount: number) => addFeePayment(db, down.id, paidOn, amount),
        }]
      : []),
    // An insurance fee and its officer fee are each paid in one go: the fee
    // keeps only the day, so the sum is the one on the fee.
    ...fees.flatMap((f) => [
      ...(f.type === "insurance" && !f.paid_on
        ? [{
            key: `insurance-${f.id}`,
            label: `${t("insurance_fee")} · ${formatDate(f.due_on)}`,
            amount: f.amount,
            save: (paidOn: string) => markFee(f, { paid_on: paidOn }),
          }]
        : []),
      ...(f.type === "insurance" && f.officer_amount != null && !f.officer_paid_on
        ? [{
            key: `officer-${f.id}`,
            label: `${t("officer_fee")} · ${formatDate(f.due_on)}`,
            amount: f.officer_amount,
            save: (paidOn: string) => markFee(f, { officer_paid_on: paidOn }),
          }]
        : []),
    ]),
    // Both late fees are always offered, owing or not: the staff sometimes
    // take a fine the schedule has not worked out yet.
    { key: "late-installment", label: t("late_fee_installments"), amount: Math.max(lateOwing.installment, 0), save: late("installment") },
    { key: "late-down", label: t("late_fee_down"), amount: Math.max(lateOwing.down, 0), save: late("down") },
  ];

  // Several things can be paid with one sum: what the client hands over is
  // typed at the top, and the staff say how much of it goes to each.
  const [picked, setPicked] = useState<string[]>([]);
  const [receivedText, setReceivedText] = useState("");
  const [parts, setParts] = useState<Record<string, string>>({});
  const tickedRows = installments.filter((i) => ticked.includes(i.row.id));
  const isFixed = (key: string) => /^(insurance|officer)-/.test(key);
  const balanceOf = (key: string, rows = tickedRows) => {
    const o = options.find((o) => o.key === key);
    return !o ? 0 : "amount" in o ? o.amount : rows.reduce((sum, i) => sum + i.balance, 0);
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

  const toggle = (key: string, on: boolean) => {
    setPicked((now) => (on ? [...now, key] : now.filter((k) => k !== key)));
    setParts((now) => ({ ...now, [key]: on ? suggest(key, balanceOf(key), othersThan(key)) : "" }));
  };

  const tickMonth = (id: number, on: boolean) => {
    const next = on ? [...ticked, id] : ticked.filter((i) => i !== id);
    setTicked(next);
    const rows = installments.filter((i) => next.includes(i.row.id));
    setParts((now) => ({
      ...now,
      installments: suggest("installments", balanceOf("installments", rows), othersThan("installments")),
    }));
  };

  /** Each payment to write, the months oldest first: a sum over several is
   *  spread the way the schedule fills them, an overpayment on the last. */
  const entries = () =>
    picked.flatMap((key) => {
      const amount = partOf(key);
      if (key !== "installments") {
        const o = options.find((o) => o.key === key);
        return o && "save" in o ? [{ label: o.label, amount, fixed: isFixed(key), save: o.save }] : [];
      }
      const split = splitPayment(amount, tickedRows.map((i) => i.balance));
      return tickedRows.map((i, n) => ({
        label: `${t("seq")} ${i.row.seq} · ${formatDate(i.row.due_date)}`,
        amount: split[n],
        fixed: false,
        save: (paidOn: string, amount: number) => addPayment(db, i.row.id, paidOn, amount, null, null),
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
    try {
      for (const entry of list) {
        // A fixed fee is marked paid in full; the rest skip a zero.
        if (entry.amount > 0 || entry.fixed) await entry.save(paidOn, entry.amount);
      }
      await syncContractStatus(db, contractId);
      onDone();
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="drawer-form" onSubmit={onSubmit}>
      <h1>{t("record_payment")}</h1>

      <section className="paybox stack">
        <label>
          {t("payment_date")}
          <DateInput name="paid_on" defaultValue={paidOn} onChange={setPaidOn} required />
        </label>
        <label>
          {t("amount_received")}
          <input
            name="amount"
            value={receivedText}
            onChange={(e) => setReceivedText(e.target.value)}
            required
          />
        </label>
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
              {/* Right under the installments choice, so what it picks among sits
                  with it. A dropdown, not the whole schedule: a long contract has
                  dozens of unpaid months, and the oldest one or two are the usual pick. */}
              {o.key === "installments" && picked.includes("installments") && (
                <div className="pick-installments">
                  <Menu
                    label={
                      <>
                        {/* Reads as the row picked in the list: number, due date and
                            what is owing, or the months and their total for several. */}
                        <span className="pick-label">
                          {tickedRows.length === 0
                            ? t("pay_which")
                            : `${t("seq")} ${tickedRows.map((i) => i.row.seq).join(", ")}` +
                              (tickedRows.length === 1 ? ` · ${formatDate(tickedRows[0].row.due_date)}` : "")}
                        </span>
                        {tickedRows.length > 0 && (
                          <span className="num">
                            {formatBaht(tickedRows.reduce((sum, i) => sum + i.balance, 0))}
                          </span>
                        )}
                        <span aria-hidden="true">▾</span>
                      </>
                    }
                  >
                    {installments.map(({ row, balance }) => (
                      <label key={row.id} className="pay-option">
                        <input
                          type="checkbox"
                          checked={ticked.includes(row.id)}
                          onChange={(e) => tickMonth(row.id, e.target.checked)}
                        />
                        <span>
                          {t("seq")} {row.seq} · {formatDate(row.due_date)}
                        </span>
                        <span className="num">{formatBaht(balance)}</span>
                      </label>
                    ))}
                  </Menu>
                </div>
              )}
            </Fragment>
          ))}
        </div>
        {/* What of the money has not been given to anything yet: saving waits
            until it comes to nothing. */}
        {picked.length > 0 && !Number.isNaN(left) && (
          <p className={`total${left !== 0 ? " off" : ""}`}>
            {t("pay_left")} <strong>{formatBaht(left)}</strong>
          </p>
        )}
      </section>

      {/* By the button that was pressed: at the top of a long drawer it was
          scrolled out of sight, and the save looked to do nothing. */}
      {error && (
        <p className="flash alarm" role="alert">
          {error}
        </p>
      )}
      <div className="form-end">
        <button
          type="submit"
          disabled={busy || picked.length === 0}
        >
          {t("save")}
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
