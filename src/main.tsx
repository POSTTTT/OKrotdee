import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";

import App from "./App";
import ErrorBoundary from "./ErrorBoundary";
import { DEFAULT_LANG, t, type LangCode } from "./lang";
import { AppProvider } from "./context";
import "./fonts.css";
import "./app.css";
import { installMotionListeners } from "./motion";
import { applyStyle, applyTheme, savedStyle, savedTheme } from "./theme";
import { applyThaiFont, savedThaiFont } from "./thaiFont";

// Before the first paint, so a dark Mac or saved theme never flashes.
applyTheme(savedTheme());
applyStyle(savedStyle());
applyThaiFont(savedThaiFont());
installMotionListeners();

// The web view takes Backspace outside a text box as "go back", which threw
// the staff off a half-filled form. Only text boxes get Backspace.
document.addEventListener("keydown", (event) => {
  const el = event.target as HTMLElement;
  // A tick box or radio is an input too, but has nothing to erase.
  const editable =
    el.isContentEditable ||
    el.tagName === "TEXTAREA" ||
    (el instanceof HTMLInputElement && !/^(checkbox|radio|button|submit)$/.test(el.type));
  if (event.key === "Backspace" && !editable) event.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {/* Last line of defence, outside the app's own state: the language is
        read straight from where the app keeps it. */}
    <ErrorBoundary t={(key) => t(key, (localStorage.getItem("lang") as LangCode) || DEFAULT_LANG)}>
      <HashRouter>
        <AppProvider>
          <App />
        </AppProvider>
      </HashRouter>
    </ErrorBoundary>
  </React.StrictMode>,
);
