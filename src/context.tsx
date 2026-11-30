import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { errorMessage, errorText } from "./errors";
import { startupBackup } from "./backup";
import { clearDataDir } from "./datadir";
import { openDatabase, type Db } from "./db";
import { DEFAULT_LANG, t as translate, type LangCode } from "./lang";
import {
  applyStyle,
  applyTheme,
  savedStyle,
  savedTheme,
  type ThemeChoice,
  type ThemeStyle,
} from "./theme";

interface AppValue {
  db: Db;
  lang: LangCode;
  setLang: (code: LangCode) => void;
  /** History logs list the newest entry first instead of last. */
  newestFirst: boolean;
  setNewestFirst: (on: boolean) => void;
  theme: ThemeChoice;
  setTheme: (choice: ThemeChoice) => void;
  style: ThemeStyle;
  setStyle: (style: ThemeStyle) => void;
  t: (key: string) => string;
}

const AppContext = createContext<AppValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<Db | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [lang, setLangState] = useState<LangCode>(
    (localStorage.getItem("lang") as LangCode) || DEFAULT_LANG,
  );

  useEffect(() => {
    // Open first: opening only applies the idempotent schema, so the copy still
    // predates anything this session writes, and a checkpoint needs a
    // connection. A failed backup must not keep the shop from working, but it
    // must never pass unnoticed either.
    const tr = (key: string) => translate(key, lang);
    openDatabase().then(async (opened) => {
      await startupBackup(opened).catch((e) => setBackupError(errorMessage(e, tr)));
      setDb(opened);
    }, (e) => setError(errorMessage(e, tr)));
  }, []);

  const setLang = (code: LangCode) => {
    localStorage.setItem("lang", code);
    setLangState(code);
  };
  // A preference of this machine's staff, like the language, not shop data.
  // Newest on top unless they chose otherwise.
  const [newestFirst, setNewestFirstState] = useState(localStorage.getItem("newestFirst") !== "0");
  const setNewestFirst = (on: boolean) => {
    localStorage.setItem("newestFirst", on ? "1" : "0");
    setNewestFirstState(on);
  };
  const [theme, setThemeState] = useState(savedTheme);
  const setTheme = (choice: ThemeChoice) => {
    localStorage.setItem("theme", choice);
    applyTheme(choice);
    setThemeState(choice);
  };
  const [style, setStyleState] = useState(savedStyle);
  const setStyle = (next: ThemeStyle) => {
    localStorage.setItem("themeStyle", next);
    applyStyle(next);
    setStyleState(next);
  };

  if (error) {
    // Usually the drive holding the data is simply not plugged in. The way
    // back on has to be here: this screen is all there is until it opens.
    return (
      <>
        <p className="flash alarm">{error}</p>
        <div className="toolbar">
          <button
            onClick={() => clearDataDir().then(() => window.location.reload())}
          >
            {translate("use_local_data", lang)}
          </button>
        </div>
      </>
    );
  }
  if (!db) return <p>{translate("loading", lang)}</p>;

  return (
    <AppContext.Provider
      value={{
        db,
        lang,
        setLang,
        newestFirst,
        setNewestFirst,
        theme,
        setTheme,
        style,
        setStyle,
        t: (key: string) => translate(key, lang),
      }}
    >
      {backupError && (
        <p className="flash alarm">
          {errorText("err_backup_failed", (key) => translate(key, lang))}: {backupError}
        </p>
      )}
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp called outside AppProvider");
  return value;
}
