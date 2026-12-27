import { useEffect, useState, type FormEvent } from "react";
import ConfirmForm from "../ConfirmForm";
import { errorMessage } from "../errors";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import BackButton from "../BackButton";
import { useApp } from "../context";
import { formatDate } from "../dates";
import DateInput from "../DateInput";
import Picker from "../Picker";
import { phoneList } from "../phone";
import {
  availableCars,
  checkRules,
  createContract,
  getContract,
  undoRefinance,
  installmentsFor,
  refinancedInto,
  listClients,
  shopRules,
  type Car,
  type Client,
  type ContractFields,
  type ContractRow,
} from "../db";
import { formatBaht, generateSchedule, outstanding, toSatang, type Rules } from "../money";
import Modal from "../Modal";
import RulesForm from "../RulesForm";
import { contractTerms, mileage, signers } from "../validate";
import { MileageField, validMileage } from "../Mileage";
import Icon from "../Icon";

/** A car as a row in a picker. */
export const carItem = (c: Car) => ({
  id: c.id,
  text: `${c.brand} ${c.series ?? ""}`.trim(),
  plate: c.plate_number,
  sub: [c.color, c.model_year].filter(Boolean).join(" · ") || null,
});

/** A client as a row to pick; the ID numbers are searched but not shown. */
export const clientItem = (c: Client) => ({
  id: c.id,
  text: `${c.first_name} ${c.last_name}`,
  sub: [c.nickname, ...phoneList(c.phone)].filter(Boolean).join(" · ") || null,
  search: [c.thai_id, c.passport_no].filter(Boolean).join(" "),
});

export default function ContractForm() {
  const { db, t } = useApp();
  const navigate = useNavigate();
  // Refinancing arrives here from the contract it replaces: the same client
  // keeps the same car, and only the terms are written again.
  const previousId = Number(useSearchParams()[0].get("from")) || null;
  const [previous, setPrevious] = useState<ContractRow | null>(null);
  const [previousBalance, setPreviousBalance] = useState(0);
  const [clients, setClients] = useState<Client[]>([]);
  const [cars, setCars] = useState<Car[]>([]);
  const [preview, setPreview] = useState<{ dates: string[]; amount: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Nothing is chosen until the staff choose it: a contract written against
  // whoever happened to be first in the list is worse than an empty field.
  const [clientId, setClientId] = useState<number | null>(null);
  const [carId, setCarId] = useState<number | null>(null);
  // The odometer as the car goes out, from its record until typed over.
  const [mileageOut, setMileageOut] = useState("");
  const car = cars.find((c) => c.id === carId);
  useEffect(() => {
    setMileageOut(car?.mileage != null ? car.mileage.toLocaleString("en-US") : "");
  }, [car]);
  // One entry per co-signer on the paperwork, each picked the same way.
  const [coIds, setCoIds] = useState<(number | null)[]>([]);
  // One contract per click: a second click while the write is in flight would
  // insert a second contract and charge the client twice.
  const [busy, setBusy] = useState(false);

  // The late-fee rules this contract will be written under: the shop's,
  // unless changed here for this one contract before it is created.
  const [rules, setRules] = useState<Rules | null>(null);
  const [editRules, setEditRules] = useState(false);

  // Tracked live for a calm total read-back as staff enter terms.
  const [downText, setDownText] = useState("");
  const [installmentText, setInstallmentText] = useState("");
  const [countText, setCountText] = useState("");

  const parseSatang = (raw: string) => {
    try {
      return raw.trim() ? toSatang(raw) : 0;
    } catch {
      return 0;
    }
  };
  const installmentSatang = parseSatang(installmentText);
  const downSatang = parseSatang(downText);
  const countNum = Number(countText);
  const installmentsTotal =
    installmentSatang > 0 && Number.isInteger(countNum) && countNum > 0
      ? installmentSatang * countNum
      : 0;

  useEffect(() => {
    listClients(db).then(setClients);
    availableCars(db).then(setCars);
    shopRules(db).then(setRules);
  }, [db]);

  useEffect(() => {
    if (!previousId) return;
    getContract(db, previousId).then(async (row) => {
      if (!row) return;
      // Only a refinance not yet written goes on here. Once its new contract
      // exists (or it was undone), the old contract's page says where it went;
      // reached again by Back, this form would offer a car already taken.
      if (row.status !== "refinanced" || (await refinancedInto(db, row.id))) {
        navigate(`/contracts/${row.id}`, { replace: true });
        return;
      }
      setPrevious(row);
      setClientId(row.client_id);
      setCarId(row.car_id);
    });
    installmentsFor(db, previousId).then((rows) =>
      setPreviousBalance(
        rows.reduce((sum, i) => sum + outstanding(i.amount_due, i.late_fee, i.paid_total), 0),
      ),
    );
  }, [db, previousId, navigate]);

  const readFields = (form: FormData): ContractFields => {
    const text = (key: string) => ((form.get(key) as string) ?? "").trim();
    if (!text("client_id") || !text("car_id")) throw new Error("err_choose_client_car");
    const firstDue = text("first_due_date");
    if (!firstDue) throw new Error("err_choose_first_due_date");
    const fields: ContractFields = {
      client_id: Number(text("client_id")),
      car_id: Number(text("car_id")),
      car_price: toSatang(text("car_price") || "0"),
      installment_amount: toSatang(text("installment_amount")),
      installment_count: Number(text("installment_count")),
      first_due_date: firstDue,
      // The client pays on the same day of the month as the first payment.
      due_day: Number(firstDue.slice(8, 10)),
      down_payment: toSatang(text("down_payment") || "0"),
      note: null,
      // What ties the new contract to the one it replaces, so the list can
      // show the two together.
      refinanced_from: previousId,
      mileage_out: mileage(mileageOut),
    };
    if (!fields.client_id || !fields.car_id) throw new Error("err_choose_client_car");
    contractTerms(fields);
    // The client can be changed after a co-signer was picked.
    signers(fields.client_id, coIds);
    return fields;
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement;
    const form = new FormData(event.currentTarget);
    setError(null);
    setBusy(true);
    try {
      const fields = readFields(form);
      const dates = generateSchedule(
        fields.first_due_date,
        fields.installment_count,
        fields.due_day,
      );
      if (submitter?.value === "preview") {
        setPreview({ dates, amount: fields.installment_amount });
        return;
      }
      const coClients = coIds.filter((co): co is number => !!co);
      const id = await createContract(db, fields, rules ?? undefined, coClients);
      navigate(`/contracts/${id}`);
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="pagehead">
        <BackButton />
        <h1>{t("create_contract")}</h1>
      </div>
      {error && <p className="flash">{error}</p>}
      {/* What the client was on until now, to write the new terms against. */}
      {previous && (
        <>
          <h2>
            <Link to={`/contracts/${previous.id}`}>{t("previous_contract")}</Link>
          </h2>
          <dl className="facts">
            <div>
              <dt>{t("car_price")}</dt>
              <dd>{formatBaht(previous.car_price)}</dd>
            </div>
            <div>
              <dt>{t("down_payment")}</dt>
              <dd>{formatBaht(previous.down_payment)}</dd>
            </div>
            <div>
              <dt>{t("installment_amount")}</dt>
              <dd>
                {formatBaht(previous.installment_amount)}{" "}
                <small>&times; {previous.installment_count}</small>
              </dd>
            </div>
            <div>
              <dt>{t("first_due_date")}</dt>
              <dd>{formatDate(previous.first_due_date)}</dd>
            </div>
            <div className={previousBalance > 0 ? "owing" : "settled"}>
              <dt>{t("balance")}</dt>
              <dd>{formatBaht(previousBalance)}</dd>
            </div>
          </dl>
        </>
      )}
      <ConfirmForm
        className="form-shell contract-shell"
        id="contract-form"
        onSubmit={onSubmit}
        check={async () => {
          const ok = validMileage(mileageOut);
          setError(ok ? null : t("err_mileage"));
          return ok;
        }}
        // A preview only draws the schedule; it saves nothing.
        skip={(event) => ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "preview"}
      >
        {/* Who and what the contract ties together, kept apart from the money
            terms below: the client on the left, the car on the right, and
            anyone signing alongside them in a card of the same size beneath. */}
        <section className="form-card parties-card">
          <div className="form-section-title">{t("section_parties")}</div>
          <div className="pair picker parties">
            <Picker
              name="client_id"
              label={t("client")}
              icon="users"
              required
              value={clientId}
              onPick={setClientId}
              locked={previous !== null}
              items={clients.map(clientItem)}
            />
            <span className="arrow" aria-hidden="true">
              <Icon name="arrow" size={18} />
            </span>
            <Picker
              name="car_id"
              label={t("car")}
              icon="car"
              required
              value={carId}
              onPick={setCarId}
              locked={previous !== null}
              items={cars.map(carItem)}
            />
            {coIds.map((id, index) => (
              <span className="slot" key={index}>
                <Picker
                  label={t("co_signers")}
                  icon="users"
                  value={id}
                  onPick={(picked) =>
                    setCoIds(coIds.map((old, i) => (i === index ? picked : old)))
                  }
                  items={clients
                    // Nobody signs twice: not the main client, not another row.
                    .filter((c) => c.id === id || (c.id !== clientId && !coIds.includes(c.id)))
                    .map(clientItem)}
                />
                <button
                  type="button"
                  className="drop"
                  aria-label={t("delete")}
                  onClick={() => setCoIds(coIds.filter((_, i) => i !== index))}
                >
                  <Icon name="x" size={13} />
                </button>
              </span>
            ))}
            {car && (
              <div className="mileage-out">
                <MileageField
                  label={t("mileage_out")}
                  optional
                  value={mileageOut}
                  onChange={setMileageOut}
                  unit={car.mileage_unit}
                  last={car.mileage}
                  hint={car.mileage != null ? t("mileage_prefill_hint") : undefined}
                />
              </div>
            )}
            <button type="button" className="ghost add-more" onClick={() => setCoIds([...coIds, null])}>
              <Icon name="plus" size={13} />
              {t("add_co_signer")}
            </button>
          </div>
        </section>

        <section className="form-card terms-card">
          <div className="form-section-title">{t("section_terms")}</div>
          <div className="form-grid">
            <label className="span-4">
              <span>{t("car_price")}</span>
              <span className="input-affix">
                <span className="affix-lead" aria-hidden="true">฿</span>
                <input name="car_price" inputMode="decimal" />
              </span>
            </label>
            <label className="span-4">
              <span>{t("down_payment")}</span>
              <span className="input-affix">
                <span className="affix-lead" aria-hidden="true">฿</span>
                <input
                  name="down_payment"
                  inputMode="decimal"
                  value={downText}
                  onChange={(e) => setDownText(e.target.value)}
                />
              </span>
            </label>
            <label className="span-4">
              <span>
                {t("installment_amount")}
                <span className="req" aria-hidden="true">*</span>
              </span>
              <span className="input-affix">
                <span className="affix-lead" aria-hidden="true">฿</span>
                <input
                  name="installment_amount"
                  inputMode="decimal"
                  value={installmentText}
                  onChange={(e) => setInstallmentText(e.target.value)}
                  required
                />
              </span>
            </label>
            <label className="span-4">
              <span>
                {t("installment_count")}
                <span className="req" aria-hidden="true">*</span>
              </span>
              <span className="input-affix">
                <input
                  name="installment_count"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  value={countText}
                  onChange={(e) => setCountText(e.target.value)}
                  required
                />
                <span className="affix-trail" aria-hidden="true">{t("installment_unit")}</span>
              </span>
            </label>
            <label className="span-8">
              <span>
                {t("first_due_date")}
                <span className="req" aria-hidden="true">*</span>
              </span>
              <DateInput name="first_due_date" required />
            </label>
          </div>

          {installmentsTotal > 0 && (
            <div className="terms-summary" aria-live="polite">
              <span>
                <small>{t("total_installments")}</small>
                <strong>฿{formatBaht(installmentsTotal)}</strong>
              </span>
              {downSatang > 0 && (
                <span>
                  <small>{t("total_with_down")}</small>
                  <strong>฿{formatBaht(installmentsTotal + downSatang)}</strong>
                </span>
              )}
            </div>
          )}

          {rules && (
            <section className="field rules-section">
              <span className="field-head">
                <span>{t("contract_rules")}</span>
                <button
                  type="button"
                  className="ghost edit icon-action"
                  onClick={() => setEditRules(true)}
                  aria-label={t("edit")}
                  title={t("edit")}
                >
                  <Icon name="edit" size={14} />
                </button>
              </span>
              <div className="rules-box">
                <span>{t("rule_grace")}</span>
                <b>{t(rules.graceDays === 1 ? "rule_day" : "rule_days").replace("{n}", String(rules.graceDays))}</b>
                <span>{t("rule_fee")}</span>
                <b>{rules.feePercent}%</b>
                <span>{t("rule_down_fee")}</span>
                <b>{rules.downFeePercent}%</b>
                <span>{t("rule_after")}</span>
                <b>{t("rule_installments").replace("{n}", String(rules.repossessAfter))}</b>
              </div>
            </section>
          )}
        </section>
      </ConfirmForm>
      {/* Outside the contract's form: the rules have a form of their own. */}
      {rules && editRules && (
        <Modal onClose={() => setEditRules(false)}>
          <h2>{t("contract_rules")}</h2>
          <RulesForm
            rules={rules}
            intro={t("rules_this_contract")}
            onSave={async (next) => {
              // Refused here, where it can be fixed, not when the contract is created.
              checkRules(next);
              setRules(next);
              setEditRules(false);
            }}
          />
        </Modal>
      )}
      {/* On the page itself, not inside it: a page slides in when it opens,
          and anything fixed inside a moving block moves with it for that
          moment. The buttons still submit the form above, by its id. */}
      {createPortal(
        <div className="toolbar action-bar">
          <button
            type="submit"
            form="contract-form"
            name="action"
            value="preview"
            className="ghost"
            disabled={busy}
          >
            {t("preview_schedule")}
          </button>
          <button type="submit" form="contract-form" name="action" value="create" disabled={busy}>
            {t("create_contract")}
          </button>
          {/* Changed their mind: the old contract goes back to running, and
              the car with it, as though it had never been flagged. */}
          {previous && (
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={async () => {
                try {
                  await undoRefinance(db, previous.id);
                  navigate(`/contracts/${previous.id}`);
                } catch (e) {
                  setError(errorMessage(e, t));
                }
              }}
            >
              {t("cancel_refinance")}
            </button>
          )}
        </div>,
        document.body,
      )}

      {preview && (
        <>
          <h2>{t("schedule")}</h2>
          <table>
            <thead>
              <tr>
                <th>{t("seq")}</th>
                <th>{t("due_date")}</th>
                <th className="num">{t("amount_due")}</th>
              </tr>
            </thead>
            <tbody>
              {preview.dates.map((due, index) => (
                <tr key={due + index}>
                  <td>{index + 1}</td>
                  <td>{formatDate(due)}</td>
                  <td className="num">{formatBaht(preview.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
