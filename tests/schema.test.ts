import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";

import { statements, upgrade } from "../src/db";
import { MIGRATIONS, REBUILDS, SCHEMA } from "../src/schema";
import { memoryDb } from "./helpers";

let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
});

describe("applying the schema the way the app does", () => {
  /**
   * openDatabase cannot send the whole script at once: the SQL plugin takes
   * one statement per call, so it strips comments and splits on ";". A
   * semicolon inside a comment used to cut a statement in half, which only
   * showed up in the running app because these tests used exec() on the whole
   * script.
   */
  it("runs statement by statement, comments and all", () => {
    const fresh = new Database(":memory:");
    for (const statement of statements(SCHEMA)) fresh.exec(statement);
    const tables = (
      fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
        name: string;
      }[]
    ).map((t) => t.name);
    expect(tables).toEqual(
      expect.arrayContaining([
        "clients",
        "cars",
        "contracts",
        "installments",
        "payments",
        "car_events",
        "fees",
        "fee_schedule",
        "fee_payments",
        "late_fee_payments",
        "contract_notes",
      ]),
    );
  });
});

/** The database as it was before refinancing had a word for it anywhere. */
function beforeRefinancing(): Database.Database {
  const old = new Database(":memory:");
  old.exec(
    SCHEMA.replace("'cancelled','refinanced'", "'cancelled'")
      .replace("'refinanced','sold','status_changed',", "'sold',")
      .replace("'repossessed','refinanced','cancelled','note'", "'repossessed','note'")
      .replace("  refinanced_from    INTEGER REFERENCES contracts(id),\n", ""),
  );
  old.prepare(
    "INSERT INTO clients (id, first_name, last_name, created_at)" +
      " VALUES (1, 'A', 'B', '2026-08-24T10:00:00')",
  ).run();
  old.prepare(
    "INSERT INTO cars (id, brand, status, created_at)" +
      " VALUES (1, 'Toyota', 'available', '2026-08-24T10:00:00')",
  ).run();
  old.prepare(
    "INSERT INTO contracts (id, client_id, car_id, car_price, down_payment," +
      " installment_amount, installment_count, due_day, first_due_date, status," +
      " created_at) VALUES (7, 1, 1, 60000000, 10000000, 1540000, 40, 15," +
      " '2026-09-15', 'active', '2026-08-24T10:00:00')",
  ).run();
  old.prepare(
    "INSERT INTO installments (contract_id, seq, due_date, amount_due)" +
      " VALUES (7, 1, '2026-09-15', 1540000)",
  ).run();
  old.prepare(
    "INSERT INTO car_events (id, car_id, event_date, type, contract_id)" +
      " VALUES (3, 1, '2026-08-24', 'contract_started', 7)",
  ).run();
  return old;
}

describe("the rebuilds refinancing needed", () => {
  /**
   * The shop's database is full of contracts written before refinancing
   * existed, in tables whose CHECK does not know the word. Every row has to
   * come across, and the new word has to be taken afterwards.
   */
  it("carries the rows across and accepts the new status and event", () => {
    const old = beforeRefinancing();

    // The same switch openDatabase throws: dropping a table is what the
    // tables pointing at it would otherwise refuse.
    old.pragma("foreign_keys = OFF");
    for (const statement of MIGRATIONS.filter((m) => /^ALTER TABLE \w+ ADD COLUMN/.test(m))) {
      try {
        old.exec(statement);
      } catch {
        // Already there.
      }
    }
    for (const version of REBUILDS.slice(1)) {
      for (const statement of version) old.exec(statement);
    }
    for (const statement of MIGRATIONS) {
      try {
        old.exec(statement);
      } catch {
        // Already applied, which is how openDatabase runs them too.
      }
    }
    old.pragma("foreign_keys = ON");

    expect(old.prepare("SELECT car_price FROM contracts WHERE id = 7").get()).toEqual({
      car_price: 60000000,
    });
    expect(
      old.prepare("SELECT COUNT(*) AS n FROM installments WHERE contract_id = 7").get(),
    ).toEqual({ n: 1 });
    expect(old.prepare("SELECT type FROM car_events WHERE id = 3").get()).toEqual({
      type: "contract_started",
    });

    expect(() =>
      old.prepare("UPDATE contracts SET status = 'refinanced' WHERE id = 7").run(),
    ).not.toThrow();
    expect(() =>
      old
        .prepare(
          "INSERT INTO car_events (car_id, event_date, type, contract_id)" +
            " VALUES (1, '2026-09-03', 'refinanced', 7)",
        )
        .run(),
    ).not.toThrow();
    expect(() =>
      old
        .prepare(
          "INSERT INTO client_events (client_id, event_date, type, contract_id)" +
            " VALUES (1, '2026-09-03', 'refinanced', 7)",
        )
        .run(),
    ).not.toThrow();
    // So does the entry a status set by hand writes to the car's log.
    expect(() =>
      old
        .prepare(
          "INSERT INTO car_events (car_id, event_date, type, note)" +
            " VALUES (1, '2026-09-03', 'status_changed', 'Available → Sold')",
        )
        .run(),
    ).not.toThrow();
    // The column the new contract points back through arrives with them.
    expect(() =>
      old.prepare("UPDATE contracts SET refinanced_from = NULL WHERE id = 7").run(),
    ).not.toThrow();
  });
});

const insertClient = () =>
  db
    .prepare("INSERT INTO clients (first_name, last_name, created_at) VALUES (?, ?, ?)")
    .run("Somchai", "Jaidee", "2026-08-24T10:00:00");

const insertCar = () =>
  db
    .prepare("INSERT INTO cars (brand, status, created_at) VALUES (?, 'available', ?)")
    .run("Toyota", "2026-08-24T10:00:00");

describe("SCHEMA", () => {
  it("creates every table", () => {
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r: any) => r.name);
    for (const table of [
      "clients",
      "cars",
      "contracts",
      "installments",
      "payments",
      "car_events",
    ]) {
      expect(names).toContain(table);
    }
  });

  it("is safe to run twice", () => {
    expect(() => db.exec(SCHEMA)).not.toThrow();
  });

  it("keeps Thai IDs unique", () => {
    const insert = db.prepare(
      "INSERT INTO clients (first_name, last_name, thai_id, created_at) VALUES (?, ?, ?, ?)",
    );
    insert.run("A", "B", "1101700207269", "2026-08-24T10:00:00");
    expect(() => insert.run("C", "D", "1101700207269", "2026-08-24T10:00:00")).toThrow();
  });

  it("keeps plate numbers unique", () => {
    const insert = db.prepare(
      "INSERT INTO cars (brand, plate_number, status, created_at) VALUES (?, ?, 'available', ?)",
    );
    insert.run("Toyota", "1กก1234", "2026-08-24T10:00:00");
    expect(() => insert.run("Honda", "1กก1234", "2026-08-24T10:00:00")).toThrow();
  });

  it("constrains car status", () => {
    expect(() =>
      db
        .prepare("INSERT INTO cars (brand, status, created_at) VALUES (?, 'wrecked', ?)")
        .run("Toyota", "2026-08-24T10:00:00"),
    ).toThrow();
  });

  it("constrains contract status", () => {
    insertClient();
    insertCar();
    expect(() =>
      db
        .prepare(
          "INSERT INTO contracts (client_id, car_id, car_price, down_payment," +
            " installment_amount, installment_count, due_day, first_due_date, status," +
            " created_at) VALUES (1, 1, 1, 0, 1, 1, 15, '2026-09-15', 'paused', ?)",
        )
        .run("2026-08-24T10:00:00"),
    ).toThrow();
  });

  it("enforces foreign keys", () => {
    expect(() =>
      db
        .prepare(
          "INSERT INTO contracts (client_id, car_id, car_price, down_payment," +
            " installment_amount, installment_count, due_day, first_due_date, status," +
            " created_at) VALUES (999, 999, 1, 0, 1, 1, 15, '2026-09-15', 'active', ?)",
        )
        .run("2026-08-24T10:00:00"),
    ).toThrow();
  });

  it("requires a positive payment amount", () => {
    insertClient();
    insertCar();
    db.prepare(
      "INSERT INTO contracts (id, client_id, car_id, car_price, down_payment," +
        " installment_amount, installment_count, due_day, first_due_date, status," +
        " created_at) VALUES (1, 1, 1, 60000000, 10000000, 1540000, 40, 15," +
        " '2026-09-15', 'active', ?)",
    ).run("2026-08-24T10:00:00");
    db.prepare(
      "INSERT INTO installments (id, contract_id, seq, due_date, amount_due)" +
        " VALUES (1, 1, 1, '2026-09-15', 1540000)",
    ).run();
    expect(() =>
      db
        .prepare(
          "INSERT INTO payments (installment_id, paid_on, amount, created_at)" +
            " VALUES (1, '2026-09-15', 0, ?)",
        )
        .run("2026-08-24T10:00:00"),
    ).toThrow();
  });

  it("keeps installment sequence numbers unique per contract", () => {
    insertClient();
    insertCar();
    db.prepare(
      "INSERT INTO contracts (id, client_id, car_id, car_price, down_payment," +
        " installment_amount, installment_count, due_day, first_due_date, status," +
        " created_at) VALUES (1, 1, 1, 60000000, 10000000, 1540000, 40, 15," +
        " '2026-09-15', 'active', ?)",
    ).run("2026-08-24T10:00:00");
    const insert = db.prepare(
      "INSERT INTO installments (contract_id, seq, due_date, amount_due)" +
        " VALUES (1, 1, '2026-09-15', 1540000)",
    );
    insert.run();
    expect(() => insert.run()).toThrow();
  });
});

describe("the rebuild cancelling needed", () => {
  it("keeps titled notes and takes a cancelled contract in both logs", () => {
    const old = new Database(":memory:");
    old.exec(
      SCHEMA.replace("'status_changed',\n                              'cancelled','note'", "'status_changed',\n                              'note'")
        .replace("'refinanced','cancelled','note'", "'refinanced','note'"),
    );
    old.prepare("INSERT INTO cars (id, brand, status, created_at) VALUES (1, 'Toyota', 'available', 'x')").run();
    old.prepare("INSERT INTO clients (id, first_name, last_name, created_at) VALUES (1, 'A', 'B', 'x')").run();
    old.prepare(
      "INSERT INTO car_events (id, car_id, event_date, type, title, label, general)" +
        " VALUES (5, 1, '2026-11-01', 'note', 'Tyres', 'Service', 1)",
    ).run();
    expect(() =>
      old.prepare("INSERT INTO car_events (car_id, event_date, type) VALUES (1, 'd', 'cancelled')").run(),
    ).toThrow();
    old.prepare(
      "INSERT INTO contracts (id, client_id, car_id, car_price, installment_amount," +
        " installment_count, due_day, first_due_date, status, created_at)" +
        " VALUES (9, 1, 1, 100, 10, 10, 1, '2026-12-01', 'cancelled', '2026-11-28T01:00:00')",
    ).run();

    old.pragma("foreign_keys = OFF");
    for (const version of REBUILDS.slice(4)) {
      for (const statement of version) old.exec(statement);
    }
    old.pragma("foreign_keys = ON");

    expect(old.prepare("SELECT title, label, general FROM car_events WHERE id = 5").get()).toEqual({
      title: "Tyres",
      label: "Service",
      general: 1,
    });
    // The cancellation from before it was logged is backfilled, once.
    for (const table of ["car_events", "client_events"]) {
      expect(
        old.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE contract_id = 9 AND type = 'cancelled'`).get(),
      ).toEqual({ n: 1 });
    }
    for (const [table, owner] of [["car_events", "car_id"], ["client_events", "client_id"]]) {
      expect(() =>
        old.prepare(`INSERT INTO ${table} (${owner}, event_date, type) VALUES (1, 'd', 'cancelled')`).run(),
      ).not.toThrow();
    }
  });
});

describe("an insurance row with only the police fine", () => {
  beforeEach(() => {
    insertClient();
    insertCar();
    db.prepare(
      "INSERT INTO contracts (id, client_id, car_id, car_price, down_payment," +
        " installment_amount, installment_count, due_day, first_due_date, status," +
        " created_at) VALUES (1, 1, 1, 60000000, 10000000, 1540000, 40, 15," +
        " '2026-09-15', 'active', ?)",
    ).run("2026-08-24T10:00:00");
  });
  const fee = (type: string, amount: number, officer: number | null) =>
    db
      .prepare(
        "INSERT INTO fees (contract_id, type, due_on, amount, officer_amount, created_at)" +
          " VALUES (1, ?, '2026-12-05', ?, ?, '2026-12-05T10:00:00')",
      )
      .run(type, amount, officer);

  it("takes 0 insurance only when a fine is on the row", () => {
    expect(() => fee("insurance", 0, 25000)).not.toThrow();
    expect(() => fee("insurance", 0, null)).toThrow();
    expect(() => fee("down", 0, 25000)).toThrow();
  });

  it("is carried across by the v9 rebuild", () => {
    fee("insurance", 100000, 50000);
    db.pragma("foreign_keys = OFF");
    for (const statement of REBUILDS[8]) db.exec(statement);
    db.pragma("foreign_keys = ON");
    expect(db.prepare("SELECT amount, officer_amount FROM fees").all()).toEqual([
      { amount: 100000, officer_amount: 50000 },
    ]);
    expect(() => fee("insurance", 0, 25000)).not.toThrow();
  });
});

describe("a migration that fails", () => {
  it("is ignored when it ran before, and reported when the file refused it", async () => {
    const db = memoryDb();
    await upgrade(db);
    await expect(upgrade(db)).resolves.toBeUndefined();

    const locked = {
      ...db,
      execute: async (sql: string, params?: unknown[]) => {
        // The app's database plugin rejects with a string, not an Error.
        if (sql.includes("ADD COLUMN passport_no")) throw "(code: 5) database is locked";
        return db.execute(sql, params);
      },
    };
    await expect(upgrade(locked)).rejects.toBe("(code: 5) database is locked");
  });
});
