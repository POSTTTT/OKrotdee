/** Light, dark, or whatever the Mac is set to. */
export type ThemeChoice = "system" | "light" | "dark";

/** Visual themes the app can wear, each supporting both light and dark modes. */
export const THEMES = [
  {
    id: "default",
    swatches: {
      light: ["#f5f2e6", "#2b2926", "#3c5a6e"],
      dark: ["#1b1a18", "#ece7dc", "#7ea3bc"],
    },
  },
  {
    id: "atelier",
    swatches: {
      light: ["#f2f1ee", "#101014", "#2d81ff"],
      dark: ["#121316", "#f2f1ee", "#2d81ff"],
    },
  },
] as const;

export type ThemeStyle = (typeof THEMES)[number]["id"];

const dark =
  typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

export function savedTheme(): ThemeChoice {
  const saved = localStorage.getItem("theme");
  return saved === "light" || saved === "dark" ? saved : "system";
}

export function savedStyle(): ThemeStyle {
  const saved = localStorage.getItem("themeStyle");
  return THEMES.some((item) => item.id === saved) ? (saved as ThemeStyle) : "default";
}

export function resolvedMode(choice: ThemeChoice): "light" | "dark" {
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

/** Applies the chosen design-system theme on the document root. */
export function applyStyle(style: ThemeStyle): void {
  document.documentElement.setAttribute("data-style", style);
}
