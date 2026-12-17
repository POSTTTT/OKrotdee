/**
 * The look is two choices. The style is the design system: Minimal (the
 * default), Glass (frosted panels over a glow) or Neumorph (soft panels
 * pressed out of one colour). The mode is its colours: light, dark, warm
 * (sepia, easy on the eyes), or whatever the Mac is set to. Every style
 * comes in every mode.
 */
export type ThemeChoice = "system" | "light" | "dark" | "warm";
export type DesignStyle = "minimal" | "glass" | "neumorph";

const dark =
  typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

export function savedTheme(): ThemeChoice {
  const saved = localStorage.getItem("theme");
  // Glass was once a mode of its own, and a dark one.
  if (saved === "glass") return "dark";
  return saved === "light" || saved === "dark" || saved === "warm" ? saved : "system";
}

export function savedStyle(): DesignStyle {
  const saved = localStorage.getItem("style");
  if (saved === "glass" || saved === "neumorph" || saved === "minimal") return saved;
  return localStorage.getItem("theme") === "glass" ? "glass" : "minimal";
}

export function resolvedMode(choice: ThemeChoice): Exclude<ThemeChoice, "system"> {
  if (choice === "warm") return choice;
  return choice === "dark" || (choice === "system" && Boolean(dark?.matches)) ? "dark" : "light";
}

/**
 * Puts the chosen colours on the page. "system" follows the Mac, and keeps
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

export function applyStyle(style: DesignStyle): void {
  document.documentElement.setAttribute("data-style", style);
}
