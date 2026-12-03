import { useEffect, useState } from "react";

import ConfirmButton from "../ConfirmButton";
import { useApp } from "../context";
import { formatDate } from "../dates";
import { deletePaidEntry, paymentHistory, type PaidEntry, type PaidKind } from "../db";
import { errorMessage } from "../errors";
import Modal from "../Modal";
import { formatBaht } from "../money";
import Select from "../Select";

const LABEL: Record<PaidKind, string> = {
  installment: "seq",
  down: "down_payment",
  insurance: "insurance_fee",
  officer: "officer_fee",
  late_installment: "late_fee_installments",
  late_down: "late_fee_down",
};

/**
 * What the client has paid on a contract, a day at a time: the money that
 * came in that day and what each part of it went to, as it was recorded.
 */
export default function PaymentHistory({
  contractId,
  onChange,
}: {
  contractId: number;
  onChange: () => void;
}) {
  const { db, t } = useApp();
  const [entries, setEntries] = useState<PaidEntry[] | undefined>();
  const [day, setDay] = useState<string | null>(null);
  // "" shows every kind of payment.
  const [kind, setKind] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    paymentHistory(db, contractId).then(setEntries);
  }, [db, contractId]);

  if (!entries) return <p>{t("loading")}</p>;

  // By hand, not Map.groupBy: older Macs' web views do not have it. The rows
  // come newest day first, so the days keep that order.
  const days = new Map<string, PaidEntry[]>();
  const shown = kind ? entries.filter((e) => e.kind === kind) : entries;
  for (const e of shown) days.set(e.paid_on, [...(days.get(e.paid_on) ?? []), e]);

  const open = day ? days.get(day) : undefined;
  const label = (e: PaidEntry) => t(LABEL[e.kind]) + (e.seq != null ? ` ${e.seq}` : "");

  const remove = async (e: PaidEntry) => {
    setError(null);
    setBusy(true);
    try {
      await deletePaidEntry(db, contractId, e);
      setEntries(await paymentHistory(db, contractId));
      onChange();
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pay-history">
      <div className="pay-head">
        <h1>{t("payment_history")}</h1>
        {entries.length > 0 && (
          <button type="button" className="ghost" onClick={() => setEditing(!editing)}>
            {t(editing ? "done" : "edit")}
          </button>
        )}
      </div>
      {error && <p className="flash">{error}</p>}
      <Select
        aria-label={t("payment_history")}
        value={kind}
        onChange={setKind}
        options={[
          { value: "", label: t("all_payments") },
          ...(Object.keys(LABEL) as PaidKind[]).map((k) => ({ value: k, label: t(k === "installment" ? "installment_amount" : LABEL[k]) })),
        ]}
      />
      {days.size === 0 && <p>{t("no_payments")}</p>}
      {/* A day per line, its total beside it; what the money went to opens on
          a click, so a long history stays one short list. */}
      {!editing && (
        <div className="pay-options">
          {[...days].map(([d, rows]) => (
            <button key={d} type="button" className="pay-option pay-day" onClick={() => setDay(d)}>
              <span>{formatDate(d)}</span>
              <span className="num">{formatBaht(rows.reduce((sum, r) => sum + r.amount, 0))}</span>
            </button>
          ))}
        </div>
      )}
      {/* A day can hold several payments, so they are deleted one by one. */}
      {editing && (
        <div className="pay-options">
          {shown.map((e) => (
            <div key={`${e.kind}-${e.id}`} className="pay-day pay-entry">
              <span>{formatDate(e.paid_on)}</span>
              <small>{label(e)}</small>
              <span className="num">{formatBaht(e.amount)}</span>
              <ConfirmButton
                question={`${t("confirm_delete_payment")} ${formatDate(e.paid_on)} · ${label(e)} · ${formatBaht(e.amount)}`}
                disabled={busy}
                onConfirm={() => remove(e)}
              >
                {t("delete")}
              </ConfirmButton>
            </div>
          ))}
        </div>
      )}

      {day && open && (
        <Modal onClose={() => setDay(null)}>
          <h2>
            {t("payment_history")} · {formatDate(day)}
          </h2>
          <table>
            <tbody>
              {open.map((r, n) => (
                <tr key={n}>
                  <td>{label(r)}</td>
                  <td className="num">{formatBaht(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="total">
            {t("paid")} <strong>{formatBaht(open.reduce((sum, r) => sum + r.amount, 0))}</strong>
          </p>
        </Modal>
      )}
    </div>
  );
}
