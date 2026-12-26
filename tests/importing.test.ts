import { describe, expect, it } from "vitest";
import { utils, write } from "xlsx";

import { getCar, listCars, listClients } from "../src/db";
import {
  guessMapping,
  importRows,
  importTwins,
  prepare,
  readSheet,
  toIsoDate,
} from "../src/importing";
import { LABELS } from "../src/lang";
import { memoryDb } from "./helpers";

const csv = (text: string) => new TextEncoder().encode(text);

describe("readSheet", () => {
  it("reads an xlsx with dates and numbers as text", () => {
    const book = utils.book_new();
    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet([
        ["ยี่ห้อ", "ประกันหมด"],
        ["Toyota", new Date(Date.UTC(2025, 1, 15))],
        ["", ""],
      ]),
      "a",
    );
    const bytes = new Uint8Array(write(book, { type: "array", bookType: "xlsx" }));
    expect(readSheet(bytes, "cars.xlsx")).toEqual([
      ["ยี่ห้อ", "ประกันหมด"],
      ["Toyota", "2025-02-15"],
    ]);
  });

  it("keeps an Excel date on its day in Thailand's timezone", () => {
    const zone = process.env.TZ;
    process.env.TZ = "Asia/Bangkok";
    try {
      const sheet = { "!ref": "A1", A1: { t: "n", v: 46157, z: "yyyy-mm-dd" } };
      const book = utils.book_new();
      utils.book_append_sheet(book, sheet, "a");
      const bytes = new Uint8Array(write(book, { type: "array", bookType: "xlsx" }));
      expect(readSheet(bytes, "cars.xlsx")).toEqual([["2026-05-15"]]);
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it("leaves a csv's leading zeros and dates alone", () => {
    expect(readSheet(csv("phone,date\n0812345678,15/02/2025\n"), "x.CSV")).toEqual([
      ["phone", "date"],
      ["0812345678", "15/02/2025"],
    ]);
  });
});

describe("toIsoDate", () => {
  it("reads day/month/year in either era", () => {
    expect(toIsoDate("15/2/2025")).toBe("2025-02-15");
    expect(toIsoDate("15/02/2568")).toBe("2025-02-15");
    expect(toIsoDate("2025-02-15")).toBe("2025-02-15");
    expect(() => toIsoDate("31/2/2025")).toThrow("err_import_date");
    expect(() => toIsoDate("soon")).toThrow("err_import_date");
  });
});

describe("guessMapping", () => {
  it("matches headers by field name or label", () => {
    const headers = ["ทะเบียน", "Brand", "whatever", "model_year"];
    expect(guessMapping(headers, "cars", Object.values(LABELS))).toEqual({
      plate_number: 0,
      brand: 1,
      model_year: 3,
    });
  });

  it("ignores a unit in brackets, so older sheets still match", () => {
    expect(guessMapping(["เลขไมล์ (กม.)"], "cars", Object.values(LABELS))).toEqual({ mileage: 0 });
  });

  it("knows the other names for a passport column, the field's own name first", () => {
    const map = (...headers: string[]) =>
      guessMapping(headers, "clients", Object.values(LABELS)).passport_no;
    for (const h of ["Passport", "Passport No.", "พาสปอร์ต", "หมายเลขพาสปอร์ต", "เลขหนังสือเดินทาง"]) {
      expect(map("x", h)).toBe(1);
    }
    expect(map("Passport", "Passport number")).toBe(1);
  });
});

describe("prepare", () => {
  it("checks clients row by row", () => {
    const rows = [
      ["name", "id", "phone"],
      ["สมชาย ใจดี", "", "812345678, 02-123-4567"],
      ["สมหญิง", "", ""],
      ["ก ข", "1234567890123", ""],
    ];
    const { ready, errors } = prepare("clients", rows, { first_name: 0, thai_id: 1, phone: 2 });
    expect(ready).toEqual([
      {
        line: 2,
        fields: expect.objectContaining({
          first_name: "สมชาย",
          last_name: "ใจดี",
          thai_id: null,
          passport_no: null,
          phone: "0812345678\n02-123-4567",
        }),
      },
    ]);
    expect(errors).toEqual([
      { line: 3, error: "err_name_required" },
      { line: 4, error: "err_thai_id_checksum" },
    ]);
  });

  it("takes a client with only a passport", () => {
    const rows = [["n", "passport"], ["John Smith", "ab 1234567"], ["Jane Doe", "?"]];
    const { ready, errors } = prepare("clients", rows, { first_name: 0, passport_no: 1 });
    expect(ready.map((r) => r.fields)).toEqual([
      expect.objectContaining({ thai_id: null, passport_no: "AB1234567" }),
    ]);
    expect(errors).toEqual([{ line: 3, error: "err_passport_no" }]);
  });

  it("converts car years, money and dates", () => {
    const rows = [
      ["brand", "year", "cost", "km", "ins"],
      ["Honda", "2560", "350,000.50", "120,000", "1/3/2569"],
      ["", "2020", "", "", ""],
      ["Mazda", "", "", "lots", ""],
    ];
    const mapping = { brand: 0, model_year: 1, cost_price: 2, mileage: 3, insurance_expires_on: 4 };
    const { ready, errors } = prepare("cars", rows, mapping);
    expect(ready[0].fields).toMatchObject({
      brand: "Honda",
      model_year: 2017,
      cost_price: 35000050,
      mileage: 120000,
      mileage_unit: "km",
      insurance_expires_on: "2026-03-01",
      series: null,
    });
    expect(errors).toEqual([
      { line: 3, error: "err_brand_required" },
      { line: 4, error: "err_import_number" },
    ]);
  });
});

describe("importRows", () => {
  it("writes what it can and reports the duplicates", async () => {
    const db = memoryDb();
    const rows = [["brand", "plate"], ["Toyota", "กข 1234"], ["Honda", "กข 1234"], ["Isuzu", ""]];
    const { ready } = prepare("cars", rows, { brand: 0, plate_number: 1 });
    expect(await importRows(db, "cars", ready)).toEqual({
      imported: 2,
      errors: [{ line: 3, error: "err_plate_taken" }],
    });
    const cars = await listCars(db);
    expect(cars.map((c) => c.brand).sort()).toEqual(["Isuzu", "Toyota"]);
    expect((await getCar(db, cars[0].id))?.status).toBe("available");
  });

  it("refuses a Thai ID already on file", async () => {
    const db = memoryDb();
    const rows = [["n", "id"], ["ก ข", "1101700203450"], ["ค ง", "1101700203450"]];
    const { ready, errors } = prepare("clients", rows, { first_name: 0, thai_id: 1 });
    expect(errors).toEqual([]);
    expect((await importRows(db, "clients", ready)).errors).toEqual([
      { line: 3, error: "err_thai_id_taken" },
    ]);
    expect(await listClients(db)).toHaveLength(1);
  });
});

describe("importTwins", () => {
  const row = (line: number, first_name: string, phone: string | null = null) => ({
    line,
    fields: {
      first_name,
      last_name: "Jaidee",
      nickname: null,
      thai_id: null,
      passport_no: null,
      phone,
      address: null,
      lo_work: null,
      note: null,
    },
  });

  it("marks a row like a saved client, and a row repeating an earlier one", () => {
    const saved = [{ id: 1, first_name: "Somchai", last_name: "Jaidee", phone: null }] as never[];
    const twins = importTwins(saved, [row(2, "somchai"), row(3, "Malee"), row(4, "Malee")]);
    expect([...twins.keys()]).toEqual([2, 4]);
    expect(twins.get(4)).toEqual(["Malee Jaidee (3)"]);
  });

  it("leaves rows that are all different alone", () => {
    expect(importTwins([], [row(2, "A", "0811111111"), row(3, "B", "0822222222")]).size).toBe(0);
  });
});
