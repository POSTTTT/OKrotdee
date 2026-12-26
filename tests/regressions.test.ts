import { describe, expect, it } from "vitest";

import {
  addFeePayment,
  addFeeSchedulePart,
  addPayment,
  collectedBetween,
  contractFees,
  contractLocked,
  contractProgress,
  createCar,
  createClient,
  createContract,
  deleteFee,
  deleteFeePayment,
  deleteLateFeePayment,
  deletePaidEntry,
  ensureDownFee,
  feePayments,
  getContract,
  installmentsFor,
  lateFeePayments,
  paymentHistory,
  saveFee,
  saveLateFeePayment,
  setCarStatus,
  setContractRules,
  syncContractStatus,
  type Db,
} from "../src/db";
import { DEFAULT_RULES, todayIso } from "../src/money";
import { memoryDb } from "./helpers";

const CLIENT = {
  first_name: "Somchai",
  last_name: "Jaidee",
  nickname: null,
  thai_id: null,
  passport_no: null,
  phone: null,
  address: null,
  lo_work: null,
  note: null,
};

const CAR = {
  brand: "Toyota",
  series: "Vios",
  model_year: 2020,
  color: null,
  plate_number: "1กก1234",
  registration_no: null,
  chassis_no: null,
  mileage: null,
  mileage_unit: "km" as const,
  cost_price: null,
  asking_price: null,
  insurance_expires_on: null,
  note: null,
};

const CONTRACT = {
  client_id: 1,
  car_id: 1,
  car_price: 60000000,
  down_payment: 10000000,
  installment_amount: 3000000,
  installment_count: 6,
  due_day: 15,
  first_due_date: "2026-01-15",
  note: null,
};

async function seeded(): Promise<Db> {
  const db = memoryDb();
  await createClient(db, CLIENT);
  await createCar(db, CAR);
  return db;
}

const INSURANCE = {
  type: "insurance" as const,
  due_on: "2026-01-01",
  paid_on: null,
  amount: 500000,
  officer_amount: 100000,
  officer_paid_on: null,
  note: null,
};

describe("H1 collectedBetween counts every kind of money", () => {
  it("adds fees, the down payment and late fees to the installments", async () => {
    const db = await seeded();
    const id = await createContract(db, CONTRACT);
    const [first] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-03-05", 3000000, null, null);
    await saveLateFeePayment(db, id, "installment", { paid_on: "2026-03-05", amount: 900000, note: null });
    await saveLateFeePayment(db, id, "down", { paid_on: "2026-03-06", amount: 10000, note: null });
    const down = (await ensureDownFee(db, id))!;
    await addFeePayment(db, down.id, "2026-03-07", 2000000);
    await saveFee(db, id, { ...INSURANCE, paid_on: "2026-03-08", officer_paid_on: "2026-03-09" });
    // Outside the month: not counted.
    await addPayment(db, first.id, "2026-02-28", 1, null, null);

    expect(await collectedBetween(db, "2026-03-01", "2026-03-31")).toBe(
      3000000 + 900000 + 10000 + 2000000 + 500000 + 100000,
    );
    // The same money the payment history lists for the month.
    const listed = (await paymentHistory(db, id))
      .filter((e) => e.paid_on >= "2026-03-01" && e.paid_on <= "2026-03-31")
      .reduce((sum, e) => sum + e.amount, 0);
    expect(await collectedBetween(db, "2026-03-01", "2026-03-31")).toBe(listed);
  });

  it("leaves an unpaid fee out", async () => {
    const db = await seeded();
    const id = await createContract(db, CONTRACT);
    await saveFee(db, id, INSURANCE);
    expect(await collectedBetween(db, "2026-01-01", "2026-12-31")).toBe(0);
  });
});

describe("H2 contractProgress carries an overpayment forward", () => {
  it("counts the installment an overpayment covers as paid", async () => {
    const db = await seeded();
    const id = await createContract(db, CONTRACT);
    const [first] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-01-10", 6000000, null, null);
    // Past the second due date: without the carry it read 1 paid, 1 overdue.
    expect((await contractProgress(db, "2026-02-20")).get(id)).toEqual({
      paid: 2,
      overdue: 0,
      total: 6,
    });
    const rows = await installmentsFor(db, id);
    expect(rows.filter((r) => r.paid_total >= r.amount_due)).toHaveLength(2);
  });
});

/** One installment, due today, so paying it today leaves no late fee. */
const DUE_TODAY = {
  ...CONTRACT,
  installment_count: 1,
  first_due_date: todayIso(),
  due_day: Math.min(28, Number(todayIso().slice(8))),
};

/** A finished contract whose car has been sold on under a newer contract. */
async function lockedContract() {
  const db = await seeded();
  const id = await createContract(db, DUE_TODAY);
  const [only] = await installmentsFor(db, id);
  await addPayment(db, only.id, todayIso(), CONTRACT.installment_amount, null, null);
  const down = (await ensureDownFee(db, id))!;
  await addFeePayment(db, down.id, todayIso(), down.amount);
  await addFeeSchedulePart(db, down.id, todayIso(), down.amount);
  await saveFee(db, id, {
    ...INSURANCE,
    due_on: todayIso(),
    paid_on: todayIso(),
    officer_paid_on: todayIso(),
  });
  await saveLateFeePayment(db, id, "installment", { paid_on: todayIso(), amount: 100, note: null });
  await syncContractStatus(db, id);
  expect((await getContract(db, id))?.status).toBe("completed");
  expect(await contractLocked(db, id)).toBe(false);
  await setCarStatus(db, 1, "available");
  await createContract(db, CONTRACT);
  expect(await contractLocked(db, id)).toBe(true);
  return { db, id, down };
}

describe("H3 a closed contract refuses changes that leave money owing", () => {
  const moved = "err_contract_car_moved";

  it("refuses removing any kind of payment from the history", async () => {
    const { db, id } = await lockedContract();
    for (const entry of await paymentHistory(db, id)) {
      await expect(deletePaidEntry(db, id, entry)).rejects.toThrow(moved);
    }
    expect((await getContract(db, id))?.status).toBe("completed");
  });

  it("refuses fee, late-fee and rule changes", async () => {
    const { db, id, down } = await lockedContract();
    const [paid] = await feePayments(db, down.id);
    const [late] = await lateFeePayments(db, id, "installment");
    const insurance = (await contractFees(db, id)).find((f) => f.type === "insurance")!;

    await expect(deleteFeePayment(db, paid.id)).rejects.toThrow(moved);
    await expect(deleteLateFeePayment(db, late.id)).rejects.toThrow(moved);
    await expect(
      saveLateFeePayment(db, id, "installment", { paid_on: late.paid_on, amount: 1, note: null }, late.id),
    ).rejects.toThrow(moved);
    await expect(saveFee(db, id, INSURANCE)).rejects.toThrow(moved);
    await expect(saveFee(db, id, { ...insurance, paid_on: null }, insurance.id)).rejects.toThrow(moved);
    await expect(saveFee(db, id, { ...insurance, amount: 900000 }, insurance.id)).rejects.toThrow(moved);
    await expect(saveFee(db, id, { ...down, due_on: "2020-01-01" }, down.id)).rejects.toThrow(moved);
    await expect(deleteFee(db, down.id)).rejects.toThrow(moved);
    await expect(addFeeSchedulePart(db, down.id, "2020-01-01", 1)).rejects.toThrow(moved);
    await expect(setContractRules(db, id, { ...DEFAULT_RULES, feePercent: 50 }, "2020-01-01")).rejects.toThrow(
      moved,
    );

    expect(await feePayments(db, down.id)).toHaveLength(1);
    expect(await lateFeePayments(db, id, "installment")).toHaveLength(1);
    expect(await contractFees(db, id)).toHaveLength(2);
    await syncContractStatus(db, id);
    expect((await getContract(db, id))?.status).toBe("completed");
  });

  it("still takes a correction that leaves nothing owing", async () => {
    const { db, id } = await lockedContract();
    const insurance = (await contractFees(db, id)).find((f) => f.type === "insurance")!;
    await saveFee(db, id, { ...insurance, amount: 400000 }, insurance.id);
    const [late] = await lateFeePayments(db, id, "installment");
    await saveLateFeePayment(db, id, "installment", { paid_on: late.paid_on, amount: 200, note: null }, late.id);
  });

  it("leaves a contract that can reopen free to change", async () => {
    const db = await seeded();
    const id = await createContract(db, DUE_TODAY);
    const [only] = await installmentsFor(db, id);
    await addPayment(db, only.id, todayIso(), CONTRACT.installment_amount, null, null);
    const down = (await ensureDownFee(db, id))!;
    await addFeePayment(db, down.id, todayIso(), down.amount);
    await syncContractStatus(db, id);
    expect((await getContract(db, id))?.status).toBe("completed");

    await saveFee(db, id, { ...INSURANCE, due_on: todayIso() });
    await syncContractStatus(db, id);
    expect((await getContract(db, id))?.status).toBe("active");
  });
});

describe("M5 deleteFee", () => {
  it("removes the fee's payments and promised parts without foreign keys", async () => {
    const db = await seeded();
    await db.execute("PRAGMA foreign_keys = OFF");
    const id = await createContract(db, CONTRACT);
    const down = (await ensureDownFee(db, id))!;
    await addFeePayment(db, down.id, "2026-01-02", 100);
    await addFeeSchedulePart(db, down.id, "2026-02-01", 100);
    await deleteFee(db, down.id);
    expect(await db.select("SELECT * FROM fee_payments")).toEqual([]);
    expect(await db.select("SELECT * FROM fee_schedule")).toEqual([]);
  });
});
