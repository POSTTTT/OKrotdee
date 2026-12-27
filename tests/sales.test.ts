/** Cars sold for cash: what a sale does to the car, and what taking it back undoes. */
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";

import {
  availableCars,
  carEvents,
  createCar,
  createClient,
  createContract,
  createSale,
  deleteCar,
  deleteClient,
  deleteContract,
  deleteSale,
  getCar,
  listSales,
  saleEvents,
  updateCar,
  updateSale,
  upgrade,
  type Db,
} from "../src/db";
import { SCHEMA, SCHEMA_VERSION } from "../src/schema";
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

const SALE = {
  client_id: 1,
  car_id: 1,
  sold_on: "2026-03-01",
  price: 25900000,
  note: null,
};

let db: Db;
const car = async () => (await getCar(db, 1))!;

beforeEach(async () => {
  db = memoryDb();
  await createClient(db, CLIENT);
  await createClient(db, { ...CLIENT, first_name: "Malee" });
  await createCar(db, CAR);
});

describe("selling a car for cash", () => {
  it("marks the car sold in both histories, and leaves its mileage alone", async () => {
    const id = await createSale(db, SALE);
    expect(await car()).toMatchObject({ status: "sold", mileage: 42100 });
    expect(await availableCars(db)).toHaveLength(0);
    expect((await listSales(db))[0]).toMatchObject({
      id,
      first_name: "Somchai",
      brand: "Toyota",
      price: 25900000,
    });
    expect((await carEvents(db, 1)).find((e) => e.sale_id === id)).toMatchObject({
      type: "sold",
      event_date: "2026-03-01",
      sale_id: id,
      fixed: 1,
    });
    expect(await saleEvents(db, 1)).toHaveLength(1);
    expect(await saleEvents(db, 2)).toHaveLength(0);
  });

  it("refuses a car that is not for sale", async () => {
    await createSale(db, SALE);
    await expect(createSale(db, SALE)).rejects.toThrow("err_car_not_available");
    await createCar(db, { ...CAR, plate_number: "2" });
    await createContract(db, { ...CONTRACT, car_id: 2 });
    await expect(createSale(db, { ...SALE, car_id: 2 })).rejects.toThrow("err_car_not_available");
    expect(await listSales(db)).toHaveLength(1);
  });

  it("refuses a price of nothing, and leaves no trace of it", async () => {
    await expect(createSale(db, { ...SALE, price: 0 })).rejects.toThrow();
    expect((await car()).status).toBe("available");
  });

  it("keeps its client and car from being deleted", async () => {
    await createSale(db, SALE);
    await expect(deleteClient(db, 1)).rejects.toThrow("err_client_has_sales");
    await expect(deleteCar(db, 1)).rejects.toThrow("err_car_has_sales");
  });
});

describe("correcting a cash sale", () => {
  it("changes buyer, day and price everywhere they show", async () => {
    const id = await createSale(db, SALE);
    await updateSale(db, id, {
      client_id: 2,
      sold_on: "2026-02-20",
      price: 24000000,
      note: "discount",
    });
    expect((await listSales(db))[0]).toMatchObject({
      first_name: "Malee",
      price: 24000000,
      note: "discount",
    });
    expect(await car()).toMatchObject({ status: "sold", mileage: 42100 });
    expect((await carEvents(db, 1)).find((e) => e.sale_id === id)!.event_date).toBe("2026-02-20");
  });
});

describe("deleting a cash sale", () => {
  it("puts the car back for sale as it was", async () => {
    const before = await carEvents(db, 1);
    await deleteSale(db, await createSale(db, SALE));
    expect(await car()).toMatchObject({ status: "available", mileage: 42100 });
    expect(await carEvents(db, 1)).toEqual(before);
    await deleteClient(db, 1);
    await deleteCar(db, 1);
  });

  it("leaves a car that was sold again alone", async () => {
    const first = await createSale(db, SALE);
    // Bought back by the shop, and sold to someone else.
    await updateCar(db, 1, CAR, { status: "available", note: "bought back" });
    await createSale(db, { ...SALE, client_id: 2 });
    await deleteSale(db, first);
    expect((await car()).status).toBe("sold");
  });
});

it("deleting an old contract does not free a car since sold for cash", async () => {
  const contract = await createContract(db, CONTRACT);
  // Paid off, which leaves the car sold.
  await db.execute("UPDATE contracts SET status = 'completed' WHERE id = ?", [contract]);
  await updateCar(db, 1, CAR, { status: "available", note: "bought back" });
  await createSale(db, SALE);
  await deleteContract(db, contract);
  expect((await car()).status).toBe("sold");
});

it("a version 11 database gains cash sales and loses nothing", async () => {
  const raw = new Database(":memory:");
  raw.exec(
    SCHEMA.replace(/,\s*-- The cash sale that wrote this entry\.\s*sale_id INTEGER REFERENCES sales\(id\)/, "").replace(
      /-- A car sold outright[\s\S]*?idx_sales_car .*?;/,
      "",
    ),
  );
  raw.pragma("user_version = 11");
  const tables = () => raw.prepare("SELECT name FROM sqlite_master WHERE name = 'sales'").all();
  expect(tables()).toHaveLength(0);
  expect(raw.pragma("table_info(car_events)")).not.toContainEqual(
    expect.objectContaining({ name: "sale_id" }),
  );
  raw.exec(`
    INSERT INTO clients (id, first_name, last_name, created_at) VALUES (1, 'A', 'B', '2025-01-01');
    INSERT INTO cars (id, brand, status, mileage, created_at) VALUES (1, 'Toyota', 'available', 42100, '2025-01-01');
    INSERT INTO car_events (car_id, event_date, type, note, mileage_to) VALUES (1, '2025-01-01', 'acquired', 'kept', 42100);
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
  expect(await carEvents(db, 1)).toMatchObject([{ note: "kept", mileage_to: 42100, sale_id: null }]);
  await createSale(db, SALE);
  expect((await car()).status).toBe("sold");
});
