/** The Thai face: IBM Plex Sans Thai Looped (default) or IBM Plex Sans Thai. */
export type ThaiFont = "looped" | "plex";

export function savedThaiFont(): ThaiFont {
  return localStorage.getItem("thaiFont") === "plex" ? "plex" : "looped";
}

export function applyThaiFont(font: ThaiFont): void {
  document.documentElement.setAttribute("data-thai-font", font);
}
