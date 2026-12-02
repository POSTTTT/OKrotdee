import { useEffect, useState } from "react";

import { useApp } from "../context";
import { formatDate } from "../dates";
import { paymentHistory, type PaidEntry, type PaidKind } from "../db";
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
export default function PaymentHistory({ contractId }: { contractId: number }) {
  const { db, t } = useApp();
  const [entries, setEntries] = useState<PaidEntry[] | undefined>();
  const [day, setDay] = useState<string | null>(null);
  // "" shows every kind of payment.
  const [kind, setKind] = useState("");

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

  return (
    <div className="pay-history">
      <h1>{t("payment_history")}</h1>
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
      <div className="pay-options">
        {[...days].map(([d, rows]) => (
          <button key={d} type="button" className="pay-option pay-day" onClick={() => setDay(d)}>
            <span>{formatDate(d)}</span>
            <span className="num">{formatBaht(rows.reduce((sum, r) => sum + r.amount, 0))}</span>
          </button>
        ))}
      </div>

      {day && open && (
        <Modal onClose={() => setDay(null)}>
          <h2>
            {t("payment_history")} · {formatDate(day)}
          </h2>
          <table>
            <tbody>
              {open.map((r, n) => (
                <tr key={n}>
                  <td>
                    {t(LABEL[r.kind])}
                    {r.seq != null && ` ${r.seq}`}
                  </td>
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
