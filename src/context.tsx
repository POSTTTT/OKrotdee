import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { errorMessage, errorText } from "./errors";
import { startupBackup } from "./backup";
import { clearDataDir } from "./datadir";
import { openDatabase, type Db } from "./db";
import Icon from "./Icon";
import { DEFAULT_LANG, t as translate, type LangCode } from "./lang";
import {
  applyStyle,
  applyTheme,
  savedStyle,
  savedTheme,
  type DesignStyle,
  type ThemeChoice,
} from "./theme";

interface ToastItem {
  id: number;
  message: string;
  visible: boolean;
}

interface AppValue {
  db: Db;
  lang: LangCode;
  setLang: (code: LangCode) => void;
  /** History logs list the newest entry first instead of last. */
  newestFirst: boolean;
  setNewestFirst: (on: boolean) => void;
  theme: ThemeChoice;
  setTheme: (choice: ThemeChoice) => void;
  designStyle: DesignStyle;
  setDesignStyle: (style: DesignStyle) => void;
  toast: (message: string) => void;
  t: (key: string) => string;
}

const AppContext = createContext<AppValue | null>(null);

/** The start's backup, taken once however often the provider mounts. */
let backingUp: Promise<void> | undefined;

export function AppProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<Db | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [lang, setLangState] = useState<LangCode>(
    (localStorage.getItem("lang") as LangCode) || DEFAULT_LANG,
  );

  // The page says which language it is in, so the stylesheet can set Thai
  // labels without the wide letter-spacing that pulls tone marks apart.
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    // Open first: opening only applies the idempotent schema, so the copy still
    // predates anything this session writes, and a checkpoint needs a
    // connection. A failed backup must not keep the shop from working, but it
    // must never pass unnoticed either.
    const tr = (key: string) => translate(key, lang);
    openDatabase().then(async (opened) => {
      // Once per start: StrictMode runs this effect twice in development, and
      // two copies into one file at once can tear it.
      backingUp ??= startupBackup(opened);
      await backingUp.catch((e) => setBackupError(errorMessage(e, tr)));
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
  const [designStyle, setDesignStyleState] = useState(savedStyle);
  const setDesignStyle = (style: DesignStyle) => {
    localStorage.setItem("style", style);
    applyStyle(style);
    setDesignStyleState(style);
  };

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);
  const toast = useCallback((message: string) => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev.slice(-2), { id, message, visible: false }]);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setToasts((prev) => prev.map((item) => (item.id === id ? { ...item, visible: true } : item)));
      });
    });
    window.setTimeout(() => {
      setToasts((prev) => prev.map((item) => (item.id === id ? { ...item, visible: false } : item)));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 260);
    }, 2800);
  }, []);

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
        designStyle,
        setDesignStyle,
        toast,
        t: (key: string) => translate(key, lang),
      }}
    >
      {backupError && (
        <p className="flash alarm">
          {errorText("err_backup_failed", (key) => translate(key, lang))}: {backupError}
        </p>
      )}
      {children}
      {toasts.length > 0 && (
        <div className="toast-host" aria-live="polite" aria-atomic="true">
          {toasts.map((item) => (
            <div key={item.id} className={`toast${item.visible ? " show" : ""}`}>
              <span className="toast-ico" aria-hidden="true">
                <Icon name="check" size={15} />
              </span>
              <span>{item.message}</span>
            </div>
          ))}
        </div>
      )}
    </AppContext.Provider>
  );
}

export function useApp(): AppValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp called outside AppProvider");
  return value;
}
