/**
 * Opening an older database copies it aside before the upgrade touches it.
 * The Tauri side is stood in for by better-sqlite3 holding a v0.4.0 file;
 * each copy records the version the file had at that moment.
 */
import Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";

import * as v040 from "./fixtures/schema-v040";

const raw = new Database(":memory:");
const copies: { to: string; version: number }[] = [];

vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => "sqlite:okrotdee.db" }));
vi.mock("@tauri-apps/api/path", () => ({
  appConfigDir: async () => "/config",
  join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async () => null }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: async () => undefined }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: async (path: string) => path === "/config" || path === "/config/okrotdee.db",
  mkdir: async () => undefined,
  readTextFile: async () => "",
  copyFile: async (_from: string, to: string) => {
    copies.push({ to, version: raw.pragma("user_version", { simple: true }) as number });
  },
}));
vi.mock("@tauri-apps/plugin-sql", () => ({
  default: {
    get: () => ({
      async select(sql: string, params: unknown[] = []) {
        return raw.prepare(sql.replace(/\$\d+/g, "?")).all(...(params as any[]));
      },
      async execute(sql: string, params: unknown[] = []) {
        const r = raw.prepare(sql.replace(/\$\d+/g, "?")).run(...(params as any[]));
        return { lastInsertId: r.lastInsertRowid, rowsAffected: r.changes };
      },
    }),
  },
}));

const { openDatabase, statements } = await import("../src/db");
const { SCHEMA_VERSION } = await import("../src/schema");

describe("opening a v0.4.0 database", () => {
  it("copies it aside, still at v0.4.0, before upgrading it", async () => {
    for (const s of statements(v040.SCHEMA)) raw.exec(s);
    raw.pragma(`user_version = ${v040.SCHEMA_VERSION}`);

    await openDatabase();

    expect(copies).toHaveLength(1);
    expect(copies[0].to).toMatch(/^\/config\/backups\/before-upgrade-v4-\d{4}-\d{2}-\d{2}\.db$/);
    expect(copies[0].version).toBe(v040.SCHEMA_VERSION);
    expect(raw.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
  });
});
