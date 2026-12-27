/**
 * The database interface and every query in the application.
 *
 * Queries are written with `?` placeholders and take the Db interface, so
 * the same code runs against @tauri-apps/plugin-sql in the application and
 * against better-sqlite3 in tests.
 */

import Database from "@tauri-apps/plugin-sql";
import { exists } from "@tauri-apps/plugin-fs";
import { join } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";

import { upgradeBackup } from "./backup";
import { dataDir } from "./datadir";

import {
  DEFAULT_RULES,
  downParts,
  downRules,
  generateSchedule,
  lateCount,
  lateFee,
  outstanding,
  rulesOn,
  scheduleFeeLines,
  todayIso,
  totalFee,
  type LateFeeLine,
  type OverdueRow,
  type RuleChange,
  type Rules,
} from "./money";
import { MIGRATIONS, REBUILDS, SCHEMA, SCHEMA_VERSION } from "./schema";

export interface Db {
  select<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<{ lastInsertId: number }>;
  /**
   * Run `work` as one transaction: all of its writes land, or none do. Absent
   * on the Db handed to `work`, which is already inside one.
   */
  transaction?<T>(work: (tx: Db) => Promise<T>): Promise<T>;
}

/**
 * Run several writes as one: a crash, a pulled drive or a refused step in the
 * middle leaves the database as it was before, never half written. Inside a
 * transaction already, the work joins it.
 */
export function inTransaction<T>(db: Db, work: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction ? db.transaction(work) : work(db);
}

/**
 * A Db over a single connection whose calls take turns, so a transaction's
 * statements are never interleaved with another page's. Inside one, `work`
 * must use the Db it is given: a call on the outer one waits for its turn,
 * which comes only after the transaction ends.
 */
export function serialized(raw: Db): Db {
  let gate: Promise<unknown> = Promise.resolve();
  const turn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = gate.then(work, work);
    gate = run.catch(() => {});
    return run;
  };
  return {
    select: (sql, params) => turn(() => raw.select(sql, params)),
    execute: (sql, params) => turn(() => raw.execute(sql, params)),
    transaction: <T>(work: (tx: Db) => Promise<T>) =>
      turn(async () => {
        // Takes the write lock at once, so nothing else writes in between.
        await raw.execute("BEGIN IMMEDIATE");
        try {
          const result = await work(raw);
          await raw.execute("COMMIT");
          return result;
        } catch (e) {
          await raw.execute("ROLLBACK").catch(() => {});
          throw e;
        }
      }),
  };
}

/** Rewrite `?` placeholders as `$1, $2, …`, which is how the plugin binds them. */
export function toDollarPlaceholders(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

/**
 * Split a SQL script into single statements, which is all the SQL plugin
 * takes. Comments come out first: the split is on ";", and a semicolon inside
 * a comment would otherwise cut a statement in half.
 */
export function statements(sql: string): string[] {
  return sql
    .replace(/--[^\n]*/g, "")
    .split(";")
    .filter((statement) => statement.trim());
}

/** An ISO-8601 timestamp for created_at columns. */
export function nowIso(): string {
  return new Date().toISOString().slice(0, 19);
}

/**
 * A rebuild interrupted between copying a table and swapping it into place
 * leaves the copy behind. That copy still holds rows pointing at other tables,
 * which silently refuses deletes elsewhere, so it is settled on every start:
 * if the table it was replacing is gone, the copy is the data and takes its
 * name; if the table is there, the copy is dead weight.
 */
export async function settleInterruptedRebuilds(db: Db): Promise<void> {
  const leftovers = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_rebuilt'",
  );
  for (const { name } of leftovers) {
    const target = name.slice(0, -"_rebuilt".length);
    const [{ n }] = await db.select<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?",
      [target],
    );
    // A table name cannot be bound; these come from sqlite_master, not input.
    await db.execute(n > 0 ? `DROP TABLE ${name}` : `ALTER TABLE ${name} RENAME TO ${target}`);
  }
}

let opening: Promise<Db> | undefined;

/**
 * Open the application database, enable foreign keys, and apply the schema.
 * Only once: React's StrictMode starts the app twice in development, and two
 * rebuilds running side by side rename each other's tables out from under
 * them.
 */
export function openDatabase(): Promise<Db> {
  opening ??= openOnce().catch((e) => {
    // Let a later try (say, once the drive is plugged in) start afresh.
    opening = undefined;
    throw e;
  });
  return opening;
}

const writeListeners = new Set<() => void>();

/**
 * Be told after each write to the database, so a view that stays on screen
 * across pages (the sidebar's counts) can read again. Returns the unsubscribe.
 */
export function onDbWrite(listener: () => void): () => void {
  writeListeners.add(listener);
  return () => {
    writeListeners.delete(listener);
  };
}

/** The same database, telling the write listeners after each execute. */
export function notifyingWrites(db: Db): Db {
  const notify = () => {
    for (const listener of writeListeners) listener();
  };
  return {
    select: (sql, params) => db.select(sql, params),
    async execute(sql, params) {
      const result = await db.execute(sql, params);
      notify();
      return result;
    },
    // Told once, after the whole transaction has landed.
    transaction: db.transaction
      ? async <T>(work: (tx: Db) => Promise<T>) => {
          const result = await inTransaction(db, work);
          notify();
          return result;
        }
      : undefined,
  };
}

async function openOnce(): Promise<Db> {
  const dir = await dataDir();
  // An external disk that is not plugged in would otherwise be treated as an
  // empty folder, and the shop would be handed a new, empty database.
  if (!(await exists(dir))) throw new Error("err_data_folder_missing");
  // One connection, opened on the Rust side: see open_database in lib.rs.
  const database = Database.get(
    await invoke<string>("open_database", { path: await join(dir, "okrotdee.db") }),
  );

  const raw: Db = {
    async select<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      return database.select<T[]>(toDollarPlaceholders(sql), params);
    },
    async execute(sql: string, params: unknown[] = []) {
      const result = await database.execute(toDollarPlaceholders(sql), params);
      return { lastInsertId: Number(result.lastInsertId ?? 0) };
    },
  };

  const db = serialized(raw);
  // The only connection, so this holds for every query the app makes.
  await db.execute("PRAGMA foreign_keys = ON");

  // The day's startup backup is taken after this, from the upgraded file, so
  // an upgrade gets a copy of its own first. No copy, no upgrade.
  const [{ user_version }] = await db.select<{ user_version: number }>("PRAGMA user_version");
  const hasTables =
    (await db.select("SELECT name FROM sqlite_master WHERE type = 'table' LIMIT 1")).length > 0;
  if (hasTables && user_version < SCHEMA_VERSION) await upgradeBackup(db, user_version);

  await upgrade(db);
  return notifyingWrites(db);
}

/**
 * A migration that ran on an earlier start fails again on this one: its column
 * is already there, or already renamed. Any other failure (a locked, full or
 * read-only file) is real, and would leave the app running without a column.
 */
function ignoreApplied(e: unknown): void {
  const text = e instanceof Error ? e.message : String(e);
  if (!/duplicate column name|no such column: "?times\b/i.test(text)) throw e;
}

/**
 * Bring a database of any earlier version up to this one. Exported so the
 * shop's own backups can be put through it in tests, the same way.
 */
export async function upgrade(db: Db): Promise<void> {
  // A database with no tables yet gets the current schema outright, so the
  // rebuilds below — which describe tables as they were in older versions —
  // must not run against it.
  const fresh =
    (await db.select("SELECT name FROM sqlite_master WHERE type = 'table' LIMIT 1")).length === 0;

  // Before the schema: a table a rebuild never finished swapping in would
  // otherwise be shadowed by an empty one created here.
  await settleInterruptedRebuilds(db);

  for (const statement of statements(SCHEMA)) {
    await db.execute(statement);
  }

  const [{ user_version }] = await db.select<{ user_version: number }>("PRAGMA user_version");
  if (!fresh && user_version < SCHEMA_VERSION) {
    // A rebuild drops the old table, which the tables pointing at it would
    // otherwise refuse. Nothing is deleted: every row is copied first.
    await db.execute("PRAGMA foreign_keys = OFF");
    // Back on even when a step fails: the connection outlives the failure, and
    // whatever runs on it next must not skip the checks.
    try {
      // Columns a later rebuild copies by name have to be there before it, under
      // the names it uses. Only the columns: the data steps belong after, on the
      // rebuilt tables (one empties fees.paid_on, which the v1 rebuild still reads).
      for (const statement of MIGRATIONS.filter((m) =>
        /^ALTER TABLE \w+ (ADD|RENAME) COLUMN/.test(m),
      )) {
        await db.execute(statement).catch(ignoreApplied);
      }
      // Each step records its version as it finishes, so a start cut short
      // carries on from the step it stopped at instead of running the finished
      // ones again (one copies notes, and would copy them twice).
      // A step is one transaction with its version, so it lands whole or not at all.
      for (let version = user_version; version < SCHEMA_VERSION; version++) {
        await inTransaction(db, async (tx) => {
          for (const statement of REBUILDS[version]) await tx.execute(statement);
          // Not a bound parameter: SQLite does not allow one in a PRAGMA.
          await tx.execute(`PRAGMA user_version = ${version + 1}`);
        });
      }
    } finally {
      await db.execute("PRAGMA foreign_keys = ON");
    }
  }
  if (user_version < SCHEMA_VERSION) {
    // Not a bound parameter: SQLite does not allow one in a PRAGMA.
    await db.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }

  // Columns added since. Run after the rebuilds, so a rebuilt table gets them
  // too; already applied on every start after the first.
  for (const statement of MIGRATIONS) {
    await db.execute(statement).catch(ignoreApplied);
  }
  await joinPlates(db);

  if (!fresh && user_version < SCHEMA_VERSION) {
    // Older versions closed a contract once its installments were paid, even
    // with down payment, fees or late fees still owed. Those open again, so
    // the money can be recorded; the rest stay closed.
    const closed = await db.select<{ id: number }>(
      "SELECT id FROM contracts WHERE status = 'completed'",
    );
    for (const { id } of closed) await syncContractStatus(db, id);
  }
}

/**
 * Plates saved before they were joined on save. Cheap to run on every start:
 * only plates that still have a gap are looked at. One already taken by its
 * joined spelling is left as it is rather than refused.
 */
export async function joinPlates(db: Db): Promise<void> {
  const cars = await db.select<{ id: number; plate_number: string }>(
    "SELECT id, plate_number FROM cars WHERE plate_number LIKE '% %'",
  );
  for (const { id, plate_number } of cars) {
    const joined = normalizePlate(plate_number);
    if (joined === plate_number) continue;
    await db
      .execute("UPDATE cars SET plate_number = ? WHERE id = ?", [joined, id])
      .catch(() => {});
  }
}

export interface Client {
  id: number;
  first_name: string;
  last_name: string;
  nickname: string | null;
  thai_id: string | null;
  /** A foreign client's passport, in capitals without spaces. */
  passport_no: string | null;
  phone: string | null;
  /** Where the client lives. */
  address: string | null;
  lo_work: string | null;
  note: string | null;
  created_at: string;
}

export type ClientFields = Omit<Client, "id" | "created_at">;

export interface ContractRow {
  id: number;
  client_id: number;
  car_id: number;
  car_price: number;
  down_payment: number;
  installment_amount: number;
  installment_count: number;
  due_day: number;
  first_due_date: string;
  status: string;
  /** The contract this one replaced, when the client refinanced. */
  refinanced_from: number | null;
  note: string | null;
  created_at: string;
  grace_days: number;
  late_fee_percent: number;
  repossess_after: number;
  down_fee_percent: number | null;
  /** The day a repossessed, cancelled or refinanced contract ended; null while it runs. */
  closed_on?: string | null;
  /** The odometer as the car went out, and as it came back; null when not read. */
  mileage_out?: number | null;
  mileage_in?: number | null;
  /** 1 when the car came back and the reading was left for later. */
  mileage_skipped?: number | null;
  mileage_unit?: MileageUnit;
  first_name?: string;
  last_name?: string;
  brand?: string;
  series?: string | null;
  plate_number?: string | null;
}

/** A contract's own late-fee rules, in the shape money.ts takes. */
export function contractRules(c: {
  grace_days: number;
  late_fee_percent: number;
  repossess_after: number;
  down_fee_percent?: number | null;
}): Rules {
  return {
    graceDays: c.grace_days,
    feePercent: c.late_fee_percent,
    downFeePercent: c.down_fee_percent ?? c.late_fee_percent,
    repossessAfter: c.repossess_after,
  };
}

/** The shop rules every new contract starts with. */
export async function shopRules(db: Db): Promise<Rules> {
  const [row] = await db.select<{
    grace_days: number;
    late_fee_percent: number;
    repossess_after: number;
    down_fee_percent: number | null;
  }>(
    "SELECT grace_days, late_fee_percent, repossess_after, down_fee_percent FROM rules WHERE id = 1",
  );
  return row ? contractRules(row) : DEFAULT_RULES;
}

/** Turn down rules that would charge nonsense, before anything is written. */
export function checkRules(rules: Rules): void {
  const whole = (n: number, min: number) => Number.isInteger(n) && n >= min;
  if (!whole(rules.graceDays, 0) || !whole(rules.repossessAfter, 1)) {
    throw new Error("err_rules_invalid");
  }
  for (const percent of [rules.feePercent, rules.downFeePercent]) {
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      throw new Error("err_rules_invalid");
    }
  }
}

/** Change the shop rules. Contracts already written keep their own. */
export async function setShopRules(db: Db, rules: Rules): Promise<void> {
  return inTransaction(db, async (db) => {
    checkRules(rules);
    await db.execute(
      "INSERT INTO rules (id, grace_days, late_fee_percent, repossess_after, down_fee_percent)" +
        " VALUES (1, ?, ?, ?, ?)" +
        " ON CONFLICT(id) DO UPDATE SET grace_days = excluded.grace_days," +
        " late_fee_percent = excluded.late_fee_percent, repossess_after = excluded.repossess_after," +
        " down_fee_percent = excluded.down_fee_percent",
      [rules.graceDays, rules.feePercent, rules.repossessAfter, rules.downFeePercent],
    );
  });
}

/** The changes made to one contract's rules since it was written. */
export async function contractRuleChanges(db: Db, contractId: number): Promise<RuleChange[]> {
  const rows = await db.select<{
    starts_on: string;
    grace_days: number;
    late_fee_percent: number;
    repossess_after: number;
    down_fee_percent: number | null;
  }>(
    "SELECT starts_on, grace_days, late_fee_percent, repossess_after, down_fee_percent" +
      " FROM contract_rule_changes WHERE contract_id = ? ORDER BY starts_on",
    [contractId],
  );
  return rows.map((r) => ({ startsOn: r.starts_on, rules: contractRules(r) }));
}

/**
 * Change one contract's rules for charges due on or after `startsOn`. Charges
 * due earlier keep the rules they were fined under. A second change on the
 * same day replaces the first.
 */
export async function setContractRules(
  db: Db,
  contractId: number,
  rules: Rules,
  startsOn: string,
): Promise<void> {
  return inTransaction(db, async (db) => {
    checkRules(rules);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) throw new Error("err_rules_invalid");
    await checkContractOpen(db, contractId);
    // New rules can charge late fees the closed contract could never collect.
    await checkContractCanReopen(db, contractId);
    await db.execute(
      "INSERT INTO contract_rule_changes (contract_id, starts_on, grace_days," +
        " late_fee_percent, repossess_after, down_fee_percent, created_at)" +
        " VALUES (?, ?, ?, ?, ?, ?, ?)" +
        " ON CONFLICT(contract_id, starts_on) DO UPDATE SET grace_days = excluded.grace_days," +
        " late_fee_percent = excluded.late_fee_percent, repossess_after = excluded.repossess_after," +
        " down_fee_percent = excluded.down_fee_percent, created_at = excluded.created_at",
      [
        contractId,
        startsOn,
        rules.graceDays,
        rules.feePercent,
        rules.repossessAfter,
        rules.downFeePercent,
        nowIso(),
      ],
    );
  });
}

/** A LIKE pattern finding the text anywhere, its % and _ read as themselves. */
function contains(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** A search's words: each must be found in the row, in any of its fields. */
function searchWords(q: string | undefined): string[] {
  return (q ?? "").trim().split(/\s+/).filter(Boolean);
}

/** A word without its dashes; one of nothing but dashes stays, or it would match every row. */
function undashed(word: string): string {
  return word.replace(/-/g, "") || word;
}

/**
 * The same rule for a list already on screen: every word typed is found
 * somewhere in `text`, in any order and any case. A plate typed with spaces
 * ("1 กก 1234") still finds the joined spelling it is saved in, and a number
 * is found typed with dashes or without.
 */
export function matchesSearch(text: string, q: string): boolean {
  const hay = text.toLowerCase();
  const bare = hay.replace(/-/g, "");
  return searchWords(q.toLowerCase()).every(
    (w) => hay.includes(w) || bare.includes(undashed(w)),
  );
}

export async function listClients(db: Db, q?: string): Promise<Client[]> {
  const words = searchWords(q);
  if (words.length) {
    // A phone, Thai ID or passport is matched typed with dashes or without.
    const one =
      "(first_name LIKE ? ESCAPE '\\' OR last_name LIKE ? ESCAPE '\\'" +
      " OR nickname LIKE ? ESCAPE '\\' OR thai_id LIKE ? ESCAPE '\\'" +
      " OR passport_no LIKE ? ESCAPE '\\'" +
      " OR REPLACE(REPLACE(phone, '-', ''), ' ', '') LIKE ? ESCAPE '\\')";
    return db.select<Client>(
      "SELECT * FROM clients WHERE " +
        words.map(() => one).join(" AND ") +
        " ORDER BY first_name, last_name",
      words.flatMap((w) => {
        const like = contains(w);
        const number = contains(undashed(w));
        return [like, like, like, number, number, number];
      }),
    );
  }
  return db.select<Client>("SELECT * FROM clients ORDER BY first_name, last_name");
}

export async function getClient(db: Db, id: number): Promise<Client | undefined> {
  return (await db.select<Client>("SELECT * FROM clients WHERE id = ?", [id]))[0];
}

/**
 * Saved clients who may be the same person: the same first and last name, the
 * same passport number, or a phone number in common. Only a warning, never a
 * refusal: two people can share a name, a family can share a phone, and two
 * countries can issue the same passport number.
 */
export function similarClients(
  existing: Client[],
  fields: Pick<ClientFields, "first_name" | "last_name" | "phone" | "passport_no">,
  exceptId: number | null = null,
): Client[] {
  const name = (s: string) => s.trim().toLowerCase();
  // Digits only, so "081-234-5678" and "0812345678" are one number. Too short
  // to be a phone number is left out: it would match by chance.
  const numbers = (phone: string | null) =>
    (phone ?? "")
      .split("\n")
      .map((p) => p.replace(/\D/g, ""))
      .filter((p) => p.length >= 6);
  const theirs = new Set(numbers(fields.phone));
  return existing.filter(
    (c) =>
      c.id !== exceptId &&
      ((name(c.first_name) === name(fields.first_name) &&
        name(c.last_name) === name(fields.last_name)) ||
        (!!fields.passport_no && c.passport_no === fields.passport_no) ||
        numbers(c.phone).some((p) => theirs.has(p))),
  );
}

export async function createClient(db: Db, fields: ClientFields): Promise<number> {
  return inTransaction(db, async (db) => {
    const { lastInsertId } = await db.execute(
      "INSERT INTO clients (first_name, last_name, nickname, thai_id, passport_no, phone," +
        " address, lo_work, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        fields.first_name,
        fields.last_name,
        fields.nickname,
        fields.thai_id,
        fields.passport_no,
        fields.phone,
        fields.address,
        fields.lo_work,
        fields.note,
        nowIso(),
      ],
    );
    return lastInsertId;
  });
}

export async function updateClient(db: Db, id: number, fields: ClientFields): Promise<void> {
  return inTransaction(db, async (db) => {
    await db.execute(
      "UPDATE clients SET first_name = ?, last_name = ?, nickname = ?, thai_id = ?, passport_no = ?," +
        " phone = ?, address = ?, lo_work = ?, note = ? WHERE id = ?",
      [
        fields.first_name,
        fields.last_name,
        fields.nickname,
        fields.thai_id,
        fields.passport_no,
        fields.phone,
        fields.address,
        fields.lo_work,
        fields.note,
        id,
      ],
    );
  });
}

/** Every contract this client signed, as the main client or alongside one. */
export async function clientContracts(db: Db, clientId: number): Promise<ContractRow[]> {
  return db.select<ContractRow>(
    "SELECT c.*, cars.brand, cars.series, cars.plate_number FROM contracts c" +
      " JOIN cars ON cars.id = c.car_id WHERE c.client_id = ?" +
      " OR c.id IN (SELECT contract_id FROM contract_clients WHERE client_id = ?)" +
      // Saved in the same second, as a refinance and its new contract are,
      // the later record is the newer one.
      " ORDER BY c.created_at DESC, c.id DESC",
    [clientId, clientId],
  );
}

/** The people signing alongside the main client, who stays on the contract row. */
export async function contractCoClients(db: Db, contractId: number): Promise<Client[]> {
  return db.select<Client>(
    "SELECT cl.* FROM contract_clients cc JOIN clients cl ON cl.id = cc.client_id" +
      " WHERE cc.contract_id = ? ORDER BY cl.first_name, cl.last_name",
    [contractId],
  );
}

export async function addContractCoClient(
  db: Db,
  contractId: number,
  clientId: number,
): Promise<void> {
  return inTransaction(db, async (db) => {
    const contract = await getContract(db, contractId);
    if (!contract) throw new Error("err_no_such_contract");
    await checkContractOpen(db, contractId);
    await checkContractCanReopen(db, contractId);
    // The main client is already on the contract; listing them again would show
    // the same person twice.
    if (contract.client_id === clientId) throw new Error("err_client_already_on_contract");
    await db.execute(
      "INSERT OR IGNORE INTO contract_clients (contract_id, client_id, created_at)" +
        " VALUES (?, ?, ?)",
      [contractId, clientId, nowIso()],
    );
  });
}

/**
 * The contracts a client co-signed, as history entries on the day they were
 * added. Read from the co-signer list itself, so one added before this was
 * shown appears too, and one removed goes from the history with it.
 */
export async function coSignedEvents(db: Db, clientId: number): Promise<ClientEvent[]> {
  const rows = await db.select<{ contract_id: number; created_at: string }>(
    "SELECT contract_id, created_at FROM contract_clients WHERE client_id = ? ORDER BY created_at, contract_id",
    [clientId],
  );
  return rows.map((r) => {
    // created_at is UTC; the day it fell on here is the day staff added them.
    const at = new Date(`${r.created_at}Z`);
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
      id: -r.contract_id,
      client_id: clientId,
      event_date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
      type: "co_signed",
      contract_id: r.contract_id,
      note: null,
      title: null,
      label: null,
      fixed: true,
    };
  });
}

export async function removeContractCoClient(
  db: Db,
  contractId: number,
  clientId: number,
): Promise<void> {
  return inTransaction(db, async (db) => {
    // Who signed a contract closed for good is part of its record.
    await checkContractOpen(db, contractId);
    await checkContractCanReopen(db, contractId);
    await db.execute(
      "DELETE FROM contract_clients WHERE contract_id = ? AND client_id = ?",
      [contractId, clientId],
    );
  });
}

/**
 * Delete a client who was entered in error. Refused once contracts reference
 * them: the app's connections do not all have PRAGMA foreign_keys on, so this
 * check, not the constraint, is what protects the history.
 */
export async function deleteClient(db: Db, id: number): Promise<void> {
  return inTransaction(db, async (db) => {
    if ((await clientContracts(db, id)).length > 0) {
      throw new Error("err_client_has_contracts");
    }
    if ((await listSales(db, { client_id: id })).length > 0) throw new Error("err_client_has_sales");
    await db.execute("DELETE FROM client_events WHERE client_id = ?", [id]);
    await db.execute("DELETE FROM clients WHERE id = ?", [id]);
  });
}

/** A line in a client's history: what happened, on what day, and any note. */
export interface ClientEvent {
  id: number;
  client_id: number;
  event_date: string;
  type: string;
  contract_id: number | null;
  note: string | null;
  title: string | null;
  label: string | null;
  /** Read from elsewhere, not kept in the history: shown, never edited. */
  fixed?: boolean;
  /** The cash sale it stands for. */
  sale?: Sale;
}

export async function clientEvents(db: Db, clientId: number): Promise<ClientEvent[]> {
  return db.select<ClientEvent>(
    // Same day, same order it was written: a refinancing ends one contract
    // and starts the next within a minute, and only the writing order tells
    // them apart.
    // General notes stay in the notes drawer, out of the history.
    "SELECT * FROM client_events WHERE client_id = ? AND general = 0 ORDER BY event_date, id",
    [clientId],
  );
}

export async function addClientEvent(
  db: Db,
  clientId: number,
  eventDate: string,
  type: string,
  contractId: number | null = null,
  note: string | null = null,
  /** A name staff gave the entry, shown in place of its kind. */
  label: string | null = null,
): Promise<void> {
  await db.execute(
    "INSERT INTO client_events (client_id, event_date, type, contract_id, note, label)" +
      " VALUES (?, ?, ?, ?, ?, ?)",
    [clientId, eventDate, type, contractId, note, label],
  );
}

/** Correct an entry: the day it happened, and what was written about it. */
export async function setClientEvent(
  db: Db,
  id: number,
  eventDate: string,
  note: string | null,
  // Left out, the kind of entry stays as it was.
  type?: string,
  label: string | null = null,
): Promise<void> {
  return inTransaction(db, async (db) => {
    await db.execute(
      "UPDATE client_events SET event_date = ?, note = ?, type = COALESCE(?, type), label = ? WHERE id = ?",
      [eventDate, note, type ?? null, label, id],
    );
    await syncEventDate(db, "client_events", "car_events", id, eventDate);
  });
}

// A client's and a car's history both hold the notes staff write on them;
// these read and write those notes in the notes drawer's shape.
type NoteLog = { table: "client_events"; owner: "client_id" } | { table: "car_events"; owner: "car_id" };

async function logNotes(db: Db, log: NoteLog, ownerId: number) {
  const rows = await db.select<{
    id: number;
    event_date: string;
    title: string | null;
    note: string | null;
    general: number;
    type: string;
    label: string | null;
  }>(
    `SELECT id, event_date, title, note, general, type, label FROM ${log.table}` +
      // What staff wrote by hand: words of their own, on no contract (a
      // contract writes its own entries).
      ` WHERE ${log.owner} = ? AND contract_id IS NULL AND (note IS NOT NULL OR title IS NOT NULL)` +
      // The car form writes a status change with words of its own; not a note.
      // An odometer reading, too, carries its reason and is no note.
      " AND type NOT IN ('status_changed', 'mileage_update')" +
      " ORDER BY event_date DESC, id DESC",
    [ownerId],
  );
  return rows.map((e) => ({
    id: e.id,
    noted_on: e.event_date,
    title: e.title,
    note: e.note,
    action: null,
    subject: null,
    seq: null,
    on_date: null,
    for_what: null,
    general: !!e.general,
    type: e.type,
    label: e.label,
  }));
}

type LogNoteFields = {
  noted_on: string;
  title: string | null;
  note: string | null;
  /** True keeps the note out of the history, in the notes drawer only. */
  general?: boolean;
  /** The kind it reads under in the history; a plain note when left out. */
  type?: string;
  label?: string | null;
};

async function saveLogNote(db: Db, log: NoteLog, ownerId: number, f: LogNoteFields, id: number | null) {
  if (id) {
    await db.execute(
      `UPDATE ${log.table} SET event_date = ?, title = ?, note = ?, general = ?, type = ?,` +
        " label = ? WHERE id = ?",
      [f.noted_on, f.title, f.note, f.general ? 1 : 0, f.type ?? "note", f.label ?? null, id],
    );
    return;
  }
  await db.execute(
    `INSERT INTO ${log.table} (${log.owner}, event_date, type, note, title, general, label)` +
      " VALUES (?, ?, ?, ?, ?, ?, ?)",
    [ownerId, f.noted_on, f.type ?? "note", f.note, f.title, f.general ? 1 : 0, f.label ?? null],
  );
}

const CLIENT_LOG = { table: "client_events", owner: "client_id" } as const;
const CAR_LOG = { table: "car_events", owner: "car_id" } as const;

/** The notes staff wrote on a client, newest first. */
export const clientNotes = (db: Db, clientId: number) => logNotes(db, CLIENT_LOG, clientId);
/** Writes a note on a client (id null) or corrects one. */
export const saveClientNote = (db: Db, clientId: number, f: LogNoteFields, id: number | null) =>
  saveLogNote(db, CLIENT_LOG, clientId, f, id);
/** The notes staff wrote on a car, newest first. */
export const carNotes = (db: Db, carId: number) => logNotes(db, CAR_LOG, carId);
/** Writes a note on a car (id null) or corrects one. */
export const saveCarNote = (db: Db, carId: number, f: LogNoteFields, id: number | null) =>
  saveLogNote(db, CAR_LOG, carId, f, id);

export async function deleteClientEvent(db: Db, id: number): Promise<void> {
  await db.execute("DELETE FROM client_events WHERE id = ?", [id]);
}

export type CarStatus = "available" | "on_contract" | "sold" | "repossessed";

export interface Car {
  id: number;
  brand: string;
  series: string | null;
  model_year: number | null;
  color: string | null;
  plate_number: string | null;
  registration_no: string | null;
  chassis_no: string | null;
  mileage: number | null;
  mileage_unit: MileageUnit;
  cost_price: number | null;
  asking_price: number | null;
  /** The day the car's own insurance runs out, when it came with one. */
  insurance_expires_on: string | null;
  status: CarStatus;
  note: string | null;
  created_at: string;
}

export type CarFields = Omit<Car, "id" | "status" | "created_at">;
export type MileageUnit = "km" | "mi";

export interface CarEvent {
  id: number;
  car_id: number;
  event_date: string;
  type: string;
  contract_id: number | null;
  note: string | null;
  title: string | null;
  label: string | null;
  /** The odometer read at this event, and what it read before. */
  mileage_from: number | null;
  mileage_to: number | null;
  mileage_skipped: number;
  /** The cash sale that wrote the entry; corrected on the sale, not here. */
  sale_id: number | null;
  fixed?: boolean;
}

/**
 * A plate as the shop writes it: the letters and the number joined, "ฆม4290
 * ชลบุรี", not "ฆม 4290 ชลบุรี". One spelling, so the duplicate check and
 * search find a plate however it was typed.
 */
export function normalizePlate(plate: string | null): string | null {
  // Letters then digits ("กก 1234"), and the digit some plates start with
  // ("1 กก"). The province after the number keeps its space.
  return (
    plate &&
    plate
      .replace(/^(\d)\s+([\u0E00-\u0E7FA-Za-z])/, "$1$2")
      .replace(/([\u0E00-\u0E7FA-Za-z])\s+(\d)/g, "$1$2")
  );
}

const CAR_VALUES = (f: CarFields) => [
  f.brand,
  f.series,
  f.model_year,
  f.color,
  normalizePlate(f.plate_number),
  f.registration_no,
  f.chassis_no,
  f.mileage,
  f.mileage_unit,
  f.cost_price,
  f.asking_price,
  f.insurance_expires_on,
  f.note,
];

export async function listCars(db: Db, status?: string, q?: string): Promise<Car[]> {
  let sql = "SELECT * FROM cars WHERE 1 = 1";
  const params: unknown[] = [];
  if (status) {
    sql += " AND status = ?";
    params.push(status);
  }
  for (const w of searchWords(q)) {
    sql +=
      " AND (brand LIKE ? ESCAPE '\\' OR series LIKE ? ESCAPE '\\'" +
      " OR plate_number LIKE ? ESCAPE '\\')";
    params.push(contains(w), contains(w), contains(normalizePlate(w) ?? w));
  }
  return db.select<Car>(sql + " ORDER BY brand, series", params);
}

export async function getCar(db: Db, id: number): Promise<Car | undefined> {
  return (await db.select<Car>("SELECT * FROM cars WHERE id = ?", [id]))[0];
}

export async function addCarEvent(
  db: Db,
  carId: number,
  eventDate: string,
  type: string,
  contractId: number | null = null,
  note: string | null = null,
  /** A name staff gave the entry, shown in place of its kind. */
  label: string | null = null,
  /** The odometer read as it happened. One read becomes the car's mileage. */
  mileage: { from?: number | null; to?: number | null; skipped?: boolean } = {},
  saleId: number | null = null,
): Promise<void> {
  const to = mileage.to ?? null;
  if (to !== null) checkMileage(to);
  await db.execute(
    "INSERT INTO car_events (car_id, event_date, type, contract_id, note, label," +
      " mileage_from, mileage_to, mileage_skipped, sale_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [
      carId,
      eventDate,
      type,
      contractId,
      note,
      label,
      to === null ? null : (mileage.from ?? null),
      to,
      mileage.skipped ? 1 : 0,
      saleId,
    ],
  );
  if (to !== null) await db.execute("UPDATE cars SET mileage = ? WHERE id = ?", [to, carId]);
}

function checkMileage(reading: number): void {
  if (!Number.isSafeInteger(reading) || reading < 0) throw new Error("err_mileage");
}

/** Log an odometer reading taken outside a contract. */
export async function addMileage(
  db: Db,
  carId: number,
  reading: number,
  note: string | null = null,
): Promise<void> {
  return inTransaction(db, async (db) => {
    const car = await getCar(db, carId);
    await addCarEvent(db, carId, todayIso(), "mileage_update", null, note, null, {
      from: car?.mileage,
      to: reading,
    });
  });
}

/** Fill in the reading left for later when a contract's car came back. */
export async function fillReturnMileage(
  db: Db,
  contractId: number,
  reading: number,
): Promise<void> {
  checkMileage(reading);
  return inTransaction(db, async (db) => {
    const contract = await getContract(db, contractId);
    if (!contract) throw new Error("err_no_such_contract");
    await db.execute(
      "UPDATE car_events SET mileage_from = ?, mileage_to = ?, mileage_skipped = 0" +
        " WHERE contract_id = ? AND mileage_skipped = 1",
      [contract.mileage_out ?? null, reading, contractId],
    );
    await syncCarMileage(db, contract.car_id);
  });
}

/**
 * Readings, last first, in the order written: a day can be corrected. The
 * undated one an upgrade adds is the mileage from before there was a history,
 * so it is the oldest whatever its id.
 */
const LAST_READING_FIRST = " ORDER BY event_date <> '' DESC, id DESC";

/**
 * The car's mileage is the last reading in its history, and none when that was
 * the only one. Call it after a reading was changed or taken away.
 */
async function syncCarMileage(db: Db, carId: number): Promise<void> {
  await db.execute(
    "UPDATE cars SET mileage = (SELECT mileage_to FROM car_events" +
      ` WHERE car_id = cars.id AND mileage_to IS NOT NULL${LAST_READING_FIRST} LIMIT 1)` +
      " WHERE id = ?",
    [carId],
  );
}

export interface MileageState {
  /** The day of the last reading: "" when it is not known, null with no reading. */
  updatedOn: string | null;
  /** The contract the car came back from unread, until any newer reading. */
  pendingContract: number | null;
}

export async function carMileageState(db: Db, carId: number): Promise<MileageState> {
  const rows = await db.select<CarEvent>(
    "SELECT * FROM car_events WHERE car_id = ? AND (mileage_to IS NOT NULL OR mileage_skipped = 1)" +
      LAST_READING_FIRST,
    [carId],
  );
  return {
    updatedOn: rows.find((e) => e.mileage_to !== null)?.event_date ?? null,
    pendingContract: rows[0]?.mileage_skipped ? rows[0].contract_id : null,
  };
}

export async function createCar(db: Db, fields: CarFields): Promise<number> {
  return inTransaction(db, async (db) => {
    const { lastInsertId } = await db.execute(
      "INSERT INTO cars (brand, series, model_year, color, plate_number," +
        " registration_no, chassis_no, mileage, mileage_unit, cost_price, asking_price," +
        " insurance_expires_on, note, status, created_at)" +
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?)",
      [...CAR_VALUES(fields), nowIso()],
    );
    await addCarEvent(db, lastInsertId, todayIso(), "acquired", null, null, null, {
      to: fields.mileage,
    });
    return lastInsertId;
  });
}

export async function updateCar(
  db: Db,
  id: number,
  fields: CarFields,
  /** A status set by hand, saved with the edit and logged with `note`. */
  statusChange?: { status: CarStatus; note: string },
): Promise<void> {
  return inTransaction(db, async (db) => {
    const before = await getCar(db, id);
    await db.execute(
      "UPDATE cars SET brand = ?, series = ?, model_year = ?, color = ?," +
        " plate_number = ?, registration_no = ?, chassis_no = ?, mileage = ?," +
        " mileage_unit = ?, cost_price = ?, asking_price = ?, insurance_expires_on = ?, note = ?" +
        " WHERE id = ?",
      [...CAR_VALUES(fields), id],
    );
    if (fields.mileage !== null && fields.mileage !== before?.mileage) {
      await addCarEvent(db, id, todayIso(), "mileage_update", null, null, null, {
        from: before?.mileage,
        to: fields.mileage,
      });
    }
    if (statusChange) {
      await setCarStatus(db, id, statusChange.status);
      await addCarEvent(db, id, todayIso(), "status_changed", null, statusChange.note);
    }
  });
}

export async function setCarStatus(db: Db, id: number, status: CarStatus): Promise<void> {
  return inTransaction(db, async (db) => {
    await db.execute("UPDATE cars SET status = ? WHERE id = ?", [status, id]);
  });
}

/** Delete a car entered in error, along with its timeline. Refused once any
 * contract references it. */
export async function deleteCar(db: Db, id: number): Promise<void> {
  return inTransaction(db, async (db) => {
    if ((await carContracts(db, id)).length > 0) {
      throw new Error("err_car_has_contracts");
    }
    if ((await listSales(db, { car_id: id })).length > 0) throw new Error("err_car_has_sales");
    await db.execute("DELETE FROM car_events WHERE car_id = ?", [id]);
    await db.execute("DELETE FROM cars WHERE id = ?", [id]);
  });
}

/** Correct a timeline entry: the day it happened, and what was written about it. */
export async function setCarEvent(
  db: Db,
  id: number,
  eventDate: string,
  note: string | null,
  // Left out, the kind of entry stays as it was.
  type?: string,
  label: string | null = null,
): Promise<void> {
  return inTransaction(db, async (db) => {
    await db.execute(
      "UPDATE car_events SET event_date = ?, note = ?, type = COALESCE(?, type), label = ? WHERE id = ?",
      [eventDate, note, type ?? null, label, id],
    );
    await syncEventDate(db, "car_events", "client_events", id, eventDate);
  });
}

/**
 * What happens to a contract is one event written in two logs. Correcting its
 * day in one has to move the other, or the two histories disagree.
 */
async function syncEventDate(
  db: Db,
  edited: "car_events" | "client_events",
  other: "car_events" | "client_events",
  id: number,
  eventDate: string,
): Promise<void> {
  // The table names are this function's own, not anything that came in.
  await db.execute(
    `UPDATE ${other} SET event_date = ? WHERE (contract_id, type) =` +
      ` (SELECT contract_id, type FROM ${edited} WHERE id = ?)`,
    [eventDate, id],
  );
}

/** Remove a timeline entry recorded by mistake, and the odometer reading in it. */
export async function deleteCarEvent(db: Db, id: number): Promise<void> {
  return inTransaction(db, async (db) => {
    const [event] = await db.select<CarEvent>("SELECT * FROM car_events WHERE id = ?", [id]);
    await db.execute("DELETE FROM car_events WHERE id = ?", [id]);
    if (event && event.mileage_to !== null) await syncCarMileage(db, event.car_id);
  });
}

export async function carEvents(db: Db, carId: number): Promise<CarEvent[]> {
  return db.select<CarEvent>(
    // Ordered like the client's log: see clientEvents.
    "SELECT *, sale_id IS NOT NULL AS fixed FROM car_events" +
      " WHERE car_id = ? AND general = 0 ORDER BY event_date, id",
    [carId],
  );
}

/** The active contract on this car, if there is one. */
export async function activeContractForCar(
  db: Db,
  carId: number,
): Promise<ContractRow | undefined> {
  return (
    await db.select<ContractRow>(
      "SELECT * FROM contracts WHERE car_id = ? AND status = 'active' LIMIT 1",
      [carId],
    )
  )[0];
}

export async function carContracts(db: Db, carId: number): Promise<ContractRow[]> {
  return db.select<ContractRow>(
    `SELECT c.*, cl.first_name, cl.last_name, ${CONTRACT_MILEAGE_SQL} FROM contracts c` +
      " JOIN clients cl ON cl.id = c.client_id WHERE c.car_id = ?" +
      // Saved in the same second, as a refinance and its new contract are,
      // the later record is the newer one.
      " ORDER BY c.created_at DESC, c.id DESC",
    [carId],
  );
}

export interface ContractFields {
  client_id: number;
  car_id: number;
  car_price: number;
  down_payment: number;
  installment_amount: number;
  installment_count: number;
  due_day: number;
  first_due_date: string;
  note: string | null;
  /** Set when the contract is written to replace one being refinanced. */
  refinanced_from?: number | null;
  /** The odometer as the car goes out; left out, it was not read. */
  mileage_out?: number | null;
}

export async function availableCars(db: Db): Promise<Car[]> {
  return db.select<Car>(
    "SELECT * FROM cars WHERE status = 'available' ORDER BY brand, series",
  );
}

/** A car sold outright, paid in full, with no contract. */
export interface Sale {
  id: number;
  client_id: number;
  car_id: number;
  sold_on: string;
  /** In satang. */
  price: number;
  note: string | null;
  created_at: string;
  first_name: string;
  last_name: string;
  brand: string;
  series: string | null;
  plate_number: string | null;
}

export interface SaleFields {
  client_id: number;
  car_id: number;
  sold_on: string;
  price: number;
  note: string | null;
}

/** Cash sales, newest first: all of them, or one client's, one car's, or one alone. */
export async function listSales(
  db: Db,
  only: { id?: number; client_id?: number; car_id?: number } = {},
): Promise<Sale[]> {
  const [by, value] = Object.entries(only)[0] ?? [];
  return db.select<Sale>(
    "SELECT s.*, cl.first_name, cl.last_name, cars.brand, cars.series, cars.plate_number" +
      " FROM sales s JOIN clients cl ON cl.id = s.client_id JOIN cars ON cars.id = s.car_id" +
      // The column name is one of this function's own three.
      (by ? ` WHERE s.${by} = ?` : "") +
      " ORDER BY s.sold_on DESC, s.id DESC",
    by ? [value] : [],
  );
}

export async function createSale(db: Db, f: SaleFields): Promise<number> {
  return inTransaction(db, async (db) => {
    const car = await getCar(db, f.car_id);
    if (!car || car.status !== "available") throw new Error("err_car_not_available");
    if (await activeContractForCar(db, f.car_id)) throw new Error("err_car_has_active_contract");
    const { lastInsertId } = await db.execute(
      "INSERT INTO sales (client_id, car_id, sold_on, price, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [f.client_id, f.car_id, f.sold_on, f.price, f.note, nowIso()],
    );
    await setCarStatus(db, f.car_id, "sold");
    await addCarEvent(db, f.car_id, f.sold_on, "sold", null, null, null, {}, lastInsertId);
    return lastInsertId;
  });
}

/** Correct a cash sale. The car stays: a sale of the wrong car is deleted and written again. */
export async function updateSale(db: Db, id: number, f: Omit<SaleFields, "car_id">): Promise<void> {
  return inTransaction(db, async (db) => {
    await db.execute("UPDATE sales SET client_id = ?, sold_on = ?, price = ?, note = ? WHERE id = ?", [
      f.client_id,
      f.sold_on,
      f.price,
      f.note,
      id,
    ]);
    await db.execute("UPDATE car_events SET event_date = ? WHERE sale_id = ?", [f.sold_on, id]);
  });
}

/**
 * Delete a cash sale entered in error, with its line in the car's history. The
 * car goes back on the lot, unless it has been sold or financed again since.
 */
export async function deleteSale(db: Db, id: number): Promise<void> {
  return inTransaction(db, async (db) => {
    const [sale] = await listSales(db, { id });
    if (!sale) return;
    await db.execute("DELETE FROM car_events WHERE sale_id = ?", [id]);
    await db.execute("DELETE FROM sales WHERE id = ?", [id]);
    const movedOn =
      (await listSales(db, { car_id: sale.car_id })).some((s) => s.id > id) ||
      (await carContracts(db, sale.car_id)).some(
        (c) => c.created_at > sale.created_at && c.status !== "cancelled",
      );
    if (!movedOn && (await getCar(db, sale.car_id))?.status === "sold") {
      await setCarStatus(db, sale.car_id, "available");
    }
  });
}

/** What a client bought with cash, as lines for their history: read off the sales, not kept in it. */
export async function saleEvents(db: Db, clientId: number): Promise<ClientEvent[]> {
  return (await listSales(db, { client_id: clientId })).map((s) => ({
    // Apart from the history's own ids and coSignedEvents' negative ones.
    id: -1e9 - s.id,
    client_id: clientId,
    event_date: s.sold_on,
    type: "cash_sale",
    contract_id: null,
    note: null,
    title: null,
    label: null,
    fixed: true,
    sale: s,
  }));
}

export async function listContracts(db: Db, status?: string): Promise<ContractRow[]> {
  let sql =
    "SELECT c.*, cl.first_name, cl.last_name, cars.brand, cars.series," +
    " cars.plate_number FROM contracts c" +
    " JOIN clients cl ON cl.id = c.client_id" +
    " JOIN cars ON cars.id = c.car_id";
  const params: unknown[] = [];
  if (status) {
    sql += " WHERE c.status = ?";
    params.push(status);
  }
  return db.select<ContractRow>(sql + " ORDER BY c.created_at DESC, c.id DESC", params);
}

export interface ContractProgress {
  paid: number;
  overdue: number;
  total: number;
}

/** Paid, overdue, and total installment counts keyed by contract_id. */
export async function contractProgress(
  db: Db,
  today: string,
): Promise<Map<number, ContractProgress>> {
  // Money paid past one installment covers the next ones, as on the contract
  // page, so both count the same installments paid.
  const rows = carryOverpayments(
    await db.select<InstallmentRow>(INSTALLMENTS_SQL("1 = 1")),
    await db.select<Payment>("SELECT * FROM payments ORDER BY id"),
  );
  // A closed contract stopped on the day it closed: what fell due after that
  // is owed, not late.
  const closedOn = new Map(
    (
      await db.select<{ id: number; closed_on: string | null }>(
        `SELECT c.id, ${CLOSED_ON_SQL} AS closed_on FROM contracts c`,
      )
    ).map((c) => [c.id, c.closed_on] as const),
  );
  const map = new Map<number, ContractProgress>();
  for (const r of rows) {
    const entry = map.get(r.contract_id) ?? { paid: 0, overdue: 0, total: 0 };
    entry.total += 1;
    const owed = outstanding(r.amount_due, r.late_fee, r.paid_total);
    if (owed <= 0) entry.paid += 1;
    else if (r.due_date < (closedOn.get(r.contract_id) ?? today)) entry.overdue += 1;
    map.set(r.contract_id, entry);
  }
  return map;
}

/**
 * Writes a contract under the shop's late-fee rules, or under `rules` when the
 * staff set this one its own as they wrote it.
 */
export async function createContract(
  db: Db,
  fields: ContractFields,
  given?: Rules,
  /** Co-signers, written in the same step: a failure leaves no contract without them. */
  coClientIds: number[] = [],
): Promise<number> {
  return inTransaction(db, async (db) => {
    if (given) checkRules(given);
    const car = await getCar(db, fields.car_id);
    if (!car || car.status !== "available") throw new Error("err_car_not_available");
    // A car's status can be edited by hand; the contracts table is the truth
    // about whether it is already financed.
    if (await activeContractForCar(db, fields.car_id)) {
      throw new Error("err_car_has_active_contract");
    }

    // Validate before writing, so a bad schedule fails before the transaction
    // has anything to roll back.
    const dates = generateSchedule(
      fields.first_due_date,
      fields.installment_count,
      fields.due_day,
    );

    const rules = given ?? (await shopRules(db));
    const { lastInsertId } = await db.execute(
      "INSERT INTO contracts (client_id, car_id, car_price, down_payment," +
        " installment_amount, installment_count, due_day, first_due_date, note," +
        " refinanced_from, status, created_at, grace_days, late_fee_percent," +
        " repossess_after, down_fee_percent)" +
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)",
      [
        fields.client_id,
        fields.car_id,
        fields.car_price,
        fields.down_payment,
        fields.installment_amount,
        fields.installment_count,
        fields.due_day,
        fields.first_due_date,
        fields.note,
        fields.refinanced_from ?? null,
        nowIso(),
        rules.graceDays,
        rules.feePercent,
        rules.repossessAfter,
        rules.downFeePercent,
      ],
    );

    for (const [index, dueDate] of dates.entries()) {
      await db.execute(
        "INSERT INTO installments (contract_id, seq, due_date, amount_due)" +
          " VALUES (?, ?, ?, ?)",
        [lastInsertId, index + 1, dueDate, fields.installment_amount],
      );
    }

    await ensureDownFee(db, lastInsertId);

    await setCarStatus(db, fields.car_id, "on_contract");
    await addCarEvent(db, fields.car_id, todayIso(), "contract_started", lastInsertId, null, null, {
      from: car.mileage,
      to: fields.mileage_out,
    });
    await addClientEvent(db, fields.client_id, todayIso(), "contract_started", lastInsertId);
    for (const co of coClientIds) await addContractCoClient(db, lastInsertId, co);
    return lastInsertId;
  });
}

export interface InstallmentRow {
  id: number;
  contract_id: number;
  seq: number;
  due_date: string;
  amount_due: number;
  late_fee: number;
  paid_total: number;
  /** The most recent payment date, or null while nothing has been paid. */
  last_paid_on: string | null;
  /** Paid here past what it owes and credited to the next installments. */
  carried_out?: number;
}

export interface Payment {
  id: number;
  installment_id: number;
  paid_on: string;
  amount: number;
  method: string | null;
  note: string | null;
  created_at: string;
}

const INSTALLMENTS_SQL = (where: string) =>
  "SELECT i.*, COALESCE(SUM(p.amount), 0) AS paid_total," +
  " MAX(p.paid_on) AS last_paid_on FROM installments i" +
  " LEFT JOIN payments p ON p.installment_id = i.id" +
  ` WHERE ${where} GROUP BY i.id ORDER BY i.seq`;

/** A database row in the shape money.ts takes. */
export function overdueRow(i: InstallmentRow): OverdueRow {
  return {
    dueDate: i.due_date,
    amountDue: i.amount_due,
    lateFee: i.late_fee,
    paidTotal: i.paid_total,
  };
}

/**
 * The day contract `c` ended, off the entry its ending wrote in the car's log,
 * or NULL while it runs. Lateness stops counting on that day.
 */
const CLOSED_ON_SQL =
  "CASE WHEN c.status IN ('repossessed', 'cancelled', 'refinanced') THEN COALESCE(" +
  " (SELECT event_date FROM car_events WHERE contract_id = c.id AND type = c.status ORDER BY id LIMIT 1)," +
  " (SELECT event_date FROM client_events WHERE contract_id = c.id AND type = c.status ORDER BY id LIMIT 1)" +
  ") END";

/** What contract `c`'s own entries in the car's log say of the odometer. */
const CONTRACT_MILEAGE_SQL =
  "(SELECT mileage_to FROM car_events WHERE contract_id = c.id AND type = 'contract_started'" +
  " ORDER BY id LIMIT 1) AS mileage_out," +
  " (SELECT mileage_to FROM car_events WHERE contract_id = c.id AND type = c.status" +
  " ORDER BY id LIMIT 1) AS mileage_in," +
  " (SELECT mileage_skipped FROM car_events WHERE contract_id = c.id AND type = c.status" +
  " ORDER BY id LIMIT 1) AS mileage_skipped";

export async function getContract(db: Db, id: number): Promise<ContractRow | undefined> {
  return (
    await db.select<ContractRow>(
      "SELECT c.*, cl.first_name, cl.last_name, cars.brand, cars.series," +
        " cars.plate_number, cars.mileage_unit, " +
        CLOSED_ON_SQL +
        ` AS closed_on, ${CONTRACT_MILEAGE_SQL}` +
        " FROM contracts c" +
        " JOIN clients cl ON cl.id = c.client_id" +
        " JOIN cars ON cars.id = c.car_id WHERE c.id = ?",
      [id],
    )
  )[0];
}

/**
 * Money paid past what an installment owes counts toward the next ones of the
 * same contract, in order: 12,000 paid on a 10,000 installment leaves 2,000
 * less owed on the next. The payments stay as entered; only paid_total (and
 * last_paid_on, the day the last money it needed came in) is what each
 * installment is credited with. Money is used in the order it was paid, so any
 * that comes after an installment is covered does not make it late. The last
 * installment keeps any money past it. Rows come back in the order given.
 */
export function carryOverpayments<T extends InstallmentRow>(
  rows: T[],
  payments: Pick<Payment, "installment_id" | "paid_on" | "amount">[],
): T[] {
  const out = rows.map((r) => ({ ...r }));
  const byContract = new Map<number, T[]>();
  for (const r of out) byContract.set(r.contract_id, [...(byContract.get(r.contract_id) ?? []), r]);
  type Money = { paid_on: string; amount: number };
  const own = new Map<number, Money[]>();
  for (const p of payments) own.set(p.installment_id, [...(own.get(p.installment_id) ?? []), p]);
  for (const list of byContract.values()) {
    list.sort((a, b) => a.seq - b.seq);
    let carry: Money[] = [];
    for (const [index, r] of list.entries()) {
      const money = [...carry, ...(own.get(r.id) ?? [])].sort((a, b) =>
        a.paid_on.localeCompare(b.paid_on),
      );
      let owed = Math.max(r.amount_due + r.late_fee, 0);
      carry = [];
      r.paid_total = 0;
      r.last_paid_on = null;
      for (const m of money) {
        const used = Math.min(owed, m.amount);
        owed -= used;
        if (used > 0) r.last_paid_on = m.paid_on;
        const extra = m.amount - used;
        r.paid_total += used;
        if (extra === 0) continue;
        if (index === list.length - 1) r.paid_total += extra;
        else carry.push({ paid_on: m.paid_on, amount: extra });
      }
      r.carried_out = carry.reduce((sum, m) => sum + m.amount, 0);
    }
  }
  return out;
}

export async function installmentsFor(db: Db, contractId: number): Promise<InstallmentRow[]> {
  return carryOverpayments(
    await db.select<InstallmentRow>(INSTALLMENTS_SQL("i.contract_id = ?"), [contractId]),
    await db.select<Payment>(
      "SELECT p.* FROM payments p JOIN installments i ON i.id = p.installment_id" +
        " WHERE i.contract_id = ? ORDER BY p.id",
      [contractId],
    ),
  );
}

export async function getInstallment(db: Db, id: number): Promise<InstallmentRow | undefined> {
  const [row] = await db.select<{ contract_id: number }>(
    "SELECT contract_id FROM installments WHERE id = ?",
    [id],
  );
  return row && (await installmentsFor(db, row.contract_id)).find((i) => i.id === id);
}

export async function paymentsFor(db: Db, installmentId: number): Promise<Payment[]> {
  return db.select<Payment>(
    "SELECT * FROM payments WHERE installment_id = ? ORDER BY paid_on, id",
    [installmentId],
  );
}

/** Whether a contract or cash sale written after this one took its car. */
async function carMovedOn(db: Db, contract: ContractRow): Promise<boolean> {
  return (
    (await carContracts(db, contract.car_id)).some(
      (c) => c.id > contract.id && c.status !== "cancelled",
    ) ||
    (await listSales(db, { car_id: contract.car_id })).some(
      (s) => s.created_at >= contract.created_at,
    )
  );
}

/**
 * Refuse a correction that would leave money owing on a finished contract
 * whose car has gone to another: it could not be reopened to collect it.
 */
async function checkCanReopen(db: Db, installmentId: number): Promise<void> {
  const [row] = await db.select<{ contract_id: number }>(
    "SELECT contract_id FROM installments WHERE id = ?",
    [installmentId],
  );
  if (row) await checkContractCanReopen(db, row.contract_id);
}

/** The endings after which nothing on a contract changes or runs on. */
const CLOSED_STATUSES = new Set(["repossessed", "cancelled", "refinanced"]);

function isClosedStatus(status: string): boolean {
  return CLOSED_STATUSES.has(status);
}

/**
 * Whether a contract is closed for good: repossessed, cancelled or
 * refinanced, or finished with its car gone on to a newer contract.
 */
export async function contractLocked(db: Db, contractId: number): Promise<boolean> {
  const contract = await getContract(db, contractId);
  if (!contract) return false;
  return isClosedStatus(contract.status) || (contract.status === "completed" && (await carMovedOn(db, contract)));
}

/** Refuse any change at all to a repossessed, cancelled or refinanced contract. */
async function checkContractOpen(db: Db, contractId: number): Promise<void> {
  const [row] = await db.select<{ status: string }>("SELECT status FROM contracts WHERE id = ?", [
    contractId,
  ]);
  if (row && isClosedStatus(row.status)) throw new Error("err_contract_closed");
}

async function checkInstallmentOpen(db: Db, installmentId: number): Promise<void> {
  const [row] = await db.select<{ contract_id: number }>(
    "SELECT contract_id FROM installments WHERE id = ?",
    [installmentId],
  );
  if (row) await checkContractOpen(db, row.contract_id);
}

async function checkFeeOpen(db: Db, feeId: number): Promise<void> {
  const fee = await getFee(db, feeId);
  if (fee) await checkContractOpen(db, fee.contract_id);
}

/** The same refusal as checkCanReopen, for a change to the whole contract. */
async function checkContractCanReopen(db: Db, contractId: number): Promise<void> {
  if (await contractLocked(db, contractId)) throw new Error("err_contract_car_moved");
}

/** The same refusal, for a change to one installment. */
async function checkInstallmentCanReopen(db: Db, installmentId: number): Promise<void> {
  const [row] = await db.select<{ contract_id: number }>(
    "SELECT contract_id FROM installments WHERE id = ?",
    [installmentId],
  );
  if (row) await checkContractCanReopen(db, row.contract_id);
}

/** The same refusal, for a change to one fee. */
async function checkFeeCanReopen(db: Db, feeId: number): Promise<void> {
  const fee = await getFee(db, feeId);
  if (fee) await checkContractCanReopen(db, fee.contract_id);
}

/**
 * Move one installment to another day, or change what it asks for, when the
 * client agrees a different arrangement for that month. The rest of the
 * schedule stays as it was.
 */
export async function updateInstallment(
  db: Db,
  installmentId: number,
  dueDate: string,
  amountDue: number,
): Promise<void> {
  return inTransaction(db, async (db) => {
    if (!(amountDue > 0)) throw new Error("err_installment_amount_positive");
    await checkInstallmentOpen(db, installmentId);
    const before = await getInstallment(db, installmentId);
    // An earlier due date can turn a payment made on time into a late one.
    if (before && (amountDue > before.amount_due || dueDate < before.due_date))
      await checkCanReopen(db, installmentId);
    await db.execute("UPDATE installments SET due_date = ?, amount_due = ? WHERE id = ?", [
      dueDate,
      amountDue,
      installmentId,
    ]);
  });
}

export async function setLateFee(db: Db, installmentId: number, lateFee: number): Promise<void> {
  await checkInstallmentOpen(db, installmentId);
  await db.execute("UPDATE installments SET late_fee = ? WHERE id = ?", [
    lateFee,
    installmentId,
  ]);
}

export async function addPayment(
  db: Db,
  installmentId: number,
  paidOn: string,
  amount: number,
  method: string | null,
  note: string | null,
  createdAt = nowIso(),
): Promise<void> {
  return inTransaction(db, async (db) => {
    await checkInstallmentOpen(db, installmentId);
    await checkInstallmentCanReopen(db, installmentId);
    await db.execute(
      "INSERT INTO payments (installment_id, paid_on, amount, method, note, created_at)" +
        " VALUES (?, ?, ?, ?, ?, ?)",
      [installmentId, paidOn, amount, method, note, createdAt],
    );
  });
}

export async function getPayment(db: Db, id: number): Promise<Payment | undefined> {
  return (await db.select<Payment>("SELECT * FROM payments WHERE id = ?", [id]))[0];
}

/** Correct a payment that was entered wrongly. */
export async function updatePayment(
  db: Db,
  id: number,
  paidOn: string,
  amount: number,
  method: string | null,
  note: string | null,
): Promise<void> {
  return inTransaction(db, async (db) => {
    const before = await getPayment(db, id);
    if (before) await checkInstallmentOpen(db, before.installment_id);
    // A later day can make a payment that was on time late.
    if (before && (amount < before.amount || paidOn > before.paid_on))
      await checkCanReopen(db, before.installment_id);
    await db.execute(
      "UPDATE payments SET paid_on = ?, amount = ?, method = ?, note = ? WHERE id = ?",
      [paidOn, amount, method, note, id],
    );
  });
}

export async function deletePayment(db: Db, id: number): Promise<void> {
  return inTransaction(db, async (db) => {
    const payment = await getPayment(db, id);
    if (payment) await checkInstallmentOpen(db, payment.installment_id);
    if (payment) await checkCanReopen(db, payment.installment_id);
    await db.execute("DELETE FROM payments WHERE id = ?", [id]);
  });
}

/**
 * Whether anything is still owed on a contract: the months, the down payment,
 * insurance and officer fees, or either late fee. A finished contract takes no
 * money, so it must not finish with any of them unpaid.
 */
async function stillOwes(db: Db, contract: ContractRow): Promise<boolean> {
  const rows = await installmentsFor(db, contract.id);
  if (rows.some((r) => outstanding(r.amount_due, r.late_fee, r.paid_total) > 0)) return true;

  const total = (list: { amount: number }[]) => list.reduce((sum, r) => sum + r.amount, 0);
  // Made if missing: without one, the payment drawer has nothing to pay it on.
  const down = await ensureDownFee(db, contract.id);
  if (down && down.amount > total(await feePayments(db, down.id))) return true;

  const fees = await contractFees(db, contract.id);
  if (
    fees.some(
      (f) =>
        f.type === "insurance" &&
        ((f.amount > 0 && !f.paid_on) || (f.officer_amount && !f.officer_paid_on)),
    )
  ) {
    return true;
  }

  const today = todayIso();
  const changes = await contractRuleChanges(db, contract.id);
  // Every month is settled by now, so each is judged by the day it was paid.
  const charged = rows.reduce((sum, r) => {
    const rules = rulesOn(contractRules(contract), changes, r.due_date);
    return sum + lateFee(r.amount_due, lateCount(r.due_date, r.last_paid_on ?? today, rules), rules);
  }, 0);
  return (
    charged > total(await lateFeePayments(db, contract.id, "installment")) ||
    (await downFeeFine(db, contract.id, today)) > total(await lateFeePayments(db, contract.id, "down"))
  );
}

/** Close the contract and mark the car sold once nothing is outstanding. */
export async function completeContractIfPaid(db: Db, contractId: number): Promise<boolean> {
  return inTransaction(db, async (db) => {
    const contract = await getContract(db, contractId);
    if (!contract || contract.status !== "active" || (await stillOwes(db, contract))) return false;

    await db.execute("UPDATE contracts SET status = 'completed' WHERE id = ?", [contractId]);
    await setCarStatus(db, contract.car_id, "sold");
    await addCarEvent(db, contract.car_id, todayIso(), "contract_completed", contractId);
    await addClientEvent(db, contract.client_id, todayIso(), "contract_completed", contractId);
    return true;
  });
}

/**
 * Bring the contract's status in line with what has been paid, after money is
 * recorded, corrected, or removed. Repossessed and cancelled are staff
 * decisions and are never undone here.
 */
export async function syncContractStatus(db: Db, contractId: number): Promise<void> {
  return inTransaction(db, async (db) => {
    if (await completeContractIfPaid(db, contractId)) return;

    const contract = await getContract(db, contractId);
    if (!contract || contract.status !== "completed") return;

    if (!(await stillOwes(db, contract)) || (await carMovedOn(db, contract))) return;

    // A payment was corrected downwards or removed, or something new is owed, so
    // the contract is running again and the car is not sold after all.
    await db.execute("UPDATE contracts SET status = 'active' WHERE id = ?", [contractId]);
    await setCarStatus(db, contract.car_id, "on_contract");
    await removeContractEvent(db, contractId, "contract_completed");
  });
}

/**
 * Take back an entry a contract wrote in both logs, for something that did not
 * happen after all. Words staff added to it stay, as a note of their own.
 */
async function removeContractEvent(
  db: Db,
  contractId: number,
  type: "contract_completed" | "refinanced",
): Promise<void> {
  for (const table of ["car_events", "client_events"]) {
    await db.execute(
      `UPDATE ${table} SET type = 'note', contract_id = NULL` +
        " WHERE contract_id = ? AND type = ? AND trim(coalesce(note, '')) <> ''",
      [contractId, type],
    );
    await db.execute(`DELETE FROM ${table} WHERE contract_id = ? AND type = ?`, [contractId, type]);
  }
}

/**
 * Close the contract and take the car back. Staff-initiated only. `mileage` is
 * the odometer as the car came back; null leaves it to be asked for later.
 */
export async function repossessContract(
  db: Db,
  contractId: number,
  mileage: number | null = null,
): Promise<void> {
  return inTransaction(db, async (db) => {
    const contract = await getContract(db, contractId);
    if (!contract) throw new Error("err_no_such_contract");
    if (contract.status !== "active") return;
    await db.execute("UPDATE contracts SET status = 'repossessed' WHERE id = ?", [contractId]);
    await setCarStatus(db, contract.car_id, "repossessed");
    await addCarEvent(db, contract.car_id, todayIso(), "repossessed", contractId, null, null, {
      from: contract.mileage_out,
      to: mileage,
      skipped: mileage === null,
    });
    await addClientEvent(db, contract.client_id, todayIso(), "repossessed", contractId);
  });
}

/**
 * End the contract because the client is signing a new one for the same car.
 * The car goes back on the lot so the new contract can take it; what was paid
 * on this one stays where it is, as the record of what was settled.
 */
export async function refinanceContract(
  db: Db,
  contractId: number,
  /** The odometer now. The car stays with the client, so unread is not chased. */
  mileage: number | null = null,
): Promise<void> {
  return inTransaction(db, async (db) => {
    const contract = await getContract(db, contractId);
    if (!contract) throw new Error("err_no_such_contract");
    if (contract.status !== "active") return;
    await db.execute("UPDATE contracts SET status = 'refinanced' WHERE id = ?", [contractId]);
    await setCarStatus(db, contract.car_id, "available");
    await addCarEvent(db, contract.car_id, todayIso(), "refinanced", contractId, null, null, {
      from: contract.mileage_out,
      to: mileage,
    });
    await addClientEvent(db, contract.client_id, todayIso(), "refinanced", contractId);
  });
}

/**
 * Put back a contract flagged for refinancing when the new one was never
 * written: the car returns to it, and the entries in both histories go, since
 * nothing happened after all. Refused once the replacement exists, which
 * would leave the car on two live contracts.
 */
export async function undoRefinance(db: Db, contractId: number): Promise<void> {
  return inTransaction(db, async (db) => {
    const contract = await getContract(db, contractId);
    if (!contract) throw new Error("err_no_such_contract");
    if (contract.status !== "refinanced") return;
    if (await refinancedInto(db, contractId)) return;
    const car = await getCar(db, contract.car_id);
    if (car?.status !== "available" || (await carMovedOn(db, contract))) {
      throw new Error("err_contract_car_moved");
    }
    await db.execute("UPDATE contracts SET status = 'active' WHERE id = ?", [contractId]);
    await setCarStatus(db, contract.car_id, "on_contract");
    await removeContractEvent(db, contractId, "refinanced");
    // A reading typed with the refinancing went with its entry.
    if (contract.mileage_in != null) await syncCarMileage(db, contract.car_id);
  });
}

/** The day this contract was refinanced, off the entry its logs were given. */
export async function refinancedOn(db: Db, contractId: number): Promise<string | null> {
  const rows = await db.select<{ event_date: string }>(
    "SELECT event_date FROM car_events WHERE contract_id = ? AND type = 'refinanced'" +
      " ORDER BY id LIMIT 1",
    [contractId],
  );
  return rows[0]?.event_date ?? null;
}

/**
 * The contract written to replace this one, if the refinancing was finished.
 * A replacement since cancelled was entered in error, so it finished nothing.
 */
export async function refinancedInto(
  db: Db,
  contractId: number,
): Promise<ContractRow | undefined> {
  return (
    await db.select<ContractRow>(
      "SELECT * FROM contracts WHERE refinanced_from = ? AND status != 'cancelled'" +
        " ORDER BY id LIMIT 1",
      [contractId],
    )
  )[0];
}

/**
 * Where this contract sits in the run of contracts written to replace one
 * another: 1 for the deal as first signed, 2 for the one that refinanced it.
 */
export async function chainPosition(db: Db, contractId: number): Promise<number> {
  let current = await getContract(db, contractId);
  let place = 1;
  // A chain is short; the bound is only so a row pointing at itself, or a
  // pair pointing at each other, cannot hang the page.
  while (current?.refinanced_from && place < 100) {
    current = await getContract(db, current.refinanced_from);
    place++;
  }
  return place;
}

/**
 * Void a contract entered in error and free the car. `mileage` is the odometer
 * as the car came back; null leaves it to be asked for later.
 */
export async function cancelContract(
  db: Db,
  contractId: number,
  mileage: number | null = null,
): Promise<void> {
  return inTransaction(db, async (db) => {
    const contract = await getContract(db, contractId);
    if (!contract) throw new Error("err_no_such_contract");
    if (contract.status !== "active") return;
    await db.execute("UPDATE contracts SET status = 'cancelled' WHERE id = ?", [contractId]);
    await setCarStatus(db, contract.car_id, "available");
    await addCarEvent(db, contract.car_id, todayIso(), "cancelled", contractId, null, null, {
      from: contract.mileage_out,
      to: mileage,
      skipped: mileage === null,
    });
    await addClientEvent(db, contract.client_id, todayIso(), "cancelled", contractId);
  });
}

/**
 * Delete a contract entered in error, along with everything recorded against
 * it: its schedule, its payments, its fees and their parts. The car goes back
 * on the lot if this contract was the one holding it.
 */
export async function deleteContract(db: Db, contractId: number): Promise<void> {
  return inTransaction(db, async (db) => {
    const contract = await getContract(db, contractId);
    if (!contract) throw new Error("err_no_such_contract");
    await db.execute(
      "DELETE FROM payments WHERE installment_id IN (SELECT id FROM installments WHERE contract_id = ?)",
      [contractId],
    );
    await db.execute("DELETE FROM installments WHERE contract_id = ?", [contractId]);
    await db.execute(
      "DELETE FROM fee_payments WHERE fee_id IN (SELECT id FROM fees WHERE contract_id = ?)",
      [contractId],
    );
    await db.execute(
      "DELETE FROM fee_schedule WHERE fee_id IN (SELECT id FROM fees WHERE contract_id = ?)",
      [contractId],
    );
    await db.execute("DELETE FROM fees WHERE contract_id = ?", [contractId]);
    await db.execute("DELETE FROM late_fee_payments WHERE contract_id = ?", [contractId]);
    await db.execute("DELETE FROM contract_notes WHERE contract_id = ?", [contractId]);
    await db.execute("DELETE FROM contract_rule_changes WHERE contract_id = ?", [contractId]);
    // Everyone who signed alongside the client is listed against the contract,
    // and those rows hold it in place as surely as a payment does.
    await db.execute("DELETE FROM contract_clients WHERE contract_id = ?", [contractId]);
    await db.execute("DELETE FROM car_events WHERE contract_id = ?", [contractId]);
    await db.execute("DELETE FROM client_events WHERE contract_id = ?", [contractId]);
    if (contract.mileage_out != null || contract.mileage_in != null) {
      await syncCarMileage(db, contract.car_id);
    }
    // A contract written to replace this one still stands on its own; only its
    // pointer back has to go, or the row cannot be deleted at all.
    await db.execute("UPDATE contracts SET refinanced_from = NULL WHERE refinanced_from = ?", [
      contractId,
    ]);
    await db.execute("DELETE FROM contracts WHERE id = ?", [contractId]);
    // A sold or repossessed car is freed only if this contract made it so.
    const car = await getCar(db, contract.car_id);
    const left =
      (contract.status === "completed" && car?.status === "sold") ||
      (contract.status === "repossessed" && car?.status === "repossessed");
    if (contract.status === "active" || (left && !(await carMovedOn(db, contract)))) {
      await setCarStatus(db, contract.car_id, "available");
    }
  });
}

export type FeeType = "down" | "insurance";

export interface Fee {
  id: number;
  contract_id: number;
  type: FeeType;
  due_on: string;
  /** Null until the client has actually paid. */
  paid_on: string | null;
  amount: number;
  /** The police fine taken with an insurance fee. Null on a down payment. */
  officer_amount: number | null;
  /** The fine is often paid on its own day, so it keeps its own date. */
  officer_paid_on: string | null;
  /** When the fine falls due, if not with the insurance. */
  officer_due_on: string | null;
  note: string | null;
  created_at: string;
}

type FeeFields = Omit<Fee, "id" | "contract_id" | "created_at" | "officer_due_on"> & {
  officer_due_on?: string | null;
};

/** Every fee recorded against a contract, oldest first. */
export async function contractFees(db: Db, contractId: number): Promise<Fee[]> {
  return db.select<Fee>(
    "SELECT * FROM fees WHERE contract_id = ? ORDER BY due_on, id",
    [contractId],
  );
}

/**
 * The contract's down fee. The down payment page works on it, so one is made
 * if missing: due today, for the agreed amount. A contract made before fees
 * were created with it gets one the first time that page opens. One statement,
 * so two calls at once still make only one. Null with no down payment.
 */
export async function ensureDownFee(db: Db, contractId: number): Promise<Fee | null> {
  // A closed contract takes no new fee: opening its down payment only reads it.
  if (!(await contractLocked(db, contractId)))
    await db.execute(
      "INSERT INTO fees (contract_id, type, due_on, amount, created_at)" +
        " SELECT id, 'down', ?, down_payment, ? FROM contracts" +
        " WHERE id = ? AND down_payment > 0" +
        " AND NOT EXISTS (SELECT 1 FROM fees WHERE contract_id = ? AND type = 'down')",
      [todayIso(), nowIso(), contractId, contractId],
    );
  return (await contractFees(db, contractId)).find((f) => f.type === "down") ?? null;
}

export async function getFee(db: Db, id: number): Promise<Fee | undefined> {
  return (await db.select<Fee>("SELECT * FROM fees WHERE id = ?", [id]))[0];
}

/** Record a fee, or correct the one at `id`. */
export async function saveFee(
  db: Db,
  contractId: number,
  fields: FeeFields,
  id: number | null = null,
): Promise<void> {
  return inTransaction(db, async (db) => {
    // A fine of 0 is no fine: kept as 0, it read as an officer fee never paid.
    // A sum of 0 was never paid either: its old date would list a ฿0 payment.
    fields = {
      ...fields,
      officer_amount: fields.officer_amount || null,
      paid_on: fields.amount ? fields.paid_on : null,
    };
    const before = id ? await getFee(db, id) : undefined;
    await checkContractOpen(db, before?.contract_id ?? contractId);
    // Anything that leaves more owing: a new fee, a larger sum, a payment taken
    // off, or an earlier date the down payment's late fee is counted from.
    const owesMore =
      !before ||
      fields.amount > before.amount ||
      (fields.officer_amount ?? 0) > (before.officer_amount ?? 0) ||
      (fields.amount > 0 && before.paid_on != null && !fields.paid_on) ||
      (Boolean(fields.officer_amount) && before.officer_paid_on != null && !fields.officer_paid_on) ||
      fields.due_on < before.due_on;
    if (owesMore) await checkContractCanReopen(db, before?.contract_id ?? contractId);
    if (id) {
      // Promised parts can't add up to more than the fee they split: the extra
      // would stay owing after the whole sum was paid.
      const [{ promised }] = await db.select<{ promised: number }>(
        "SELECT COALESCE(SUM(amount), 0) AS promised FROM fee_schedule WHERE fee_id = ?",
        [id],
      );
      if (fields.amount < promised) throw new Error("err_promised_over_total");
      await db.execute(
        "UPDATE fees SET type = ?, due_on = ?, paid_on = ?, amount = ?," +
          " officer_amount = ?, officer_paid_on = ?, officer_due_on = ?, note = ? WHERE id = ?",
        [
          fields.type,
          fields.due_on,
          fields.paid_on,
          fields.amount,
          fields.officer_amount,
          fields.officer_paid_on,
          fields.officer_due_on ?? null,
          fields.note,
          id,
        ],
      );
      return;
    }
    await db.execute(
      "INSERT INTO fees (contract_id, type, due_on, paid_on, amount, officer_amount," +
        " officer_paid_on, officer_due_on, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        contractId,
        fields.type,
        fields.due_on,
        fields.paid_on,
        fields.amount,
        fields.officer_amount,
        fields.officer_paid_on,
        fields.officer_due_on ?? null,
        fields.note,
        nowIso(),
      ],
    );
  });
}

export async function deleteFee(db: Db, id: number): Promise<void> {
  return inTransaction(db, async (db) => {
    await checkFeeOpen(db, id);
    // A down payment deleted comes back unpaid the next time it is read.
    await checkFeeCanReopen(db, id);
    // Foreign keys refuse a fee with rows still pointing at it, so what hangs
    // off the fee goes first, by hand, as deleteContract does.
    await db.execute("DELETE FROM fee_payments WHERE fee_id = ?", [id]);
    await db.execute("DELETE FROM fee_schedule WHERE fee_id = ?", [id]);
    await db.execute("DELETE FROM fees WHERE id = ?", [id]);
  });
}

export interface FeeSchedulePart {
  id: number;
  fee_id: number;
  due_on: string;
  amount: number;
  created_at: string;
}

/** What the client promised to pay against one fee, and when. */
export async function feeSchedule(db: Db, feeId: number): Promise<FeeSchedulePart[]> {
  return db.select<FeeSchedulePart>(
    "SELECT * FROM fee_schedule WHERE fee_id = ? ORDER BY due_on, id",
    [feeId],
  );
}

/** Promised parts may not grow past the fee they split. */
async function checkPromised(db: Db, feeId: number, growth: number): Promise<void> {
  const [{ room }] = await db.select<{ room: number }>(
    "SELECT amount - (SELECT COALESCE(SUM(amount), 0) FROM fee_schedule WHERE fee_id = fees.id)" +
      " AS room FROM fees WHERE id = ?",
    [feeId],
  );
  if (growth > 0 && growth > room) throw new Error("err_promised_over_total");
}

export async function addFeeSchedulePart(
  db: Db,
  feeId: number,
  dueOn: string,
  amount: number,
): Promise<void> {
  return inTransaction(db, async (db) => {
    await checkFeeOpen(db, feeId);
    // Promised dates decide the down payment's late fee.
    await checkFeeCanReopen(db, feeId);
    await checkPromised(db, feeId, amount);
    await db.execute(
      "INSERT INTO fee_schedule (fee_id, due_on, amount, created_at) VALUES (?, ?, ?, ?)",
      [feeId, dueOn, amount, nowIso()],
    );
  });
}

export async function updateFeeSchedulePart(
  db: Db,
  id: number,
  dueOn: string,
  amount: number,
): Promise<void> {
  return inTransaction(db, async (db) => {
    const [part] = await db.select<FeeSchedulePart>("SELECT * FROM fee_schedule WHERE id = ?", [id]);
    // Removed meanwhile, from another window.
    if (!part) throw new Error("err_no_such_fee_part");
    await checkFeeOpen(db, part.fee_id);
    await checkFeeCanReopen(db, part.fee_id);
    await checkPromised(db, part.fee_id, amount - part.amount);
    await db.execute("UPDATE fee_schedule SET due_on = ?, amount = ? WHERE id = ?", [
      dueOn,
      amount,
      id,
    ]);
  });
}

export async function deleteFeeSchedulePart(db: Db, id: number): Promise<void> {
  return inTransaction(db, async (db) => {
    const [part] = await db.select<FeeSchedulePart>("SELECT * FROM fee_schedule WHERE id = ?", [id]);
    if (part) await checkFeeOpen(db, part.fee_id);
    if (part) await checkFeeCanReopen(db, part.fee_id);
    await db.execute("DELETE FROM fee_schedule WHERE id = ?", [id]);
  });
}

export interface FeePayment {
  id: number;
  fee_id: number;
  paid_on: string;
  amount: number;
  note: string | null;
  created_at: string;
}

/** What has been handed over against one fee, oldest first. */
export async function feePayments(db: Db, feeId: number): Promise<FeePayment[]> {
  return db.select<FeePayment>(
    "SELECT * FROM fee_payments WHERE fee_id = ? ORDER BY paid_on, id",
    [feeId],
  );
}

export async function addFeePayment(
  db: Db,
  feeId: number,
  paidOn: string,
  amount: number,
  note: string | null = null,
  createdAt = nowIso(),
): Promise<void> {
  return inTransaction(db, async (db) => {
    await checkFeeOpen(db, feeId);
    await checkFeeCanReopen(db, feeId);
    await db.execute(
      "INSERT INTO fee_payments (fee_id, paid_on, amount, note, created_at)" +
        " VALUES (?, ?, ?, ?, ?)",
      [feeId, paidOn, amount, note, createdAt],
    );
  });
}

export async function deleteFeePayment(db: Db, id: number): Promise<void> {
  return inTransaction(db, async (db) => {
    const [payment] = await db.select<FeePayment>("SELECT * FROM fee_payments WHERE id = ?", [id]);
    if (payment) await checkFeeOpen(db, payment.fee_id);
    if (payment) await checkFeeCanReopen(db, payment.fee_id);
    await db.execute("DELETE FROM fee_payments WHERE id = ?", [id]);
  });
}

/**
 * The late fee owed on the down payment: the contract's percent of each
 * promised part for every strike that part collects.
 */
export async function downFeeFine(
  db: Db,
  contractId: number,
  today: string,
): Promise<number> {
  return totalFee(await downFeeLines(db, contractId, today));
}

/** The same fee part by part, to show how it was reached. */
export async function downFeeLines(
  db: Db,
  contractId: number,
  today: string,
): Promise<LateFeeLine[]> {
  const down = (await contractFees(db, contractId)).find((f) => f.type === "down");
  if (!down) return [];
  const promised = await feeSchedule(db, down.id);
  const contract = await getContract(db, contractId);
  const base = contract ? contractRules(contract) : DEFAULT_RULES;
  const changes = await contractRuleChanges(db, contractId);
  return scheduleFeeLines(
    // The promised parts, and the rest from the down payment's own date.
    downParts(promised, down),
    await feePayments(db, down.id),
    today,
    (dueOn) => downRules(rulesOn(base, changes, dueOn)),
  );
}

/** Which of a contract's two late fees a payment is against. */
export type LateFeeKind = "installment" | "down";

export interface LateFeePayment {
  id: number;
  contract_id: number;
  kind: LateFeeKind;
  paid_on: string;
  amount: number;
  note: string | null;
  created_at: string;
}

type LateFeePaymentFields = Omit<
  LateFeePayment,
  "id" | "contract_id" | "kind" | "created_at"
>;

export async function lateFeePayments(
  db: Db,
  contractId: number,
  kind: LateFeeKind,
): Promise<LateFeePayment[]> {
  return db.select<LateFeePayment>(
    "SELECT * FROM late_fee_payments WHERE contract_id = ? AND kind = ?" +
      " ORDER BY paid_on, id",
    [contractId, kind],
  );
}

async function getLateFeePayment(
  db: Db,
  id: number,
): Promise<LateFeePayment | undefined> {
  return (
    await db.select<LateFeePayment>("SELECT * FROM late_fee_payments WHERE id = ?", [id])
  )[0];
}

/** Record money received against the late fee, or correct an earlier entry. */
export async function saveLateFeePayment(
  db: Db,
  contractId: number,
  kind: LateFeeKind,
  fields: LateFeePaymentFields,
  id: number | null = null,
  createdAt = nowIso(),
): Promise<void> {
  return inTransaction(db, async (db) => {
    if (id) {
      const before = await getLateFeePayment(db, id);
      if (before) await checkContractOpen(db, before.contract_id);
      if (before && fields.amount < before.amount) await checkContractCanReopen(db, before.contract_id);
      await db.execute(
        "UPDATE late_fee_payments SET paid_on = ?, amount = ?, note = ? WHERE id = ?",
        [fields.paid_on, fields.amount, fields.note, id],
      );
      return;
    }
    await checkContractOpen(db, contractId);
    await checkContractCanReopen(db, contractId);
    await db.execute(
      "INSERT INTO late_fee_payments (contract_id, kind, paid_on, amount, note," +
        " created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [contractId, kind, fields.paid_on, fields.amount, fields.note, createdAt],
    );
  });
}

export async function deleteLateFeePayment(db: Db, id: number): Promise<void> {
  return inTransaction(db, async (db) => {
    const before = await getLateFeePayment(db, id);
    if (before) await checkContractOpen(db, before.contract_id);
    if (before) await checkContractCanReopen(db, before.contract_id);
    await db.execute("DELETE FROM late_fee_payments WHERE id = ?", [id]);
  });
}

export type NoteAction = "add" | "edit" | "delete";

export interface ContractNote {
  id: number;
  contract_id: number;
  noted_on: string;
  title: string | null;
  /** Null on a free note. */
  action: NoteAction | null;
  subject: string | null;
  seq: number | null;
  on_date: string | null;
  for_what: string | null;
  note: string | null;
  created_at: string;
}

export type ContractNoteFields = Omit<ContractNote, "id" | "contract_id" | "created_at">;

/** A contract's notes, newest first. */
export async function contractNotes(db: Db, contractId: number): Promise<ContractNote[]> {
  return db.select<ContractNote>(
    "SELECT * FROM contract_notes WHERE contract_id = ? ORDER BY noted_on DESC, id DESC",
    [contractId],
  );
}

export async function addContractNote(
  db: Db,
  contractId: number,
  f: ContractNoteFields,
): Promise<void> {
  await db.execute(
    "INSERT INTO contract_notes (contract_id, noted_on, title, action, subject, seq, on_date," +
      " for_what, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [contractId, f.noted_on, f.title, f.action, f.subject, f.seq, f.on_date, f.for_what, f.note, nowIso()],
  );
}

export async function updateContractNote(
  db: Db,
  id: number,
  f: ContractNoteFields,
): Promise<void> {
  await db.execute(
    "UPDATE contract_notes SET noted_on = ?, title = ?, action = ?, subject = ?, seq = ?," +
      " on_date = ?, for_what = ?, note = ? WHERE id = ?",
    [f.noted_on, f.title, f.action, f.subject, f.seq, f.on_date, f.for_what, f.note, id],
  );
}

export async function deleteContractNote(db: Db, id: number): Promise<void> {
  await db.execute("DELETE FROM contract_notes WHERE id = ?", [id]);
}

/** What one piece of money on a contract went to. */
export type PaidKind =
  | "installment"
  | "down"
  | "insurance"
  | "officer"
  | "late_installment"
  | "late_down";

export interface PaidEntry {
  /** Its row in the table that kind of payment is kept in. */
  id: number;
  paid_on: string;
  kind: PaidKind;
  /** The installment's number, for money against one. */
  seq: number | null;
  amount: number;
  /** When it was recorded: everything paid in one go shares it. */
  // shortcut: null for insurance and officer fees, which keep only a date, so
  // they stand apart; a column on fees would join them to the rest.
  created_at: string | null;
}

/**
 * Every payment on a contract, newest day first, whatever it paid: the
 * months, the down payment, insurance and officer fees, and both late fees.
 * They are kept in separate tables, so this is where they are read together.
 */
export async function paymentHistory(db: Db, contractId: number): Promise<PaidEntry[]> {
  return db.select<PaidEntry>(
    "SELECT p.id, p.paid_on, 'installment' AS kind, i.seq, p.amount, p.created_at FROM payments p" +
      " JOIN installments i ON i.id = p.installment_id WHERE i.contract_id = ?" +
      " UNION ALL SELECT fp.id, fp.paid_on, 'down', NULL, fp.amount, fp.created_at FROM fee_payments fp" +
      " JOIN fees f ON f.id = fp.fee_id WHERE f.contract_id = ? AND f.type = 'down'" +
      " UNION ALL SELECT id, paid_on, 'insurance', NULL, amount, NULL FROM fees" +
      " WHERE contract_id = ? AND type = 'insurance' AND paid_on IS NOT NULL" +
      " UNION ALL SELECT id, officer_paid_on, 'officer', NULL, officer_amount, NULL FROM fees" +
      " WHERE contract_id = ? AND officer_paid_on IS NOT NULL AND officer_amount IS NOT NULL" +
      " UNION ALL SELECT id, paid_on, 'late_' || kind, NULL, amount, created_at FROM late_fee_payments" +
      " WHERE contract_id = ?" +
      " ORDER BY paid_on DESC, created_at DESC, kind, seq",
    [contractId, contractId, contractId, contractId, contractId],
  );
}

/** Remove one payment from the history; what it paid is owed again. */
export async function deletePaidEntry(
  db: Db,
  contractId: number,
  { id, kind }: Pick<PaidEntry, "id" | "kind">,
): Promise<void> {
  return inTransaction(db, async (db) => {
    // Whatever it paid is owed again, which a closed contract cannot collect.
    await checkContractOpen(db, contractId);
    await checkContractCanReopen(db, contractId);
    if (kind === "installment") await deletePayment(db, id);
    else if (kind === "down") await deleteFeePayment(db, id);
    // These two are paid in one go, marked on the charge itself, which stays.
    else if (kind === "insurance") await db.execute("UPDATE fees SET paid_on = NULL WHERE id = ?", [id]);
    else if (kind === "officer") await db.execute("UPDATE fees SET officer_paid_on = NULL WHERE id = ?", [id]);
    else await deleteLateFeePayment(db, id);
    await syncContractStatus(db, contractId);
  });
}

export interface DashboardRow extends InstallmentRow {
  first_name: string;
  last_name: string;
  brand: string;
  series: string | null;
  plate_number: string | null;
  grace_days: number;
  late_fee_percent: number;
  repossess_after: number;
  down_fee_percent: number | null;
  /** Set on a fee rather than an installment: which money falls due. */
  kind?: "down" | "insurance" | "officer" | "expiry";
  /** Set on an insurance expiry: the car whose insurance runs out. */
  car_id?: number;
}

/** Every installment on every active contract, with who and what it is for. */
export async function activeInstallments(db: Db): Promise<DashboardRow[]> {
  const rows = await db.select<DashboardRow>(
    "SELECT i.*, COALESCE(SUM(p.amount), 0) AS paid_total," +
      " MAX(p.paid_on) AS last_paid_on," +
      " cl.first_name, cl.last_name, cars.brand, cars.series, cars.plate_number," +
      // The rules in force today: the latest change already started, else the
      // contract's own.
      ["grace_days", "late_fee_percent", "repossess_after", "down_fee_percent"]
        .map(
          (col) =>
            ` COALESCE((SELECT r.${col} FROM contract_rule_changes r` +
            " WHERE r.contract_id = c.id AND r.starts_on <= date('now', 'localtime')" +
            ` ORDER BY r.starts_on DESC LIMIT 1), c.${col}) AS ${col}`,
        )
        .join(",") +
      " FROM installments i" +
      " JOIN contracts c ON c.id = i.contract_id" +
      " JOIN clients cl ON cl.id = c.client_id" +
      " JOIN cars ON cars.id = c.car_id" +
      " LEFT JOIN payments p ON p.installment_id = i.id" +
      " WHERE c.status = 'active'" +
      " GROUP BY i.id ORDER BY i.due_date, i.id",
  );
  return carryOverpayments(
    rows,
    await db.select<Payment>(
      "SELECT p.* FROM payments p JOIN installments i ON i.id = p.installment_id" +
        " JOIN contracts c ON c.id = i.contract_id WHERE c.status = 'active' ORDER BY p.id",
    ),
  );
}

/**
 * The fees on every active contract, as rows shaped like installments so the
 * calendar reads them the same way: each promised part of a down payment (or
 * the whole of it, with no arrangement), each insurance fee and the police
 * fine that comes with it. Down payment money covers the parts in date order.
 * Ids are negative, so they never clash with an installment's.
 */
export async function activeFeeDues(db: Db): Promise<DashboardRow[]> {
  const fees = await db.select<Fee & Omit<DashboardRow, keyof InstallmentRow | "kind">>(
    "SELECT f.*, cl.first_name, cl.last_name, cars.brand, cars.series, cars.plate_number," +
      " c.grace_days, c.late_fee_percent, c.repossess_after, c.down_fee_percent" +
      " FROM fees f JOIN contracts c ON c.id = f.contract_id" +
      " JOIN clients cl ON cl.id = c.client_id JOIN cars ON cars.id = c.car_id" +
      " WHERE c.status = 'active' ORDER BY f.due_on, f.id",
  );
  const rows: DashboardRow[] = [];
  const due = (
    f: (typeof fees)[number],
    kind: DashboardRow["kind"],
    due_date: string,
    amount_due: number,
    paid_total: number,
    last_paid_on: string | null,
  ) => {
    rows.push({
      id: -(rows.length + 1),
      contract_id: f.contract_id,
      seq: 0,
      due_date,
      amount_due,
      late_fee: 0,
      paid_total,
      last_paid_on,
      first_name: f.first_name,
      last_name: f.last_name,
      brand: f.brand,
      series: f.series,
      plate_number: f.plate_number,
      grace_days: f.grace_days,
      late_fee_percent: f.late_fee_percent,
      repossess_after: f.repossess_after,
      down_fee_percent: f.down_fee_percent,
      kind,
    });
  };
  for (const f of fees) {
    if (f.type === "down") {
      const parts = await feeSchedule(db, f.id);
      const paid = await feePayments(db, f.id);
      let left = paid.reduce((sum, p) => sum + p.amount, 0);
      const lastOn = paid.length ? paid[paid.length - 1].paid_on : null;
      for (const part of downParts(parts, f)) {
        const covered = Math.min(left, part.amount);
        left -= covered;
        due(f, "down", part.due_on, part.amount, covered, covered > 0 ? lastOn : null);
      }
    } else {
      if (f.amount > 0) due(f, "insurance", f.due_on, f.amount, f.paid_on ? f.amount : 0, f.paid_on);
      if (f.officer_amount) {
        const paidOn = f.officer_paid_on;
        due(f, "officer", f.officer_due_on ?? f.due_on, f.officer_amount, paidOn ? f.officer_amount : 0, paidOn);
      }
    }
  }
  return rows;
}

/**
 * The day each car's insurance runs out, for every car not yet sold, as rows
 * the calendar reads beside the money: nothing owed, the client of the car's
 * active contract if it has one (contract_id 0 and no name when it has none).
 * Ids sit far below the fee rows' so the two never clash.
 */
export async function insuranceExpiries(db: Db): Promise<DashboardRow[]> {
  const rows = await db.select<DashboardRow>(
    "SELECT -1000000000 - cars.id AS id, cars.id AS car_id, 'expiry' AS kind," +
      " cars.insurance_expires_on AS due_date, cars.brand, cars.series, cars.plate_number," +
      " COALESCE(c.id, 0) AS contract_id, COALESCE(cl.first_name, '') AS first_name," +
      " COALESCE(cl.last_name, '') AS last_name, 0 AS seq, 0 AS amount_due, 0 AS late_fee," +
      " 0 AS paid_total, NULL AS last_paid_on, COALESCE(c.grace_days, 0) AS grace_days," +
      " COALESCE(c.late_fee_percent, 0) AS late_fee_percent," +
      " COALESCE(c.repossess_after, 0) AS repossess_after, c.down_fee_percent" +
      " FROM cars LEFT JOIN contracts c ON c.car_id = cars.id AND c.status = 'active'" +
      " LEFT JOIN clients cl ON cl.id = c.client_id" +
      " WHERE cars.insurance_expires_on IS NOT NULL AND cars.insurance_expires_on != ''" +
      " AND cars.status != 'sold' ORDER BY cars.insurance_expires_on, cars.id",
  );
  return rows;
}

/**
 * Satang received between two ISO dates, inclusive, whatever it paid: the
 * months, the down payment, insurance and officer fees, and both late fees,
 * as paymentHistory lists them.
 */
export async function collectedBetween(db: Db, start: string, end: string): Promise<number> {
  // A cancelled contract was entered in error: what it shows as paid was never
  // takings.
  const live = "SELECT id FROM contracts WHERE status != 'cancelled'";
  const rows = await db.select<{ total: number }>(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM (" +
      " SELECT p.amount FROM payments p JOIN installments i ON i.id = p.installment_id" +
      ` WHERE p.paid_on BETWEEN ? AND ? AND i.contract_id IN (${live})` +
      " UNION ALL SELECT fp.amount FROM fee_payments fp JOIN fees f ON f.id = fp.fee_id" +
      ` WHERE fp.paid_on BETWEEN ? AND ? AND f.contract_id IN (${live})` +
      " UNION ALL SELECT amount FROM fees WHERE type = 'insurance' AND paid_on BETWEEN ? AND ?" +
      ` AND contract_id IN (${live})` +
      " UNION ALL SELECT officer_amount FROM fees" +
      " WHERE officer_amount IS NOT NULL AND officer_paid_on BETWEEN ? AND ?" +
      ` AND contract_id IN (${live})` +
      " UNION ALL SELECT amount FROM late_fee_payments WHERE paid_on BETWEEN ? AND ?" +
      ` AND contract_id IN (${live}))`,
    [start, end, start, end, start, end, start, end, start, end],
  );
  return rows[0]?.total ?? 0;
}
