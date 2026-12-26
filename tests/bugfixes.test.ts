/**
 * Reproductions for the tester's bug report (December 2026). Each block fails
 * on the code before its fix and passes after it.
 */
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import {
  activeFeeDues,
  addFeePayment,
  addFeeSchedulePart,
  addContractCoClient,
  contractCoClients,
  removeContractCoClient,
  createCar,
  createClient,
  createContract,
  downFeeFine,
  ensureDownFee,
  getFee,
  inTransaction,
  normalizePlate,
  installmentsFor,
  activeInstallments,
  overdueRow,
  repossessContract,
  saveLateFeePayment,
  listCars,
  listClients,
  paymentsFor,
  paymentHistory,
  addPayment,
  getContract,
  refinanceContract,
  refinancedInto,
  undoRefinance,
  cancelContract,
  carContracts,
  clientContracts,
  listContracts,
  collectedBetween,
  saveFee,
  serialized,
  setCarStatus,
  syncContractStatus,
  updateInstallment,
  updatePayment,
  type Db,
} from "../src/db";
import { prepare } from "../src/importing";
import { contractFlag, lateCount, lateFee, overdueCount, todayIso, toSatang } from "../src/money";
import { SCHEMA } from "../src/schema";
import { payment } from "../src/validate";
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

describe("C4 a write cut short leaves nothing half done", () => {
  it("rolls a contract back when one of its installments fails to save", async () => {
    const raw = new Database(":memory:");
    raw.pragma("foreign_keys = ON");
    raw.exec(SCHEMA);
    let installments = 0;
    const db = serialized({
      async select<T>(sql: string, params: unknown[] = []): Promise<T[]> {
        return raw.prepare(sql).all(...(params as any[])) as T[];
      },
      async execute(sql: string, params: unknown[] = []) {
        // The drive is pulled while the third month is written.
        if (sql.startsWith("INSERT INTO installments") && ++installments === 3) {
          throw new Error("disk I/O error");
        }
        return { lastInsertId: Number(raw.prepare(sql).run(...(params as any[])).lastInsertRowid) };
      },
    });
    await createClient(db, CLIENT);
    await createCar(db, CAR);
    await expect(createContract(db, CONTRACT)).rejects.toThrow("disk I/O error");
    expect(raw.prepare("SELECT COUNT(*) AS n FROM contracts").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM installments").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT status FROM cars").get()).toEqual({ status: "available" });
    // The next try goes through whole.
    expect(await createContract(db, CONTRACT)).toBeGreaterThan(0);
  });

  it("lets other reads wait for the transaction instead of joining it", async () => {
    const { db } = await seeded();
    const order: string[] = [];
    const tx = inTransaction(db, async (t) => {
      await t.execute("UPDATE cars SET color = 'red'");
      order.push("write");
      await new Promise((r) => setTimeout(r, 5));
      order.push("commit");
    });
    const read = db.select<{ color: string }>("SELECT color FROM cars").then((rows) => {
      order.push(`read ${rows[0].color}`);
    });
    await Promise.all([tx, read]);
    expect(order).toEqual(["write", "commit", "read red"]);
  });
});

describe("H3 a closed contract can't be made late by moving a date", () => {
  it("refuses an earlier due date or a later payment day", async () => {
    const db = memoryDb();
    await createClient(db, CLIENT);
    await createCar(db, CAR);
    // Finished, paid on time, and its car already sold on under a new contract.
    const id = await createContract(db, { ...CONTRACT, installment_count: 1 });
    const [only] = await installmentsFor(db, id);
    await addPayment(db, only.id, "2026-01-15", CONTRACT.installment_amount, null, null);
    const down = (await ensureDownFee(db, id))!;
    await addFeePayment(db, down.id, "2026-01-01", down.amount);
    await syncContractStatus(db, id);
    await setCarStatus(db, 1, "available");
    await createContract(db, CONTRACT);
    const [paid] = await paymentsFor(db, only.id);

    const moved = "err_contract_car_moved";
    await expect(updateInstallment(db, only.id, "2025-12-15", only.amount_due)).rejects.toThrow(moved);
    await expect(
      updatePayment(db, paid.id, "2026-03-15", paid.amount, null, null),
    ).rejects.toThrow(moved);
    // Neither change took.
    expect((await installmentsFor(db, id))[0].due_date).toBe("2026-01-15");
    expect((await paymentsFor(db, only.id))[0].paid_on).toBe("2026-01-15");
    // The other way leaves nothing owing, so it still goes through.
    await updateInstallment(db, only.id, "2026-01-20", only.amount_due);
    await updatePayment(db, paid.id, "2026-01-14", paid.amount, null, null);
  });
});

describe("H5 money on a voided contract is not counted as collected", () => {
  it("leaves out every kind of payment on a cancelled contract", async () => {
    const { db, id } = await seeded();
    const [first] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-01-15", 1000000, null, null);
    const down = (await ensureDownFee(db, id))!;
    await addFeePayment(db, down.id, "2026-01-10", 500000);
    expect(await collectedBetween(db, "2026-01-01", "2026-01-31")).toBe(1500000);
    await cancelContract(db, id);
    expect(await collectedBetween(db, "2026-01-01", "2026-01-31")).toBe(0);
  });
});

describe("H6 a cancelled replacement doesn't finish a refinance", () => {
  it("lets the refinance be continued or undone again", async () => {
    const { db, id } = await seeded();
    await refinanceContract(db, id);
    const next = await createContract(db, { ...CONTRACT, refinanced_from: id });
    expect((await refinancedInto(db, id))?.id).toBe(next);
    await cancelContract(db, next);
    expect(await refinancedInto(db, id)).toBeUndefined();
    await undoRefinance(db, id);
    expect((await getContract(db, id))?.status).toBe("active");
  });
});

describe("H11 odd input is refused, not crashed on", () => {
  it("counts nothing late against a date that isn't one, or past year 9999", () => {
    expect(lateCount("2026-01-15", "not a date")).toBe(0);
    expect(lateCount("9999-12-15", "9999-12-31")).toBe(1);
  });

  it("refuses an amount too large to hold", () => {
    expect(() => toSatang("9".repeat(400))).toThrow("err_invalid_amount");
  });

  it("refuses a payment with no date", () => {
    expect(() => payment(100, "", "2026-12-15")).toThrow("err_payment_date_missing");
  });
});

describe("H12 an import takes only numbers that make sense", () => {
  const mapping = { brand: 0, model_year: 1, mileage: 2, cost_price: 3 };
  const errorsFor = (row: string[]) =>
    prepare("cars", [["brand", "year", "mileage", "cost"], row], mapping).errors.map((e) => e.error);

  it("refuses a negative year, mileage or price, and a lone comma", () => {
    expect(errorsFor(["Toyota", "-2020", "", ""])).toEqual(["err_import_number"]);
    expect(errorsFor(["Toyota", "", "-50000", ""])).toEqual(["err_import_number"]);
    expect(errorsFor(["Toyota", "", "", "-1000"])).toEqual(["err_import_number"]);
    expect(errorsFor(["Toyota", "", ",", ""])).toEqual(["err_import_number"]);
  });

  it("still takes ordinary numbers", () => {
    expect(errorsFor(["Toyota", "2563", "120,000", "350,000.50"])).toEqual([]);
  });

  it("joins a plate that starts with a digit", () => {
    expect(normalizePlate("1 กก 1234")).toBe("1กก1234");
    expect(normalizePlate("1 กก 1234 ชลบุรี")).toBe("1กก1234 ชลบุรี");
  });
});

describe("H13 a cleared insurance sum leaves no paid entry", () => {
  it("drops the paid date with the sum, keeping only the fine", async () => {
    const { db, id } = await seeded();
    const base = { type: "insurance" as const, due_on: "2026-01-10", officer_due_on: null, note: null };
    await saveFee(db, id, { ...base, paid_on: null, amount: 1500000, officer_amount: 250000, officer_paid_on: null });
    const [{ id: fee }] = await db.select<{ id: number }>("SELECT id FROM fees WHERE type = 'insurance'");
    await saveFee(db, id, { ...base, paid_on: "2026-01-10", amount: 1500000, officer_amount: 250000, officer_paid_on: null }, fee);
    await saveFee(db, id, { ...base, paid_on: "2026-01-10", amount: 0, officer_amount: 250000, officer_paid_on: null }, fee);
    expect((await paymentHistory(db, id)).filter((e) => e.kind === "insurance")).toEqual([]);
  });
});

describe("H2 who signed a closed contract stays on it", () => {
  it("refuses to take a co-signer off once the contract is locked", async () => {
    const db = memoryDb();
    await createClient(db, CLIENT);
    const co = await createClient(db, { ...CLIENT, first_name: "Co", thai_id: null });
    await createCar(db, CAR);
    const id = await createContract(db, { ...CONTRACT, installment_count: 1 });
    await addContractCoClient(db, id, co);
    const [only] = await installmentsFor(db, id);
    await addPayment(db, only.id, "2026-01-15", CONTRACT.installment_amount, null, null);
    const down = (await ensureDownFee(db, id))!;
    await addFeePayment(db, down.id, "2026-01-01", down.amount);
    await syncContractStatus(db, id);
    await setCarStatus(db, 1, "available");
    await createContract(db, CONTRACT);

    await expect(removeContractCoClient(db, id, co)).rejects.toThrow("err_contract_car_moved");
    expect((await contractCoClients(db, id)).map((c) => c.id)).toEqual([co]);
  });
});

describe("M a refinance written in the same second lists the new contract first", () => {
  it("breaks a tie on the time by the newer record", async () => {
    const { db, id } = await seeded();
    await refinanceContract(db, id);
    const next = await createContract(db, { ...CONTRACT, refinanced_from: id });
    for (const list of [listContracts(db), clientContracts(db, 1), carContracts(db, 1)])
      expect((await list).map((c) => c.id)).toEqual([next, id]);
  });
});

describe("M search finds what was typed, as it was typed", () => {
  it("matches a full name, a phone with dashes, and make with model", async () => {
    const db = memoryDb();
    await createClient(db, { ...CLIENT, phone: "0812345678" });
    await createCar(db, CAR);
    expect(await listClients(db, "Somchai Jaidee")).toHaveLength(1);
    expect(await listClients(db, "081-234-5678")).toHaveLength(1);
    expect(await listCars(db, undefined, "Toyota Vios")).toHaveLength(1);
  });

  it("reads % and _ as the characters, not as wildcards", async () => {
    const db = memoryDb();
    await createClient(db, CLIENT);
    await createCar(db, CAR);
    expect(await listClients(db, "%")).toHaveLength(0);
    expect(await listClients(db, "Som_hai")).toHaveLength(0);
    expect(await listCars(db, undefined, "_")).toHaveLength(0);
  });
});

describe("L a fee on the half satang rounds up", () => {
  it("rounds 1.005% of 100.00 to 1.01, not 1.00", () => {
    expect(lateFee(10000, 1, { graceDays: 0, feePercent: 1.005, repossessAfter: 3, downFeePercent: 0 })).toBe(101);
  });
});

describe("a closed contract stops everything", () => {
  for (const [label, close] of [
    ["repossessed", repossessContract],
    ["cancelled", cancelContract],
  ] as const) {
    it(`refuses payments and edits once ${label}, and remembers the day it closed`, async () => {
      const { db, id } = await seeded();
      const [first] = await installmentsFor(db, id);
      await close(db, id);

      expect((await getContract(db, id))?.closed_on).toBe(todayIso());
      await expect(addPayment(db, first.id, "2026-01-15", 1000, null, null)).rejects.toThrow(
        "err_contract_closed",
      );
      await expect(updateInstallment(db, first.id, first.due_date, 100)).rejects.toThrow(
        "err_contract_closed",
      );
      await expect(
        saveLateFeePayment(db, id, "installment", { paid_on: "2026-01-15", amount: 100, note: null }),
      ).rejects.toThrow("err_contract_closed");
      expect(await paymentsFor(db, first.id)).toHaveLength(0);
    });
  }

  it("leaves closed_on empty while the contract runs", async () => {
    const { db, id } = await seeded();
    expect((await getContract(db, id))?.closed_on ?? null).toBeNull();
  });
});

describe("a late down payment never counts toward repossession", () => {
  it("keeps the contract out of the repossess list", async () => {
    const db = memoryDb();
    await createClient(db, CLIENT);
    await createCar(db, CAR);
    const id = await createContract(db, { ...CONTRACT, first_due_date: "2099-01-15" });
    const down = await ensureDownFee(db, id);
    expect(down).not.toBeNull();
    // The down payment is years late and nothing was paid on it.
    await db.execute("UPDATE fees SET due_on = '2020-01-01' WHERE id = ?", [down!.id]);

    const rows = (await activeInstallments(db)).filter((r) => r.contract_id === id);
    const late = overdueCount(rows.map(overdueRow), todayIso());
    expect(late).toBe(0);
    expect(contractFlag(late)).toBe("OK");
  });
});
