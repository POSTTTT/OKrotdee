import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyTheme, resolvedMode, savedTheme } from "../src/theme";

function mockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

describe("theme", () => {
  const attrs = new Map<string, string>();

  beforeEach(() => {
    attrs.clear();
    vi.stubGlobal("localStorage", mockStorage());
    vi.stubGlobal("document", {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k) ?? null,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults the saved mode when storage is empty or unknown", () => {
    expect(savedTheme()).toBe("system");
    localStorage.setItem("theme", "bogus");
    expect(savedTheme()).toBe("system");
  });

  it("reads a saved light/dark mode", () => {
    localStorage.setItem("theme", "dark");
    expect(savedTheme()).toBe("dark");
  });

  it("applies data-theme to the document root", () => {
    applyTheme("dark");
    expect(attrs.get("data-theme")).toBe("dark");
    applyTheme("light");
    expect(attrs.get("data-theme")).toBe("light");
  });

  it("resolves explicit modes directly", () => {
    expect(resolvedMode("light")).toBe("light");
    expect(resolvedMode("dark")).toBe("dark");
  });
});
