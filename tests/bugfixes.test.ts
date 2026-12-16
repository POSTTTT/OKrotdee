/**
 * Reproductions for the tester's bug report (December 2026). Each block fails
 * on the code before its fix and passes after it.
 */
import { describe, expect, it } from "vitest";

import {
  activeFeeDues,
  addFeePayment,
  addFeeSchedulePart,
  createCar,
  createClient,
  createContract,
  downFeeFine,
  ensureDownFee,
  getFee,
  saveFee,
  type Db,
} from "../src/db";
import { memoryDb } from "./helpers";

const CLIENT = {
  first_name: "Somchai",
  last_name: "Jaidee",
  nickname: null,
  thai_id: null,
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

describe("C1 a down payment cannot shrink below its promised parts", () => {
  it("refuses an amount under what the parts already promise", async () => {
    const { db, id } = await seeded();
    const down = (await ensureDownFee(db, id))!;
    await addFeeSchedulePart(db, down.id, "2026-01-01", 1000000);
    await addFeeSchedulePart(db, down.id, "2026-02-01", 1000000);
    await expect(saveFee(db, id, { ...down, amount: 1500000 }, down.id)).rejects.toThrow(
      "err_promised_over_total",
    );
    expect((await getFee(db, down.id))!.amount).toBe(2000000);
  });

  it("still allows an amount that keeps every part", async () => {
    const { db, id } = await seeded();
    const down = (await ensureDownFee(db, id))!;
    await addFeeSchedulePart(db, down.id, "2026-01-01", 1000000);
    await saveFee(db, id, { ...down, amount: 1500000 }, down.id);
    expect((await getFee(db, down.id))!.amount).toBe(1500000);
  });
});

describe("C3 the part of a down payment with no promised date still counts", () => {
  it("fines the unpromised rest from the down payment's own date", async () => {
    const { db, id } = await seeded();
    const down = (await ensureDownFee(db, id))!;
    await saveFee(db, id, { ...down, due_on: "2026-01-01" }, down.id);
    await addFeeSchedulePart(db, down.id, "2026-01-01", 500000);
    await addFeePayment(db, down.id, "2026-01-01", 500000);
    // 15,000 never given a date, a year late: it must cost something.
    expect(await downFeeFine(db, id, "2026-12-01")).toBeGreaterThan(0);
  });

  it("puts the unpromised rest on the calendar", async () => {
    const { db, id } = await seeded();
    const down = (await ensureDownFee(db, id))!;
    await addFeeSchedulePart(db, down.id, "2026-03-01", 500000);
    const rows = (await activeFeeDues(db)).filter((r) => r.kind === "down");
    expect(rows.reduce((sum, r) => sum + r.amount_due, 0)).toBe(2000000);
  });
});
