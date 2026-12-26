import { describe, expect, it } from "vitest";

import {
  addContractCoClient,
  activeContractForCar,
  activeFeeDues,
  ensureDownFee,
  insuranceExpiries,
  updateInstallment,
  activeInstallments,
  addCarEvent,
  carNotes,
  addPayment,
  availableCars,
  cancelContract,
  carEvents,
  clientContracts,
  collectedBetween,
  completeContractIfPaid,
  createCar,
  createClient,
  createContract,
  contractCoClients,
  contractProgress,
  removeContractCoClient,
  addFeePayment,
  addFeeSchedulePart,
  feeSchedule,
  updateFeeSchedulePart,
  contractFees,
  downFeeFine,
  feePayments,
  getFee,
  deleteCar,
  deleteClient,
  deleteContract,
  getCar,
  getClient,
  getContract,
  contractRules,
  setContractRules,
  getInstallment,
  deleteFeePayment,
  deleteLateFeePayment,
  installmentsFor,
  lateFeePayments,
  saveLateFeePayment,
  listCars,
  listClients,
  listContracts,
  overdueRow,
  deletePayment,
  paymentsFor,
  paymentHistory,
  addContractNote,
  contractNotes,
  deleteContractNote,
  updateContractNote,
  upgrade,
  clientNotes,
  coSignedEvents,
  saveClientNote,
  syncContractStatus,
  updatePayment,
  refinanceContract,
  refinancedInto,
  chainPosition,
  setCarEvent,
  setClientEvent,
  refinancedOn,
  repossessContract,
  undoRefinance,
  deleteFee,
  saveFee,
  addClientEvent,
  clientEvents,
  deleteCarEvent,
  deleteClientEvent,
  setClientEvent,
  setCarEvent,
  setCarStatus,
  setLateFee,
  settleInterruptedRebuilds,
  toDollarPlaceholders,
  updateCar,
  updateClient,
  similarClients,
  type Client,
  joinPlates,
  normalizePlate,
  deletePaidEntry,
  type Db,
} from "../src/db";
import { contractFlag, outstanding, overdueCount, todayIso } from "../src/money";
import { MIGRATIONS, REBUILDS } from "../src/schema";
import { memoryDb } from "./helpers";

describe("toDollarPlaceholders", () => {
  it("numbers placeholders in order", () => {
    expect(toDollarPlaceholders("INSERT INTO t (a, b) VALUES (?, ?)")).toBe(
      "INSERT INTO t (a, b) VALUES ($1, $2)",
    );
  });

  it("leaves SQL without placeholders alone", () => {
    expect(toDollarPlaceholders("SELECT * FROM t")).toBe("SELECT * FROM t");
  });
});

describe("memoryDb", () => {
  it("round-trips a row", async () => {
    const db = memoryDb();
    const { lastInsertId } = await db.execute(
      "INSERT INTO clients (first_name, last_name, created_at) VALUES (?, ?, ?)",
      ["Somchai", "Jaidee", "2026-08-24T10:00:00"],
    );
    expect(lastInsertId).toBe(1);
    const rows = await db.select<{ first_name: string }>("SELECT * FROM clients");
    expect(rows[0].first_name).toBe("Somchai");
  });

  it("starts empty for each database", async () => {
    const db = memoryDb();
    expect(await db.select("SELECT * FROM clients")).toEqual([]);
  });
});

const CLIENT = {
  first_name: "Somchai",
  last_name: "Jaidee",
  nickname: "Chai",
  thai_id: "1101700207269",
  passport_no: null,
  phone: "0812345678",
  address: "Bangkok",
  lo_work: "Silom",
  note: null,
};

describe("clients", () => {
  it("creates and reads back a client", async () => {
    const db = memoryDb();
    const id = await createClient(db, CLIENT);
    const client = await getClient(db, id);
    expect(client?.first_name).toBe("Somchai");
    expect(client?.thai_id).toBe("1101700207269");
    expect(client?.nickname).toBe("Chai");
    expect(client?.lo_work).toBe("Silom");
  });

  it("takes a passport instead of a Thai ID, and finds the client by it", async () => {
    const db = memoryDb();
    const foreign = { ...CLIENT, thai_id: null, passport_no: "AB1234567" };
    const id = await createClient(db, foreign);
    expect(await getClient(db, id)).toMatchObject({ thai_id: null, passport_no: "AB1234567" });
    expect(await listClients(db, "ab-1234")).toHaveLength(1);
    expect(await listClients(db, "-")).toHaveLength(0);
    await updateClient(db, id, { ...foreign, passport_no: "CD7654321" });
    expect((await getClient(db, id))?.passport_no).toBe("CD7654321");
  });

  it("stores a missing Thai ID as null", async () => {
    const db = memoryDb();
    const id = await createClient(db, { ...CLIENT, thai_id: null });
    expect((await getClient(db, id))?.thai_id).toBeNull();
  });

  it("rejects a duplicate Thai ID", async () => {
    const db = memoryDb();
    await createClient(db, CLIENT);
    await expect(createClient(db, { ...CLIENT, first_name: "Malee" })).rejects.toThrow();
  });

  it("lists clients alphabetically", async () => {
    const db = memoryDb();
    await createClient(db, { ...CLIENT, first_name: "Somchai", thai_id: null });
    await createClient(db, { ...CLIENT, first_name: "Malee", thai_id: null });
    const names = (await listClients(db)).map((c) => c.first_name);
    expect(names).toEqual(["Malee", "Somchai"]);
  });

  it("searches by phone", async () => {
    const db = memoryDb();
    await createClient(db, { ...CLIENT, thai_id: null });
    await createClient(db, {
      ...CLIENT,
      first_name: "Malee",
      phone: "0999999999",
      thai_id: null,
    });
    const found = await listClients(db, "0812");
    expect(found).toHaveLength(1);
    expect(found[0].first_name).toBe("Somchai");
  });

  it("searches by nickname", async () => {
    const db = memoryDb();
    await createClient(db, { ...CLIENT, thai_id: null });
    await createClient(db, { ...CLIENT, first_name: "Malee", nickname: "Lek", thai_id: null });
    const found = await listClients(db, "Lek");
    expect(found).toHaveLength(1);
    expect(found[0].first_name).toBe("Malee");
  });

  it("searches by name and Thai ID", async () => {
    const db = memoryDb();
    await createClient(db, CLIENT);
    expect(await listClients(db, "Jaidee")).toHaveLength(1);
    expect(await listClients(db, "11017")).toHaveLength(1);
    expect(await listClients(db, "1-1017-00207-26-9")).toHaveLength(1);
    expect(await listClients(db, "nobody")).toHaveLength(0);
  });

  it("updates a client", async () => {
    const db = memoryDb();
    const id = await createClient(db, CLIENT);
    await updateClient(db, id, { ...CLIENT, last_name: "Changed" });
    expect((await getClient(db, id))?.last_name).toBe("Changed");
  });

  it("returns no contracts for a new client", async () => {
    const db = memoryDb();
    const id = await createClient(db, CLIENT);
    expect(await clientContracts(db, id)).toEqual([]);
  });
});

const CAR = {
  brand: "Toyota",
  series: "Vios",
  model_year: 2018,
  color: "White",
  plate_number: "1กก1234",
  registration_no: "กท-1234",
  chassis_no: "MR0000000000",
  mileage: 85000,
  mileage_unit: "km",
  cost_price: 45000000,
  asking_price: 60000000,
  insurance_expires_on: null,
  note: null,
};

describe("cars", () => {
  it("creates a car as available", async () => {
    const db = memoryDb();
    const id = await createCar(db, CAR);
    const car = await getCar(db, id);
    expect(car?.status).toBe("available");
    expect(car?.asking_price).toBe(60000000);
  });

  it("keeps a car's mileage unit through an edit", async () => {
    const db = memoryDb();
    const id = await createCar(db, { ...CAR, mileage_unit: "mi" });
    expect((await getCar(db, id))?.mileage_unit).toBe("mi");
    await updateCar(db, id, { ...CAR, mileage: 90000, mileage_unit: "km" });
    const car = await getCar(db, id);
    expect([car?.mileage, car?.mileage_unit]).toEqual([90000, "km"]);
  });

  it("writes an acquired event for a new car", async () => {
    const db = memoryDb();
    const id = await createCar(db, CAR);
    const events = await carEvents(db, id);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("acquired");
  });

  it("keeps a status change out of the car's notes", async () => {
    const db = memoryDb();
    const id = await createCar(db, CAR);
    await addCarEvent(db, id, "2026-11-01", "status_changed", null, "Available → Sold");
    await addCarEvent(db, id, "2026-11-02", "note", null, "Tyres");
    expect((await carNotes(db, id)).map((n) => n.note)).toEqual(["Tyres"]);
  });

  it("rejects a duplicate plate number", async () => {
    const db = memoryDb();
    await createCar(db, CAR);
    await expect(createCar(db, { ...CAR, brand: "Honda" })).rejects.toThrow();
  });

  it("filters by status", async () => {
    const db = memoryDb();
    await createCar(db, CAR);
    expect(await listCars(db, "available")).toHaveLength(1);
    expect(await listCars(db, "sold")).toHaveLength(0);
  });

  it("searches by plate number and brand", async () => {
    const db = memoryDb();
    await createCar(db, CAR);
    expect(await listCars(db, undefined, "Toyota")).toHaveLength(1);
    expect(await listCars(db, undefined, "กก1234")).toHaveLength(1);
    expect(await listCars(db, undefined, "Honda")).toHaveLength(0);
  });

  it("updates a car without touching its status", async () => {
    const db = memoryDb();
    const id = await createCar(db, CAR);
    await setCarStatus(db, id, "on_contract");
    await updateCar(db, id, { ...CAR, color: "Black" });
    const car = await getCar(db, id);
    expect(car?.color).toBe("Black");
    expect(car?.status).toBe("on_contract");
  });

  it("rejects an invalid status", async () => {
    const db = memoryDb();
    const id = await createCar(db, CAR);
    await expect(setCarStatus(db, id, "wrecked" as never)).rejects.toThrow();
  });

  it("keeps timeline events in date order", async () => {
    const db = memoryDb();
    const id = await createCar(db, CAR);
    await addCarEvent(db, id, "2020-01-01", "note", null, "Older note");
    const events = await carEvents(db, id);
    expect(events[0].note).toBe("Older note");
    expect(events).toHaveLength(2);
  });
});

const CONTRACT = {
  client_id: 1,
  car_id: 1,
  car_price: 60000000,
  down_payment: 10000000,
  installment_amount: 1540000,
  installment_count: 40,
  due_day: 15,
  first_due_date: "2026-09-15",
  note: null,
};

async function seeded() {
  const db = memoryDb();
  await createClient(db, { ...CLIENT, thai_id: null });
  await createCar(db, CAR);
  return db;
}

describe("timeline dates", () => {
  it("corrects the date on an entry logged under the wrong day", async () => {
    const db = memoryDb();
    const carId = await createCar(db, {
      brand: "Toyota",
      series: null,
      model_year: null,
      color: null,
      plate_number: null,
      registration_no: null,
      chassis_no: null,
      mileage: null,
      mileage_unit: "km",
      cost_price: null,
      asking_price: null,
      insurance_expires_on: null,
      note: null,
    });
    await addCarEvent(db, carId, "2026-01-05", "note", null, "wrong day");
    const [entry] = await carEvents(db, carId);

    await setCarEvent(db, entry.id, "2026-01-03", "right day");

    const [corrected] = await carEvents(db, carId);
    expect(corrected.event_date).toBe("2026-01-03");
    expect(corrected.note).toBe("right day");

    // The car keeps the "acquired" entry it was given when it was saved.
    await deleteCarEvent(db, entry.id);
    expect((await carEvents(db, carId)).map((x) => x.type)).toEqual(["acquired"]);
  });
});

describe("client history", () => {
  it("logs the contracts a client signs, alongside notes typed by hand", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    // Dated against today, not a fixed day: signing is logged as of today,
    // and a note written before it would sort above it once that day passed.
    await addClientEvent(db, 1, todayIso(), "note", null, "promised to pay friday");

    const log = await clientEvents(db, 1);
    expect(log.map((e) => e.type)).toEqual(["contract_started", "note"]);
    expect(log[0].contract_id).toBe(contractId);

    const note = log[1];
    await setClientEvent(db, note.id, "2099-01-01", "paid");
    expect((await clientEvents(db, 1))[1]).toMatchObject({
      event_date: "2099-01-01",
      note: "paid",
    });

    await deleteClientEvent(db, note.id);
    expect(await clientEvents(db, 1)).toHaveLength(1);
  });

  it("copies the history of contracts signed before the client log existed", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    // A database from before the log: only the car remembers what happened.
    await db.execute("DELETE FROM client_events");

    for (const statement of REBUILDS[6]) await db.execute(statement);

    const log = await clientEvents(db, 1);
    expect(log.map((e) => [e.type, e.contract_id])).toEqual([["contract_started", contractId]]);

    // Deleted again by staff, it stays gone: what runs on every start no
    // longer copies it back.
    await db.execute("DELETE FROM client_events");
    for (const statement of MIGRATIONS) await db.execute(statement).catch(() => {});
    expect(await clientEvents(db, 1)).toHaveLength(0);
  });

  it("takes a client's history with the contract it belongs to", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    await deleteContract(db, contractId);
    expect(await clientEvents(db, 1)).toHaveLength(0);
  });
});

describe("createContract", () => {
  it("generates the full schedule", async () => {
    const db = await seeded();
    const id = await createContract(db, CONTRACT);
    const rows = await db.select<{ due_date: string; amount_due: number }>(
      "SELECT * FROM installments WHERE contract_id = ? ORDER BY seq",
      [id],
    );
    expect(rows).toHaveLength(40);
    expect(rows[0].due_date).toBe("2026-09-15");
    expect(rows[1].due_date).toBe("2026-10-15");
    expect(rows[39].due_date).toBe("2029-12-15");
    expect(new Set(rows.map((r) => r.amount_due))).toEqual(new Set([1540000]));
  });

  it("puts the car on contract", async () => {
    const db = await seeded();
    await createContract(db, CONTRACT);
    expect((await getCar(db, 1))?.status).toBe("on_contract");
  });

  it("writes a contract_started event", async () => {
    const db = await seeded();
    const id = await createContract(db, CONTRACT);
    const events = await carEvents(db, 1);
    expect(events.map((e) => e.type)).toEqual(["acquired", "contract_started"]);
    expect(events[1].contract_id).toBe(id);
  });

  it("refuses a car that is not available", async () => {
    const db = await seeded();
    await createContract(db, CONTRACT);
    await expect(createContract(db, CONTRACT)).rejects.toThrow(/err_car_not_available/);
    expect(await listContracts(db)).toHaveLength(1);
  });

  it("refuses zero installments", async () => {
    const db = await seeded();
    await expect(
      createContract(db, { ...CONTRACT, installment_count: 0 }),
    ).rejects.toThrow();
    expect(await listContracts(db)).toHaveLength(0);
  });

  it("lists contracts with client and car joined", async () => {
    const db = await seeded();
    await createContract(db, CONTRACT);
    const [contract] = await listContracts(db);
    expect(contract.first_name).toBe("Somchai");
    expect(contract.brand).toBe("Toyota");
    expect(contract.status).toBe("active");
  });

  it("filters contracts by status", async () => {
    const db = await seeded();
    await createContract(db, CONTRACT);
    expect(await listContracts(db, "active")).toHaveLength(1);
    expect(await listContracts(db, "completed")).toHaveLength(0);
  });

  it("drops the car out of the available list", async () => {
    const db = await seeded();
    expect(await availableCars(db)).toHaveLength(1);
    await createContract(db, CONTRACT);
    expect(await availableCars(db)).toHaveLength(0);
  });
});

/** The down payment, handed over in full today. */
async function payDown(db: Db, contractId: number) {
  const down = (await ensureDownFee(db, contractId))!;
  await addFeePayment(db, down.id, todayIso(), down.amount);
}

async function contracted() {
  const db = await seeded();
  const id = await createContract(db, CONTRACT);
  return { db, id };
}

describe("payments", () => {
  it("reads a contract joined with its client and car", async () => {
    const { db, id } = await contracted();
    const contract = await getContract(db, id);
    expect(contract?.first_name).toBe("Somchai");
    expect(contract?.plate_number).toBe("1กก1234");
  });

  it("starts every installment unpaid", async () => {
    const { db, id } = await contracted();
    const rows = await installmentsFor(db, id);
    expect(rows).toHaveLength(40);
    expect(rows[0].paid_total).toBe(0);
    expect(rows[0].late_fee).toBe(0);
  });

  it("records a full payment", async () => {
    const { db, id } = await contracted();
    const [first] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-09-15", 1540000, "cash", null);
    const row = await getInstallment(db, first.id);
    expect(row?.paid_total).toBe(1540000);
    expect(outstanding(row!.amount_due, row!.late_fee, row!.paid_total)).toBe(0);
  });

  it("leaves a balance after a partial payment", async () => {
    const { db, id } = await contracted();
    const [first] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-09-15", 1000000, "cash", null);
    const row = await getInstallment(db, first.id);
    expect(outstanding(row!.amount_due, row!.late_fee, row!.paid_total)).toBe(540000);
  });

  it("settles an installment with two partial payments", async () => {
    const { db, id } = await contracted();
    const [first] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-09-15", 1000000, "cash", null);
    await addPayment(db, first.id, "2026-09-20", 540000, "transfer", "rest");
    const row = await getInstallment(db, first.id);
    expect(row?.paid_total).toBe(1540000);
    expect(await paymentsFor(db, first.id)).toHaveLength(2);
  });

  it("adds the late fee to what is owed", async () => {
    const { db, id } = await contracted();
    const [first] = await installmentsFor(db, id);
    await setLateFee(db, first.id, 50000);
    await addPayment(db, first.id, "2026-09-20", 1540000, "cash", null);
    const row = await getInstallment(db, first.id);
    expect(row?.late_fee).toBe(50000);
    expect(outstanding(row!.amount_due, row!.late_fee, row!.paid_total)).toBe(50000);
  });

  it("does not complete a contract while anything is owed", async () => {
    const { db, id } = await contracted();
    const [first] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-09-15", 1540000, "cash", null);
    expect(await completeContractIfPaid(db, id)).toBe(false);
    expect((await getContract(db, id))?.status).toBe("active");
  });

  it("completes the contract when every installment is paid", async () => {
    const { db, id } = await contracted();
    for (const installment of await installmentsFor(db, id)) {
      await addPayment(db, installment.id, "2026-09-15", 1540000, "cash", null);
    }
    await payDown(db, id);
    expect(await completeContractIfPaid(db, id)).toBe(true);
    expect((await getContract(db, id))?.status).toBe("completed");
    expect((await getCar(db, 1))?.status).toBe("sold");
    const events = await carEvents(db, 1);
    expect(events[events.length - 1].type).toBe("contract_completed");
  });

  it("stays open until the fees and late fees are paid too", async () => {
    const db = await seeded();
    const id = await createContract(db, { ...CONTRACT, installment_count: 1 });
    const status = async () => {
      await syncContractStatus(db, id);
      return (await getContract(db, id))?.status;
    };
    const insurance = {
      type: "insurance" as const,
      due_on: "2026-09-15",
      paid_on: null,
      amount: 100000,
      officer_amount: 50000,
      officer_paid_on: null,
      note: null,
    };
    await saveFee(db, id, insurance);
    const fee = (await contractFees(db, id)).find((f) => f.type === "insurance")!;
    const [only] = await installmentsFor(db, id);
    // Five days past the due date: one late fee of 15%.
    await addPayment(db, only.id, "2026-09-20", only.amount_due, null, null);
    expect(await status()).toBe("active");
    await payDown(db, id);
    expect(await status()).toBe("active");
    await saveFee(db, id, { ...insurance, paid_on: "2026-09-20" }, fee.id);
    expect(await status()).toBe("active");
    await saveFee(db, id, { ...insurance, paid_on: "2026-09-20", officer_paid_on: "2026-09-20" }, fee.id);
    expect(await status()).toBe("active");
    const late = { paid_on: "2026-09-20", amount: only.amount_due * 0.15, note: null };
    await saveLateFeePayment(db, id, "installment", late);
    expect(await status()).toBe("completed");
    // A new fee opens it again, or it could never be paid.
    await saveFee(db, id, { ...insurance, due_on: "2027-09-15" });
    expect(await status()).toBe("active");
  });

  it("completes only once", async () => {
    const { db, id } = await contracted();
    for (const installment of await installmentsFor(db, id)) {
      await addPayment(db, installment.id, "2026-09-15", 1540000, "cash", null);
    }
    await payDown(db, id);
    expect(await completeContractIfPaid(db, id)).toBe(true);
    expect(await completeContractIfPaid(db, id)).toBe(false);
    expect(await carEvents(db, 1)).toHaveLength(3);
  });

  it("takes the completed entries back out when a payment is removed", async () => {
    const { db, id } = await contracted();
    for (const installment of await installmentsFor(db, id)) {
      await addPayment(db, installment.id, "2026-09-15", 1540000, "cash", null);
    }
    await payDown(db, id);
    await syncContractStatus(db, id);
    const [first] = await installmentsFor(db, id);
    const [payment] = await paymentsFor(db, first.id);
    await deletePayment(db, payment.id);
    await syncContractStatus(db, id);

    expect((await getContract(db, id))?.status).toBe("active");
    for (const table of ["car_events", "client_events"]) {
      expect(
        await db.select(`SELECT id FROM ${table} WHERE contract_id = ? AND type = 'contract_completed'`, [id]),
      ).toHaveLength(0);
    }
  });

  it("credits an overpayment to the next installments, keeping it as entered", async () => {
    const { db, id } = await contracted();
    const [first, second] = await installmentsFor(db, id);
    await addPayment(db, second.id, "2026-09-01", 100000, "cash", null);
    await addPayment(db, first.id, "2026-09-15", 1540000 + 1500000, "cash", null);
    const [a, b, c] = await installmentsFor(db, id);
    expect(a.paid_total).toBe(1540000);
    expect(a.carried_out).toBe(1500000);
    expect(b.paid_total).toBe(1540000);
    expect(b.last_paid_on).toBe("2026-09-15");
    expect(c.paid_total).toBe(60000);
    expect((await getInstallment(db, c.id))?.paid_total).toBe(60000);
    expect((await paymentsFor(db, first.id)).map((p) => p.amount)).toEqual([3040000]);
  });

  it("keeps money past the last installment on the last one", async () => {
    const { db, id } = await contracted();
    const rows = await installmentsFor(db, id);
    const last = rows[rows.length - 1];
    await addPayment(db, last.id, "2026-09-15", 2000000, "cash", null);
    expect((await getInstallment(db, last.id))?.paid_total).toBe(2000000);
  });

  it("keeps an unpaid late fee from completing the contract", async () => {
    const { db, id } = await contracted();
    const installments = await installmentsFor(db, id);
    await setLateFee(db, installments[0].id, 50000);
    for (const installment of installments) {
      await addPayment(db, installment.id, "2026-09-15", 1540000, "cash", null);
    }
    expect(await completeContractIfPaid(db, id)).toBe(false);
  });
});

describe("repossession", () => {
  it("closes the contract and takes the car back", async () => {
    const { db, id } = await contracted();
    await repossessContract(db, id);
    expect((await getContract(db, id))?.status).toBe("repossessed");
    expect((await getCar(db, 1))?.status).toBe("repossessed");
  });

  it("writes a repossessed event", async () => {
    const { db, id } = await contracted();
    await repossessContract(db, id);
    const events = await carEvents(db, 1);
    expect(events[events.length - 1].type).toBe("repossessed");
    expect(events[events.length - 1].contract_id).toBe(id);
  });

  it("lets a repossessed car be sold again", async () => {
    const { db, id } = await contracted();
    await repossessContract(db, id);
    await setCarStatus(db, 1, "available");
    await createClient(db, { ...CLIENT, first_name: "Malee", thai_id: null });
    const second = await createContract(db, { ...CONTRACT, client_id: 2 });
    expect(second).toBeGreaterThan(id);
    expect((await getCar(db, 1))?.status).toBe("on_contract");
  });

  it("returns the car to available on cancellation", async () => {
    const { db, id } = await contracted();
    await cancelContract(db, id);
    expect((await getContract(db, id))?.status).toBe("cancelled");
    expect((await getCar(db, 1))?.status).toBe("available");
    expect((await carEvents(db, 1)).map((e) => e.type)).toContain("cancelled");
    expect((await clientEvents(db, 1)).map((e) => e.type)).toContain("cancelled");
  });

  it("does not touch a contract that is already closed", async () => {
    const { db, id } = await contracted();
    await cancelContract(db, id);
    await setCarStatus(db, 1, "on_contract"); // the car went out on another deal
    await repossessContract(db, id);
    expect((await getContract(db, id))?.status).toBe("cancelled");
    expect((await getCar(db, 1))?.status).toBe("on_contract");
  });

  it("does not free the car when cancelling a closed contract", async () => {
    const { db, id } = await contracted();
    await repossessContract(db, id);
    await setCarStatus(db, 1, "on_contract"); // resold on a new contract
    await cancelContract(db, id);
    expect((await getContract(db, id))?.status).toBe("repossessed");
    expect((await getCar(db, 1))?.status).toBe("on_contract");
  });

  it("only warns when two installments are missed", async () => {
    const { db, id } = await contracted();
    const rows = await installmentsFor(db, id);
    const flag = contractFlag(overdueCount(rows.map(overdueRow), "2099-01-01"));
    expect(flag).toBe("REPOSSESS_ELIGIBLE");
    expect((await getContract(db, id))?.status).toBe("active");
  });
});

describe("a rebuild that was interrupted", () => {
  it("adopts the copy when the table it was replacing is gone", async () => {
    const db = memoryDb();
    await db.execute("CREATE TABLE notes_rebuilt (id INTEGER PRIMARY KEY, body TEXT)");
    await db.execute("INSERT INTO notes_rebuilt (body) VALUES ('kept')");
    await settleInterruptedRebuilds(db);
    expect(await db.select("SELECT body FROM notes")).toEqual([{ body: "kept" }]);
  });

  it("clears the copy when the table is already in place", async () => {
    const db = memoryDb();
    await db.execute("CREATE TABLE notes (id INTEGER PRIMARY KEY)");
    await db.execute("CREATE TABLE notes_rebuilt (id INTEGER PRIMARY KEY)");
    await settleInterruptedRebuilds(db);
    expect(
      await db.select("SELECT name FROM sqlite_master WHERE name = 'notes_rebuilt'"),
    ).toEqual([]);
  });
});

describe("refinancing", () => {
  it("flags the contract and puts the car back on the lot", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    expect((await getContract(db, id))?.status).toBe("refinanced");
    expect((await getCar(db, 1))?.status).toBe("available");
  });

  it("lets the same client take the same car on the new contract", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    const second = await createContract(db, { ...CONTRACT, installment_amount: 1200000 });
    expect(second).toBeGreaterThan(id);
    expect((await getCar(db, 1))?.status).toBe("on_contract");
    expect((await getContract(db, id))?.status).toBe("refinanced");
  });

  it("keeps what was paid on the old contract", async () => {
    const { db, id } = await contracted();
    const installments = await installmentsFor(db, id);
    await addPayment(db, installments[0].id, "2026-09-15", 1540000, "cash", null);
    await refinanceContract(db, id);
    expect((await installmentsFor(db, id))[0].paid_total).toBe(1540000);
  });

  it("does not touch a contract that is already closed", async () => {
    const { db, id } = await contracted();
    await cancelContract(db, id);
    await refinanceContract(db, id);
    expect((await getContract(db, id))?.status).toBe("cancelled");
  });

  it("writes the day it happened to both histories", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    const car = await carEvents(db, 1);
    const client = await clientEvents(db, 1);
    expect(car[car.length - 1]).toMatchObject({ type: "refinanced", contract_id: id });
    expect(client[client.length - 1]).toMatchObject({ type: "refinanced", contract_id: id });
    // The contract itself reads the day back off that entry.
    expect(await refinancedOn(db, id)).toBe(todayIso());
  });

  it("reads the day it happened in order, ending before beginning", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    const second = await createContract(db, { ...CONTRACT, refinanced_from: id });
    await refinanceContract(db, second);
    // All of it on one day: the entries still read old contract before new.
    expect((await carEvents(db, 1)).map((e) => [e.type, e.contract_id])).toEqual([
      ["acquired", null],
      ["contract_started", id],
      ["refinanced", id],
      ["contract_started", second],
      ["refinanced", second],
    ]);
  });

  it("counts which contract of the run each one is", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    const second = await createContract(db, { ...CONTRACT, refinanced_from: id });
    await refinanceContract(db, second);
    const third = await createContract(db, { ...CONTRACT, refinanced_from: second });
    expect(await chainPosition(db, id)).toBe(1);
    expect(await chainPosition(db, second)).toBe(2);
    expect(await chainPosition(db, third)).toBe(3);
  });

  it("moves the day in both logs when either is corrected", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    const carRow = (await carEvents(db, 1)).find((e) => e.type === "refinanced")!;
    await setCarEvent(db, carRow.id, "2026-01-02", carRow.note);
    expect(await refinancedOn(db, id)).toBe("2026-01-02");
    const clientRow = (await clientEvents(db, 1)).find((e) => e.type === "refinanced")!;
    expect(clientRow.event_date).toBe("2026-01-02");
    // And the other way about: the client's log leads the car's.
    await setClientEvent(db, clientRow.id, "2026-03-04", clientRow.note);
    expect(await refinancedOn(db, id)).toBe("2026-03-04");
  });

  it("moves the day a contract started in both logs", async () => {
    const { db } = await contracted();
    const started = (await carEvents(db, 1)).find((e) => e.type === "contract_started")!;
    await setCarEvent(db, started.id, "2026-01-02", null);
    const inClient = (await clientEvents(db, 1)).find((e) => e.type === "contract_started")!;
    expect(inClient.event_date).toBe("2026-01-02");
  });

  it("keeps what staff wrote on a completion that is taken back", async () => {
    const { db, id } = await contracted();
    for (const i of await installmentsFor(db, id)) {
      await addPayment(db, i.id, "2026-01-05", i.amount_due, null, null);
    }
    await payDown(db, id);
    await syncContractStatus(db, id);
    const done = (await carEvents(db, 1)).find((e) => e.type === "contract_completed")!;
    await setCarEvent(db, done.id, "2026-01-05", "handed over both keys");
    const [first] = await installmentsFor(db, id);
    await deletePayment(db, (await paymentsFor(db, first.id))[0].id);
    await syncContractStatus(db, id);
    const log = await carEvents(db, 1);
    expect(log.some((e) => e.type === "contract_completed")).toBe(false);
    expect(log.find((e) => e.note === "handed over both keys")?.type).toBe("note");
    expect((await clientEvents(db, 1)).map((e) => e.type)).toEqual(["contract_started"]);
  });

  it("clears a completion an older version left on a running contract", async () => {
    const { db, id } = await contracted();
    await addClientEvent(db, 1, "2026-01-05", "contract_completed", id);
    await addCarEvent(db, 1, "2026-01-05", "contract_completed", id, "kept words");
    for (const m of MIGRATIONS) await db.execute(m).catch(() => {});
    expect((await clientEvents(db, 1)).map((e) => e.type)).toEqual(["contract_started"]);
    expect((await carEvents(db, 1)).find((e) => e.note === "kept words")?.type).toBe("note");
    // One that did finish keeps its entry.
    for (const i of await installmentsFor(db, id)) {
      await addPayment(db, i.id, "2026-01-05", i.amount_due, null, null);
    }
    await payDown(db, id);
    await syncContractStatus(db, id);
    for (const m of MIGRATIONS) await db.execute(m).catch(() => {});
    expect((await clientEvents(db, 1)).some((e) => e.type === "contract_completed")).toBe(true);
  });

  it("frees the car when the contract that sold it is deleted", async () => {
    const { db, id } = await contracted();
    for (const i of await installmentsFor(db, id)) {
      await addPayment(db, i.id, "2026-01-05", i.amount_due, null, null);
    }
    await payDown(db, id);
    await syncContractStatus(db, id);
    expect((await getCar(db, 1))?.status).toBe("sold");
    await deleteContract(db, id);
    expect((await getCar(db, 1))?.status).toBe("available");
  });

  it("leaves the car alone when a later contract sold it", async () => {
    const { db, id } = await contracted();
    await repossessContract(db, id);
    await setCarStatus(db, 1, "available");
    const second = await createContract(db, CONTRACT);
    await repossessContract(db, second);
    await deleteContract(db, id);
    expect((await getCar(db, 1))?.status).toBe("repossessed");
  });

  it("has no day to show before it is refinanced", async () => {
    const { db, id } = await contracted();
    expect(await refinancedOn(db, id)).toBeNull();
  });

  it("puts the contract back when the new one is never written", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    await undoRefinance(db, id);
    expect((await getContract(db, id))?.status).toBe("active");
    expect((await getCar(db, 1))?.status).toBe("on_contract");
    expect((await carEvents(db, 1)).some((e) => e.type === "refinanced")).toBe(false);
    expect((await clientEvents(db, 1)).some((e) => e.type === "refinanced")).toBe(false);
  });

  it("refuses to put it back once the new contract exists", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    await createContract(db, { ...CONTRACT, refinanced_from: id });
    await undoRefinance(db, id);
    expect((await getContract(db, id))?.status).toBe("refinanced");
    expect((await getCar(db, 1))?.status).toBe("on_contract");
  });

  it("can be deleted with someone signed alongside the client", async () => {
    const { db, id } = await contracted();
    await createClient(db, { ...CLIENT, first_name: "Malee", thai_id: null });
    await addContractCoClient(db, id, 2);
    await deleteContract(db, id);
    expect(await getContract(db, id)).toBeUndefined();
  });

  it("can be deleted even after another contract replaced it", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    const second = await createContract(db, { ...CONTRACT, refinanced_from: id });
    await deleteContract(db, id);
    expect(await getContract(db, id)).toBeUndefined();
    // The one that replaced it stays, with nothing left to point at.
    expect((await getContract(db, second))?.refinanced_from).toBeNull();
  });

  it("ties the new contract to the one it replaced, both ways", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    const second = await createContract(db, { ...CONTRACT, refinanced_from: id });
    expect((await getContract(db, second))?.refinanced_from).toBe(id);
    expect((await refinancedInto(db, id))?.id).toBe(second);
    expect(await refinancedInto(db, second)).toBeUndefined();
  });
});

describe("one live contract per car", () => {
  it("refuses a second contract when the car status was set back by hand", async () => {
    const { db } = await contracted();
    await setCarStatus(db, 1, "available");
    await createClient(db, { ...CLIENT, first_name: "Malee", thai_id: null });
    await expect(createContract(db, { ...CONTRACT, client_id: 2 })).rejects.toThrow(
      "err_car_has_active_contract",
    );
    expect(await listContracts(db, "active")).toHaveLength(1);
  });

  it("refuses to undo a refinancing once the car is on another contract or sold", async () => {
    const { db, id } = await contracted();
    await refinanceContract(db, id);
    await setCarStatus(db, 1, "sold");
    await expect(undoRefinance(db, id)).rejects.toThrow("err_contract_car_moved");
    await setCarStatus(db, 1, "available");
    await createContract(db, CONTRACT);
    await expect(undoRefinance(db, id)).rejects.toThrow("err_contract_car_moved");
    expect(await listContracts(db, "active")).toHaveLength(1);
  });

  it("keeps a finished contract closed once its car is on another", async () => {
    const db = await seeded();
    const id = await createContract(db, { ...CONTRACT, installment_count: 1 });
    const [only] = await installmentsFor(db, id);
    await addPayment(db, only.id, "2026-09-15", CONTRACT.installment_amount, null, null);
    await payDown(db, id);
    await syncContractStatus(db, id);
    await setCarStatus(db, 1, "available");
    await createContract(db, CONTRACT);

    const [paid] = await paymentsFor(db, only.id);
    const moved = "err_contract_car_moved";
    await expect(deletePayment(db, paid.id)).rejects.toThrow(moved);
    await expect(updatePayment(db, paid.id, "2026-09-15", 100, null, null)).rejects.toThrow(moved);
    await expect(updateInstallment(db, only.id, "2026-09-15", 9_000_000)).rejects.toThrow(moved);
    // The day can still be put right: it leaves nothing owing.
    await updatePayment(db, paid.id, "2026-09-14", paid.amount, null, null);

    await db.execute("DELETE FROM payments WHERE id = ?", [paid.id]);
    await syncContractStatus(db, id);
    expect((await getContract(db, id))?.status).toBe("completed");
    expect(await listContracts(db, "active")).toHaveLength(1);
  });

  it("finds the active contract on a car and nothing on a free one", async () => {
    const { db, id } = await contracted();
    expect((await activeContractForCar(db, 1))?.id).toBe(id);
    await cancelContract(db, id);
    expect(await activeContractForCar(db, 1)).toBeUndefined();
  });
});

describe("dashboard queries", () => {
  it("lists every installment on active contracts with its client and car", async () => {
    const { db } = await contracted();
    const rows = await activeInstallments(db);
    expect(rows).toHaveLength(40);
    expect(rows[0].first_name).toBe("Somchai");
    expect(rows[0].plate_number).toBe("1กก1234");
  });

  it("excludes installments of cancelled contracts", async () => {
    const { db, id } = await contracted();
    await cancelContract(db, id);
    expect(await activeInstallments(db)).toHaveLength(0);
  });

  it("totals money received in a date range", async () => {
    const { db, id } = await contracted();
    const [first, second] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-09-15", 1540000, "cash", null);
    await addPayment(db, second.id, "2026-10-15", 1540000, "cash", null);
    expect(await collectedBetween(db, "2026-09-01", "2026-09-30")).toBe(1540000);
  });

  it("counts both ends of the range", async () => {
    const { db, id } = await contracted();
    const [first] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-09-01", 1000000, "cash", null);
    expect(await collectedBetween(db, "2026-09-01", "2026-09-01")).toBe(1000000);
  });

  it("returns zero when nothing was collected", async () => {
    const { db } = await contracted();
    expect(await collectedBetween(db, "2026-09-01", "2026-09-30")).toBe(0);
  });
});

describe("delete", () => {
  const carFields = {
    brand: "Toyota",
    series: null,
    model_year: null,
    color: null,
    plate_number: null,
    registration_no: null,
    chassis_no: null,
    mileage: null,
    mileage_unit: "km",
    cost_price: null,
    asking_price: null,
    insurance_expires_on: null,
    note: null,
  };
  const clientFields = {
    first_name: "A",
    last_name: "B",
    nickname: null,
    thai_id: null,
    passport_no: null,
    phone: null,
    address: null,
    lo_work: null,
    note: null,
  };

  it("removes an unused car with its timeline, and an unused client", async () => {
    const db = memoryDb();
    const carId = await createCar(db, carFields);
    const clientId = await createClient(db, clientFields);

    await deleteCar(db, carId);
    await deleteClient(db, clientId);

    expect(await getCar(db, carId)).toBeUndefined();
    expect(await carEvents(db, carId)).toHaveLength(0);
    expect(await getClient(db, clientId)).toBeUndefined();
  });

  it("refuses once a contract references them", async () => {
    const db = memoryDb();
    const carId = await createCar(db, carFields);
    const clientId = await createClient(db, clientFields);
    await createContract(db, {
      client_id: clientId,
      car_id: carId,
      car_price: 30000000,
      down_payment: 0,
      installment_amount: 500000,
      installment_count: 2,
      due_day: 5,
      first_due_date: "2026-01-05",
      note: null,
    });

    await expect(deleteCar(db, carId)).rejects.toThrow("err_car_has_contracts");
    await expect(deleteClient(db, clientId)).rejects.toThrow("err_client_has_contracts");
    expect(await getCar(db, carId)).toBeDefined();
    expect(await getClient(db, clientId)).toBeDefined();
  });

  it("takes a contract's payments and fees with it, and frees the car", async () => {
    const db = memoryDb();
    const carId = await createCar(db, carFields);
    const clientId = await createClient(db, clientFields);
    const contractId = await createContract(db, {
      client_id: clientId,
      car_id: carId,
      car_price: 30000000,
      down_payment: 0,
      installment_amount: 500000,
      installment_count: 2,
      due_day: 5,
      first_due_date: "2026-01-05",
      note: null,
    });
    const [first] = await installmentsFor(db, contractId);
    await addPayment(db, first.id, "2026-01-05", 500000, null, null);
    await saveFee(db, contractId, {
      type: "down",
      due_on: "2026-01-05",
      paid_on: null,
      amount: 100000,
      officer_amount: null,
      officer_paid_on: null,
      note: null,
    });
    const [fee] = await contractFees(db, contractId);
    await addFeePayment(db, fee.id, "2026-01-05", 100000);
    await saveLateFeePayment(db, contractId, "installment", {
      paid_on: "2026-01-06",
      amount: 1000,
      note: null,
    });

    await deleteContract(db, contractId);

    expect(await getContract(db, contractId)).toBeUndefined();
    expect(await installmentsFor(db, contractId)).toHaveLength(0);
    expect(await paymentsFor(db, first.id)).toHaveLength(0);
    expect(await contractFees(db, contractId)).toHaveLength(0);
    expect(await feePayments(db, fee.id)).toHaveLength(0);
    expect(await lateFeePayments(db, contractId, "installment")).toHaveLength(0);
    expect((await getCar(db, carId))?.status).toBe("available");
    // The car is free to sell again, not merely unreferenced.
    expect(await availableCars(db)).toHaveLength(1);
  });
});

// These fees are added by hand, so the contract starts without a down payment.
const NO_DOWN = { ...CONTRACT, down_payment: 0 };

describe("fees", () => {
  const insurance = (
    dueOn: string,
    amount: number,
    officer: number | null,
    paidOn: string | null = dueOn,
  ) => ({
    type: "insurance" as const,
    due_on: dueOn,
    paid_on: paidOn,
    amount,
    officer_amount: officer,
    officer_paid_on: null,
    note: null,
  });

  it("starts a contract with its down payment due the day it is signed", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    const [down] = await contractFees(db, contractId);
    expect(down.type).toBe("down");
    expect(down.amount).toBe(CONTRACT.down_payment);
    expect(down.due_on).toBe(todayIso());
    expect(down.paid_on).toBeNull();
  });

  it("gives an older contract its down payment once, however often asked", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    await deleteFee(db, (await contractFees(db, contractId))[0].id);
    await Promise.all([ensureDownFee(db, contractId), ensureDownFee(db, contractId)]);
    expect(await contractFees(db, contractId)).toHaveLength(1);
  });

  it("makes no down payment for a contract without one", async () => {
    const db = await seeded();
    expect(await ensureDownFee(db, await createContract(db, NO_DOWN))).toBeNull();
  });

  it("keeps one row per yearly insurance payment", async () => {
    const db = await seeded();
    const contractId = await createContract(db, NO_DOWN);

    await saveFee(db, contractId, insurance("2026-09-02", 500000, 30000));
    await saveFee(db, contractId, insurance("2027-09-20", 520000, null));

    const rows = await contractFees(db, contractId);
    expect(rows.map((f) => f.due_on)).toEqual(["2026-09-02", "2027-09-20"]);
    expect(rows[0].officer_amount).toBe(30000);
    expect(rows[1].officer_amount).toBeNull();
  });

  it("keeps the police fine on its own payment date", async () => {
    const db = await seeded();
    const contractId = await createContract(db, NO_DOWN);

    // The insurance is settled on the 2nd, the fine only two weeks later.
    await saveFee(db, contractId, {
      ...insurance("2026-09-01", 500000, 30000, "2026-09-02"),
      officer_paid_on: "2026-09-16",
    });

    const [row] = await contractFees(db, contractId);
    expect(row.paid_on).toBe("2026-09-02");
    expect(row.officer_paid_on).toBe("2026-09-16");
  });

  it("records a fee the client has not paid yet, then marks it paid", async () => {
    const db = await seeded();
    const contractId = await createContract(db, NO_DOWN);

    await saveFee(db, contractId, insurance("2027-09-01", 520000, null, null));
    const owed = (await contractFees(db, contractId))[0];
    expect(owed.paid_on).toBeNull();

    await saveFee(
      db,
      contractId,
      insurance("2027-09-01", 520000, null, "2027-09-14"),
      owed.id,
    );
    expect((await getFee(db, owed.id))?.paid_on).toBe("2027-09-14");
  });

  it("corrects a fee in place and deletes one", async () => {
    const db = await seeded();
    const contractId = await createContract(db, NO_DOWN);
    await saveFee(db, contractId, {
      type: "down",
      due_on: "2026-09-01",
      paid_on: "2026-09-01",
      amount: 2000000,
      officer_amount: null,
      officer_paid_on: null,
      note: null,
    });
    const down = (await contractFees(db, contractId))[0];

    await saveFee(
      db,
      contractId,
      { ...insurance("2026-09-03", 2500000, null), type: "down" },
      down.id,
    );
    const corrected = await getFee(db, down.id);
    expect(corrected?.amount).toBe(2500000);
    expect(await contractFees(db, contractId)).toHaveLength(1);

    await deleteFee(db, down.id);
    expect(await contractFees(db, contractId)).toHaveLength(0);
  });
});

describe("last payment date", () => {
  it("reports the most recent payment on the installment, and null before any", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    const [first, second] = await installmentsFor(db, contractId);

    await addPayment(db, first.id, "2026-09-14", 500000, "cash", null);
    await addPayment(db, first.id, "2026-09-20", 500000, "cash", null);

    const rows = await installmentsFor(db, contractId);
    expect(rows[0].last_paid_on).toBe("2026-09-20");
    expect(rows[1].last_paid_on).toBeNull();
    expect((await getInstallment(db, second.id))?.last_paid_on).toBeNull();
  });
});

describe("the day an installment was covered", () => {
  const full = CONTRACT.installment_amount;

  it("is not moved by money that came after it was paid", async () => {
    const db = await seeded();
    const [first, second] = await installmentsFor(db, await createContract(db, CONTRACT));
    await addPayment(db, first.id, "2026-09-15", full, null, null);
    await addPayment(db, first.id, "2026-12-01", 10000, null, null);
    expect((await getInstallment(db, first.id))?.last_paid_on).toBe("2026-09-15");
    expect((await getInstallment(db, second.id))?.last_paid_on).toBe("2026-12-01");
  });

  it("is not moved by an earlier installment overpaid late", async () => {
    const db = await seeded();
    const [first, second] = await installmentsFor(db, await createContract(db, CONTRACT));
    await addPayment(db, second.id, "2026-10-15", full, null, null);
    await addPayment(db, first.id, "2026-12-01", full + 10000, null, null);
    expect((await getInstallment(db, second.id))?.last_paid_on).toBe("2026-10-15");
  });

  it("is not moved on the last installment, which keeps the extra", async () => {
    const db = await seeded();
    const id = await createContract(db, { ...CONTRACT, installment_count: 1 });
    const [only] = await installmentsFor(db, id);
    await addPayment(db, only.id, "2026-09-15", full, null, null);
    await addPayment(db, only.id, "2026-12-01", 10000, null, null);
    const row = await getInstallment(db, only.id);
    expect([row?.last_paid_on, row?.paid_total]).toEqual(["2026-09-15", full + 10000]);
  });
});

describe("correcting a payment", () => {
  /** A contract with one installment, paid in full and therefore closed. */
  async function closedContract() {
    const db = await seeded();
    const contractId = await createContract(db, { ...CONTRACT, installment_count: 1 });
    const [installment] = await installmentsFor(db, contractId);
    await addPayment(db, installment.id, "2026-09-15", CONTRACT.installment_amount, "cash", null);
    await payDown(db, contractId);
    await syncContractStatus(db, contractId);
    return { db, contractId, installmentId: installment.id };
  }

  it("closes the contract and sells the car once the money is in", async () => {
    const { db, contractId } = await closedContract();
    expect((await getContract(db, contractId))?.status).toBe("completed");
    expect((await getCar(db, CONTRACT.car_id))?.status).toBe("sold");
  });

  it("reopens the contract when a payment is corrected downwards", async () => {
    const { db, contractId, installmentId } = await closedContract();
    const [payment] = await paymentsFor(db, installmentId);

    await updatePayment(db, payment.id, "2026-09-15", 100000, "cash", "was mistyped");
    await syncContractStatus(db, contractId);

    expect((await getContract(db, contractId))?.status).toBe("active");
    expect((await getCar(db, CONTRACT.car_id))?.status).toBe("on_contract");
    expect((await getInstallment(db, installmentId))?.paid_total).toBe(100000);
  });

  it("reopens the contract when a payment is deleted", async () => {
    const { db, contractId, installmentId } = await closedContract();
    const [payment] = await paymentsFor(db, installmentId);

    await deletePayment(db, payment.id);
    await syncContractStatus(db, contractId);

    expect((await getContract(db, contractId))?.status).toBe("active");
    expect(await paymentsFor(db, installmentId)).toHaveLength(0);
  });

  it("leaves a repossessed contract alone", async () => {
    const { db, contractId, installmentId } = await closedContract();
    await db.execute("UPDATE contracts SET status = 'repossessed' WHERE id = ?", [contractId]);
    const [payment] = await paymentsFor(db, installmentId);

    // A closed contract takes no corrections at all.
    await expect(deletePayment(db, payment.id)).rejects.toThrow("err_contract_closed");
    await syncContractStatus(db, contractId);

    expect((await getContract(db, contractId))?.status).toBe("repossessed");
    expect(await paymentsFor(db, installmentId)).toHaveLength(1);
  });
});

describe("late fee payments", () => {
  it("records what the client pays against the late fee, and corrects it", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);

    await saveLateFeePayment(db, contractId, "installment", {
      paid_on: "2026-10-01",
      amount: 231000,
      note: null,
    });
    await saveLateFeePayment(db, contractId, "installment", {
      paid_on: "2026-11-02",
      amount: 231000,
      note: "second",
    });

    let rows = await lateFeePayments(db, contractId, "installment");
    expect(rows.map((r) => r.paid_on)).toEqual(["2026-10-01", "2026-11-02"]);
    expect(rows.reduce((sum, r) => sum + r.amount, 0)).toBe(462000);

    await saveLateFeePayment(
      db,
      contractId,
      "installment",
      { paid_on: "2026-11-02", amount: 100000, note: "was mistyped" },
      rows[1].id,
    );
    rows = await lateFeePayments(db, contractId, "installment");
    expect(rows[1].amount).toBe(100000);
    expect(rows).toHaveLength(2);

    await deleteLateFeePayment(db, rows[0].id);
    expect(await lateFeePayments(db, contractId, "installment")).toHaveLength(1);
  });

  it("keeps the two late fees in separate pots", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);

    await saveLateFeePayment(db, contractId, "installment", {
      paid_on: "2026-10-01",
      amount: 231000,
      note: null,
    });
    await saveLateFeePayment(db, contractId, "down", {
      paid_on: "2026-10-01",
      amount: 300000,
      note: null,
    });

    const onInstallments = await lateFeePayments(db, contractId, "installment");
    const onDown = await lateFeePayments(db, contractId, "down");
    expect(onInstallments).toHaveLength(1);
    expect(onInstallments[0].amount).toBe(231000);
    expect(onDown).toHaveLength(1);
    expect(onDown[0].amount).toBe(300000);
  });
});

describe("the down payment's late fee", () => {
  /** A contract with a 20,000.00 down payment due on 15 February. */
  async function withDownFee() {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    await saveFee(db, contractId, {
      type: "down",
      due_on: "2025-02-15",
      paid_on: null,
      amount: 2_000_000,
      officer_amount: null,
      officer_paid_on: null,
      note: null,
    });
    const fee = (await contractFees(db, contractId)).find((f) => f.type === "down")!;
    return { db, contractId, feeId: fee.id };
  }

  it("charges nothing when the whole down payment lands inside the grace period", async () => {
    const { db, contractId, feeId } = await withDownFee();
    await addFeePayment(db, feeId, "2025-02-15", 1_000_000);
    await addFeePayment(db, feeId, "2025-02-18", 1_000_000);
    expect(await downFeeFine(db, contractId, "2025-06-01")).toBe(0);
  });

  it("charges 15% of the whole down payment when the rest arrives late", async () => {
    const { db, contractId, feeId } = await withDownFee();
    await addFeePayment(db, feeId, "2025-02-15", 1_000_000);
    await addFeePayment(db, feeId, "2025-02-19", 1_000_000);
    // 15% of 20,000.00, not of the 10,000.00 that was still owed.
    expect(await downFeeFine(db, contractId, "2025-06-01")).toBe(300_000);
  });

  it("fines the down payment at its own percent, not the installments'", async () => {
    const { db, contractId, feeId } = await withDownFee();
    const contract = (await getContract(db, contractId))!;
    await setContractRules(
      db,
      contractId,
      { ...contractRules(contract), downFeePercent: 10 },
      "2000-01-01",
    );
    await addFeePayment(db, feeId, "2025-02-19", 2_000_000);
    // 10% of 20,000.00; the installments stay at 15%.
    expect(await downFeeFine(db, contractId, "2025-06-01")).toBe(200_000);
  });

  it("fines a contract written before the down percent at its installment percent", async () => {
    const { db, contractId, feeId } = await withDownFee();
    // How a contract saved by an older version reads: no down percent of its own.
    await db.execute("UPDATE contracts SET down_fee_percent = NULL, late_fee_percent = 12");
    await addFeePayment(db, feeId, "2025-02-19", 2_000_000);
    expect(await downFeeFine(db, contractId, "2025-06-01")).toBe(240_000);
  });

  it("charges nothing when the client keeps to an agreed split", async () => {
    const { db, contractId, feeId } = await withDownFee();
    // 20,000 agreed as 10,000 on the 15th and 10,000 on the 19th.
    await addFeeSchedulePart(db, feeId, "2025-02-15", 1_000_000);
    await addFeeSchedulePart(db, feeId, "2025-02-19", 1_000_000);
    await addFeePayment(db, feeId, "2025-02-15", 1_000_000);
    await addFeePayment(db, feeId, "2025-02-19", 1_000_000);

    expect(await downFeeFine(db, contractId, "2025-06-01")).toBe(0);
  });

  it("judges an agreed part by its date and amount as edited", async () => {
    const { db, contractId, feeId } = await withDownFee();
    await addFeeSchedulePart(db, feeId, "2025-02-15", 500_000);
    await addFeeSchedulePart(db, feeId, "2025-02-19", 1_000_000);
    await addFeePayment(db, feeId, "2025-03-12", 2_000_000);
    expect(await downFeeFine(db, contractId, "2025-06-01")).toBeGreaterThan(0);

    const [first, second] = await feeSchedule(db, feeId);
    await updateFeeSchedulePart(db, first.id, "2025-03-12", 1_000_000);
    await updateFeeSchedulePart(db, second.id, "2025-03-12", 1_000_000);

    expect((await feeSchedule(db, feeId)).map((p) => [p.due_on, p.amount])).toEqual([
      ["2025-03-12", 1_000_000],
      ["2025-03-12", 1_000_000],
    ]);
    expect(await downFeeFine(db, contractId, "2025-06-01")).toBe(0);
  });

  it("refuses agreed parts that add up to more than the fee", async () => {
    const { db, feeId } = await withDownFee();
    await addFeeSchedulePart(db, feeId, "2025-02-15", 1_500_000);
    await expect(addFeeSchedulePart(db, feeId, "2025-02-19", 500_001)).rejects.toThrow(
      "err_promised_over_total",
    );
    await addFeeSchedulePart(db, feeId, "2025-02-19", 500_000);
    const [first, second] = await feeSchedule(db, feeId);
    await expect(updateFeeSchedulePart(db, second.id, "2025-02-19", 500_001)).rejects.toThrow(
      "err_promised_over_total",
    );

    // Parts already over, from an older version, can still be brought down.
    await db.execute("UPDATE fee_schedule SET amount = 900000 WHERE id = ?", [second.id]);
    await updateFeeSchedulePart(db, first.id, "2025-02-15", 1_400_000);
    expect((await feeSchedule(db, feeId)).map((p) => p.amount)).toEqual([1_400_000, 900_000]);
  });

  it("charges when an agreed part is missed", async () => {
    const { db, contractId, feeId } = await withDownFee();
    await addFeeSchedulePart(db, feeId, "2025-02-15", 1_000_000);
    await addFeeSchedulePart(db, feeId, "2025-02-19", 1_000_000);
    // The first part on time, the second three weeks after it was promised.
    await addFeePayment(db, feeId, "2025-02-15", 1_000_000);
    await addFeePayment(db, feeId, "2025-03-12", 1_000_000);

    // One strike, on the missed 10,000 part only.
    expect(await downFeeFine(db, contractId, "2025-06-01")).toBe(150_000);
  });

  it("keeps counting while any of it is still owed", async () => {
    const { db, contractId, feeId } = await withDownFee();
    await addFeePayment(db, feeId, "2025-02-15", 1_000_000);
    // Nothing since, and it is now well past the second strike on 19 March.
    expect(await downFeeFine(db, contractId, "2025-03-19")).toBe(600_000);
  });

  it("charges nothing on a contract with no down payment recorded", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    expect(await downFeeFine(db, contractId, "2025-06-01")).toBe(0);
  });

  it("removes a part that was entered by mistake", async () => {
    const { db, feeId } = await withDownFee();
    await addFeePayment(db, feeId, "2025-02-15", 1_000_000, "cash");
    const [part] = await feePayments(db, feeId);
    expect(part.note).toBe("cash");
    await deleteFeePayment(db, part.id);
    expect(await feePayments(db, feeId)).toHaveLength(0);
  });
});

describe("co-signers", () => {
  it("lists a second signer, finds the contract from their page, and lets go", async () => {
    const db = await seeded();
    await createClient(db, { ...CLIENT, first_name: "Sup", thai_id: null });
    const id = await createContract(db, CONTRACT);

    // The main client cannot sign twice.
    await expect(addContractCoClient(db, id, 1)).rejects.toThrow(
      /err_client_already_on_contract/,
    );

    await addContractCoClient(db, id, 2);
    await addContractCoClient(db, id, 2);
    expect(await contractCoClients(db, id)).toHaveLength(1);
    // The contract shows on the co-signer's page too, so deleting them is refused.
    expect(await clientContracts(db, 2)).toHaveLength(1);
    await expect(deleteClient(db, 2)).rejects.toThrow(/err_client_has_contracts/);
    // Their history shows the signing, and only while they stay on.
    expect(await coSignedEvents(db, 2)).toMatchObject([
      { type: "co_signed", contract_id: id, event_date: todayIso(), fixed: true },
    ]);

    await removeContractCoClient(db, id, 2);
    expect(await coSignedEvents(db, 2)).toEqual([]);
    expect(await contractCoClients(db, id)).toHaveLength(0);
    expect(await clientContracts(db, 2)).toHaveLength(0);
  });
});

describe("similarClients", () => {
  const saved = [
    { id: 1, first_name: "Somchai", last_name: "Jaidee", phone: "081-234-5678\n02-111-2222" },
    { id: 2, first_name: "Malee", last_name: "Rakthai", phone: null },
  ] as Client[];

  it("finds the same name, whatever the case and spaces", () => {
    const found = similarClients(saved, {
      first_name: " somchai",
      last_name: "JAIDEE ",
      phone: null,
    });
    expect(found.map((c) => c.id)).toEqual([1]);
  });

  it("finds a phone in common, written either way", () => {
    const found = similarClients(saved, { first_name: "A", last_name: "B", phone: "0812345678" });
    expect(found.map((c) => c.id)).toEqual([1]);
  });

  it("finds the same passport, and never matches two clients without one", () => {
    const two = [
      { id: 1, first_name: "John", last_name: "Smith", phone: null, passport_no: "AB1234567" },
      { id: 2, first_name: "Malee", last_name: "Rakthai", phone: null, passport_no: null },
    ] as Client[];
    const typed = { first_name: "Jon", last_name: "Smyth", phone: null };
    expect(similarClients(two, { ...typed, passport_no: "AB1234567" }).map((c) => c.id)).toEqual([1]);
    expect(similarClients(two, { ...typed, passport_no: null })).toEqual([]);
  });

  it("leaves out the client being edited and anyone unalike", () => {
    expect(
      similarClients(saved, { first_name: "Somchai", last_name: "Jaidee", phone: null }, 1),
    ).toEqual([]);
    expect(similarClients(saved, { first_name: "Malee", last_name: "Other", phone: "12" })).toEqual(
      [],
    );
  });
});

describe("plates", () => {
  it("joins the letters to the number, and nothing else", () => {
    expect(normalizePlate("ฆม 4290 ชลบุรี")).toBe("ฆม4290 ชลบุรี");
    expect(normalizePlate("2ขข  7155 ชลบุรี")).toBe("2ขข7155 ชลบุรี");
    expect(normalizePlate("บว1518")).toBe("บว1518");
    expect(normalizePlate(null)).toBeNull();
  });

  it("saves a plate joined and finds it however it is typed", async () => {
    const db = memoryDb();
    const id = await createCar(db, { ...CAR, plate_number: "ฆม 4290 ชลบุรี" });
    expect((await getCar(db, id))?.plate_number).toBe("ฆม4290 ชลบุรี");
    expect(await listCars(db, undefined, "ฆม 4290")).toHaveLength(1);
    await expect(createCar(db, { ...CAR, plate_number: "ฆม4290 ชลบุรี" })).rejects.toThrow();
  });

  it("joins plates saved before, leaving one whose joined spelling is taken", async () => {
    const db = memoryDb();
    const a = await createCar(db, { ...CAR, plate_number: "x" });
    const b = await createCar(db, { ...CAR, plate_number: "ขค1 ชลบุรี" });
    await db.execute("UPDATE cars SET plate_number = 'ขค 2481 ชลบุรี' WHERE id = ?", [a]);
    await db.execute("UPDATE cars SET plate_number = 'ขค1 ชลบุรี' WHERE id = ?", [b]);
    const c = await createCar(db, { ...CAR, plate_number: "y" });
    await db.execute("UPDATE cars SET plate_number = 'ขค 1 ชลบุรี' WHERE id = ?", [c]);
    await joinPlates(db);
    expect((await getCar(db, a))?.plate_number).toBe("ขค2481 ชลบุรี");
    expect((await getCar(db, c))?.plate_number).toBe("ขค 1 ชลบุรี");
  });
});

describe("activeFeeDues", () => {
  it("lists down payment parts, covered in date order, and insurance with its fine", async () => {
    const db = await seeded();
    const id = await createContract(db, NO_DOWN);
    await saveFee(db, id, {
      type: "down",
      due_on: "2026-09-01",
      paid_on: null,
      amount: 2000000,
      officer_amount: null,
      officer_paid_on: null,
      note: null,
    });
    await saveFee(db, id, {
      type: "insurance",
      due_on: "2026-10-01",
      paid_on: "2026-10-01",
      amount: 500000,
      officer_amount: 30000,
      officer_paid_on: null,
      note: null,
    });
    const down = (await contractFees(db, id)).find((f) => f.type === "down")!;
    await addFeeSchedulePart(db, down.id, "2026-09-01", 1000000);
    await addFeeSchedulePart(db, down.id, "2026-09-20", 1000000);
    await addFeePayment(db, down.id, "2026-09-05", 1200000);

    const rows = await activeFeeDues(db);
    expect(rows.map((r) => [r.kind, r.due_date, r.amount_due, r.paid_total])).toEqual([
      ["down", "2026-09-01", 1000000, 1000000],
      ["down", "2026-09-20", 1000000, 200000],
      ["insurance", "2026-10-01", 500000, 500000],
      ["officer", "2026-10-01", 30000, 0],
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(4);
    expect(rows.every((r) => r.id < 0)).toBe(true);
  });
});

describe("insuranceExpiries", () => {
  it("lists unsold cars with an expiry, naming the client of an active contract", async () => {
    const { db, id } = await contracted();
    await db.execute("UPDATE cars SET insurance_expires_on = '2027-03-01' WHERE id = 1");
    const [row] = await insuranceExpiries(db);
    expect(row).toMatchObject({
      kind: "expiry",
      car_id: 1,
      contract_id: id,
      due_date: "2027-03-01",
      first_name: "Somchai",
      amount_due: 0,
    });
    await db.execute("UPDATE cars SET status = 'sold' WHERE id = 1");
    expect(await insuranceExpiries(db)).toHaveLength(0);
  });
});

describe("updateInstallment", () => {
  it("moves one installment and changes its amount, leaving the rest", async () => {
    const { db, id } = await contracted();
    const [first, second] = await installmentsFor(db, id);
    await updateInstallment(db, first.id, "2026-09-20", 1000000);
    const [a, b] = await installmentsFor(db, id);
    expect([a.due_date, a.amount_due]).toEqual(["2026-09-20", 1000000]);
    expect([b.due_date, b.amount_due]).toEqual([second.due_date, second.amount_due]);
    await expect(updateInstallment(db, first.id, "2026-09-20", 0)).rejects.toThrow(
      "err_installment_amount_positive",
    );
  });
});

describe("paymentHistory", () => {
  it("reads every kind of payment on a contract together, newest first", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    const [first] = await installmentsFor(db, contractId);
    await addPayment(db, first.id, "2026-09-15", 1540000, null, null);
    const down = (await ensureDownFee(db, contractId))!;
    await addFeePayment(db, down.id, "2026-09-15", 500000);
    await saveLateFeePayment(db, contractId, "down", { paid_on: "2026-10-01", amount: 20000, note: null });

    expect(await paymentHistory(db, contractId)).toMatchObject([
      { paid_on: "2026-10-01", kind: "late_down", seq: null, amount: 20000 },
      { paid_on: "2026-09-15", kind: "down", seq: null, amount: 500000 },
      { paid_on: "2026-09-15", kind: "installment", seq: 1, amount: 1540000 },
    ]);
  });

  it("keeps apart two payments made the same day, the later one first", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    const rows = await installmentsFor(db, contractId);
    const down = (await ensureDownFee(db, contractId))!;
    const [early, later] = ["2026-09-15T01:00:00", "2026-09-15T02:00:00"];
    await addPayment(db, rows[0].id, "2026-09-15", 1000, null, null, early);
    await addPayment(db, rows[3].id, "2026-09-15", 1000, null, null, later);
    await addFeePayment(db, down.id, "2026-09-15", 1000, null, later);
    await saveLateFeePayment(db, contractId, "down", { paid_on: "2026-09-15", amount: 1000, note: null }, null, later);
    expect((await paymentHistory(db, contractId)).map((e) => [e.kind, e.created_at])).toEqual([
      ["down", later], ["installment", later], ["late_down", later], ["installment", early],
    ]);
  });

  it("deletes each kind of payment, and what it paid is owed again", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    const [first] = await installmentsFor(db, contractId);
    await addPayment(db, first.id, "2026-09-15", 1540000, null, null);
    const down = (await ensureDownFee(db, contractId))!;
    await addFeePayment(db, down.id, "2026-09-15", 500000);
    await saveLateFeePayment(db, contractId, "down", { paid_on: "2026-10-01", amount: 20000, note: null });
    await saveFee(db, contractId, {
      type: "insurance", due_on: "2026-09-01", paid_on: "2026-09-02", amount: 100000,
      officer_amount: 200000, officer_paid_on: "2026-09-03", note: null,
    });
    for (let left = 5; left > 0; left--) {
      const entries = await paymentHistory(db, contractId);
      expect(entries).toHaveLength(left);
      await deletePaidEntry(db, contractId, entries[0]);
      // Only the one asked for went.
      expect(await paymentHistory(db, contractId)).toEqual(entries.slice(1));
    }
    const fee = (await contractFees(db, contractId)).find((f) => f.type === "insurance");
    expect(fee).toMatchObject({ amount: 100000, paid_on: null, officer_amount: 200000, officer_paid_on: null });
  });
});

describe("officer fee due date", () => {
  it("keeps its own due date, or none to fall due with the insurance", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    const fee = {
      type: "insurance" as const,
      due_on: "2026-12-01",
      paid_on: null,
      amount: 100000,
      officer_amount: 200000,
      officer_paid_on: null,
      note: null,
    };
    await saveFee(db, contractId, { ...fee, officer_due_on: "2026-12-20" });
    await saveFee(db, contractId, fee);
    const rows = (await contractFees(db, contractId)).filter((f) => f.type === "insurance");
    expect(rows.map((f) => f.officer_due_on)).toEqual(["2026-12-20", null]);
  });
});

describe("contract notes", () => {
  it("keeps fixed and free notes newest first, and goes with the contract", async () => {
    const db = await seeded();
    const contractId = await createContract(db, CONTRACT);
    const blank = { title: null, action: null, subject: null, seq: null, on_date: null, for_what: null, note: null };
    await addContractNote(db, contractId, { ...blank, noted_on: "2026-10-01", note: "called" });
    await addContractNote(db, contractId, {
      ...blank,
      noted_on: "2026-10-04",
      action: "edit",
      subject: "installment",
      seq: 4,
    });

    const notes = await contractNotes(db, contractId);
    expect(notes.map((n) => [n.action, n.subject, n.seq, n.note])).toEqual([
      ["edit", "installment", 4, null],
      [null, null, null, "called"],
    ]);
    await updateContractNote(db, notes[1].id, { ...blank, noted_on: "2026-10-02", note: "called back" });
    expect((await contractNotes(db, contractId))[1]).toMatchObject({
      noted_on: "2026-10-02",
      note: "called back",
    });
    await deleteContractNote(db, notes[1].id);
    expect(await contractNotes(db, contractId)).toHaveLength(1);
    await deleteContract(db, contractId);
    expect(await contractNotes(db, contractId)).toEqual([]);
  });
});

describe("client notes", () => {
  it("writes, titles and corrects notes on a client, newest first", async () => {
    const db = memoryDb();
    const clientId = await createClient(db, CLIENT);
    await saveClientNote(db, clientId, { noted_on: "2026-10-01", title: "Call", note: "no answer" }, null);
    await saveClientNote(db, clientId, { noted_on: "2026-10-05", title: null, note: "paid cash" }, null);

    const [newest, older] = await clientNotes(db, clientId);
    expect([newest.note, older.title]).toEqual(["paid cash", "Call"]);
    await saveClientNote(db, clientId, { noted_on: "2026-10-01", title: "Call", note: "answered" }, older.id);
    expect((await clientNotes(db, clientId))[1].note).toBe("answered");
    // A general note is in the drawer's list but not in the history.
    await saveClientNote(db, clientId, { noted_on: "2026-10-06", title: null, note: "likes calls", general: true }, null);
    expect((await clientNotes(db, clientId))[0]).toMatchObject({ note: "likes calls", general: true });
    expect((await clientEvents(db, clientId)).map((e) => e.note)).not.toContain("likes calls");
    // Into the history under a kind, or a name staff gave it.
    await saveClientNote(db, clientId, { noted_on: "2026-10-07", title: null, note: "deal", type: "contract_started" }, null);
    await saveClientNote(db, clientId, { noted_on: "2026-10-08", title: null, note: "fixed", label: "repair" }, null);
    expect((await clientEvents(db, clientId)).slice(-2)).toMatchObject([
      { type: "contract_started", note: "deal" },
      { type: "note", label: "repair" },
    ]);
    expect(await clientNotes(db, clientId)).toHaveLength(5);
  });
});

describe("upgrading a database from before the notes drawers", () => {
  it("moves every old note box into a drawer, once, and keeps the money", async () => {
    const { db, id } = await contracted();
    const [first] = await installmentsFor(db, id);
    await addPayment(db, first.id, "2026-09-15", 1540000, "cash", "paid by son");
    const contractId = id;
    await db.execute("UPDATE contracts SET note = 'deal agreed at 5%' WHERE id = ?", [contractId]);
    await db.execute("UPDATE cars SET note = 'scratch on door' WHERE id = 1");
    await db.execute(
      "INSERT INTO late_fee_payments (contract_id, kind, paid_on, amount, note, created_at)" +
        " VALUES (?, 'installment', '2026-09-20', 5000, 'late, waived half', 'x')",
      [contractId],
    );
    // A down payment from before fees had parts: its note went onto the payment too.
    await db.execute(
      "INSERT INTO fees (id, contract_id, type, due_on, amount, note, created_at)" +
        " VALUES (90, ?, 'down', '2026-08-24', 100000, 'down in cash', 'x')",
      [contractId],
    );
    await db.execute(
      "INSERT INTO fee_payments (fee_id, paid_on, amount, note, created_at)" +
        " VALUES (90, '2026-08-24', 100000, 'down in cash', 'x')",
    );
    const historyBefore = await paymentHistory(db, contractId);
    await db.execute("PRAGMA user_version = 7");

    await upgrade(db);
    await upgrade(db);

    const notes = (await contractNotes(db, contractId)).map((n) => [n.subject, n.seq, n.note]);
    expect(notes).toEqual(
      expect.arrayContaining([
        [null, null, "deal agreed at 5%"],
        ["installment", 1, "paid by son"],
        ["down", null, "down in cash"],
        ["late_installment", null, "late, waived half"],
      ]),
    );
    expect(notes).toHaveLength(4); // the down note once, not twice
    expect((await carNotes(db, 1)).map((n) => n.note)).toEqual(["scratch on door"]);
    expect(await paymentHistory(db, contractId)).toEqual(historyBefore);
  });
});

describe("contractProgress", () => {
  it("counts paid, overdue, and total installments per contract", async () => {
    const { db, id } = await contracted();
    const list = await installmentsFor(db, id);
    await addPayment(db, list[0].id, list[0].due_date, list[0].amount_due, "cash", null);
    const afterThirdDue = "2099-01-01";
    const map = await contractProgress(db, afterThirdDue);
    const prog = map.get(id);
    expect(prog).toEqual({
      paid: 1,
      overdue: list.length - 1,
      total: list.length,
    });
  });
});
