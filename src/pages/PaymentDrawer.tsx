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
import { allocatePayment, formatBaht, toSatang, todayIso } from "../money";
import { payment as validatePayment, ValidationError } from "../validate";

/** Something on the contract that still has money owing on it. */
type Owed =
  | { key: "installments"; label: string }
  | { key: string; label: string; amount: number; save: (paidOn: string, amount: number) => Promise<void> };

/**
 * Recording money from the contract page without first finding the row it
 * belongs to: the date and sum on top, then what it pays for. One sum can pay
 * several things: fees first, then the months ticked, oldest first.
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
  // The oldest unpaid month is the usual case, so it starts ticked.
  const [ticked, setTicked] = useState<number[]>(installments[0] ? [installments[0].row.id] : []);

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

  // Several things can be paid with one sum: the oldest month, say, and the
  // late fee on it. The installments start ticked, as the usual case.
  const [picked, setPicked] = useState<string[]>([options[0].key]);
  const tickedRows = installments.filter((i) => ticked.includes(i.row.id));
  const isFixed = (key: string) => /^(insurance|officer)-/.test(key);

  /** Each thing the money goes to, in the order it is paid off: fees first,
   *  then the months oldest first, where an overpayment is carried forward. */
  const targets = [
    ...options.flatMap((o) =>
      picked.includes(o.key) && "save" in o
        ? [{ label: o.label, balance: o.amount, fixed: isFixed(o.key), save: o.save }]
        : [],
    ),
    ...(picked.includes("installments")
      ? tickedRows.map((i) => ({
          label: `${t("seq")} ${i.row.seq} · ${formatDate(i.row.due_date)}`,
          balance: i.balance,
          fixed: false,
          save: (paidOn: string, amount: number) =>
            addPayment(db, i.row.id, paidOn, amount, null, null),
        }))
      : []),
  ];
  const owedNow = targets.reduce((sum, o) => sum + o.balance, 0);
  // Follows what is picked until the staff type their own figure.
  const [typed, setTyped] = useState<string | null>(null);
  const amountText = typed ?? formatBaht(owedNow);
  // Only fixed fees picked: the sum is theirs and cannot be changed.
  const fixed = targets.length > 0 && targets.every((o) => o.fixed);

  // How the checked sum is spread, held while the staff are asked to confirm it.
  const [asking, setAsking] = useState<number[] | null>(null);

  // Checked first, so the question is only put about a payment that can be saved.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    try {
      const amount = toSatang(amountText);
      validatePayment(amount, paidOn, todayIso());
      const parts = allocatePayment(amount, targets);
      if (!parts) throw new ValidationError("err_payment_fixed_fees");
      setAsking(parts);
    } catch (e) {
      setError(errorMessage(e, t));
    }
  };

  const save = async (parts: number[]) => {
    setAsking(null);
    setBusy(true);
    try {
      for (const [n, target] of targets.entries()) {
        // A fixed fee is marked paid even at nothing owing; the rest skip a zero.
        if (parts[n] > 0 || target.fixed) await target.save(paidOn, parts[n]);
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
      {error && <p className="flash">{error}</p>}

      <section className="paybox stack">
        <label>
          {t("payment_date")}
          <DateInput name="paid_on" defaultValue={paidOn} onChange={setPaidOn} required />
        </label>
        <label>
          {t("amount")}
          <input
            name="amount"
            value={amountText}
            readOnly={!!fixed}
            onChange={(e) => setTyped(e.target.value)}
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
                  onChange={(e) => {
                    setPicked((now) =>
                      e.target.checked ? [...now, o.key] : now.filter((k) => k !== o.key),
                    );
                    setTyped(null);
                  }}
                />
                <span>{o.label}</span>
                {"amount" in o && <span className="num">{formatBaht(o.amount)}</span>}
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
                          onChange={(e) => {
                            setTicked((now) =>
                              e.target.checked ? [...now, row.id] : now.filter((id) => id !== row.id),
                            );
                            setTyped(null);
                          }}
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
      </section>

      <div className="form-end">
        <button
          type="submit"
          disabled={busy || targets.length === 0}
        >
          {t("save")}
        </button>
      </div>

      {asking !== null && (
        <Modal onClose={() => setAsking(null)}>
          <p className="ask">
            {t("confirm_payment")}
            <br />
            <strong>
              {formatBaht(asking.reduce((sum, part) => sum + part, 0))} · {formatDate(paidOn)}
            </strong>
          </p>
          {/* Where each baht goes, so a split the staff did not mean is caught here. */}
          <table className="pay-split">
            <tbody>
              {targets.map((target, n) => (
                <tr key={n}>
                  <td>{target.label}</td>
                  <td className="num">{formatBaht(asking[n])}</td>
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
