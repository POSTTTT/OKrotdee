import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { createPortal } from "react-dom";

import BackButton from "../BackButton";
import Modal from "../Modal";
import { TickBar } from "../TickBar";
import PaymentForm from "./PaymentForm";
import PaymentDrawer from "./PaymentDrawer";
import PaymentHistory from "./PaymentHistory";
import NotesDrawer from "../NotesDrawer";
import FeeForm from "./FeeForm";
import LateFees from "./LateFees";
import { phoneList } from "../phone";
import RulesForm from "../RulesForm";
import ConfirmButton from "../ConfirmButton";
import Menu from "../Menu";
import { MileageDialog, MileageField, MileageRun, readingText, validMileage } from "../Mileage";
import { mileage } from "../validate";
import { useApp } from "../context";
import { formatDate } from "../dates";
import {
  addContractNote,
  contractNotes,
  deleteContractNote,
  updateContractNote,
  cancelContract,
  chainPosition,
  contractCoClients,
  contractFees,
  contractLocked,
  deleteFee,
  saveFee,
  contractRuleChanges,
  contractRules,
  downFeeFine,
  feePayments,
  feeSchedule,
  getCar,
  getContract,
  installmentsFor,
  lateFeePayments,
  removeContractCoClient,
  overdueRow,
  refinanceContract,
  refinancedInto,
  refinancedOn,
  repossessContract,
  setContractRules,
  syncContractStatus,
  type Car,
  type Client,
  type Fee,
  type FeeSchedulePart,
  type ContractRow,
  type InstallmentRow,
} from "../db";
import {
  contractFlag,
  downPartsOwing,
  formatBaht,
  installmentState,
  lateCount,
  lateFee,
  outstanding,
  overdueCount,
  rulesOn,
  todayIso,
  type RuleChange,
} from "../money";
import Icon from "../Icon";

export default function ContractDetail() {
  // The installment whose payments are open in the dialog, if any. Recording
  // money should not cost the staff their place in a 72-row schedule.
  const [paying, setPaying] = useState<number | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [history, setHistory] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [noteCount, setNoteCount] = useState(0);
  const [islandExpanded, setIslandExpanded] = useState(false);
  const prevNoteCount = useRef(0);
  const [noteBump, setNoteBump] = useState(false);
  // The down payment and the two late fees open over the contract, like a
  // payment does, rather than as pages of their own.
  const [panel, setPanel] = useState<"down" | "installment" | "late-down" | null>(null);
  // An insurance fee opens the same way: a new one, or the one at this id.
  const [insurance, setInsurance] = useState<number | "new" | null>(null);
  // Which half of the record the form shows; a new record shows both.
  const [feePart, setFeePart] = useState<"insurance" | "officer">();
  const openInsurance =
    (which: number | "new", part?: "insurance" | "officer") =>
    (event: { preventDefault(): void }) => {
      event.preventDefault();
      setInsurance(which);
      setFeePart(part);
    };
  const open = (which: NonNullable<typeof panel>) => (event: { preventDefault(): void }) => {
    event.preventDefault();
    setPanel(which);
  };
  const { db, t } = useApp();
  const navigate = useNavigate();
  const contractId = Number(useParams().id);
  // undefined while loading, null when there is no such contract.
  const [contract, setContract] = useState<ContractRow | null | undefined>();
  const [installments, setInstallments] = useState<InstallmentRow[]>([]);
  const [fees, setFees] = useState<Fee[]>([]);
  // The two late fees are owed on different amounts and paid off separately.
  const [lateFeePaid, setLateFeePaid] = useState(0);
  const [downFinePaid, setDownFinePaid] = useState(0);
  const [downFine, setDownFine] = useState(0);
  const [downPaid, setDownPaid] = useState(0);
  // The parts the client promised for the down payment, if it was split.
  const [downSchedule, setDownSchedule] = useState<FeeSchedulePart[]>([]);
  // Everyone signing alongside the main client, and the pool to add from.
  const [coClients, setCoClients] = useState<Client[]>([]);
  const [showCo, setShowCo] = useState(false);
  const [editRules, setEditRules] = useState(false);
  const [car, setCar] = useState<Car | undefined>();
  // The odometer typed into the question that ends the contract.
  const [endMileage, setEndMileage] = useState("");
  // The pop-up for a return reading left for later, or a car never read.
  const [recording, setRecording] = useState(false);
  const [ruleChanges, setRuleChanges] = useState<RuleChange[]>([]);
  // The contract written to replace this one, when it was refinanced, and the
  // day that happened.
  const [successor, setSuccessor] = useState<ContractRow | undefined>();
  const [refinancedDate, setRefinancedDate] = useState<string | null>(null);
  // Which contract of the run this one is, counting from the deal as signed.
  const [place, setPlace] = useState(1);
  // Finished, with the car gone on to a newer contract: it can never take money
  // again, so nothing that would leave money owing on it is offered.
  const [locked, setLocked] = useState(false);

  // What each row of the schedule held when last read, so the rows a payment
  // just changed can be shown to the staff for a moment.
  const seen = useRef<{ contractId: number; rows: Map<number, string> } | null>(null);
  const [changed, setChanged] = useState<Set<number>>(new Set());

  const load = useCallback(async () => {
    const found = await getContract(db, contractId);
    const rows = await installmentsFor(db, contractId);
    const sig = (i: (typeof rows)[number]) => `${i.paid_total}|${i.late_fee}|${i.carried_out}`;
    const before = seen.current?.contractId === contractId ? seen.current.rows : null;
    if (before) {
      setChanged(new Set(rows.filter((i) => before.has(i.id) && before.get(i.id) !== sig(i)).map((i) => i.id)));
    }
    seen.current = { contractId, rows: new Map(rows.map((i) => [i.id, sig(i)])) };
    setInstallments(rows);
    const feeRows = await contractFees(db, contractId);
    setFees(feeRows);
    const down = feeRows.find((f) => f.type === "down");
    setDownPaid(
      down ? (await feePayments(db, down.id)).reduce((sum, p) => sum + p.amount, 0) : 0,
    );
    setDownSchedule(down ? await feeSchedule(db, down.id) : []);
    const nextNotes = (await contractNotes(db, contractId)).length;
    if (prevNoteCount.current > 0 && nextNotes > prevNoteCount.current) {
      setNoteBump(false);
      requestAnimationFrame(() => setNoteBump(true));
    }
    prevNoteCount.current = nextNotes;
    setNoteCount(nextNotes);
    const total = (rows: { amount: number }[]) => rows.reduce((sum, r) => sum + r.amount, 0);
    setLateFeePaid(total(await lateFeePayments(db, contractId, "installment")));
    setDownFinePaid(total(await lateFeePayments(db, contractId, "down")));
    // A closed contract stops counting late on the day it closed.
    setDownFine(await downFeeFine(db, contractId, found?.closed_on ?? todayIso()));
    setRuleChanges(await contractRuleChanges(db, contractId));
    setCoClients(await contractCoClients(db, contractId));
    setSuccessor(await refinancedInto(db, contractId));
    setRefinancedDate(await refinancedOn(db, contractId));
    setPlace(await chainPosition(db, contractId));
    setLocked(await contractLocked(db, contractId));
    if (found) setCar(await getCar(db, found.car_id));
    // Last, so the page first shows with every figure in place: set first, it
    // drew once per read, and the bar's status changed width as they came in.
    setContract(found ?? null);
  }, [db, contractId]);

  useEffect(() => {
    load();
  }, [load]);

  if (contract === undefined) return <p>{t("loading")}</p>;
  if (contract === null) return <p>{t("not_found")}</p>;

  // One drawer at a time: each takes the same strip beside the page. The one it
  // replaces is closed as its own close button would, reading the page again.
  const openDrawer = (which: "notes" | "history" | "pay") => {
    if (notesOpen || history || drawer) load();
    setNotesOpen(which === "notes");
    setHistory(which === "history");
    setDrawer(which === "pay");
  };

  // Ending a contract asks for the odometer, in the same question.
  const unit = contract.mileage_unit ?? "km";
  // Nothing was read for this contract, as on every one closed before readings
  // were kept: its card shows what the car's own record says, named as that.
  const unread =
    contract.mileage_out == null && contract.mileage_in == null && !contract.mileage_skipped;
  const askMileage = (stays: boolean) => ({
    onOpen: () => setEndMileage(""),
    blocked: !validMileage(endMileage),
    extra: (
      <div className="form-shell mileage-ask">
        <MileageField
          label={t(stays ? "mileage_now" : "mileage_return")}
          optional
          value={endMileage}
          onChange={setEndMileage}
          unit={unit}
          last={contract.mileage_out ?? car?.mileage}
          sinceOut={contract.mileage_out != null}
          hint={t(stays ? "mileage_now_hint" : "mileage_return_hint")}
        />
      </div>
    ),
  });

  const today = todayIso();
  // Each installment is fined under the rules of the day it fell due; the
  // repossession warning follows the rules in force today.
  const rulesFor = (date: string) => rulesOn(contractRules(contract), ruleChanges, date);
  const rules = rulesFor(today);
  // The down payment has its own block on this row, so it is not listed with
  // the other fees below.
  const downFee = fees.find((f) => f.type === "down");
  const downCharged = downFee?.amount ?? contract.down_payment;
  const downOwing = downCharged - downPaid;

  // One record holds an insurance fee, its police fine, or both: each table
  // lists only its own half, and a 0 insurance means the record has none.
  const insuranceFees = fees.filter((f) => f.type !== "down");
  const insuranceRows = insuranceFees.filter((f) => f.amount > 0);
  // A 0 fine, saved before 0 counted as none, is no fine either.
  const officerFees = insuranceFees.filter(
    (f): f is typeof f & { officer_amount: number } => Boolean(f.officer_amount),
  );
  // Deleting one half keeps the other: the record goes only when nothing is left on it.
  const removeHalf = async (f: (typeof fees)[number], half: "insurance" | "officer") => {
    const other = half === "insurance" ? Boolean(f.officer_amount) : f.amount > 0;
    if (!other) await deleteFee(db, f.id);
    else
      await saveFee(
        db,
        contractId,
        half === "insurance"
          ? { ...f, amount: 0, paid_on: null }
          : { ...f, officer_amount: null, officer_paid_on: null, officer_due_on: null },
        f.id,
      );
    await syncContractStatus(db, contractId);
    await load();
  };
  const feeActions = (f: (typeof fees)[number], half: "insurance" | "officer") => (
    <td className="row-actions">
      {!locked && (
        <>
          <Link
            className="button icon-action ghost"
            to={`/contracts/${contract.id}/fees/${f.type}?fee=${f.id}`}
            onClick={openInsurance(f.id, half)}
            aria-label={t("edit")}
            title={t("edit")}
          >
            <Icon name="edit" size={15} />
          </Link>
          <ConfirmButton
            question={t("confirm_delete_fee")}
            className="icon-action danger"
            ariaLabel={t("delete")}
            confirmLabel={t("delete")}
            onConfirm={() => removeHalf(f, half)}
          >
            <Icon name="trash" size={15} />
          </ConfirmButton>
        </>
      )}
    </td>
  );


  // A settled installment is judged by the day it was paid; one still owing
  // keeps counting against today, so the number climbs until it is paid, or
  // until the day the contract closed, when everything on it stopped.
  const asOf = contract.closed_on ?? today;
  const lateTimes = (i: InstallmentRow) =>
    lateCount(
      i.due_date,
      outstanding(i.amount_due, i.late_fee, i.paid_total) > 0 ? asOf : (i.last_paid_on ?? asOf),
      rulesFor(i.due_date),
    );
  const lateTotal = installments.reduce((sum, i) => sum + lateTimes(i), 0);
  const lateFeeTotal = installments.reduce(
    (sum, i) => sum + lateFee(i.amount_due, lateTimes(i), rulesFor(i.due_date)),
    0,
  );
  const overdueInstallments = installments.filter(
    (i) => i.due_date < today && outstanding(i.amount_due, i.late_fee, i.paid_total) > 0,
  );
  // The down payment can be late too, on its own or part by part.
  const downParts = downPartsOwing(downSchedule, downFee, downPaid);
  const overdueDown = downParts.filter((p) => p.due_on < today);
  // Insurance and its fine are owed on their own dates, paid whole or not at all.
  const overdueInsurance = insuranceRows
    .filter((f) => !f.paid_on && f.due_on < today)
    .map((f) => f.amount);
  const overdueOfficer = officerFees
    .filter((f) => !f.officer_paid_on && (f.officer_due_on ?? f.due_on) < today)
    .map((f) => f.officer_amount);
  // Beside the months, what else is late, by name.
  const overdueFeeNames = [
    ...(overdueDown.length > 0 ? [t("down_payment")] : []),
    ...(overdueInsurance.length > 0 ? [t("insurance_fee")] : []),
    ...(overdueOfficer.length > 0 ? [t("officer_fee")] : []),
  ];
  const anyOverdue = overdueInstallments.length > 0 || overdueFeeNames.length > 0;
  // A late down payment or insurance reads as overdue, but only installments
  // count toward repossession.
  const installmentFlag = contractFlag(overdueCount(installments.map(overdueRow), today), rules);
  const flag = installmentFlag === "OK" && overdueFeeNames.length > 0 ? "OVERDUE" : installmentFlag;
  const overdueOwing =
    overdueInstallments.reduce(
      (sum, i) => sum + outstanding(i.amount_due, i.late_fee, i.paid_total),
      0,
    ) +
    overdueDown.reduce((sum, p) => sum + p.balance, 0) +
    [...overdueInsurance, ...overdueOfficer].reduce((sum, amount) => sum + amount, 0);

  return (
    <>
      <div className="pagehead record">
        <BackButton />
        {/* A contract is one client tied to one car: show the tie, and let each
            side be the way through to its own record. */}
        <h1 className="pair">
          {/* Whoever signed alongside the client stands to their left, one
              press away from their details. */}
          {coClients.length > 0 && (
            <button type="button" className="cosign" onClick={() => setShowCo(true)}>
              <span className="role">{t("co_signers")}</span>
              <span className="count">{coClients.length}</span>
            </button>
          )}
          <Link className="party" to={`/clients/${contract.client_id}`}>
            <span className="role">{t("client")}</span>
            {contract.first_name} {contract.last_name}
          </Link>
          <span className="arrow" aria-hidden="true">
              <Icon name="arrow" />
            </span>
          <Link className="party" to={`/cars/${contract.car_id}`}>
            <span className="role">{t("car")}</span>
            <span>
              {contract.brand} {contract.series ?? ""}
            </span>
            {contract.plate_number && (
              <span className="sub">
                <span className="plate-badge">{contract.plate_number}</span>
              </span>
            )}
          </Link>
        </h1>
        <span className="actions">
          {/* Both ends of a refinancing, so either contract leads to the other. */}
          {contract.refinanced_from && (
            <Link className="button" to={`/contracts/${contract.refinanced_from}`}>
              {t("previous_contract")}
            </Link>
          )}
          {successor && (
            <Link className="button" to={`/contracts/${successor.id}`}>
              {t("next_contract")}
            </Link>
          )}
          {/* The ways a running contract ends, under one button: each is rare,
              and three loud buttons in the head read as the page's purpose. */}
          {contract.status === "active" && (
            <Menu label={<>{t("contract_actions")} <Icon name="down" size={14} /></>}>
              {/* The client keeps the car and starts again on new terms: this
                  contract closes and the next one is written from it. */}
              <ConfirmButton
                question={t("confirm_refinance")}
                className=""
                confirmLabel={t("refinance")}
                {...askMileage(true)}
                onConfirm={async () => {
                  await refinanceContract(db, contract.id, mileage(endMileage));
                  navigate(`/contracts/new?from=${contract.id}`);
                }}
              >
                <Icon name="refresh" size={15} />
                {t("refinance")}
              </ConfirmButton>
              <ConfirmButton
                question={t("confirm_repossess")}
                className="danger"
                confirmLabel={t("mark_repossessed")}
                {...askMileage(false)}
                onConfirm={async () => {
                  await repossessContract(db, contract.id, mileage(endMileage));
                  await load();
                }}
              >
                <Icon name="truck" size={15} />
                {t("mark_repossessed")}
              </ConfirmButton>
              {/* Cancelling is the rarer, quieter of the two endings. */}
              <ConfirmButton
                question={t("confirm_cancel")}
                className="ghost"
                confirmLabel={t("cancel_contract")}
                {...askMileage(false)}
                onConfirm={async () => {
                  await cancelContract(db, contract.id, mileage(endMileage));
                  await load();
                }}
              >
                <Icon name="x" size={15} />
                {t("cancel_contract")}
              </ConfirmButton>
            </Menu>
          )}
          {/* Refinancing flags the contract before the new one is written, so
              coming back here without finishing must lead to the form again. */}
          {contract.status === "refinanced" && !successor && (
            <Link className="button" to={`/contracts/new?from=${contract.id}`}>
              {t("continue_refinance")}
            </Link>
          )}
        </span>
      </div>
      <div className="subhead">
        {/* Two contracts on the same car and client read alike: the number
            says which one this is, and the day says when it gave way. */}
        <span className={`tag ${contract.status}`}>
          {t(contract.status)}
          {(contract.refinanced_from || successor) && <b> #{place}</b>}
          {refinancedDate && ` - ${formatDate(refinancedDate)}`}
        </span>
        {contract.status === "active" && <span className={`tag ${flag}`}>{t(flag)}</span>}
      </div>
      <dl className="facts">
        <div className="stacked">
          <div>
            <dt>{t("car_price")}</dt>
            <dd>{formatBaht(contract.car_price)}</dd>
          </div>
          <div>
            <dt className="with-count">
              {t("installment_amount")}
              <span>
                {installments.filter((i) => outstanding(i.amount_due, i.late_fee, i.paid_total) <= 0).length}
                /{installments.length}
              </span>
            </dt>
            <dd>
              {formatBaht(contract.installment_amount)} <small>&times; {contract.installment_count}</small>
            </dd>
            {installments.length > 0 && (() => {
              const paidN = installments.filter(
                (i) => outstanding(i.amount_due, i.late_fee, i.paid_total) <= 0,
              ).length;
              const lateN = installments.filter(
                (i) =>
                  i.due_date < asOf &&
                  outstanding(i.amount_due, i.late_fee, i.paid_total) > 0,
              ).length;
              const slots = Math.min(16, Math.max(8, installments.length));
              return (
                <dd className="sub fact-ticks">
                  <TickBar
                    total={slots}
                    filled={Math.round((paidN / installments.length) * slots)}
                    late={lateN > 0 ? Math.max(1, Math.round((lateN / installments.length) * slots)) : 0}
                    tone="good"
                    label={t("progress")}
                  />
                </dd>
              );
            })()}
          </div>
        </div>
        <div className="stacked">
          <div className={downOwing <= 0 ? "settled" : "owing"}>
            <dt>{t("down_payment")}</dt>
            <dd>
              <Link to={`/contracts/${contract.id}/fees/down`} onClick={open("down")}>{formatBaht(downCharged)}</Link>
            </dd>
            <dd className="sub">
              {downOwing > 0 ? `${t("balance")} ${formatBaht(downOwing)}` : t("PAID")}
            </dd>
          </div>
          <div className={contract.mileage_skipped ? "waiting" : ""}>
            <dt>{t("mileage")}</dt>
            <dd>
              {unread && car?.mileage != null ? (
                readingText(car.mileage, t(unit))
              ) : (
                <MileageRun out={contract.mileage_out} back={contract.mileage_in} unit={unit} stacked />
              )}
            </dd>
            {unread && car?.mileage != null ? (
              <dd className="sub">{t("mileage_of_car")}</dd>
            ) : unread || contract.mileage_skipped ? (
              <dd className="sub">
                {t(unread ? "mileage_none" : "mileage_skipped")} ·{" "}
                <button type="button" className="linklike" onClick={() => setRecording(true)}>
                  {t("mileage_record")}
                </button>
              </dd>
            ) : (
              contract.status === "active" &&
              contract.mileage_out != null && <dd className="sub">{t("mileage_with_client")}</dd>
            )}
          </div>
        </div>
        {/* Installment fines first; the down payment's fine below them. */}
        <div className="stacked">
          <div>
            <dt className="with-count">
              {t("late_fee_installments")}
              <span>
                {t("late_total")} <b>{lateTotal}</b>
              </span>
            </dt>
            <dd>
              <Link to={`/contracts/${contract.id}/late-fees/installment`} onClick={open("installment")}>
                {formatBaht(lateFeeTotal - lateFeePaid)}
              </Link>
            </dd>
            {lateFeePaid > 0 && (
              <dd className="sub">
                {t("paid")} {formatBaht(lateFeePaid)}
              </dd>
            )}
          </div>
          <div>
            <dt>{t("late_fee_down")}</dt>
            <dd>
              <Link to={`/contracts/${contract.id}/late-fees/down`} onClick={open("late-down")}>
                {formatBaht(downFine - downFinePaid)}
              </Link>
            </dd>
          </div>
        </div>
        <div className="rules">
          <dt>
            {t("contract_rules")}
            {!locked && (
              <button
                type="button"
                className="ghost edit icon-action"
                onClick={() => setEditRules(true)}
                aria-label={t("edit")}
                title={t("edit")}
              >
                <Icon name="edit" size={14} />
              </button>
            )}
          </dt>
          <dd>
            <span>{t("rule_grace")}</span>
            <b>{t(rules.graceDays === 1 ? "rule_day" : "rule_days").replace("{n}", String(rules.graceDays))}</b>
            <span>{t("rule_fee")}</span>
            <b>{rules.feePercent}%</b>
            <span>{t("rule_down_fee")}</span>
            <b>{rules.downFeePercent}%</b>
            <span>{t("rule_after")}</span>
            <b>{t("rule_installments").replace("{n}", String(rules.repossessAfter))}</b>
          </dd>
        </div>
      </dl>

      {recording && car && (
        <MileageDialog
          car={car}
          // With no return left to fill in, the reading is the car's own.
          contract={contract.mileage_skipped ? contract : undefined}
          onClose={() => setRecording(false)}
          onSaved={load}
        />
      )}
      {/* One record holds both fees, but each is paid and falls due on its own,
          so each gets its own table, side by side in one frame. Edit opens the
          record; delete takes away only that table's half. A closed contract
          with none has nothing to show and nothing to add, so no heading. */}
      {(!locked || insuranceFees.length > 0) && (
        <h2 className="with-action">
          {t("insurance_and_officer")}
          {!locked && (
            <Link
              className="button add icon-action"
              to={`/contracts/${contract.id}/fees/insurance`}
              onClick={openInsurance("new")}
              aria-label={t("insurance_fee")}
              title={t("insurance_fee")}
            >
              <Icon name="plus" size={15} />
            </Link>
          )}
        </h2>
      )}
      {insuranceFees.length > 0 && (
        <div className="scroll short split-tables">
          {insuranceRows.length > 0 && (
            <div>
              <table>
                <thead>
                  <tr>
                    <th>{t("due_date")}</th>
                    <th className="num">{t("insurance_fee")}</th>
                    <th>{t("status")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {insuranceRows.map((f) => (
                    <tr
                      key={f.id}
                      className={locked ? undefined : "clickable"}
                      onClick={locked ? undefined : openInsurance(f.id, "insurance")}
                    >
                      <td>{formatDate(f.due_on)}</td>
                      <td className="num">{formatBaht(f.amount)}</td>
                      <td>
                        {f.paid_on ? (
                          <span className="tag PAID">{t("paid")} {formatDate(f.paid_on)}</span>
                        ) : (
                          <span className="tag unpaid">{t("unpaid")}</span>
                        )}
                      </td>
                      {feeActions(f, "insurance")}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {officerFees.length > 0 && (
            <div>
              <table>
                <thead>
                  <tr>
                    <th>{t("due_date")}</th>
                    <th className="num">{t("officer_fee")}</th>
                    <th>{t("status")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {officerFees.map((f) => (
                    <tr
                      key={f.id}
                      className={locked ? undefined : "clickable"}
                      onClick={locked ? undefined : openInsurance(f.id, "officer")}
                    >
                      <td>{formatDate(f.officer_due_on ?? f.due_on)}</td>
                      <td className="num">{formatBaht(f.officer_amount)}</td>
                      <td>
                        {f.officer_paid_on ? (
                          <span className="tag PAID">{t("paid")} {formatDate(f.officer_paid_on)}</span>
                        ) : (
                          <span className="tag unpaid">{t("unpaid")}</span>
                        )}
                      </td>
                      {feeActions(f, "officer")}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <h2>{t("schedule")}</h2>
      <div className="scroll">
        <table>
        <thead>
          <tr>
            <th>{t("seq")}</th>
            <th>{t("due_date")}</th>
            <th className="num">{t("amount_due")}</th>
            <th>{t("payment_date")}</th>
            <th className="num">{t("balance")}</th>
            <th>{t("status")}</th>
          </tr>
        </thead>
        <tbody>
          {installments.map((i) => {
            // An overpayment reads as a minus here, the amount taken off the next ones.
            const balance =
              outstanding(i.amount_due, i.late_fee, i.paid_total) - (i.carried_out ?? 0);
            const state = installmentState(
              i.amount_due,
              i.late_fee,
              i.paid_total,
              i.due_date,
              asOf,
            );
            return (
              <tr
                key={i.id}
                className={`${locked ? "" : "clickable"}${changed.has(i.id) ? " just-changed" : ""}`}
                onClick={locked ? undefined : () => setPaying(i.id)}
                // Once seen, gone: the same row changing again shows again.
                onAnimationEnd={() => changed.size && setChanged(new Set())}
              >
                <td>{i.seq}</td>
                <td>{formatDate(i.due_date)}</td>
                <td className="num">{formatBaht(i.amount_due)}</td>
                <td>{i.last_paid_on ? formatDate(i.last_paid_on) : ""}</td>
                <td className="num">{formatBaht(balance)}</td>
                <td>
                  <span className="tags">
                    <span className={`tag ${state}`}>{t(state)}</span>
                    {lateTimes(i) > 0 && (
                      <span className="tag OVERDUE">
                        {t("overdue")} &times;{lateTimes(i)}
                      </span>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
          </tbody>
        </table>
      </div>

      {editRules && (
        <Modal onClose={() => setEditRules(false)}>
          <h2>{t("contract_rules")}</h2>
          <RulesForm
            rules={rules}
            startsOn={today}
            onSave={async (next, startsOn) => {
              await setContractRules(db, contract.id, next, startsOn ?? today);
              await syncContractStatus(db, contractId);
              setEditRules(false);
              await load();
            }}
          />
        </Modal>
      )}
      {showCo && (
        <Modal onClose={() => setShowCo(false)}>
          <h2>{t("co_signers")}</h2>
          <ul className="parties">
            {coClients.map((c) => (
              <li key={c.id}>
                <Link to={`/clients/${c.id}`}>
                  <span className="name">
                    {c.first_name} {c.last_name}
                    {c.nickname && <small> ({c.nickname})</small>}
                  </span>
                  <span className="sub">
                    {[...phoneList(c.phone), c.address, c.lo_work].filter(Boolean).join(" · ")}
                  </span>
                </Link>
                {!locked && (
                  <ConfirmButton
                    question={t("confirm_remove_co_client")}
                    className="icon-action danger"
                    ariaLabel={t("delete")}
                    confirmLabel={t("delete")}
                    onConfirm={async () => {
                      await removeContractCoClient(db, contract.id, c.id);
                      setShowCo(false);
                      await load();
                    }}
                  >
                    <Icon name="trash" size={15} />
                  </ConfirmButton>
                )}
              </li>
            ))}
          </ul>
        </Modal>
      )}

      {/* The same bar as the contract form's, on the page itself for the same
          reason: nothing fixed inside a page that slides in. */}
      {createPortal(
        <div className="toolbar action-bar">
          {contract.status === "active" && (
            <>
              <button
                type="button"
                className={`island-status${islandExpanded ? " expanded" : ""}${anyOverdue ? " warn" : " good"}`}
                aria-expanded={islandExpanded}
                onClick={() => setIslandExpanded((v) => !v)}
              >
                <span className="island-dot" aria-hidden="true" />
                <span className="island-main">
                  {overdueInstallments.length > 0
                    ? [`${t("OVERDUE")} × ${overdueInstallments.length}`, ...overdueFeeNames].join(" + ")
                    : overdueFeeNames.length === 1 && overdueDown.length > 0
                      ? t("down_payment_overdue")
                      : overdueFeeNames.length > 0
                        ? `${t("OVERDUE")} · ${overdueFeeNames.join(" + ")}`
                        : t("OK")}
                </span>
                <span className="island-extra">
                  <span>
                    {overdueOwing > 0
                      ? `· ${t("balance")} ${formatBaht(overdueOwing)}`
                      : `· ${installments.filter((i) => outstanding(i.amount_due, i.late_fee, i.paid_total) <= 0).length}/${installments.length}`}
                  </span>
                </span>
              </button>
              <span className="action-sep" aria-hidden="true" />
            </>
          )}
          <button className="ghost" onClick={() => openDrawer("notes")}>
            <Icon name="note" size={15} />
            {t("notes")}
            {noteCount > 0 && (
              <span
                className={`note-count${noteBump ? " bump" : ""}`}
                onAnimationEnd={() => setNoteBump(false)}
              >
                {noteCount}
              </span>
            )}
          </button>
          <button className="ghost" onClick={() => openDrawer("history")}>
            <Icon name="history" size={15} />
            {t("payment_history")}
          </button>
          {/* Only a running contract takes money. */}
          {contract.status === "active" && (
            <>
              <span className="action-sep" aria-hidden="true" />
              <button onClick={() => openDrawer("pay")}>
                <Icon name="wallet" size={15} />
                {t("record_payment")}
              </button>
            </>
          )}
        </div>,
        document.body,
      )}
      {insurance !== null && (
        <Modal
          onClose={() => {
            setInsurance(null);
            load();
          }}
        >
          <FeeForm
            contractId={contract.id}
            type="insurance"
            feeId={insurance === "new" ? null : insurance}
            part={feePart}
            onDone={() => {
              setInsurance(null);
              load();
            }}
          />
        </Modal>
      )}
      {panel && (
        <Modal
          onClose={() => {
            setPanel(null);
            load();
          }}
        >
          {panel === "down" ? (
            <FeeForm
              contractId={contract.id}
              type="down"
              onDone={() => {
                setPanel(null);
                load();
              }}
            />
          ) : (
            <LateFees
              contractId={contract.id}
              kind={panel === "late-down" ? "down" : "installment"}
              onDone={() => {
                setPanel(null);
                load();
              }}
            />
          )}
        </Modal>
      )}
      {notesOpen && (
        <Modal
          className="drawer"
          onClose={() => {
            setNotesOpen(false);
            load();
          }}
        >
          <NotesDrawer
            load={() => contractNotes(db, contract.id)}
            save={(fields, id) =>
              id ? updateContractNote(db, id, fields) : addContractNote(db, contract.id, fields)
            }
            onChange={load}
            remove={(id) => deleteContractNote(db, id)}
            pins={{
              seqs: installments.map((i) => i.seq),
              downDates:
                downSchedule.length > 0
                  ? downSchedule.map((p) => p.due_on)
                  : downFee
                    ? [downFee.due_on]
                    : [],
            }}
          />
        </Modal>
      )}
      {history && (
        <Modal className="drawer" onClose={() => setHistory(false)}>
          <PaymentHistory contractId={contract.id} onChange={load} locked={locked} />
        </Modal>
      )}
      {drawer && contract.status === "active" && (
        <Modal
          className="drawer"
          onClose={() => {
            setDrawer(false);
            load();
          }}
        >
          <PaymentDrawer
            contractId={contract.id}
            installments={installments
              .map((row) => ({
                row,
                balance: outstanding(row.amount_due, row.late_fee, row.paid_total) - (row.carried_out ?? 0),
              }))
              .filter((i) => i.balance > 0)}
            fees={fees}
            downOwing={downOwing}
            downParts={downParts}
            onPartlySaved={load}
            lateOwing={{ installment: lateFeeTotal - lateFeePaid, down: downFine - downFinePaid }}
            onDone={() => {
              setDrawer(false);
              load();
            }}
          />
        </Modal>
      )}

      {paying !== null && (
        <Modal
          onClose={() => {
            setPaying(null);
            load();
          }}
        >
          <PaymentForm
            installmentId={paying}
            onDone={() => {
              setPaying(null);
              load();
            }}
          />
        </Modal>
      )}
    </>
  );
}
