import { useCallback, useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "../errors";
import { useParams, useSearchParams } from "react-router-dom";

import BackButton from "../BackButton";
import ConfirmButton from "../ConfirmButton";
import ConfirmForm from "../ConfirmForm";
import { useApp } from "../context";
import DateInput from "../DateInput";
import { formatDate } from "../dates";
import {
  deleteLateFeePayment,
  contractLocked,
  contractRuleChanges,
  contractRules,
  downFeeFine,
  getContract,
  installmentsFor,
  lateFeePayments,
  saveLateFeePayment,
  syncContractStatus,
  type ContractRow,
  type InstallmentRow,
  type LateFeeKind,
  type LateFeePayment,
} from "../db";
import {
  formatBaht,
  lateCount,
  lateFee,
  outstanding,
  rulesOn,
  toSatang,
  todayIso,
  type RuleChange,
} from "../money";
import { payment as validatePayment } from "../validate";
import Icon from "../Icon";

/**
 * The late fee owed on a contract, and what has been paid against it. Opened
 * as its own page from a link, or handed the contract and a way out, when it
 * renders as the body of a dialog on the contract page.
 */
export default function LateFees({
  contractId: givenContract,
  kind: givenKind,
  onDone,
}: {
  contractId?: number;
  kind?: LateFeeKind;
  onDone?: () => void;
} = {}) {
  const { db, t } = useApp();
  const params = useParams();
  const contractId = givenContract ?? Number(params.id);
  // Two late fees, owed on different amounts and paid off separately.
  const kind = givenKind ?? (params.kind as LateFeeKind);
  // The entry being corrected: held here, not in the address, so picking one
  // inside the dialog does not take the staff off the contract page. A link
  // to ?payment=<id> still opens on it.
  const [editingId, setEditingId] = useState(
    Number(useSearchParams()[0].get("payment")) || null,
  );

  // undefined while loading, null when there is no such contract.
  const [contract, setContract] = useState<ContractRow | null | undefined>();
  const [installments, setInstallments] = useState<InstallmentRow[]>([]);
  const [received, setReceived] = useState<LateFeePayment[]>([]);
  const [downFine, setDownFine] = useState(0);
  const [ruleChanges, setRuleChanges] = useState<RuleChange[]>([]);
  // A closed contract that cannot reopen: what was paid on it stays as it is.
  const [locked, setLocked] = useState(false);
  const [editing, setEditing] = useState<LateFeePayment | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One write per click: a second click while the first is in flight would
  // record the money twice.
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setContract((await getContract(db, contractId)) ?? null);
    setInstallments(await installmentsFor(db, contractId));
    setDownFine(await downFeeFine(db, contractId, todayIso()));
    setRuleChanges(await contractRuleChanges(db, contractId));
    setLocked(await contractLocked(db, contractId));
    const rows = await lateFeePayments(db, contractId, kind);
    setReceived(rows);
    setEditing(editingId ? (rows.find((r) => r.id === editingId) ?? null) : null);
  }, [db, contractId, kind, editingId]);

  useEffect(() => {
    load();
  }, [load]);

  if (kind !== "installment" && kind !== "down") return <p>{t("not_found")}</p>;
  if (contract === undefined) return <p>{t("loading")}</p>;
  if (contract === null) return <p>{t("not_found")}</p>;

  const today = todayIso();
  // Each installment is fined under the rules of the day it fell due.
  const rulesFor = (i: InstallmentRow) =>
    rulesOn(contractRules(contract), ruleChanges, i.due_date);
  // The same rule the contract page shows: a settled installment is judged by
  // the day it was paid, one still owing counts against today.
  const charged =
    kind === "down"
      ? downFine
      : installments.reduce((sum, i) => {
          const asOf =
            outstanding(i.amount_due, i.late_fee, i.paid_total) > 0
              ? today
              : (i.last_paid_on ?? today);
          return sum + lateFee(i.amount_due, lateCount(i.due_date, asOf, rulesFor(i)), rulesFor(i));
        }, 0);
  const paid = received.reduce((sum, r) => sum + r.amount, 0);
  const remaining = charged - paid;

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => ((form.get(key) as string) ?? "").trim();
    setError(null);
    setBusy(true);
    try {
      const amount = toSatang(text("amount"));
      const paidOn = text("paid_on");
      validatePayment(amount, paidOn, today);
      await saveLateFeePayment(
        db,
        contractId,
        kind,
        { paid_on: paidOn, amount, note: editing?.note ?? null },
        editing?.id ?? null,
      );
      await syncContractStatus(db, contractId);
      setEditingId(null);
      await load();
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
          {t(kind === "down" ? "late_fee_down" : "late_fee_installments")}
          <span className="pair inline">
            <span className="party">
              <span className="role">{t("client")}</span>
              {contract.first_name} {contract.last_name}
            </span>
            <span className="arrow" aria-hidden="true">
              <Icon name="arrow" />
            </span>
            <span className="party">
              <span className="role">{t("car")}</span>
              {contract.brand} {contract.series ?? ""}
              {contract.plate_number && <span className="sub">{contract.plate_number}</span>}
            </span>
          </span>
        </h1>
      </div>
      <dl className="facts">
        {kind === "installment" && (
          <div>
            <dt>{t("late_total")}</dt>
            <dd>
              {installments.reduce(
                (sum, i) =>
                  sum +
                  lateCount(
                    i.due_date,
                    outstanding(i.amount_due, i.late_fee, i.paid_total) > 0
                      ? today
                      : (i.last_paid_on ?? today),
                    rulesFor(i),
                  ),
                0,
              )}
            </dd>
          </div>
        )}
        <div>
          <dt>{t("late_fee_charged")}</dt>
          <dd>{formatBaht(charged)}</dd>
        </div>
        <div>
          <dt>{t("paid")}</dt>
          <dd>{formatBaht(paid)}</dd>
        </div>
        <div>
          <dt>{t("balance")}</dt>
          <dd>{formatBaht(remaining)}</dd>
        </div>
      </dl>

      {error && <p className="flash">{error}</p>}

      {received.length > 0 && (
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
              {received.map((r) => (
                <tr
                  key={r.id}
                  className={locked ? undefined : "clickable"}
                  onClick={locked ? undefined : () => setEditingId(r.id)}
                >
                  <td>{formatDate(r.paid_on)}</td>
                  <td className="num">{formatBaht(r.amount)}</td>
                  <td className="row-actions">
                    {!locked && (
                      <>
                        <button
                          type="button"
                          className="ghost icon-action"
                          onClick={(event) => {
                            event.stopPropagation();
                            setEditingId(r.id);
                          }}
                          aria-label={t("edit")}
                          title={t("edit")}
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
                              await deleteLateFeePayment(db, r.id);
                              await syncContractStatus(db, contractId);
                              setEditingId(null);
                              await load();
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
        </>
      )}

      {/* New money is recorded from the contract page's drawer; this form
          only corrects an entry already made. */}
      {editing && !locked && (
        <section className="paybox">
          <h2>
            {t("edit")} —{" "}
            {t(kind === "down" ? "late_fee_down" : "late_fee_installments")}
          </h2>
          <ConfirmForm className="stack" key={editing?.id ?? "new"} onSubmit={onSubmit}>
            <label>
              {t("payment_date")}
              <DateInput name="paid_on" defaultValue={editing?.paid_on ?? today} required />
            </label>
            <label>
              {t("amount")}
              <input
                name="amount"
                defaultValue={formatBaht(editing ? editing.amount : Math.max(0, remaining))}
                required
              />
            </label>
            <div className="toolbar">
              <button type="submit" disabled={busy}>
                {t("save")}
              </button>
              {editing && (
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                >
                  {t("cancel")}
                </button>
              )}
            </div>
          </ConfirmForm>
        </section>
      )}
    </>
  );
}
