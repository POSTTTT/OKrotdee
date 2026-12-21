/**
 * Upgrading a shop's v0.4.0 database to 0.5.0: what the pre-release test
 * found. The fixture is v0.4.0's own schema file, taken from its git tag.
 */
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import { statements, upgrade, type Db } from "../src/db";
import { SCHEMA, SCHEMA_VERSION } from "../src/schema";
import * as v040 from "./fixtures/schema-v040";

function wrap(raw: Database.Database): Db {
  return {
    async select<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      return raw.prepare(sql).all(...(params as any[])) as T[];
    },
    async execute(sql: string, params: unknown[] = []) {
      const result = raw.prepare(sql).run(...(params as any[]));
      return { lastInsertId: Number(result.lastInsertRowid) };
    },
  };
}

/** A database exactly as v0.4.0 left it on disk. */
function v040Database(): Database.Database {
  const raw = new Database(":memory:");
  for (const s of statements(v040.SCHEMA)) raw.exec(s);
  for (const m of v040.MIGRATIONS) {
    try {
      raw.exec(m);
    } catch {
      // As v0.4.0 did: a column already there is fine.
    }
  }
  raw.pragma(`user_version = ${v040.SCHEMA_VERSION}`);
  raw.pragma("foreign_keys = ON");
  return raw;
}

const NOW = "2025-01-01T00:00:00Z";

/**
 * Contract 1: both installments paid on time, so v0.4.0 closed it, but only
 * 4,000 of its 10,000 down payment was ever paid.
 */
function seedCompletedButOwing(raw: Database.Database, id = 1, downPaid = 4000) {
  raw.prepare("INSERT INTO clients (id, first_name, last_name, created_at) VALUES (?, 'A', 'B', ?)").run(id, NOW);
  raw
    .prepare("INSERT INTO cars (id, brand, plate_number, status, created_at) VALUES (?, 'Toyota', ?, 'sold', ?)")
    .run(id, `กก${id}`, NOW);
  raw
    .prepare(
      "INSERT INTO contracts (id, client_id, car_id, car_price, down_payment, installment_amount," +
        " installment_count, due_day, first_due_date, status, created_at)" +
        " VALUES (?, ?, ?, 100000, 10000, 5000, 2, 5, '2025-02-05', 'completed', ?)",
    )
    .run(id, id, id, NOW);
  for (const [seq, due] of [
    [1, "2025-02-05"],
    [2, "2025-03-05"],
  ] as const) {
    const inst = raw
      .prepare("INSERT INTO installments (contract_id, seq, due_date, amount_due) VALUES (?, ?, ?, 5000)")
      .run(id, seq, due);
    raw
      .prepare("INSERT INTO payments (installment_id, paid_on, amount, created_at) VALUES (?, ?, 5000, ?)")
      .run(inst.lastInsertRowid, due, NOW);
  }
  const fee = raw
    .prepare(
      "INSERT INTO fees (contract_id, type, due_on, amount, created_at) VALUES (?, 'down', '2025-01-15', 10000, ?)",
    )
    .run(id, NOW);
  raw
    .prepare("INSERT INTO fee_payments (fee_id, paid_on, amount, created_at) VALUES (?, '2025-01-15', ?, ?)")
    .run(fee.lastInsertRowid, downPaid, NOW);
  raw
    .prepare("INSERT INTO car_events (car_id, event_date, type, contract_id) VALUES (?, '2025-03-05', 'contract_completed', ?)")
    .run(id, id);
  raw
    .prepare(
      "INSERT INTO client_events (client_id, event_date, type, contract_id) VALUES (?, '2025-03-05', 'contract_completed', ?)",
    )
    .run(id, id);
}

describe("v0.4.0 contracts closed while money was still owed", () => {
  it("are running again after the upgrade, with the car back on contract", async () => {
    const raw = v040Database();
    seedCompletedButOwing(raw);
    await upgrade(wrap(raw));

    expect(raw.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    expect(raw.prepare("SELECT status FROM contracts WHERE id = 1").get()).toEqual({ status: "active" });
    expect(raw.prepare("SELECT status FROM cars WHERE id = 1").get()).toEqual({ status: "on_contract" });
    expect(
      raw.prepare("SELECT COUNT(*) AS n FROM car_events WHERE type = 'contract_completed'").get(),
    ).toEqual({ n: 0 });
  });

  it("stay closed when everything was paid", async () => {
    const raw = v040Database();
    seedCompletedButOwing(raw, 1, 10000);
    await upgrade(wrap(raw));

    expect(raw.prepare("SELECT status FROM contracts WHERE id = 1").get()).toEqual({ status: "completed" });
    expect(raw.prepare("SELECT status FROM cars WHERE id = 1").get()).toEqual({ status: "sold" });
  });
});

describe("an upgrade step that fails", () => {
  it("leaves foreign keys on, so a broken link is still refused", async () => {
    const raw = v040Database();
    seedCompletedButOwing(raw);
    // The v8 step copies contract notes; a trigger makes that copy fail.
    raw.exec("UPDATE contracts SET note = 'old words'");
    raw.exec(statements(SCHEMA).find((s) => s.includes("TABLE IF NOT EXISTS contract_notes"))!);
    raw.exec(
      "CREATE TRIGGER refuse BEFORE INSERT ON contract_notes BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    await expect(upgrade(wrap(raw))).rejects.toThrow();
    expect(raw.pragma("foreign_keys", { simple: true })).toBe(1);
  });
});

describe("rows whose created_at is not a date", () => {
  it("still come through the steps that read their day", async () => {
    const raw = v040Database();
    seedCompletedButOwing(raw);
    raw.exec("UPDATE contracts SET status = 'cancelled', note = 'old words', created_at = '21/12/2567'");
    raw.exec("UPDATE cars SET note = 'car words', created_at = 'yesterday'");
    await upgrade(wrap(raw));

    expect(raw.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    expect(
      raw.prepare("SELECT event_date FROM car_events WHERE type = 'cancelled'").get(),
    ).toEqual({ event_date: "2025-02-05" });
    expect(raw.prepare("SELECT noted_on FROM contract_notes WHERE note = 'old words'").get()).toEqual({
      noted_on: "2025-02-05",
    });
    expect(
      raw.prepare("SELECT COUNT(*) AS n FROM car_events WHERE note = 'car words' AND event_date IS NOT NULL").get(),
    ).toEqual({ n: 1 });
  });
});

describe("a note typed in v0.4.0's client form", () => {
  it("moves into the client's notes, once", async () => {
    const raw = v040Database();
    seedCompletedButOwing(raw);
    raw.exec("UPDATE clients SET note = 'pays on Fridays'");
    const db = wrap(raw);
    await upgrade(db);
    await upgrade(db);

    expect(
      raw.prepare("SELECT type, note, general FROM client_events WHERE client_id = 1 AND type = 'note'").all(),
    ).toEqual([{ type: "note", note: "pays on Fridays", general: 1 }]);
  });
});

describe("a completion entry with an empty note", () => {
  it("leaves no blank note behind when its contract is open again", async () => {
    const raw = v040Database();
    seedCompletedButOwing(raw, 1);
    seedCompletedButOwing(raw, 2);
    // Contract 2 was reopened by an earlier version, which left its entry.
    raw.exec("UPDATE contracts SET status = 'active' WHERE id = 2");
    raw.exec("UPDATE car_events SET note = '' WHERE type = 'contract_completed'");
    raw.exec("UPDATE client_events SET note = '  ' WHERE type = 'contract_completed'");
    await upgrade(wrap(raw));

    for (const table of ["car_events", "client_events"]) {
      expect(raw.prepare(`SELECT contract_id, type, note FROM ${table}`).all()).toEqual([]);
    }
  });
});
