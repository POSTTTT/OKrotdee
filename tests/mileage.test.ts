/**
 * The odometer as a history: read when a car goes out, comes back or is
 * looked at, asked for later when it was skipped, and never lost to an
 * upgrade.
 */
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";

import {
  addMileage,
  cancelContract,
  carContracts,
  carEvents,
  carMileageState,
  carNotes,
  createCar,
  createClient,
  createContract,
  deleteCarEvent,
  deleteContract,
  fillReturnMileage,
  getCar,
  getContract,
  refinanceContract,
  repossessContract,
  undoRefinance,
  updateCar,
  upgrade,
  type Db,
} from "../src/db";
import { SCHEMA, SCHEMA_VERSION } from "../src/schema";
import { mileage } from "../src/validate";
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
  mileage: 42100 as number | null,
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

let db: Db;
const now = async () => (await getCar(db, 1))!.mileage;
const pending = async () => (await carMileageState(db, 1)).pendingContract;

beforeEach(async () => {
  db = memoryDb();
  await createClient(db, CLIENT);
  await createCar(db, CAR);
});

describe("a reading as typed", () => {
  it("takes commas and spaces, and nothing at all", () => {
    expect(mileage("48,200")).toBe(48200);
    expect(mileage(" 0 ")).toBe(0);
    expect(mileage("")).toBeNull();
    for (const bad of ["-5", "12.5", "abc", "12km", "1e5", "99999999999"]) {
      expect(() => mileage(bad)).toThrow("err_mileage");
    }
  });
});

describe("a car out on a contract and back", () => {
  it("keeps both readings, and the car has the last", async () => {
    const id = await createContract(db, { ...CONTRACT, mileage_out: 42500 });
    expect(await now()).toBe(42500);
    await repossessContract(db, id, 48200);
    expect(await now()).toBe(48200);
    expect(await getContract(db, id)).toMatchObject({
      mileage_out: 42500,
      mileage_in: 48200,
      mileage_skipped: 0,
      mileage_unit: "km",
    });
    expect((await carContracts(db, 1))[0]).toMatchObject({ mileage_out: 42500, mileage_in: 48200 });
    expect(await pending()).toBeNull();
  });

  it("asks later for a return left blank, until it is filled in", async () => {
    const id = await createContract(db, { ...CONTRACT, mileage_out: 42100 });
    await cancelContract(db, id);
    expect(await now()).toBe(42100);
    expect(await pending()).toBe(id);
    await fillReturnMileage(db, id, 48200);
    expect(await pending()).toBeNull();
    expect(await now()).toBe(48200);
    expect(await getContract(db, id)).toMatchObject({ mileage_in: 48200, mileage_skipped: 0 });
  });

  it("stops asking once the car is read again, and a late fill-in does not undo that", async () => {
    const id = await createContract(db, { ...CONTRACT, mileage_out: 42100 });
    await repossessContract(db, id);
    await addMileage(db, 1, 50000, "Service");
    expect(await pending()).toBeNull();
    await fillReturnMileage(db, id, 48200);
    expect(await now()).toBe(50000);
    expect((await getContract(db, id))!.mileage_in).toBe(48200);
  });

  it("works with nothing read at all", async () => {
    await createCar(db, { ...CAR, plate_number: "2กก1", mileage: null });
    const id = await createContract(db, { ...CONTRACT, car_id: 2 });
    expect((await getContract(db, id))!.mileage_out).toBeNull();
    await repossessContract(db, id, 900);
    expect((await getCar(db, 2))!.mileage).toBe(900);
  });

  it("takes a lower reading: an odometer can be replaced", async () => {
    const id = await createContract(db, { ...CONTRACT, mileage_out: 42100 });
    await repossessContract(db, id, 100);
    expect(await now()).toBe(100);
  });

  it("refuses a reading that is no whole number, and ends nothing", async () => {
    const id = await createContract(db, CONTRACT);
    await expect(repossessContract(db, id, -1)).rejects.toThrow("err_mileage");
    await expect(repossessContract(db, id, 1.5)).rejects.toThrow("err_mileage");
    expect((await getContract(db, id))!.status).toBe("active");
    expect(await now()).toBe(42100);
  });
});

describe("refinancing", () => {
  it("never leaves a reminder: the car stays with the client", async () => {
    const id = await createContract(db, { ...CONTRACT, mileage_out: 42100 });
    await refinanceContract(db, id);
    expect(await pending()).toBeNull();
  });

  it("undone, takes its reading back", async () => {
    const id = await createContract(db, { ...CONTRACT, mileage_out: 42100 });
    await refinanceContract(db, id, 45000);
    expect(await now()).toBe(45000);
    await undoRefinance(db, id);
    expect(await now()).toBe(42100);
    expect((await getContract(db, id))!.mileage_in).toBeNull();
  });
});

describe("corrections", () => {
  it("an edit of the car is a reading, only when the number changed", async () => {
    await updateCar(db, 1, CAR);
    expect(await carEvents(db, 1)).toHaveLength(1);
    await updateCar(db, 1, { ...CAR, mileage: 43000 });
    expect((await carEvents(db, 1)).at(-1)).toMatchObject({
      type: "mileage_update",
      mileage_from: 42100,
      mileage_to: 43000,
    });
  });

  it("deleting a mistaken update restores the reading before", async () => {
    await addMileage(db, 1, 420000, "Service: typo");
    const wrong = (await carEvents(db, 1)).at(-1)!;
    await deleteCarEvent(db, wrong.id);
    expect(await now()).toBe(42100);
  });

  it("deleting a contract takes its readings with it", async () => {
    const id = await createContract(db, { ...CONTRACT, mileage_out: 42500 });
    await cancelContract(db, id, 48200);
    await deleteContract(db, id);
    expect(await now()).toBe(42100);
  });

  it("leaves a car never read before with no mileage once its only reading is deleted", async () => {
    await createCar(db, { ...CAR, plate_number: "2กก1", mileage: null });
    const car = async () => (await getCar(db, 2))!.mileage;

    await addMileage(db, 2, 5000);
    await deleteCarEvent(db, (await carEvents(db, 2)).at(-1)!.id);
    expect(await car()).toBeNull();

    const deleted = await createContract(db, { ...CONTRACT, car_id: 2, mileage_out: 5000 });
    await deleteContract(db, deleted);
    expect(await car()).toBeNull();

    const undone = await createContract(db, { ...CONTRACT, car_id: 2 });
    await refinanceContract(db, undone, 5000);
    await undoRefinance(db, undone);
    expect(await car()).toBeNull();
  });

  it("undoing a refinance with no reading leaves the car's mileage alone", async () => {
    const id = await createContract(db, CONTRACT);
    // A car whose mileage was saved by an older version, which kept no history.
    await db.execute("UPDATE car_events SET mileage_to = NULL WHERE car_id = 1");
    await refinanceContract(db, id);
    await undoRefinance(db, id);
    expect(await now()).toBe(42100);
  });

  it("an update is in the history, not among the notes", async () => {
    await addMileage(db, 1, 43000, "Service: oil");
    expect((await carEvents(db, 1)).at(-1)).toMatchObject({ note: "Service: oil" });
    expect(await carNotes(db, 1)).toHaveLength(0);
  });
});

describe("upgrading a database from before the history", () => {
  it("keeps the mileage as a first, undated reading and as the running contract's", async () => {
    const raw = new Database(":memory:");
    // The database as version 10 left it.
    raw.exec(
      SCHEMA.replace(",'mileage_update'", "").replace(
        /,\s*-- The odometer read at this event[\s\S]*?mileage_skipped INTEGER NOT NULL DEFAULT 0/,
        "",
      ),
    );
    raw.pragma("user_version = 10");
    const columns = () => raw.pragma("table_info(car_events)") as { name: string }[];
    expect(columns().some((c) => c.name === "mileage_to")).toBe(false);
    raw.exec(`
      INSERT INTO clients (id, first_name, last_name, created_at) VALUES (1, 'A', 'B', '2025-01-01');
      INSERT INTO cars (id, brand, status, mileage, created_at) VALUES
        (1, 'Toyota', 'on_contract', 42100, '2025-01-01'),
        (2, 'Honda', 'available', NULL, '2025-01-01'),
        (3, 'Mazda', 'available', 900, '2025-01-01');
      INSERT INTO contracts (id, client_id, car_id, car_price, down_payment, installment_amount,
        installment_count, due_day, first_due_date, status, created_at) VALUES
        (1, 1, 1, 100, 0, 10, 10, 5, '2025-02-05', 'active', '2025-01-01'),
        (2, 1, 3, 100, 0, 10, 10, 5, '2025-02-05', 'repossessed', '2025-01-01');
      INSERT INTO car_events (id, car_id, event_date, type, contract_id, note) VALUES
        (1, 1, '2025-01-01', 'contract_started', 1, NULL),
        (2, 3, '2025-01-01', 'contract_started', 2, NULL),
        (3, 3, '2025-03-01', 'repossessed', 2, 'kept');
    `);
    db = {
      async select<T>(sql: string, params: unknown[] = []) {
        return raw.prepare(sql).all(...(params as any[])) as T[];
      },
      async execute(sql: string, params: unknown[] = []) {
        return { lastInsertId: Number(raw.prepare(sql).run(...(params as any[])).lastInsertRowid) };
      },
    };
    await upgrade(db);
    await upgrade(db);
    expect(raw.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    expect(raw.pragma("foreign_key_check")).toEqual([]);

    expect((await carEvents(db, 1))[0]).toMatchObject({ event_date: "", mileage_to: 42100 });
    // Dated by the running contract, which went out with it; the undated entry is older.
    expect(await carMileageState(db, 1)).toEqual({ updatedOn: "2025-01-01", pendingContract: null });
    expect((await getContract(db, 1))!.mileage_out).toBe(42100);

    expect(await carEvents(db, 2)).toHaveLength(0);
    // A contract that ended before anybody was asked is not chased.
    expect(await carMileageState(db, 3)).toEqual({ updatedOn: "", pendingContract: null });
    expect((await getContract(db, 2))!.mileage_out).toBeNull();
    expect((await carEvents(db, 3)).at(-1)!.note).toBe("kept");

    await repossessContract(db, 1, 48200);
    expect(await now()).toBe(48200);
  });
});
