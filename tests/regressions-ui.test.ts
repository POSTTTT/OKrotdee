import { describe, expect, it, vi } from "vitest";

import { pointInside, runConfirmed } from "../src/ConfirmButton";
import { copyText } from "../src/clipboard";
import { ceYear, daysInMonth } from "../src/dates";
import { contractFees, createCar, createClient, createContract, notifyingWrites, onDbWrite, saveFee } from "../src/db";
import { shortcut } from "../src/keys";
import { downPartsOwing, monthCollection, monthTally } from "../src/money";
import { feeFormView } from "../src/pages/FeeForm";
import { allDuePick, shortcutAction } from "../src/pages/PaymentDrawer";
import { contractTerms, modelYear, signers } from "../src/validate";
import { memoryDb } from "./helpers";

describe("H1 the month's collection card", () => {
  it("sets what was taken against that plus what is still owed", () => {
    const rows = [
      { due_date: "2026-03-05", amount_due: 1000, late_fee: 100, paid_total: 0 },
      // Overpaid: owes nothing, and must not lower what the others owe.
      { due_date: "2026-03-10", amount_due: 1000, late_fee: 0, paid_total: 1500 },
      // Due next month: not this month's to collect.
      { due_date: "2026-04-05", amount_due: 1000, late_fee: 0, paid_total: 0 },
    ];
    const month = monthCollection(3000, rows, "2026-03-31");
    expect(month.target).toBe(3000 + 1100);
    expect(month.share).toBeCloseTo(3000 / 4100);
    // Taken more than was due (a fee, a payment ahead): the bar is full, not over.
    expect(monthCollection(500, [], "2026-03-31")).toEqual({ collected: 500, target: 500, share: 1 });
    expect(monthCollection(0, [], "2026-03-31").share).toBe(0);
  });
});

describe("H4 ConfirmButton", () => {
  it("knows when the pointer has left the button", () => {
    const box = { left: 10, right: 50, top: 10, bottom: 30 };
    expect(pointInside(box, 20, 20)).toBe(true);
    expect(pointInside(box, 60, 20)).toBe(false);
    expect(pointInside(box, 20, 5)).toBe(false);
  });

  it("hands a failed action to the error, not to an unhandled rejection", async () => {
    const fail = vi.fn();
    await expect(runConfirmed(() => Promise.reject(new Error("err_contract_car_moved")), fail)).resolves.toBe(
      undefined,
    );
    expect(fail).toHaveBeenCalledWith(new Error("err_contract_car_moved"));
    const ok = vi.fn();
    await runConfirmed(async () => {}, ok);
    expect(ok).not.toHaveBeenCalled();
  });
});

describe("N5 copying", () => {
  it("reports a failed clipboard write as not copied", async () => {
    expect(await copyText("x", { writeText: () => Promise.reject(new Error("denied")) })).toBe(false);
    expect(await copyText("x", undefined)).toBe(false);
    const writeText = vi.fn(() => Promise.resolve());
    expect(await copyText("081", { writeText })).toBe(true);
    expect(writeText).toHaveBeenCalledWith("081");
  });
});

describe("M1 the sidebar hears about writes", () => {
  it("tells listeners after each execute, until they stop listening", async () => {
    const db = notifyingWrites(memoryDb());
    const heard = vi.fn();
    const stop = onDbWrite(heard);
    await db.select("SELECT 1");
    expect(heard).not.toHaveBeenCalled();
    await createClient(db, {
      first_name: "A",
      last_name: "B",
      nickname: null,
      thai_id: null,
      passport_no: null,
      phone: null,
      address: null,
      lo_work: null,
      note: null,
    });
    expect(heard).toHaveBeenCalled();
    stop();
    heard.mockClear();
    await db.execute("DELETE FROM clients");
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("M2 a 0 officer fee", () => {
  it("is saved as no officer fee", async () => {
    const db = memoryDb();
    await createClient(db, {
      first_name: "A",
      last_name: "B",
      nickname: null,
      thai_id: null,
      passport_no: null,
      phone: null,
      address: null,
      lo_work: null,
      note: null,
    });
    await createCar(db, {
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
    const id = await createContract(db, {
      client_id: 1,
      car_id: 1,
      car_price: 0,
      down_payment: 0,
      installment_amount: 100,
      installment_count: 1,
      due_day: 1,
      first_due_date: "2026-01-01",
      note: null,
    });
    await saveFee(db, id, {
      type: "insurance",
      due_on: "2026-01-01",
      paid_on: null,
      amount: 500,
      officer_amount: 0,
      officer_paid_on: null,
      note: null,
    });
    const [fee] = await contractFees(db, id);
    expect(fee.officer_amount).toBeNull();
  });
});

describe("M3 form checks", () => {
  const terms = { car_price: 100, down_payment: 0, installment_amount: 10, installment_count: 6 };
  it("refuses negative amounts and a part of an installment", () => {
    expect(() => contractTerms(terms)).not.toThrow();
    expect(() => contractTerms({ ...terms, car_price: -1 })).toThrow("err_invalid_amount");
    expect(() => contractTerms({ ...terms, down_payment: -1 })).toThrow("err_invalid_amount");
    expect(() => contractTerms({ ...terms, installment_count: 2.5 })).toThrow("err_installment_whole");
    expect(() => contractTerms({ ...terms, installment_count: 0 })).toThrow("err_installment_min_one");
  });

  it("refuses the client as their own co-signer, and a co-signer twice", () => {
    expect(() => signers(1, [2, null, 3])).not.toThrow();
    expect(() => signers(1, [2, 1])).toThrow("err_client_already_on_contract");
    expect(() => signers(1, [2, 2])).toThrow("err_client_already_on_contract");
  });

  it("takes a model year only as a whole Christian Era year", () => {
    expect(modelYear(null, 2026)).toBeNull();
    expect(modelYear("2020", 2026)).toBe(2020);
    expect(modelYear("2027", 2026)).toBe(2027);
    for (const bad of ["-2020", "2567", "2020.5", "20", "1800"]) {
      expect(() => modelYear(bad, 2026)).toThrow("err_model_year");
    }
  });

  it("counts 29 days in February of a Buddhist Era leap year", () => {
    // 2567 BE is 2024 CE, a leap year; 2567 itself is not one.
    expect(daysInMonth(ceYear(2567), 2)).toBe(29);
    expect(daysInMonth(ceYear(2024), 2)).toBe(29);
    expect(daysInMonth(ceYear(2568), 2)).toBe(28);
  });
});

describe("M4 the payment drawer", () => {
  it("names the shortcut key for the computer it runs on", () => {
    expect(shortcut("B", true)).toBe("⌘B");
    expect(shortcut("Enter", true)).toBe("⌘↵");
    expect(shortcut("B", false)).toBe("Ctrl+B");
    expect(shortcut("Enter", false)).toBe("Ctrl+Enter");
  });

  it("fills 'all due' with every overdue fee and both late fees, not only the months", () => {
    const groups = {
      installments: [
        { id: "1", label: "", balance: 1000, due: "2026-01-15" },
        { id: "2", label: "", balance: 1000, due: "2026-03-15" },
      ],
      down: [
        { id: "0", label: "", balance: 500, due: "2026-01-01" },
        { id: "1", label: "", balance: 500, due: "2026-06-01" },
      ],
      insurance: [{ id: "7", label: "", balance: 300, due: "2026-02-01" }],
      officer: [{ id: "7", label: "", balance: 50, due: "2026-02-01" }],
    };
    const sums = [
      { key: "late-installment", amount: 40 },
      { key: "late-down", amount: 10 },
    ];
    const all = allDuePick(groups, sums, "2026-02-20");
    expect(all.ticked).toEqual({ installments: ["1"], down: ["0"], insurance: ["7"], officer: ["7"] });
    expect(all.amounts).toEqual({
      installments: 1000,
      down: 500,
      insurance: 300,
      officer: 50,
      "late-installment": 40,
      "late-down": 10,
    });
    expect(all.total).toBe(1900);
    // A down payment in one sum counts when it is due.
    expect(allDuePick({}, [{ key: "down", amount: 800, due: "2026-01-01" }], "2026-02-20").amounts).toEqual({
      down: 800,
    });
    expect(allDuePick({}, [{ key: "down", amount: 800, due: "2026-03-01" }], "2026-02-20").total).toBe(0);
  });
});

describe("L2 the calendar's year view", () => {
  it("does not let one contract's overpayment hide another's debt, and counts fees apart", () => {
    const tally = monthTally([
      { amount_due: 1000, late_fee: 0, paid_total: 0 },
      { amount_due: 1000, late_fee: 0, paid_total: 3000 },
      { kind: "insurance", amount_due: 300, late_fee: 0, paid_total: 0 },
      { kind: "expiry", amount_due: 0, late_fee: 0, paid_total: 0 },
    ]);
    expect(tally).toEqual({ owed: 1300, installments: 2, fees: 1 });
  });
});

describe("Review follow-ups", () => {
  const today = "2026-02-20";
  // What the drawer offers for a down payment in one sum: its one part still
  // owing, due on that part's own date.
  const downDue = (schedule: { due_on: string; amount: number }[], paid: number) => {
    const fee = { due_on: "2026-01-01", amount: 20000 };
    const parts = downPartsOwing(schedule, fee, paid);
    const sums = parts.length > 1 ? [] : [{ key: "down", amount: fee.amount - paid, due: parts[0]?.due_on ?? fee.due_on }];
    const groups = { down: parts.length > 1 ? parts.map((p, n) => ({ id: String(n), balance: p.balance, due: p.due_on })) : [] };
    return { parts, all: allDuePick(groups, sums, today) };
  };

  it("R1 counts a down payment as due by the part still owing, not the fee's first date", () => {
    // Fee date past, the one part left promised for later: not due yet.
    const later = downDue([{ due_on: "2026-01-01", amount: 10000 }, { due_on: "2026-03-01", amount: 10000 }], 10000);
    expect(later.parts).toEqual([{ due_on: "2026-03-01", balance: 10000 }]);
    expect(later.all.amounts.down).toBeUndefined();
    // Fee date later than today, the one part left already overdue: due.
    const fee = { due_on: "2026-03-01", amount: 20000 };
    const parts = downPartsOwing([{ due_on: "2026-01-01", amount: 10000 }, { due_on: "2026-02-01", amount: 10000 }], fee, 10000);
    expect(parts).toEqual([{ due_on: "2026-02-01", balance: 10000 }]);
    expect(allDuePick({}, [{ key: "down", amount: 10000, due: parts[0].due_on }], today).amounts).toEqual({ down: 10000 });
  });

  it("R1 keeps the part of a down payment not yet promised, due on the fee's date", () => {
    const fee = { due_on: "2026-01-01", amount: 20000 };
    // 15,000 promised in two parts, 5,000 never given a date.
    const schedule = [{ due_on: "2026-02-01", amount: 5000 }, { due_on: "2026-04-01", amount: 10000 }];
    expect(downPartsOwing(schedule, fee, 0)).toEqual([
      { due_on: "2026-02-01", balance: 5000 },
      { due_on: "2026-04-01", balance: 10000 },
      { due_on: "2026-01-01", balance: 5000 },
    ]);
    // The parts add up to what is owing, so the drawer and the tile agree.
    expect(downPartsOwing(schedule, fee, 7000).reduce((sum, p) => sum + p.balance, 0)).toBe(13000);
    // Payments fill the promised parts first.
    expect(downPartsOwing(schedule, fee, 15000)).toEqual([{ due_on: "2026-01-01", balance: 5000 }]);
    // No arrangement: the whole sum on the fee's date.
    expect(downPartsOwing([], fee, 0)).toEqual([{ due_on: "2026-01-01", balance: 20000 }]);
    expect(downPartsOwing([], undefined, 0)).toEqual([]);
  });

  it("R2 a held ⌘/Ctrl+Enter asks once and never answers its own question", () => {
    const press = { metaKey: true, ctrlKey: false, key: "Enter", repeat: false };
    expect(shortcutAction(press, false, false)).toBe("ask");
    expect(shortcutAction(press, false, true)).toBe("answer");
    // The key held down: the repeats after the first press do nothing.
    expect(shortcutAction({ ...press, repeat: true }, false, true)).toBeNull();
    expect(shortcutAction({ ...press, repeat: true }, false, false)).toBeNull();
    expect(shortcutAction({ ...press, metaKey: false, ctrlKey: true }, false, true)).toBe("answer");
    expect(shortcutAction(press, true, true)).toBeNull();
    expect(shortcutAction({ ...press, metaKey: false }, false, true)).toBeNull();
  });

  it("R3 a locked contract offers no form to add or change a fee", () => {
    // The 0 down payment has no fee on file; a new insurance has none either.
    expect(feeFormView("down", false, false, true)).toBe("empty");
    expect(feeFormView("insurance", false, false, true)).toBe("empty");
    expect(feeFormView("insurance", true, true, true)).toBe("hidden");
    // A down payment on file is shown, its edit buttons already hidden when locked.
    expect(feeFormView("down", true, false, true)).toBe("down-dialog");
    // Open contracts as before.
    expect(feeFormView("insurance", false, false, false)).toBe("form");
    expect(feeFormView("insurance", true, true, false)).toBe("part");
    expect(feeFormView("down", false, false, false)).toBe("form");
  });
});
