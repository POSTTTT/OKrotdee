/**
 * The WAL checkpoint is the whole of C2: without it a copy of okrotdee.db can
 * be missing payments taken minutes ago. These tests stand in for the Tauri
 * filesystem plugin and assert the checkpoint really runs, and runs first.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const files = new Set<string>(["/config/okrotdee.db"]);

vi.mock("@tauri-apps/api/path", () => ({
  appConfigDir: async () => "/config",
  join: async (...parts: string[]) => parts.join("/"),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: async () => "/usb/okrotdee-backup.db",
}));

const written = new Map<string, string>();

vi.mock("@tauri-apps/plugin-fs", () => ({
  readTextFile: async (path: string) => written.get(path) ?? "",
  writeTextFile: async (path: string, text: string) => {
    written.set(path, text);
    files.add(path);
  },
  copyFile: async (from: string, to: string) => {
    calls.push(`copy ${from} -> ${to}`);
    files.add(to);
  },
  exists: async (path: string) => files.has(path),
  mkdir: async (path: string) => void files.add(path),
  readDir: async () => [...files].map((name) => ({ name: name.split("/").pop()! })),
  remove: async (path: string) => void files.delete(path),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: async () => undefined }));

const { backupTo, holdsOtherDatabase, moveDataTo, startupBackup, upgradeBackup } = await import(
  "../src/backup"
);
const { todayIso } = await import("../src/money");

/** A Db that records every statement it is asked to run. */
function recordingDb(options: { fail?: boolean; busy?: number } = {}) {
  return {
    async select<T>(sql: string): Promise<T[]> {
      calls.push(`sql ${sql}`);
      if (options.fail) throw new Error("database is locked");
      return [{ busy: options.busy ?? 0, log: 0, checkpointed: 0 } as T];
    },
    async execute() {
      return { lastInsertId: 0 };
    },
  };
}

beforeEach(() => {
  calls.length = 0;
  files.clear();
  written.clear();
  files.add("/config/okrotdee.db");
});

describe("startupBackup", () => {
  it("checkpoints the WAL before copying, so the copy has the newest payments", async () => {
    await startupBackup(recordingDb());
    expect(calls[0]).toBe("sql PRAGMA wal_checkpoint(TRUNCATE)");
    expect(calls[1]).toMatch(/^copy \/config\/okrotdee\.db -> \/config\/backups\/okrotdee-/);
  });

  it("copies the WAL sidecars when they survive the checkpoint", async () => {
    files.add("/config/okrotdee.db-wal");
    files.add("/config/okrotdee.db-shm");
    await startupBackup(recordingDb());
    expect(calls.filter((c) => c.endsWith("-wal")).length).toBe(1);
    expect(calls.filter((c) => c.endsWith("-shm")).length).toBe(1);
  });

  it("copies no sidecar the checkpoint has removed", async () => {
    await startupBackup(recordingDb());
    expect(calls.some((c) => c.includes("-wal") || c.includes("-shm"))).toBe(false);
  });

  it("fails loudly instead of writing a backup it cannot vouch for", async () => {
    await expect(startupBackup(recordingDb({ fail: true }))).rejects.toThrow(
      "database is locked",
    );
    expect(calls.some((c) => c.startsWith("copy"))).toBe(false);
  });

  it("refuses to back up a log the checkpoint could not drain", async () => {
    await expect(startupBackup(recordingDb({ busy: 1 }))).rejects.toThrow(
      "WAL checkpoint blocked",
    );
    expect(calls.some((c) => c.startsWith("copy"))).toBe(false);
  });
});

describe("backupTo", () => {
  it("checkpoints before copying to the chosen path", async () => {
    expect(await backupTo(recordingDb())).toBe("/usb/okrotdee-backup.db");
    expect(calls).toEqual([
      "sql PRAGMA wal_checkpoint(TRUNCATE)",
      "copy /config/okrotdee.db -> /usb/okrotdee-backup.db",
    ]);
  });
});

describe("moveDataTo", () => {
  it("carries the database to the drive and keeps it pointed there", async () => {
    await moveDataTo(recordingDb(), "/usb");
    expect(calls[0]).toBe("sql PRAGMA wal_checkpoint(TRUNCATE)");
    expect(calls[1]).toBe("copy /config/okrotdee.db -> /usb/okrotdee.db");
    expect(written.get("/config/datadir.txt")).toBe("/usb");
  });

  it("adopts a database already on the drive rather than writing over it", async () => {
    files.add("/usb/okrotdee.db");
    await moveDataTo(recordingDb(), "/usb");
    expect(calls).toEqual([]);
    expect(written.get("/config/datadir.txt")).toBe("/usb");
  });
});

describe("a second backup on the same day", () => {
  it("removes the morning's sidecars before copying the new file", async () => {
    files.add("/config/backups");
    files.add(`/config/backups/okrotdee-${todayIso()}.db-wal`);
    await startupBackup(recordingDb());
    expect(files.has(`/config/backups/okrotdee-${todayIso()}.db-wal`)).toBe(false);
  });
});

describe("moving to a folder that already holds a database", () => {
  it("says so, so the staff can be asked before it is used", async () => {
    files.add("/usb/okrotdee.db");
    expect(await holdsOtherDatabase("/usb")).toBe(true);
    expect(await holdsOtherDatabase("/empty")).toBe(false);
    expect(await holdsOtherDatabase("/config")).toBe(false);
  });
});

describe("upgradeBackup", () => {
  const copy = () => `/config/backups/before-upgrade-v4-${todayIso()}.db`;

  it("checkpoints, then copies the database aside under its own name", async () => {
    await upgradeBackup(recordingDb(), 4);
    expect(calls).toEqual([
      "sql PRAGMA wal_checkpoint(TRUNCATE)",
      `copy /config/okrotdee.db -> ${copy()}`,
    ]);
  });

  it("keeps the first copy when a start cut short runs it again", async () => {
    files.add("/config/backups");
    files.add(copy());
    await upgradeBackup(recordingDb(), 4);
    expect(calls).toEqual([]);
  });

  it("survives the day's backup and the 30-copy pruning", async () => {
    files.add("/config/backups");
    files.add(copy());
    for (let day = 1; day <= 31; day++) {
      files.add(`/config/backups/okrotdee-2020-01-${String(day).padStart(2, "0")}.db`);
    }
    await startupBackup(recordingDb());
    expect(files.has(copy())).toBe(true);
    expect(calls.some((c) => c.endsWith(copy()))).toBe(false);
  });
});
