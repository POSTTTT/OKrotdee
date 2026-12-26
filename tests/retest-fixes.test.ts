/**
 * Reproductions for the tester's second report (December 2026). Each block
 * fails on the code before its fix and passes after it.
 */
import { describe, expect, it } from "vitest";

import {
  addContractCoClient,
  addFeePayment,
  addFeeSchedulePart,
  addPayment,
  cancelContract,
  contractFees,
  contractProgress,
  createCar,
  createClient,
  createContract,
  deleteFeeSchedulePart,
  ensureDownFee,
  feeSchedule,
  getContract,
  installmentsFor,
  saveLateFeePayment,
  setCarStatus,
  syncContractStatus,
  updateFeeSchedulePart,
  type Db,
} from "../src/db";
import { prepare, toIsoDate } from "../src/importing";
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
  down_payment: 2000000,
  installment_amount: 3000000,
  installment_count: 6,
  due_day: 15,
  first_due_date: "2026-01-15",
  note: null,
};

async function seeded(): Promise<{ db: Db; id: number }> {
  const db = memoryDb();
  await createClient(db, CLIENT);
  await createCar(db, CAR);
  const id = await createContract(db, CONTRACT);
  return { db, id };
}

/** Finished and paid, with its car already sold on under a new contract. */
async function finishedAndMovedOn(): Promise<{ db: Db; id: number }> {
  const db = memoryDb();
  await createClient(db, CLIENT);
  await createCar(db, CAR);
  const id = await createContract(db, { ...CONTRACT, installment_count: 1 });
  const [only] = await installmentsFor(db, id);
  await addPayment(db, only.id, "2026-01-15", CONTRACT.installment_amount, null, null);
  const down = (await ensureDownFee(db, id))!;
  await addFeePayment(db, down.id, "2026-01-01", down.amount);
  await syncContractStatus(db, id);
  await setCarStatus(db, 1, "available");
  await createContract(db, CONTRACT);
  return { db, id };
}

describe("H1 a closed contract stops counting overdue on the day it closed", () => {
  it("counts only what fell due before the close", async () => {
    const { db, id } = await seeded();
    await cancelContract(db, id);
    // Cancelled on 1 Feb: only the 15 Jan installment fell due while it ran.
    await db.execute("UPDATE car_events SET event_date = '2026-02-01' WHERE contract_id = ?", [id]);
    await db.execute("UPDATE client_events SET event_date = '2026-02-01' WHERE contract_id = ?", [
      id,
    ]);
    expect((await getContract(db, id))?.closed_on).toBe("2026-02-01");
    expect((await contractProgress(db, "2099-01-01")).get(id)?.overdue).toBe(1);
  });

  it("still counts every missed installment on a running contract", async () => {
    const { db, id } = await seeded();
    expect((await contractProgress(db, "2099-01-01")).get(id)?.overdue).toBe(6);
  });
});

describe("H5 a finished contract whose car moved on takes no new money or people", () => {
  it("refuses a payment, a fee payment, a late fee and a co-client", async () => {
    const { db, id } = await finishedAndMovedOn();
    const [only] = await installmentsFor(db, id);
    const down = (await ensureDownFee(db, id))!;
    const moved = "err_contract_car_moved";
    await expect(addPayment(db, only.id, "2026-02-01", 100, null, null)).rejects.toThrow(moved);
    await expect(addFeePayment(db, down.id, "2026-02-01", 100)).rejects.toThrow(moved);
    await expect(
      saveLateFeePayment(db, id, "installment", { paid_on: "2026-02-01", amount: 100, note: null }),
    ).rejects.toThrow(moved);
    await createClient(db, { ...CLIENT, first_name: "Somsak" });
    await expect(addContractCoClient(db, id, 2)).rejects.toThrow(moved);
  });

  it("opens no down payment on a cancelled contract", async () => {
    const { db, id } = await seeded();
    await db.execute("DELETE FROM fees WHERE contract_id = ?", [id]);
    await cancelContract(db, id);
    expect(await ensureDownFee(db, id)).toBeNull();
    expect(await contractFees(db, id)).toEqual([]);
  });
});

describe("H6 import refuses impossible years and dates", () => {
  it("refuses a date with a year that lost its digits", () => {
    expect(() => toIsoDate("0025-01-01")).toThrow("err_import_date");
    expect(() => toIsoDate("1/1/0025")).toThrow("err_import_date");
  });

  it("refuses model years a car cannot have", () => {
    const rows = [
      ["brand", "year"],
      ["A", "0"],
      ["B", "5"],
      ["C", "99999"],
      ["D", "2563"],
    ];
    const { ready, errors } = prepare("cars", rows, { brand: 0, model_year: 1 });
    expect(errors).toEqual([
      { line: 2, error: "err_model_year" },
      { line: 3, error: "err_model_year" },
      { line: 4, error: "err_model_year" },
    ]);
    expect(ready.map((r) => r.fields.model_year)).toEqual([2020]);
  });
});

describe("M5 changing a down payment part that is gone", () => {
  it("says so instead of failing on nothing", async () => {
    const { db, id } = await seeded();
    const down = (await ensureDownFee(db, id))!;
    await addFeeSchedulePart(db, down.id, "2026-01-01", 1000000);
    const [part] = await feeSchedule(db, down.id);
    await deleteFeeSchedulePart(db, part.id);
    await expect(updateFeeSchedulePart(db, part.id, "2026-01-02", 1000000)).rejects.toThrow(
      "err_no_such_fee_part",
    );
  });
});
