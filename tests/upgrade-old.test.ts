/**
 * Databases made by much older versions of the app must come up to the
 * current schema in one start, keep their rows, and survive a second start.
 * The fixtures are the schema files of those versions, taken from git.
 */
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import { statements, upgrade, type Db } from "../src/db";
import { SCHEMA_VERSION } from "../src/schema";
import * as preseq from "./fixtures/schema-preseq";
import * as v0 from "./fixtures/schema-v0";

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

const NOW = "2025-01-01T00:00:00Z";

function seedCore(raw: Database.Database) {
  raw.prepare("INSERT INTO clients (id, first_name, last_name, created_at) VALUES (1, 'A', 'B', ?)").run(NOW);
  raw.prepare("INSERT INTO cars (id, brand, status, created_at) VALUES (1, 'Toyota', 'on_contract', ?)").run(NOW);
  raw
    .prepare(
      "INSERT INTO contracts (id, client_id, car_id, car_price, down_payment, installment_amount," +
        " installment_count, due_day, first_due_date, status, note, created_at)" +
        " VALUES (1, 1, 1, 100000, 10000, 5000, 18, 5, '2025-02-05', 'active', 'old note', ?)",
    )
    .run(NOW);
}

describe("upgrading the first release's database", () => {
  it("reaches the current version with its rows", async () => {
    const raw = new Database(":memory:");
    raw.exec(v0.SCHEMA);
    seedCore(raw);
    const db = wrap(raw);
    await upgrade(db);
    expect(raw.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM contracts").get()).toEqual({ n: 1 });
    // A second start changes nothing and does not throw.
    await upgrade(db);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM contract_notes").get()).toEqual({ n: 1 });
  });
});

describe("upgrading a database from before notes were numbered by seq", () => {
  it("renames the column before the notes are copied in", async () => {
    const raw = new Database(":memory:");
    for (const s of statements(preseq.SCHEMA)) raw.exec(s);
    raw.pragma(`user_version = ${preseq.SCHEMA_VERSION}`);
    for (const m of preseq.MIGRATIONS) {
      try {
        raw.exec(m);
      } catch {
        // As the old app did: a column already there is fine.
      }
    }
    seedCore(raw);
    raw
      .prepare("INSERT INTO contract_notes (contract_id, noted_on, subject, times, note, created_at) VALUES (1, '2025-03-01', 'installment', 2, 'kept', ?)")
      .run(NOW);
    const db = wrap(raw);
    await upgrade(db);
    expect(raw.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    const notes = raw.prepare("SELECT seq, note FROM contract_notes ORDER BY id").all();
    expect(notes).toEqual([
      { seq: 2, note: "kept" },
      { seq: null, note: "old note" },
    ]);
    await upgrade(db);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM contract_notes").get()).toEqual({ n: 2 });
  });
});
