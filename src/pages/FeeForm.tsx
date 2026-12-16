import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ConfirmForm from "../ConfirmForm";
import { errorMessage } from "../errors";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import BackButton from "../BackButton";
import ConfirmButton from "../ConfirmButton";
import { useApp } from "../context";
import { formatDate } from "../dates";
import DateInput from "../DateInput";
import Info from "../Info";
import Modal from "../Modal";
import {
  addFeeSchedulePart,
  ensureDownFee,
  deleteFeePayment,
  deleteFeeSchedulePart,
  feePayments,
  feeSchedule,
  contractLocked,
  contractRuleChanges,
  contractRules,
  getContract,
  getFee,
  saveFee,
  syncContractStatus,
  updateFeeSchedulePart,
  type ContractRow,
  type Fee,
  type FeePayment,
  type FeeSchedulePart,
  type FeeType,
} from "../db";
import {
  coverParts,
  downParts,
  downRules,
  formatBaht,
  rulesOn,
  scheduleFee,
  toSatang,
  todayIso,
  type RuleChange,
} from "../money";
import { payment as validatePayment } from "../validate";
import Icon from "../Icon";

/**
 * What the page shows under its heading. A down payment on file is corrected
 * from its tiles, in a dialog. A locked contract (finished, its car on a newer
 * contract) takes no new fee and no change: with nothing on file there is
 * nothing to show.
 */
export function feeFormView(
  type: FeeType,
  hasFee: boolean,
  editingPart: boolean,
  locked: boolean,
): "down-dialog" | "empty" | "hidden" | "part" | "form" {
  if (type === "down" && hasFee) return "down-dialog";
  if (locked) return hasFee ? "hidden" : "empty";
  return editingPart ? "part" : "form";
}

/**
 * A fee on a contract. Opened as its own page from a link, or handed the
 * contract, the fee type and a way out, when it renders as the body of a
 * dialog on the contract page.
 */
export default function FeeForm({
  contractId: givenContract,
  type: givenType,
  feeId,
  part,
  onDone,
}: {
  contractId?: number;
  type?: FeeType;
  /** The fee to correct, or null for a new one; read from ?fee= when absent. */
  feeId?: number | null;
  /** Editing one half of an insurance record shows only that half; the other
   *  rides along in hidden fields, so saving keeps it as it was. */
  part?: "insurance" | "officer";
  onDone?: () => void;
} = {}) {
  const { db, t } = useApp();
  const navigate = useNavigate();
  const params = useParams();
  const contractId = givenContract ?? Number(params.id);
  const type = givenType ?? (params.type as FeeType);
  /** Back to the contract: the page it came from, or out of the dialog. */
  const done = () => (onDone ? onDone() : navigate(`/contracts/${contractId}`));
  // Present when correcting a fee already recorded.
  const fromLink = Number(useSearchParams()[0].get("fee")) || null;
  const editingId = feeId === undefined ? fromLink : feeId;

  // undefined while loading, null when there is no such contract.
  const [contract, setContract] = useState<ContractRow | null | undefined>();
  const [fee, setFee] = useState<Fee | null>(null);
  // The down payment often arrives in parts, and is late until the last part.
  const [parts, setParts] = useState<FeePayment[]>([]);
  // What the client promised to pay and when. Empty means the whole sum on
  // the fee's own due date.
  const [promised, setPromised] = useState<FeeSchedulePart[]>([]);
  const [ruleChanges, setRuleChanges] = useState<RuleChange[]>([]);
  // A closed contract that cannot reopen: its down payment is shown, not changed.
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One write per click: a second click while the first is in flight would
  // record the money twice.
  const [busy, setBusy] = useState(false);
  // An existing down payment is corrected from its amount tile, in a dialog,
  // so the page opens on the money owed rather than on a form.
  const [editingDown, setEditingDown] = useState(false);
  // Whether the fine is due with the insurance, once the staff have said; and
  // the insurance date as typed, which a locked fine shows.
  const [sameDueChoice, setSameDueChoice] = useState<boolean | null>(null);
  const [dueTyped, setDueTyped] = useState<string | null>(null);
  // The due date and the promised parts that replace it are set together.
  const [editingDue, setEditingDue] = useState(false);
  // Paid in one sum on one date, or split into promised parts: one at a time.
  const [split, setSplit] = useState(false);
  // The promised part being edited in its row.
  const [editingPart, setEditingPart] = useState<number | null>(null);
  // A dialog's error belongs to it: closing it clears the error, or it would
  // linger on the page under a task already left.
  const close = (setOpen: (open: boolean) => void) => {
    setOpen(false);
    setError(null);
  };
  // Read by the confirm dialog, which saves outside the form's own submit.
  const dueForm = useRef<HTMLFormElement>(null);

  const loadParts = useCallback(
    async (feeId: number | null) => {
      setParts(feeId ? await feePayments(db, feeId) : []);
      setPromised(feeId ? await feeSchedule(db, feeId) : []);
    },
    [db],
  );

  useEffect(() => {
    contractRuleChanges(db, contractId).then(setRuleChanges);
    const feeRead = editingId
      ? // A link to another contract's fee, or a fee of another kind, is
        // not this page's to change.
        getFee(db, editingId).then((f) =>
          f && f.contract_id === contractId && f.type === type ? f : null,
        )
      : type === "down"
        // A contract has one down payment, so this page always corrects it
        // rather than adding a second one. Insurance is paid again every year
        // and starts blank.
        ? ensureDownFee(db, contractId)
        : Promise.resolve(null);
    // Read together: the page waits for the contract, so it never shows a
    // locked contract as open, or its fee as missing, before both are known.
    Promise.all([getContract(db, contractId), contractLocked(db, contractId), feeRead]).then(
      ([c, isLocked, f]) => {
        setFee(f);
        loadParts(f?.id ?? null);
        setLocked(isLocked);
        setContract(c ?? null);
      },
    );
  }, [db, contractId, type, editingId, loadParts]);

  if (type !== "down" && type !== "insurance") return <p>{t("not_found")}</p>;
  if (contract === undefined) return <p>{t("loading")}</p>;
  if (contract === null) return <p>{t("not_found")}</p>;

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => ((form.get(key) as string) ?? "").trim();
    setError(null);
    setBusy(true);
    try {
      const today = todayIso();
      // An insurance record may carry only the police fine: a blank insurance
      // sum is stored as 0, and every list skips a 0 insurance.
      const amount = type === "insurance" && !text("amount") ? 0 : toSatang(text("amount"));
      // When the money came in is recorded from the payment drawer, not here:
      // correcting a fee keeps the dates it was paid. A down payment records
      // its dates on the payments below instead.
      const paidOn = type === "insurance" ? (fee?.paid_on ?? null) : null;
      // Only an insurance fee carries the police fine, and it may be blank.
      // The client often settles it on a different day, so it has its own date.
      // A 0 fine is no fine: kept, it would stand unpaid on the contract forever.
      const officerAmount =
        (type === "insurance" && text("officer_amount") && toSatang(text("officer_amount"))) || null;
      const officerPaidOn = officerAmount ? (fee?.officer_paid_on ?? null) : null;
      if (officerAmount) validatePayment(officerAmount, today, today);
      // One of the two must be there; checked on the insurance sum when both are blank.
      if (amount || !officerAmount) validatePayment(amount, today, today);
      await saveFee(
        db,
        contractId,
        {
          type,
          // An existing down payment's date is set from its due date tile.
          due_on: text("due_on") || (fee?.due_on ?? ""),
          paid_on: paidOn,
          amount,
          officer_amount: officerAmount,
          officer_paid_on: officerPaidOn,
          officer_due_on: officerAmount && !sameDue ? text("officer_due_on") || null : null,
          // Notes are kept in the contract's notes drawer now; an old one stays.
          note: fee?.note ?? null,
        },
        fee?.id ?? null,
      );
      await syncContractStatus(db, contractId);
      if (type === "down" && fee) {
        setFee((await getFee(db, fee.id)) ?? null);
        setEditingDown(false);
      } else {
        done();
      }
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  const paid = parts.reduce((sum, p) => sum + p.amount, 0);
  // Of the down payment, how much the agreed parts already cover, and how
  // much is still to be given a date.
  const promisedTotal = promised.reduce((sum, p) => sum + p.amount, 0);
  const unpromised = fee ? fee.amount - promisedTotal : 0;
  const remaining = fee ? fee.amount - paid : 0;
  // Each promised part is judged against its own date, so an arrangement kept
  // to costs nothing. What no part promises is due on the fee's own date.
  const fine = fee
    ? scheduleFee(
        downParts(promised, fee),
        parts,
        contract.closed_on ?? todayIso(),
        (dueOn) => downRules(rulesOn(contractRules(contract), ruleChanges, dueOn)),
      )
    : 0;

  // Adds a promised part, or saves the one being edited.
  const savePromised = async (event: FormEvent<HTMLFormElement>, id?: number) => {
    event.preventDefault();
    if (!fee) return;
    const element = event.currentTarget;
    const form = new FormData(element);
    const text = (key: string) => ((form.get(key) as string) ?? "").trim();
    setError(null);
    setBusy(true);
    try {
      const amount = toSatang(text("promise_amount"));
      if (amount <= 0) throw new Error("err_payment_amount_positive");
      if (id) await updateFeeSchedulePart(db, id, text("promise_due_on"), amount);
      else await addFeeSchedulePart(db, fee.id, text("promise_due_on"), amount);
      await syncContractStatus(db, contractId);
      if (!id) element.reset();
      await loadParts(fee.id);
      if (id) setEditingPart(null);
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  // Paying in full on one date: any promised parts would still decide
  // lateness, so they go once the staff confirm.
  const saveDue = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (!fee || !dueForm.current) return;
    // The confirm button saves without a submit, so the browser hasn't checked
    // the date: an empty or half-typed one would be saved as no date.
    if (!dueForm.current.reportValidity()) return;
    const dueOn = ((new FormData(dueForm.current).get("due_on") as string) ?? "").trim();
    setError(null);
    setBusy(true);
    try {
      await saveFee(db, contractId, { ...fee, due_on: dueOn }, fee.id);
      for (const p of promised) await deleteFeeSchedulePart(db, p.id);
      await syncContractStatus(db, contractId);
      setFee((await getFee(db, fee.id)) ?? null);
      await loadParts(fee.id);
      close(setEditingDue);
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  // The fine is due with the insurance unless unlocked: locked, it shows the
  // insurance's date and stores none of its own.
  // Alone, the fine's date can't follow a date the form isn't showing.
  const sameDue = part === "officer" ? false : (sameDueChoice ?? !fee?.officer_due_on);
  const insuranceDue = dueTyped ?? fee?.due_on ?? todayIso();

  const amountField = (
    <label>
      {/* Beside the police fine, "amount" did not say which of the two it was. */}
      {type === "insurance" ? t("insurance_fee") : t("amount")}
      <input
        name="amount"
        defaultValue={
          fee?.amount ? formatBaht(fee.amount) : type === "down" ? formatBaht(contract.down_payment) : ""
        }
        required={type !== "insurance"}
      />
    </label>
  );

  const feeForm = (
    <ConfirmForm className="stack" key={fee?.id ?? "new"} onSubmit={onSubmit}>
      {/* An insurance fee's due date sits over its own column, beside the fine's. */}
      {type === "down" && !fee && (
        <label>
          {t("due_date")}
          <DateInput name="due_on" defaultValue={todayIso()} required />
        </label>
      )}
      {type === "insurance" ? (
        /* Two fees paid on their own days: each amount keeps the date it was
             paid directly under it, and the two stand side by side. */
        <div className={`fees${part ? " one" : ""}`}>
          {!part && (
            <button
              type="button"
              className={`ghost link-due${sameDue ? " on" : ""}`}
              aria-pressed={sameDue}
              title={t(sameDue ? "officer_due_unlock" : "officer_due_lock")}
              aria-label={t(sameDue ? "officer_due_unlock" : "officer_due_lock")}
              onClick={() => setSameDueChoice(!sameDue)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" />
                <path
                  d={sameDue ? "M5 7V5a3 3 0 0 1 6 0v2" : "M5 7V5a3 3 0 0 1 5.8-1"}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
              </svg>
            </button>
          )}
          <div hidden={part === "officer"}>
            <label>
              {t("due_date")}
              <DateInput
                name="due_on"
                defaultValue={fee?.due_on ?? todayIso()}
                onChange={setDueTyped}
                required
              />
            </label>
            {amountField}
          </div>
          <div hidden={part === "insurance"}>
            <label>
              {t("officer_due_on")}
              {sameDue ? (
                /* The same three-part field as beside it, showing the
                   insurance's date and closed to input while locked. Not
                   named, so the form does not send it. */
                <span className="locked-date" inert>
                  <DateInput key={insuranceDue} name="" defaultValue={insuranceDue} required />
                </span>
              ) : (
                /* Required, so no "clear": an officer fee due with the
                   insurance is what the lock is for. */
                <DateInput
                  name="officer_due_on"
                  defaultValue={fee?.officer_due_on ?? insuranceDue}
                  required
                />
              )}
            </label>
            <label>
              {t("officer_fee")}
              <input
                name="officer_amount"
                defaultValue={fee?.officer_amount != null ? formatBaht(fee.officer_amount) : ""}
              />
            </label>
          </div>
        </div>
      ) : (
        amountField
      )}
      <div className="toolbar">
        <button type="submit" disabled={busy}>
          {t("save")}
        </button>
        {/* One half is edited in its own box, closed by the pop-up's ×. */}
        {!part && (
          <button
            type="button"
            onClick={() =>
              editingDown ? close(setEditingDown) : done()
            }
          >
            {t("cancel")}
          </button>
        )}
      </div>
    </ConfirmForm>
  );

  return (
    <>
      <div className="pagehead">
        {!onDone && <BackButton />}
        <h1>
          {t(type === "down" ? "down_fee" : part === "officer" ? "officer_fee" : "insurance_fee")}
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
      {error && <p className="flash">{error}</p>}
      {{
        "down-dialog": editingDown && (
          <Modal onClose={() => close(setEditingDown)}>
            <h2>{t("down_fee")}</h2>
            {error && <p className="flash">{error}</p>}
            {feeForm}
          </Modal>
        ),
        empty: <p>{t("none_yet")}</p>,
        hidden: null,
        part: (
          <section className="paybox">
            <h2>
              {t("edit")} — {t(part === "officer" ? "officer_fee" : "insurance_fee")}
            </h2>
            {feeForm}
          </section>
        ),
        form: feeForm,
      }[feeFormView(type, fee !== null, part !== undefined, locked)]}
      {type === "down" && fee && editingDue && (
        <Modal
          onClose={() => {
            close(setEditingDue);
            setEditingPart(null);
          }}
        >
          <h2 className="center">{t("due_date")}</h2>
          {error && <p className="flash">{error}</p>}
          <div className="choice">
            <button
              type="button"
              className={split ? "ghost" : ""}
              aria-pressed={!split}
              onClick={() => setSplit(false)}
            >
              {t("pay_in_full")}
            </button>
            <button
              type="button"
              className={split ? "" : "ghost"}
              aria-pressed={split}
              onClick={() => setSplit(true)}
            >
              {t("pay_in_parts")}
            </button>
            {/* The rules in a tip on hover or focus, so the popup stays on the choice. */}
            <Info>{t("promised_hint")}</Info>
          </div>
          {!split && (
            <ConfirmForm className="toolbar" key={fee.due_on} ref={dueForm} onSubmit={saveDue}>
              <DateInput name="due_on" defaultValue={fee.due_on} required />
              {promised.length > 0 ? (
                <ConfirmButton
                  question={t("confirm_pay_in_full")}
                  className=""
                  disabled={busy}
                  onConfirm={() => saveDue()}
                >
                  {t("save")}
                </ConfirmButton>
              ) : (
                <button type="submit" disabled={busy}>
                  {t("save")}
                </button>
              )}
            </ConfirmForm>
          )}
          {split && (
            <>
              {promised.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th>{t("due_date")}</th>
                      <th className="num">{t("amount")}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {promised.map((p) => p.id === editingPart ? (
                      <tr key={p.id}>
                        <td colSpan={3} className="editing">
                          <ConfirmForm className="toolbar" onSubmit={(event) => savePromised(event, p.id)}>
                            <DateInput name="promise_due_on" defaultValue={p.due_on} required />
                            <input
                              name="promise_amount"
                              aria-label={t("amount")}
                              defaultValue={formatBaht(p.amount)}
                              required
                            />
                            <button type="submit" disabled={busy}>
                              {t("save")}
                            </button>
                            <button
                              type="button"
                              className="ghost"
                              onClick={() => close(() => setEditingPart(null))}
                            >
                              {t("cancel")}
                            </button>
                          </ConfirmForm>
                        </td>
                      </tr>
                    ) : (
                      <tr key={p.id}>
                        <td>{formatDate(p.due_on)}</td>
                        <td className="num">{formatBaht(p.amount)}</td>
                        <td className="row-actions">
                          <button
                            type="button"
                            className="ghost icon-action"
                            onClick={() => setEditingPart(p.id)}
                            aria-label={t("edit")}
                            title={t("edit")}
                          >
                            <Icon name="edit" size={15} />
                          </button>
                          <ConfirmButton
                            question={t("confirm_delete_promised")}
                            className="icon-action danger"
                            ariaLabel={t("delete")}
                            confirmLabel={t("delete")}
                            disabled={busy}
                            onConfirm={async () => {
                              setError(null);
                              try {
                                await deleteFeeSchedulePart(db, p.id);
                                await syncContractStatus(db, contractId);
                                await loadParts(fee.id);
                              } catch (e) {
                                setError(errorMessage(e, t));
                              }
                            }}
                          >
                            <Icon name="trash" size={15} />
                          </ConfirmButton>
                        </td>
                      </tr>
                    ))}
                    <tr className="total">
                      <td>{t("total")}</td>
                      <td className="num">{formatBaht(promisedTotal)}</td>
                      <td />
                    </tr>
                    {/* What is still to be given a date, so the next part
                        need not be worked out by hand. */}
                    <tr className="total">
                      <td>{t("left_to_promise")}</td>
                      <td className="num">{formatBaht(unpromised)}</td>
                      <td />
                    </tr>
                  </tbody>
                </table>
              )}
              {/* Keyed on what is left, so after each part the amount offered
                  is the new remainder. */}
              <ConfirmForm className="toolbar" key={`promise-${unpromised}`} onSubmit={(event) => savePromised(event)}>
                <DateInput name="promise_due_on" defaultValue={todayIso()} required />
                <input
                  name="promise_amount"
                  placeholder={t("amount")}
                  defaultValue={unpromised > 0 ? formatBaht(unpromised) : ""}
                  required
                />
                <button type="submit" disabled={busy}>
                  {t("add_promise")}
                </button>
              </ConfirmForm>
            </>
          )}
        </Modal>
      )}
      {type === "down" && fee && (
        <>
          <h2>{t("payments")}</h2>
          <dl className="facts">
            <div className="editable">
              <dt>
                {t("amount")}
                {!locked && (
                  <button
                    type="button"
                    className="ghost edit icon-action"
                    onClick={() => setEditingDown(true)}
                    aria-label={t("edit")}
                    title={t("edit")}
                  >
                    <Icon name="edit" size={14} />
                  </button>
                )}
              </dt>
              <dd>{formatBaht(fee.amount)}</dd>
            </div>
            <div>
              <dt>{t("paid")}</dt>
              <dd>{formatBaht(paid)}</dd>
            </div>
            <div>
              <dt>{t("balance")}</dt>
              <dd>{formatBaht(remaining)}</dd>
            </div>
            <div>
              <dt>{t("late_fee_down")}</dt>
              <dd>{formatBaht(fine)}</dd>
            </div>
            {/* Once parts are promised, each part's own date decides lateness,
                so the tile lists them in place of the single date. */}
            <div className={promised.length > 0 ? "rules" : "editable"}>
              <dt>
                {t("due_date")}
                {!locked && (
                  <button
                    type="button"
                    className="ghost edit icon-action"
                    onClick={() => {
                      setSplit(promised.length > 0);
                      setEditingDue(true);
                    }}
                    aria-label={t("edit")}
                    title={t("edit")}
                  >
                    <Icon name="edit" size={14} />
                  </button>
                )}
              </dt>
              {promised.length > 0 ? (
                <dd>
                  {/* Read like the schedule: green once the money paid reaches
                      a part, red while one past its date is still short. */}
                  {coverParts(promised, paid).map((p) => {
                    const state =
                      p.covered >= p.amount
                        ? "part-paid"
                        : p.due_on < (contract.closed_on ?? todayIso())
                          ? "part-late"
                          : "";
                    return (
                      <Fragment key={p.id}>
                        <span className={state}>{formatDate(p.due_on)}</span>
                        <b className={state}>{formatBaht(p.amount)}</b>
                      </Fragment>
                    );
                  })}
                </dd>
              ) : (
                <dd>{formatDate(fee.due_on)}</dd>
              )}
            </div>
          </dl>

          {parts.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>{t("payment_date")}</th>
                  <th className="num">{t("amount")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {parts.map((p) => (
                  <tr key={p.id}>
                    <td>{formatDate(p.paid_on)}</td>
                    <td className="num">{formatBaht(p.amount)}</td>
                    <td className="row-actions">
                      {!locked && (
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
                              await deleteFeePayment(db, p.id);
                              await syncContractStatus(db, contractId);
                              await loadParts(fee.id);
                            } catch (e) {
                              setError(errorMessage(e, t));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          <Icon name="trash" size={15} />
                        </ConfirmButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </>
  );
}
