/**
 * The tester's codebase notes (December 2026): one search rule for lists on
 * screen, and form saves that are written in one step or not at all.
 */
import { describe, expect, it } from "vitest";

import {
  contractCoClients,
  createCar,
  createClient,
  createContract,
  getCar,
  matchesSearch,
  updateCar,
  type CarStatus,
  type Db,
} from "../src/db";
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

async function count(db: Db, table: string): Promise<number> {
  return (await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0].n;
}

describe("matchesSearch", () => {
  const row = "Somchai Jaidee Toyota Vios 1กก1234 ชลบุรี";

  it("finds every word in any order and case", () => {
    expect(matchesSearch(row, "Jaidee Somchai")).toBe(true);
    expect(matchesSearch(row, "somchai toyota")).toBe(true);
    expect(matchesSearch(row, "  vios   ชลบุรี ")).toBe(true);
  });

  it("finds a plate typed with spaces", () => {
    expect(matchesSearch(row, "1 กก 1234")).toBe(true);
    expect(matchesSearch(row, "กก1234")).toBe(true);
  });

  it("finds a number typed with dashes or without", () => {
    expect(matchesSearch("John AB1234567", "ab-1234")).toBe(true);
    expect(matchesSearch("Somchai 081-234-5678", "0812345678")).toBe(true);
    expect(matchesSearch(row, "-")).toBe(false);
  });

  it("needs every word", () => {
    expect(matchesSearch(row, "Somchai Honda")).toBe(false);
  });

  it("shows everything for an empty search", () => {
    expect(matchesSearch(row, "")).toBe(true);
    expect(matchesSearch(row, "   ")).toBe(true);
  });
});

describe("createContract with co-signers", () => {
  it("writes the contract and its co-signers together", async () => {
    const db = memoryDb();
    await createClient(db, CLIENT);
    await createClient(db, { ...CLIENT, first_name: "Somsri" });
    await createCar(db, CAR);
    const id = await createContract(db, CONTRACT, undefined, [2]);
    expect((await contractCoClients(db, id)).map((c) => c.id)).toEqual([2]);
  });

  it("writes nothing when a co-signer is refused", async () => {
    const db = memoryDb();
    await createClient(db, CLIENT);
    await createCar(db, CAR);
    // The main client again: refused, so the contract must not stay behind.
    await expect(createContract(db, CONTRACT, undefined, [1])).rejects.toThrow(
      "err_client_already_on_contract",
    );
    expect(await count(db, "contracts")).toBe(0);
    expect(await count(db, "installments")).toBe(0);
    expect((await getCar(db, 1))?.status).toBe("available");
  });
});

describe("updateCar with a status change", () => {
  it("saves the edit, the status and its history entry together", async () => {
    const db = memoryDb();
    const id = await createCar(db, CAR);
    await updateCar(db, id, { ...CAR, color: "Black" }, { status: "sold", note: "a → b" });
    const car = await getCar(db, id);
    expect(car?.color).toBe("Black");
    expect(car?.status).toBe("sold");
    const events = await db.select<{ type: string; note: string | null }>(
      "SELECT type, note FROM car_events WHERE car_id = ? AND type = 'status_changed'",
      [id],
    );
    expect(events).toEqual([{ type: "status_changed", note: "a → b" }]);
  });

  it("keeps the old details when the status cannot be saved", async () => {
    const db = memoryDb();
    const id = await createCar(db, CAR);
    await expect(
      updateCar(db, id, { ...CAR, color: "Black" }, {
        status: "wrecked" as CarStatus,
        note: "x",
      }),
    ).rejects.toThrow();
    const car = await getCar(db, id);
    expect(car?.color).toBeNull();
    expect(car?.status).toBe("available");
  });
});
