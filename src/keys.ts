/** Whether the shortcuts use ⌘ (macOS) or Ctrl (Windows, Linux). */
export const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** How a ⌘/Ctrl shortcut reads on this computer: "⌘B" on a Mac, "Ctrl+B" elsewhere. */
export function shortcut(key: string, mac = IS_MAC): string {
  return mac ? `⌘${key === "Enter" ? "↵" : key}` : `Ctrl+${key}`;
}
