import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LABELS } from "../src/lang";
import { applyStyle, applyTheme, resolvedMode, savedStyle, savedTheme, THEMES } from "../src/theme";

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

  it("defaults saved theme mode and style when storage is empty or unknown", () => {
    expect(savedTheme()).toBe("system");
    expect(savedStyle()).toBe("default");

    localStorage.setItem("theme", "bogus");
    localStorage.setItem("themeStyle", "unknown");
    expect(savedTheme()).toBe("system");
    expect(savedStyle()).toBe("default");
  });

  it("reads saved light/dark mode and atelier style", () => {
    localStorage.setItem("theme", "dark");
    localStorage.setItem("themeStyle", "atelier");
    expect(savedTheme()).toBe("dark");
    expect(savedStyle()).toBe("atelier");
  });

  it("applies data-theme and data-style attributes to the document root", () => {
    applyTheme("dark");
    applyStyle("atelier");
    expect(attrs.get("data-theme")).toBe("dark");
    expect(attrs.get("data-style")).toBe("atelier");

    applyTheme("light");
    applyStyle("default");
    expect(attrs.get("data-theme")).toBe("light");
    expect(attrs.get("data-style")).toBe("default");
  });

  it("resolves explicit modes directly", () => {
    expect(resolvedMode("light")).toBe("light");
    expect(resolvedMode("dark")).toBe("dark");
  });

  it("has Thai and English labels and swatches for every registered theme", () => {
    for (const item of THEMES) {
      expect(LABELS.en[`style_${item.id}`]).toBeTruthy();
      expect(LABELS.en[`style_${item.id}_desc`]).toBeTruthy();
      expect(LABELS.th[`style_${item.id}`]).toBeTruthy();
      expect(LABELS.th[`style_${item.id}_desc`]).toBeTruthy();
      expect(item.swatches.light).toHaveLength(3);
      expect(item.swatches.dark).toHaveLength(3);
    }
  });
});
