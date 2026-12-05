/** Light, dark, warm (sepia, easy on the eyes), or whatever the Mac is set to. */
export type ThemeChoice = "system" | "light" | "dark" | "warm";

const dark =
  typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

export function savedTheme(): ThemeChoice {
  const saved = localStorage.getItem("theme");
  return saved === "light" || saved === "dark" || saved === "warm" ? saved : "system";
}

export function resolvedMode(choice: ThemeChoice): "light" | "dark" | "warm" {
  if (choice === "warm") return "warm";
  return choice === "dark" || (choice === "system" && Boolean(dark?.matches)) ? "dark" : "light";
}

/**
 * Puts the chosen look on the page. "system" follows the Mac, and keeps
 * following it while the app is open, when the Mac turns dark at sunset.
 */
let following: (() => void) | null = null;
export function applyTheme(choice: ThemeChoice): void {
  const set = () => document.documentElement.setAttribute("data-theme", resolvedMode(choice));
  if (following && dark) dark.removeEventListener("change", following);
  following = choice === "system" ? set : null;
  if (following && dark) dark.addEventListener("change", following);
  set();
}
