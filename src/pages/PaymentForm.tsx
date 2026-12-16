import { useEffect, useState, type FormEvent } from "react";
import ConfirmForm from "../ConfirmForm";
import { errorMessage } from "../errors";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import BackButton from "../BackButton";
import ConfirmButton from "../ConfirmButton";
import Icon from "../Icon";
import { useApp } from "../context";
import { formatDate } from "../dates";
import DateInput from "../DateInput";
import {
  addPayment,
  contractLocked,
  deletePayment,
  getContract,
  getInstallment,
  getPayment,
  paymentsFor,
  syncContractStatus,
  updateInstallment,
  updatePayment,
  type Payment,
  type ContractRow,
  type InstallmentRow,
} from "../db";
import { formatBaht, outstanding, toSatang, todayIso } from "../money";
import { payment as validatePayment } from "../validate";

/**
 * Recording a payment. Opened as its own page from a link, or handed an
 * installment and a way out — then it renders as the body of a dialog on the
 * contract page, and the staff keep their place in the schedule.
 */
export default function PaymentForm({
  installmentId: given,
  onDone,
}: {
  installmentId?: number;
  onDone?: () => void;
} = {}) {
  const { db, t } = useApp();
  const navigate = useNavigate();
  const routeId = Number(useParams().id);
  const installmentId = given ?? routeId;
  // undefined while loading, null when there is no such installment.
  const [installment, setInstallment] = useState<InstallmentRow | null | undefined>();
  const [contract, setContract] = useState<ContractRow | null | undefined>();
  // A closed contract, or a finished one whose car moved on, is read here, not changed.
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One payment per click: a second click while the write is in flight would
  // record the money twice.
  const [busy, setBusy] = useState(false);
  const [paidOn, setPaidOn] = useState(todayIso());
  const [payments, setPayments] = useState<Payment[]>([]);
  // The payment being corrected, if any. Seeded from ?payment=<id> when this
  // page is opened by link; set directly by the rows below otherwise.
  const editingId = Number(useSearchParams()[0].get("payment")) || null;
  const [editing, setEditing] = useState<Payment | null>(null);

  useEffect(() => {
    getInstallment(db, installmentId).then(async (row) => {
      const [found, isLocked] = row
        ? await Promise.all([getContract(db, row.contract_id), contractLocked(db, row.contract_id)])
        : [undefined, false];
      setLocked(isLocked);
      setInstallment(row ?? null);
      setContract(found ?? null);
    });
    paymentsFor(db, installmentId).then(setPayments);
    if (editingId) {
      getPayment(db, editingId).then((found) => {
        // A link to a payment on another installment is not this page's to change.
        const p = found?.installment_id === installmentId ? found : null;
        setEditing(p);
        if (p) setPaidOn(p.paid_on);
      });
    } else {
      setEditing(null);
    }
  }, [db, installmentId, editingId]);

  if (installment === undefined || contract === undefined) return <p>{t("loading")}</p>;
  if (!installment || !contract) return <p>{t("not_found")}</p>;

  const balance = outstanding(
    installment.amount_due,
    installment.late_fee,
    installment.paid_total,
  );

  /** Back to wherever this was opened from: the contract page, or the opener. */
  const done = () => (onDone ? onDone() : navigate(`/contracts/${installment.contract_id}`));

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => ((form.get(key) as string) ?? "").trim();
    setError(null);
    setBusy(true);
    try {
      const amount = toSatang(text("amount"));
      validatePayment(amount, paidOn, todayIso());

      // Notes are kept in the contract's notes drawer now; an old one stays.
      const note = editing?.note ?? null;
      if (editing) {
        await updatePayment(db, editing.id, paidOn, amount, null, note);
      } else {
        await addPayment(db, installment.id, paidOn, amount, null, note);
      }
      await syncContractStatus(db, installment.contract_id);
      done();
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="pagehead">
        {!onDone && <BackButton />}
        <h1>
          {t("seq")} {installment.seq}
          <span className="pair inline">
            <span className="party">
              <span className="role">{t("client")}</span>
              {contract.first_name} {contract.last_name}
            </span>
            <span className="party">
              <span className="role">{t("due_date")}</span>
              {formatDate(installment.due_date)}
            </span>
            <span className="party">
              <span className="role">{t("balance")}</span>
              {formatBaht(balance)}
            </span>
          </span>
        </h1>
      </div>
      {error && <p className="flash">{error}</p>}

      {payments.length > 0 && (
        <>
          <h2>{t("payments")}</h2>
          <table>
            <thead>
              <tr>
                <th>{t("payment_date")}</th>
                <th className="num">{t("amount")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{formatDate(p.paid_on)}</td>
                  <td className="num">{formatBaht(p.amount)}</td>
                  <td className="row-actions">
                    {!locked && (
                      <>
                        <button
                          type="button"
                          className="ghost icon-action"
                          aria-label={t("edit")}
                          title={t("edit")}
                          onClick={() => {
                            setEditing(p);
                            setPaidOn(p.paid_on);
                          }}
                        >
                          <Icon name="edit" size={15} />
                        </button>
                        <ConfirmButton
                          question={t("confirm_delete_payment")}
                          className="icon-action danger"
                          ariaLabel={t("delete")}
                          confirmLabel={t("delete")}
                          disabled={busy}
                          onConfirm={async () => {
                            setError(null);
                            setBusy(true);
                            try {
                              await deletePayment(db, p.id);
                              await syncContractStatus(db, installment.contract_id);
                              done();
                            } catch (e) {
                              setError(errorMessage(e, t));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          <Icon name="trash" size={15} />
                        </ConfirmButton>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* The sum belongs to the table, not in it: it sits under the rows,
              at the end, where the eye already is after reading the amounts. */}
          <p className="total">
            {t("paid")}{" "}
            <strong>{formatBaht(payments.reduce((sum, p) => sum + p.amount, 0))}</strong>
          </p>
        </>
      )}

      {/* New money is recorded from the contract page's drawer; this form
          only corrects a payment already made. */}
      {editing && !locked && (
        <section className="paybox">
          <h2>
            {t("edit")} — {t("seq")} {installment.seq}
          </h2>
          <ConfirmForm className="stack" key={editing?.id ?? "new"} onSubmit={onSubmit}>
            <label>
              {t("payment_date")}
              <DateInput name="paid_on" defaultValue={paidOn} onChange={setPaidOn} required />
            </label>
            <label>
              {t("amount")}
              <input
                name="amount"
                defaultValue={formatBaht(editing ? editing.amount : balance)}
                required
              />
            </label>
            <div className="toolbar">
              <button type="submit" disabled={busy}>
                {t("save")}
              </button>
              <button type="button" className="ghost" onClick={() => setEditing(null)}>
                {t("cancel")}
              </button>
            </div>
          </ConfirmForm>
        </section>
      )}

      {/* This one month only: the client sometimes agrees another day or
          amount for it, and the rest of the schedule stays as it was. */}
      {!editing && !locked && (
        <section className="paybox">
          <h2>
            {t("edit_installment")} — {t("seq")} {installment.seq}
          </h2>
          <ConfirmForm
            className="stack"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              setError(null);
              setBusy(true);
              try {
                await updateInstallment(
                  db,
                  installment.id,
                  String(form.get("due_date") ?? ""),
                  toSatang(String(form.get("amount_due") ?? "")),
                );
                await syncContractStatus(db, installment.contract_id);
                done();
              } catch (e) {
                setError(errorMessage(e, t));
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              {t("due_date")}
              <DateInput name="due_date" defaultValue={installment.due_date} required />
            </label>
            <label>
              {t("amount_due")}
              <input name="amount_due" defaultValue={formatBaht(installment.amount_due)} required />
            </label>
            <div className="toolbar">
              <button type="submit" disabled={busy}>
                {t("save")}
              </button>
            </div>
          </ConfirmForm>
        </section>
      )}
    </>
  );
}
