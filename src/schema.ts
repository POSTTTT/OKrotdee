/** The database schema. Executed on every start; every statement is idempotent. */

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS clients (
  id          INTEGER PRIMARY KEY,
  first_name  TEXT NOT NULL,
  last_name   TEXT NOT NULL,
  nickname    TEXT,
  thai_id     TEXT UNIQUE,
  -- For a foreign client. Not unique: two countries can issue the same number.
  passport_no TEXT,
  phone       TEXT,
  -- Where the client lives ("lo living" on the intake sheet).
  address     TEXT,
  lo_work     TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cars (
  id              INTEGER PRIMARY KEY,
  brand           TEXT NOT NULL,
  series          TEXT,
  model_year      INTEGER,
  color           TEXT,
  plate_number    TEXT UNIQUE,
  registration_no TEXT,
  chassis_no      TEXT,
  mileage         INTEGER,
  -- What the odometer counts in: 'km' or 'mi'. Imported cars may read in miles.
  mileage_unit    TEXT NOT NULL DEFAULT 'km',
  cost_price      INTEGER,
  asking_price    INTEGER,
  -- Some cars arrive with insurance already paid for; this is the day it runs out.
  insurance_expires_on TEXT,
  status          TEXT NOT NULL
                  CHECK (status IN ('available','on_contract','sold','repossessed')),
  note            TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contracts (
  id                 INTEGER PRIMARY KEY,
  client_id          INTEGER NOT NULL REFERENCES clients(id),
  car_id             INTEGER NOT NULL REFERENCES cars(id),
  car_price          INTEGER NOT NULL,
  down_payment       INTEGER NOT NULL DEFAULT 0,
  installment_amount INTEGER NOT NULL,
  installment_count  INTEGER NOT NULL,
  due_day            INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  first_due_date     TEXT NOT NULL,
  status             TEXT NOT NULL
                     CHECK (status IN ('active','completed','repossessed',
                                       'cancelled','refinanced')),
  -- The contract this one was written to replace, when the client refinanced.
  refinanced_from    INTEGER REFERENCES contracts(id),
  note               TEXT,
  created_at         TEXT NOT NULL,
  -- This contract's late-fee rules, copied from the shop rules when written.
  grace_days         INTEGER NOT NULL DEFAULT 3,
  late_fee_percent   REAL NOT NULL DEFAULT 15,
  repossess_after    INTEGER NOT NULL DEFAULT 2,
  -- The down payment's own percent; NULL means the same as late_fee_percent.
  down_fee_percent   REAL
);

-- The shop's late-fee rules: one row, copied onto each new contract.
CREATE TABLE IF NOT EXISTS rules (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  grace_days       INTEGER NOT NULL DEFAULT 3,
  late_fee_percent REAL NOT NULL DEFAULT 15,
  repossess_after  INTEGER NOT NULL DEFAULT 2,
  down_fee_percent REAL
);
INSERT OR IGNORE INTO rules (id) VALUES (1);

-- Changes to one contract's rules after it was written. Each applies to
-- charges due on or after starts_on; earlier ones keep the rules before it.
CREATE TABLE IF NOT EXISTS contract_rule_changes (
  contract_id      INTEGER NOT NULL REFERENCES contracts(id),
  starts_on        TEXT NOT NULL,
  grace_days       INTEGER NOT NULL,
  late_fee_percent REAL NOT NULL,
  repossess_after  INTEGER NOT NULL,
  down_fee_percent REAL,
  created_at       TEXT NOT NULL,
  PRIMARY KEY (contract_id, starts_on)
);

-- A contract is often signed by more than one person. The main client stays
-- on contracts.client_id; everyone else signing alongside them is listed here,
-- as many as the paperwork names.
CREATE TABLE IF NOT EXISTS contract_clients (
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  client_id   INTEGER NOT NULL REFERENCES clients(id),
  role        TEXT NOT NULL DEFAULT 'sup',
  created_at  TEXT NOT NULL,
  PRIMARY KEY (contract_id, client_id)
);

CREATE TABLE IF NOT EXISTS installments (
  id          INTEGER PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  seq         INTEGER NOT NULL,
  due_date    TEXT NOT NULL,
  amount_due  INTEGER NOT NULL,
  late_fee    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (contract_id, seq)
);

CREATE TABLE IF NOT EXISTS payments (
  id             INTEGER PRIMARY KEY,
  installment_id INTEGER NOT NULL REFERENCES installments(id),
  paid_on        TEXT NOT NULL,
  amount         INTEGER NOT NULL CHECK (amount > 0),
  method         TEXT,
  note           TEXT,
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS car_events (
  id          INTEGER PRIMARY KEY,
  car_id      INTEGER NOT NULL REFERENCES cars(id),
  event_date  TEXT NOT NULL,
  type        TEXT NOT NULL
              CHECK (type IN ('acquired','contract_started','contract_completed',
                              'repossessed','refinanced','sold','status_changed',
                              'cancelled','note','mileage_update')),
  contract_id INTEGER REFERENCES contracts(id),
  note        TEXT,
  title       TEXT,
  label       TEXT,
  -- A general note: kept in the notes drawer, left out of the history.
  general     INTEGER NOT NULL DEFAULT 0,
  -- The odometer read at this event, and what it read before. The last one
  -- read is also cars.mileage.
  mileage_from INTEGER,
  mileage_to   INTEGER,
  -- The car came back and nobody read the odometer: asked for until someone does.
  mileage_skipped INTEGER NOT NULL DEFAULT 0,
  -- The cash sale that wrote this entry.
  sale_id INTEGER REFERENCES sales(id)
);

-- A car sold outright: paid in full on the day, with no contract.
CREATE TABLE IF NOT EXISTS sales (
  id         INTEGER PRIMARY KEY,
  client_id  INTEGER NOT NULL REFERENCES clients(id),
  car_id     INTEGER NOT NULL REFERENCES cars(id),
  sold_on    TEXT NOT NULL,
  price      INTEGER NOT NULL CHECK (price > 0),
  note       TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sales_client ON sales(client_id);
CREATE INDEX IF NOT EXISTS idx_sales_car    ON sales(car_id);

CREATE TABLE IF NOT EXISTS client_events (
  id          INTEGER PRIMARY KEY,
  client_id   INTEGER NOT NULL REFERENCES clients(id),
  event_date  TEXT NOT NULL,
  type        TEXT NOT NULL
              CHECK (type IN ('contract_started','contract_completed',
                              'repossessed','refinanced','cancelled','note')),
  contract_id INTEGER REFERENCES contracts(id),
  note        TEXT,
  title       TEXT,
  label       TEXT,
  -- A general note: kept in the notes drawer, left out of the history.
  general     INTEGER NOT NULL DEFAULT 0
);

-- Money taken outside the installment schedule: the down payment, and the
-- insurance fee with the police fine that comes with it. Insurance is paid
-- again every year on no fixed date, so a contract has as many rows as the
-- staff have recorded.
CREATE TABLE IF NOT EXISTS fees (
  id             INTEGER PRIMARY KEY,
  contract_id    INTEGER NOT NULL REFERENCES contracts(id),
  type           TEXT NOT NULL CHECK (type IN ('down','insurance')),
  due_on         TEXT NOT NULL,
  -- Null until the money is actually in hand.
  paid_on        TEXT,
  -- 0 only on an insurance row that carries just the police fine.
  amount         INTEGER NOT NULL
                 CHECK (amount > 0 OR (type = 'insurance' AND coalesce(officer_amount, 0) > 0)),
  officer_amount INTEGER,
  -- The fine is often paid on its own day, so it keeps its own date.
  officer_paid_on TEXT,
  -- And often falls due on its own day; null means the fee's due date.
  officer_due_on TEXT,
  note           TEXT,
  created_at     TEXT NOT NULL
);

-- What the client promised to pay and when. A down payment is often agreed
-- as two or three parts on dates of their own; each part is judged against
-- its own promised date, so keeping to the arrangement costs nothing.
-- A fee with no parts here is due in full on the fee's own due date.
CREATE TABLE IF NOT EXISTS fee_schedule (
  id         INTEGER PRIMARY KEY,
  fee_id     INTEGER NOT NULL REFERENCES fees(id),
  due_on     TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK (amount > 0),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fee_schedule_fee ON fee_schedule(fee_id);

-- Parts of a fee handed over on different days. The down payment is often
-- settled in more than one go, and the fee counts as late until the last of
-- it is in.
CREATE TABLE IF NOT EXISTS fee_payments (
  id         INTEGER PRIMARY KEY,
  fee_id     INTEGER NOT NULL REFERENCES fees(id),
  paid_on    TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK (amount > 0),
  note       TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fee_payments_fee ON fee_payments(fee_id);

-- Money received against a late fee. The fee itself is never stored: it is
-- 15% of the charge for every strike, recomputed from the dates. Only what
-- the client has handed over is a fact worth keeping.
--
-- The two late fees are kept apart: one on the installments, one on the down
-- payment. They are owed on different amounts and paid off separately.
CREATE TABLE IF NOT EXISTS late_fee_payments (
  id          INTEGER PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  kind        TEXT NOT NULL DEFAULT 'installment'
              CHECK (kind IN ('installment','down')),
  paid_on     TEXT NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  note        TEXT,
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_late_fee_payments_contract
  ON late_fee_payments(contract_id);

-- Notes kept on a contract in one place. A fixed note names what was done
-- (action), to what (subject), and optionally which installment, on what date
-- and what for; a free note has no action, only its text.
CREATE TABLE IF NOT EXISTS contract_notes (
  id          INTEGER PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  noted_on    TEXT NOT NULL,
  title       TEXT,
  action      TEXT CHECK (action IN ('add','edit','delete')),
  subject     TEXT,
  seq         INTEGER,
  on_date     TEXT,
  for_what    TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contract_notes_contract
  ON contract_notes(contract_id);

CREATE INDEX IF NOT EXISTS idx_fees_contract ON fees(contract_id);

CREATE INDEX IF NOT EXISTS idx_installments_contract ON installments(contract_id);
CREATE INDEX IF NOT EXISTS idx_payments_installment  ON payments(installment_id);
CREATE INDEX IF NOT EXISTS idx_car_events_car        ON car_events(car_id);
CREATE INDEX IF NOT EXISTS idx_client_events_client  ON client_events(client_id);
CREATE INDEX IF NOT EXISTS idx_contracts_client      ON contracts(client_id);
CREATE INDEX IF NOT EXISTS idx_contract_clients_client ON contract_clients(client_id);
CREATE INDEX IF NOT EXISTS idx_contracts_car         ON contracts(car_id);
`;

/**
 * Columns added after the first release. SQLite has no "ADD COLUMN IF NOT
 * EXISTS", so these are run separately from SCHEMA and their duplicate-column
 * error is ignored; databases created fresh already have them.
 */
export const MIGRATIONS = [
  "ALTER TABLE clients ADD COLUMN nickname TEXT",
  "ALTER TABLE clients ADD COLUMN lo_work TEXT",
  "ALTER TABLE clients ADD COLUMN passport_no TEXT",
  // contract_fees allowed one row per type; fees replaces it. Never held data.
  "DROP TABLE IF EXISTS contract_fees",
  "ALTER TABLE fees ADD COLUMN officer_paid_on TEXT",
  // A down payment recorded before fee_payments existed becomes its first
  // payment. Guarded, so a later start does not copy it twice.
  "INSERT INTO fee_payments (fee_id, paid_on, amount, note, created_at)" +
    " SELECT id, paid_on, amount, note, created_at FROM fees" +
    " WHERE type = 'down' AND paid_on IS NOT NULL" +
    " AND NOT EXISTS (SELECT 1 FROM fee_payments WHERE fee_id = fees.id)",
  // The date now lives on the payment, not the charge.
  "UPDATE fees SET paid_on = NULL WHERE type = 'down'",
  // Late fees were one pot before the down payment had its own. Everything
  // recorded until now was against the installments.
  "ALTER TABLE late_fee_payments ADD COLUMN kind TEXT NOT NULL DEFAULT 'installment'",
  "ALTER TABLE cars ADD COLUMN insurance_expires_on TEXT",
  "ALTER TABLE cars ADD COLUMN mileage_unit TEXT NOT NULL DEFAULT 'km'",
  // Runs after the v2 rebuild, which recreates contracts without it.
  "ALTER TABLE contracts ADD COLUMN refinanced_from INTEGER REFERENCES contracts(id)",
  // Late-fee rules became editable. Existing contracts keep the rules they
  // were charged under: 3 days' grace, 15%, flagged at 2 overdue.
  "ALTER TABLE contracts ADD COLUMN grace_days INTEGER NOT NULL DEFAULT 3",
  "ALTER TABLE contracts ADD COLUMN late_fee_percent REAL NOT NULL DEFAULT 15",
  "ALTER TABLE contracts ADD COLUMN repossess_after INTEGER NOT NULL DEFAULT 2",
  // The down payment got its own late-fee percent. Left NULL on rows written
  // before, which keeps fining them at the installment percent as they were.
  "ALTER TABLE contracts ADD COLUMN down_fee_percent REAL",
  "ALTER TABLE rules ADD COLUMN down_fee_percent REAL",
  "ALTER TABLE contract_rule_changes ADD COLUMN down_fee_percent REAL",
  // The police fine got a due date of its own. NULL on rows written before,
  // which keeps it due with the insurance, as it was.
  "ALTER TABLE fees ADD COLUMN officer_due_on TEXT",
  // Notes from before: a note's number is which installment, not how many times.
  "ALTER TABLE contract_notes RENAME COLUMN times TO seq",
  "ALTER TABLE contract_notes ADD COLUMN title TEXT",
  // A note written on a client can carry a title, as a contract's does.
  "ALTER TABLE client_events ADD COLUMN title TEXT",
  "ALTER TABLE car_events ADD COLUMN title TEXT",
  // A history entry staff named themselves reads under that name, not "note".
  "ALTER TABLE client_events ADD COLUMN label TEXT",
  "ALTER TABLE car_events ADD COLUMN label TEXT",
  "ALTER TABLE client_events ADD COLUMN general INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE car_events ADD COLUMN general INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE car_events ADD COLUMN sale_id INTEGER REFERENCES sales(id)",
  // Reopening a contract once left its completion in the histories. Words staff
  // added to it stay, as a note of their own.
  ...["car_events", "client_events"].flatMap((table) => {
    const stale =
      " WHERE type = 'contract_completed'" +
      " AND contract_id IN (SELECT id FROM contracts WHERE status <> 'completed')";
    return [
      `UPDATE ${table} SET type = 'note', contract_id = NULL${stale}` +
        " AND trim(coalesce(note, '')) <> ''",
      `DELETE FROM ${table}${stale}`,
    ];
  }),
];

/**
 * Changes ALTER TABLE cannot express, so the table is copied instead. One
 * entry per version, in order; a database runs only the entries past its own
 * user_version, so a rebuild is never applied twice.
 */
export const REBUILDS = [
  // v1: fees gained a due date, and paid_on became optional so a fee can be
  // recorded before the client has paid it. Existing rows were all paid.
  // The officer dates are carried too: the migrations add them before the
  // rebuilds, and the v9 rebuild reads them.
  [
    `CREATE TABLE fees_rebuilt (
       id             INTEGER PRIMARY KEY,
       contract_id    INTEGER NOT NULL REFERENCES contracts(id),
       type           TEXT NOT NULL CHECK (type IN ('down','insurance')),
       due_on         TEXT NOT NULL,
       paid_on        TEXT,
       amount         INTEGER NOT NULL CHECK (amount > 0),
       officer_amount INTEGER,
       officer_paid_on TEXT,
       officer_due_on TEXT,
       note           TEXT,
       created_at     TEXT NOT NULL
     )`,
    `INSERT INTO fees_rebuilt (id, contract_id, type, due_on, paid_on, amount,
       officer_amount, officer_paid_on, officer_due_on, note, created_at)
     SELECT id, contract_id, type, paid_on, paid_on, amount, officer_amount,
       officer_paid_on, officer_due_on, note, created_at FROM fees`,
    "DROP TABLE fees",
    "ALTER TABLE fees_rebuilt RENAME TO fees",
    "CREATE INDEX IF NOT EXISTS idx_fees_contract ON fees(contract_id)",
  ],
  // v2: a contract can now end because the client signed a new one for the
  // same car. Only the status CHECK changes; every row is copied as it is.
  [
    `CREATE TABLE contracts_rebuilt (
       id                 INTEGER PRIMARY KEY,
       client_id          INTEGER NOT NULL REFERENCES clients(id),
       car_id             INTEGER NOT NULL REFERENCES cars(id),
       car_price          INTEGER NOT NULL,
       down_payment       INTEGER NOT NULL DEFAULT 0,
       installment_amount INTEGER NOT NULL,
       installment_count  INTEGER NOT NULL,
       due_day            INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
       first_due_date     TEXT NOT NULL,
       status             TEXT NOT NULL
                          CHECK (status IN ('active','completed','repossessed',
                                            'cancelled','refinanced')),
       note               TEXT,
       created_at         TEXT NOT NULL
     )`,
    "INSERT INTO contracts_rebuilt SELECT id, client_id, car_id, car_price," +
      " down_payment, installment_amount, installment_count, due_day," +
      " first_due_date, status, note, created_at FROM contracts",
    "DROP TABLE contracts",
    "ALTER TABLE contracts_rebuilt RENAME TO contracts",
    "CREATE INDEX IF NOT EXISTS idx_contracts_client ON contracts(client_id)",
    "CREATE INDEX IF NOT EXISTS idx_contracts_car ON contracts(car_id)",
  ],
  // v3 and v4 copy title, label and general too: the migrations that add
  // them run before the rebuilds.
  // v3: refinancing is a turn in the history of both the car and the client,
  // and neither log would take the word until now.
  [
    `CREATE TABLE car_events_rebuilt (
       id          INTEGER PRIMARY KEY,
       car_id      INTEGER NOT NULL REFERENCES cars(id),
       event_date  TEXT NOT NULL,
       type        TEXT NOT NULL
                   CHECK (type IN ('acquired','contract_started','contract_completed',
                                   'repossessed','refinanced','sold','note')),
       contract_id INTEGER REFERENCES contracts(id),
       note        TEXT,
       title       TEXT,
       label       TEXT,
       general     INTEGER NOT NULL DEFAULT 0
     )`,
    "INSERT INTO car_events_rebuilt SELECT id, car_id, event_date, type," +
      " contract_id, note, title, label, general FROM car_events",
    "DROP TABLE car_events",
    "ALTER TABLE car_events_rebuilt RENAME TO car_events",
    "CREATE INDEX IF NOT EXISTS idx_car_events_car ON car_events(car_id)",
    `CREATE TABLE client_events_rebuilt (
       id          INTEGER PRIMARY KEY,
       client_id   INTEGER NOT NULL REFERENCES clients(id),
       event_date  TEXT NOT NULL,
       type        TEXT NOT NULL
                   CHECK (type IN ('contract_started','contract_completed',
                                   'repossessed','refinanced','note')),
       contract_id INTEGER REFERENCES contracts(id),
       note        TEXT,
       title       TEXT,
       label       TEXT,
       general     INTEGER NOT NULL DEFAULT 0
     )`,
    "INSERT INTO client_events_rebuilt SELECT id, client_id, event_date, type," +
      " contract_id, note, title, label, general FROM client_events",
    "DROP TABLE client_events",
    "ALTER TABLE client_events_rebuilt RENAME TO client_events",
    "CREATE INDEX IF NOT EXISTS idx_client_events_client ON client_events(client_id)",
  ],
  // v4: a status set by hand on the car form is written to the car's log.
  [
    `CREATE TABLE car_events_rebuilt (
       id          INTEGER PRIMARY KEY,
       car_id      INTEGER NOT NULL REFERENCES cars(id),
       event_date  TEXT NOT NULL,
       type        TEXT NOT NULL
                   CHECK (type IN ('acquired','contract_started','contract_completed',
                                   'repossessed','refinanced','sold','status_changed',
                                   'note')),
       contract_id INTEGER REFERENCES contracts(id),
       note        TEXT,
       title       TEXT,
       label       TEXT,
       general     INTEGER NOT NULL DEFAULT 0
     )`,
    "INSERT INTO car_events_rebuilt SELECT id, car_id, event_date, type," +
      " contract_id, note, title, label, general FROM car_events",
    "DROP TABLE car_events",
    "ALTER TABLE car_events_rebuilt RENAME TO car_events",
    "CREATE INDEX IF NOT EXISTS idx_car_events_car ON car_events(car_id)",
  ],
  // v5: a cancelled contract is a turn in both logs too. The columns added
  // since v4 exist here: the migrations run once before the rebuilds as well.
  [
    `CREATE TABLE car_events_rebuilt (
       id          INTEGER PRIMARY KEY,
       car_id      INTEGER NOT NULL REFERENCES cars(id),
       event_date  TEXT NOT NULL,
       type        TEXT NOT NULL
                   CHECK (type IN ('acquired','contract_started','contract_completed',
                                   'repossessed','refinanced','sold','status_changed',
                                   'cancelled','note')),
       contract_id INTEGER REFERENCES contracts(id),
       note        TEXT,
       title       TEXT,
       label       TEXT,
       general     INTEGER NOT NULL DEFAULT 0
     )`,
    "INSERT INTO car_events_rebuilt (id, car_id, event_date, type, contract_id, note, title, label, general)" +
      " SELECT id, car_id, event_date, type, contract_id, note, title, label, general FROM car_events",
    "DROP TABLE car_events",
    "ALTER TABLE car_events_rebuilt RENAME TO car_events",
    "CREATE INDEX IF NOT EXISTS idx_car_events_car ON car_events(car_id)",
    `CREATE TABLE client_events_rebuilt (
       id          INTEGER PRIMARY KEY,
       client_id   INTEGER NOT NULL REFERENCES clients(id),
       event_date  TEXT NOT NULL,
       type        TEXT NOT NULL
                   CHECK (type IN ('contract_started','contract_completed',
                                   'repossessed','refinanced','cancelled','note')),
       contract_id INTEGER REFERENCES contracts(id),
       note        TEXT,
       title       TEXT,
       label       TEXT,
       general     INTEGER NOT NULL DEFAULT 0
     )`,
    "INSERT INTO client_events_rebuilt (id, client_id, event_date, type, contract_id, note, title, label, general)" +
      " SELECT id, client_id, event_date, type, contract_id, note, title, label, general FROM client_events",
    "DROP TABLE client_events",
    "ALTER TABLE client_events_rebuilt RENAME TO client_events",
    "CREATE INDEX IF NOT EXISTS idx_client_events_client ON client_events(client_id)",
  ],
  // v6: contracts cancelled before cancelling was logged get their entry. The
  // day it happened was never kept, so the contract's own start date stands in
  // (its first due date when created_at was never a readable date).
  [
    "INSERT INTO car_events (car_id, event_date, type, contract_id)" +
      " SELECT car_id, coalesce(date(created_at, 'localtime'), first_due_date), 'cancelled', id" +
      " FROM contracts c" +
      " WHERE status = 'cancelled' AND NOT EXISTS" +
      " (SELECT 1 FROM car_events e WHERE e.contract_id = c.id AND e.type = 'cancelled')",
    "INSERT INTO client_events (client_id, event_date, type, contract_id)" +
      " SELECT client_id, coalesce(date(created_at, 'localtime'), first_due_date), 'cancelled', id" +
      " FROM contracts c" +
      " WHERE status = 'cancelled' AND NOT EXISTS" +
      " (SELECT 1 FROM client_events e WHERE e.contract_id = c.id AND e.type = 'cancelled')",
  ],
  // v7: clients kept no history until v3; the turning points of their
  // contracts were already in the car's log, so they are copied across. Once
  // only: it used to run on every start and brought back entries staff had
  // deleted from the client's log.
  [
    "INSERT INTO client_events (client_id, event_date, type, contract_id, note)" +
      " SELECT c.client_id, e.event_date, e.type, e.contract_id, e.note" +
      " FROM car_events e JOIN contracts c ON c.id = e.contract_id" +
      " WHERE e.type IN ('contract_started','contract_completed','repossessed')" +
      " AND NOT EXISTS (SELECT 1 FROM client_events x" +
      " WHERE x.contract_id = e.contract_id AND x.type = e.type)",
  ],
  // v8: the note boxes on contracts, payments, fees and cars left their forms
  // for the notes drawers. What staff wrote in them is copied there, tagged
  // with what it was about, so none of it drops out of sight. The old columns
  // keep their text.
  [
    "INSERT INTO contract_notes (contract_id, noted_on, note, created_at)" +
      " SELECT id, coalesce(date(created_at, 'localtime'), first_due_date), note, created_at" +
      " FROM contracts" +
      " WHERE trim(coalesce(note, '')) <> ''",
    "INSERT INTO contract_notes (contract_id, noted_on, subject, seq, note, created_at)" +
      " SELECT i.contract_id, p.paid_on, 'installment', i.seq, p.note, p.created_at" +
      " FROM payments p JOIN installments i ON i.id = p.installment_id" +
      " WHERE trim(coalesce(p.note, '')) <> ''",
    "INSERT INTO contract_notes (contract_id, noted_on, subject, note, created_at)" +
      " SELECT contract_id, coalesce(paid_on, due_on), type, note, created_at FROM fees" +
      " WHERE trim(coalesce(note, '')) <> ''",
    // A fee paid before fees took parts had its note copied onto that payment;
    // only a payment's own words are new.
    "INSERT INTO contract_notes (contract_id, noted_on, subject, note, created_at)" +
      " SELECT f.contract_id, fp.paid_on, f.type, fp.note, fp.created_at" +
      " FROM fee_payments fp JOIN fees f ON f.id = fp.fee_id" +
      " WHERE trim(coalesce(fp.note, '')) <> '' AND fp.note IS NOT f.note",
    "INSERT INTO contract_notes (contract_id, noted_on, subject, note, created_at)" +
      " SELECT contract_id, paid_on, 'late_' || kind, note, created_at FROM late_fee_payments" +
      " WHERE trim(coalesce(note, '')) <> ''",
    "INSERT INTO car_events (car_id, event_date, type, note, general)" +
      " SELECT id, coalesce(date(created_at, 'localtime'), date('now', 'localtime')), 'note', note, 1" +
      " FROM cars" +
      " WHERE trim(coalesce(note, '')) <> ''",
  ],
  // v9: an insurance row may now carry only the police fine, with 0 insurance.
  // Only the amount CHECK changes; every row is copied as it is.
  [
    `CREATE TABLE fees_rebuilt (
       id             INTEGER PRIMARY KEY,
       contract_id    INTEGER NOT NULL REFERENCES contracts(id),
       type           TEXT NOT NULL CHECK (type IN ('down','insurance')),
       due_on         TEXT NOT NULL,
       paid_on        TEXT,
       amount         INTEGER NOT NULL
                      CHECK (amount > 0 OR (type = 'insurance' AND coalesce(officer_amount, 0) > 0)),
       officer_amount INTEGER,
       officer_paid_on TEXT,
       officer_due_on TEXT,
       note           TEXT,
       created_at     TEXT NOT NULL
     )`,
    `INSERT INTO fees_rebuilt (id, contract_id, type, due_on, paid_on, amount, officer_amount,
       officer_paid_on, officer_due_on, note, created_at)
     SELECT id, contract_id, type, due_on, paid_on, amount, officer_amount, officer_paid_on,
       officer_due_on, note, created_at FROM fees`,
    "DROP TABLE fees",
    "ALTER TABLE fees_rebuilt RENAME TO fees",
    "CREATE INDEX IF NOT EXISTS idx_fees_contract ON fees(contract_id)",
  ],
  // v10: the client form's note box went the way of the car's in v8, but its
  // text was left behind. Copied into the client's notes the same way; the
  // column keeps its text.
  [
    "INSERT INTO client_events (client_id, event_date, type, note, general)" +
      " SELECT id, coalesce(date(created_at, 'localtime'), date('now', 'localtime')), 'note', note, 1" +
      " FROM clients WHERE trim(coalesce(note, '')) <> ''",
  ],
  // v11: the odometer is kept as a history. The mileage a car already has is
  // its first reading, on no known day (an empty date), and what the car of a
  // contract still running went out with.
  [
    `CREATE TABLE car_events_rebuilt (
       id          INTEGER PRIMARY KEY,
       car_id      INTEGER NOT NULL REFERENCES cars(id),
       event_date  TEXT NOT NULL,
       type        TEXT NOT NULL
                   CHECK (type IN ('acquired','contract_started','contract_completed',
                                   'repossessed','refinanced','sold','status_changed',
                                   'cancelled','note','mileage_update')),
       contract_id INTEGER REFERENCES contracts(id),
       note        TEXT,
       title       TEXT,
       label       TEXT,
       general     INTEGER NOT NULL DEFAULT 0,
       mileage_from INTEGER,
       mileage_to   INTEGER,
       mileage_skipped INTEGER NOT NULL DEFAULT 0
     )`,
    "INSERT INTO car_events_rebuilt (id, car_id, event_date, type, contract_id, note, title, label, general)" +
      " SELECT id, car_id, event_date, type, contract_id, note, title, label, general FROM car_events",
    "DROP TABLE car_events",
    "ALTER TABLE car_events_rebuilt RENAME TO car_events",
    "CREATE INDEX IF NOT EXISTS idx_car_events_car ON car_events(car_id)",
    "UPDATE car_events SET mileage_to = (SELECT mileage FROM cars WHERE id = car_events.car_id)" +
      " WHERE type = 'contract_started'" +
      " AND contract_id IN (SELECT id FROM contracts WHERE status = 'active')",
    "INSERT INTO car_events (car_id, event_date, type, mileage_to)" +
      " SELECT id, '', 'mileage_update', mileage FROM cars WHERE mileage IS NOT NULL",
  ],
  // v12: cash sales. A new table and a new column, both added elsewhere; the
  // step is here so the data is copied to safety before they are.
  [],
];

/** Stored in the file as PRAGMA user_version. */
export const SCHEMA_VERSION = REBUILDS.length;
