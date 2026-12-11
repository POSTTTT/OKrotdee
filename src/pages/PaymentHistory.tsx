import { Fragment, useEffect, useState } from "react";

import ConfirmButton from "../ConfirmButton";
import { useApp } from "../context";
import { formatDate } from "../dates";
import { deletePaidEntry, paymentHistory, type PaidEntry, type PaidKind } from "../db";
import { errorMessage } from "../errors";
import Modal from "../Modal";
import { formatBaht } from "../money";
import Select from "../Select";
import Icon from "../Icon";

const LABEL: Record<PaidKind, string> = {
  installment: "seq",
  down: "down_payment",
  insurance: "insurance_fee",
  officer: "officer_fee",
  late_installment: "late_fee_installments",
  late_down: "late_fee_down",
};

/**
 * What the client has paid on a contract, a payment at a time: the money that
 * came in together and what each part of it went to, as it was recorded.
 */
export default function PaymentHistory({
  contractId,
  onChange,
  locked = false,
}: {
  contractId: number;
  onChange: () => void;
  /** A closed contract that cannot reopen: what it was paid stays as it is. */
  locked?: boolean;
}) {
  const { db, t } = useApp();
  const [entries, setEntries] = useState<PaidEntry[] | undefined>();
  // The payment opened, by its key below.
  const [opened, setOpened] = useState<string | null>(null);
  // "" shows every kind of payment.
  const [kind, setKind] = useState("");
  const [editing, setEditing] = useState(false);
  // The payments whose parts are listed under them while editing.
  const [unfolded, setUnfolded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    paymentHistory(db, contractId).then(setEntries);
  }, [db, contractId]);

  if (!entries) return <p>{t("loading")}</p>;

  // By hand, not Map.groupBy: older Macs' web views do not have it. The rows
  // come newest first, so the payments keep that order. Two made on one day are
  // told apart by when they were recorded.
  const payments = new Map<string, PaidEntry[]>();
  const key = (e: PaidEntry) => `${e.paid_on} ${e.created_at ?? e.kind + e.id}`;
  const shown = kind ? entries.filter((e) => e.kind === kind) : entries;
  for (const e of shown) payments.set(key(e), [...(payments.get(key(e)) ?? []), e]);

  // A line goes between one day's payments and the next day's.
  const dates = [...payments.values()].map((rows) => rows[0].paid_on);
  const newDay = (n: number) => n > 0 && dates[n] !== dates[n - 1];

  const open = opened ? payments.get(opened) : undefined;
  const label = (e: PaidEntry) => t(LABEL[e.kind]) + (e.seq != null ? ` ${e.seq}` : "");

  const sum = (rows: PaidEntry[]) => formatBaht(rows.reduce((total, r) => total + r.amount, 0));

  const remove = async (rows: PaidEntry[]) => {
    setError(null);
    setBusy(true);
    try {
      // Installments first: if one is refused, nothing else of the payment is
      // gone yet.
      const first = (e: PaidEntry) => Number(e.kind !== "installment");
      for (const e of [...rows].sort((a, b) => first(a) - first(b))) {
        await deletePaidEntry(db, contractId, e);
      }
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setEntries(await paymentHistory(db, contractId));
      onChange();
      setBusy(false);
    }
  };

  const deleteButton = (rows: PaidEntry[]) => {
    const lbl = t(rows.length > 1 ? "delete_all" : "delete");
    return (
      <ConfirmButton
        question={`${t("confirm_delete_payment")} ${formatDate(rows[0].paid_on)} · ${rows.map(label).join(", ")} · ${sum(rows)}`}
        className="icon-action danger"
        ariaLabel={lbl}
        confirmLabel={lbl}
        disabled={busy}
        onConfirm={() => remove(rows)}
      >
        <Icon name="trash" size={15} />
      </ConfirmButton>
    );
  };

  return (
    <div className="pay-history">
      <div className="pay-head">
        <h1>{t("payment_history")}</h1>
        {entries.length > 0 && !locked && (
          <button
            type="button"
            className="ghost icon-action"
            onClick={() => setEditing(!editing)}
            aria-label={t(editing ? "done" : "edit")}
            title={t(editing ? "done" : "edit")}
            aria-pressed={editing}
          >
            <Icon name={editing ? "check" : "edit"} size={15} />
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
      {payments.size === 0 && <p>{t("no_payments")}</p>}
      {/* A payment per line, its total beside it; what the money went to opens on
          a click, so a long history stays one short list. */}
      {(!editing || locked) && (
        <div className="pay-options">
          {[...payments].map(([k, rows], n) => (
            <Fragment key={k}>
              {newDay(n) && <hr />}
              <button type="button" className="pay-option pay-day" onClick={() => setOpened(k)}>
                <span>{formatDate(rows[0].paid_on)}</span>
                <span className="num">{sum(rows)}</span>
              </button>
            </Fragment>
          ))}
        </div>
      )}
      {/* The same payments, each deleted whole or one part at a time. */}
      {editing && !locked && (
        <div className="pay-options">
          {[...payments].map(([k, rows], n) => (
            <Fragment key={k}>
              {newDay(n) && <hr />}
              <div className="pay-day pay-entry">
                {rows.length > 1 ? (
                  <button
                    type="button"
                    className="pay-toggle"
                    aria-expanded={unfolded.includes(k)}
                    onClick={() =>
                      setUnfolded(
                        unfolded.includes(k) ? unfolded.filter((o) => o !== k) : [...unfolded, k],
                      )
                    }
                  >
                    <span>
                      {formatDate(rows[0].paid_on)} <Icon name="down" size={14} />
                    </span>
                    <span className="num">{sum(rows)}</span>
                  </button>
                ) : (
                  <>
                    <span>{formatDate(rows[0].paid_on)}</span>
                    <small>{label(rows[0])}</small>
                    <span className="num">{sum(rows)}</span>
                  </>
                )}
                {deleteButton(rows)}
              </div>
              {rows.length > 1 &&
                unfolded.includes(k) &&
                rows.map((e) => (
                  <div key={`${e.kind}-${e.id}`} className="pay-day pay-entry part">
                    <small>{label(e)}</small>
                    <span className="num">{formatBaht(e.amount)}</span>
                    {deleteButton([e])}
                  </div>
                ))}
            </Fragment>
          ))}
        </div>
      )}

      {open && (
        <Modal onClose={() => setOpened(null)}>
          <h2>
            {t("payment_history")} · {formatDate(open[0].paid_on)}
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
            {t("paid")} <strong>{sum(open)}</strong>
          </p>
        </Modal>
      )}
    </div>
  );
}
