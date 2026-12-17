import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { errorMessage } from "./errors";
import { invoke } from "@tauri-apps/api/core";
import { appConfigDir, appLogDir, join } from "@tauri-apps/api/path";
import { getVersion } from "@tauri-apps/api/app";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { Link, useLocation } from "react-router-dom";

import Icon, { type IconName } from "./Icon";
import Modal from "./Modal";
import { SlidingPill } from "./SlidingIndicator";
import { backupTo, holdsOtherDatabase, moveDataTo, showBackups } from "./backup";
import { copyText } from "./clipboard";
import { dataDir } from "./datadir";
import { useApp } from "./context";
import type { DesignStyle, ThemeChoice } from "./theme";
import { applyThaiFont, savedThaiFont, type ThaiFont } from "./thaiFont";

const TABS: { id: "general" | "visual" | "data"; icon: IconName }[] = [
  { id: "general", icon: "sliders" },
  { id: "visual", icon: "contrast" },
  { id: "data", icon: "database" },
];

// The design system first, then its colours: every style comes in each mode.
const STYLES: { id: DesignStyle; icon: IconName }[] = [
  { id: "minimal", icon: "minimal" },
  { id: "glass", icon: "glass" },
  { id: "neumorph", icon: "neumorph" },
];
const THEMES: { id: ThemeChoice; icon: IconName }[] = [
  { id: "light", icon: "sun" },
  { id: "dark", icon: "moon" },
  { id: "warm", icon: "sunset" },
  { id: "system", icon: "monitor" },
];

const THAI_FONTS: { id: ThaiFont; face: string }[] = [
  { id: "looped", face: '"OK Thai Looped", sans-serif' },
  { id: "plex", face: '"OK Thai Plex", sans-serif' },
];

/** One look to pick in Settings: a small drawing of the app in it, its name,
 * and a tick when it is the one in use. */
function LookCard({
  swatch,
  icon,
  label,
  active,
  onPick,
}: {
  swatch: string;
  icon: IconName;
  label: string;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      className={`theme-card${active ? " on" : ""}`}
      onClick={onPick}
    >
      <span className={`theme-swatch swatch-${swatch}`} aria-hidden="true">
        <span className="sw-rail" />
        <span className="sw-page">
          <span className="sw-head">
            <span className="sw-bar" />
            <span className="sw-dot" />
          </span>
          <span className="sw-cards">
            <span className="sw-card" />
            <span className="sw-card" />
          </span>
        </span>
      </span>
      <span className="theme-card-foot">
        <span className="theme-card-name">
          <Icon name={icon} size={15} />
          <span>{label}</span>
        </span>
        <span className="theme-check" aria-hidden="true">
          {active && <Icon name="check" size={13} />}
        </span>
      </span>
    </button>
  );
}

function PathRow({ label, value }: { label: string; value: string }) {
  const { t } = useApp();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const onCopy = async () => {
    if (!value) return;
    if (!(await copyText(value))) return;
    setCopied(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="settings-path-row">
      <div className="settings-path-meta">
        <span className="settings-path-label">{label}</span>
        <code className="settings-path-value" title={value || undefined}>
          {value || "…"}
        </code>
      </div>
      {value && (
        <button
          type="button"
          className={`icon-action settings-copy-btn${copied ? " copied" : ""}`}
          onClick={onCopy}
          title={copied ? t("copied") : t("copy")}
          aria-label={copied ? t("copied") : `${t("copy")} ${label}`}
        >
          <Icon name={copied ? "check" : "copy"} size={14} />
        </button>
      )}
    </div>
  );
}

/**
 * Upkeep, not the day's work: language, where the data sits, how to copy it
 * out, and which version is running. It opens over whatever the staff were
 * doing, because none of it is a place you go to.
 */
export default function Settings({ onClose }: { onClose: () => void }) {
  const {
    db,
    t,
    lang,
    setLang,
    newestFirst,
    setNewestFirst,
    theme,
    setTheme,
    designStyle,
    setDesignStyle,
  } =
    useApp();
  const [thaiFont, setThaiFontState] = useState(savedThaiFont);
  const setThaiFont = (font: ThaiFont) => {
    localStorage.setItem("thaiFont", font);
    applyThaiFont(font);
    setThaiFontState(font);
  };
  const { pathname } = useLocation();
  const [version, setVersion] = useState("");
  const [folder, setFolder] = useState("");
  const [backups, setBackups] = useState("");
  const [logs, setLogs] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<(typeof TABS)[number]["id"]>("general");

  const tabsRef = useRef<HTMLDivElement>(null);
  const langSegRef = useRef<HTMLDivElement>(null);
  const fromHeight = useRef<number | null>(null);
  const growing = useRef<Animation | null>(null);

  // A tab of a different height grows or shrinks the window into place
  // instead of snapping to the new size.
  useLayoutEffect(() => {
    const from = fromHeight.current;
    fromHeight.current = null;
    const dialog = tabsRef.current?.closest("dialog");
    if (!dialog || from === null) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // A quick second click starts from where the last one had got to.
    growing.current?.cancel();
    growing.current = null;
    dialog.style.overflow = "";
    const to = dialog.offsetHeight;
    if (Math.abs(to - from) < 2) return;
    // No scrollbar flashing in while the window is still short of its size.
    dialog.style.overflow = "hidden";
    const grow = dialog.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: 320,
      easing: "cubic-bezier(0.32, 0.72, 0, 1)",
    });
    growing.current = grow;
    grow.onfinish = () => {
      if (growing.current !== grow) return;
      growing.current = null;
      dialog.style.overflow = "";
    };
  }, [shown]);
  const orderSegRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getVersion().then(setVersion, (e) => setError(errorMessage(e, t)));
    dataDir().then(setFolder, (e) => setError(errorMessage(e, t)));
    appConfigDir()
      .then((dir) => join(dir, "backups"))
      .then(setBackups, (e) => setError(errorMessage(e, t)));
    appLogDir().then(setLogs, (e) => setError(errorMessage(e, t)));
  }, []);

  const run = async (work: () => Promise<string | null>) => {
    setDone(null);
    setError(null);
    setBusy(true);
    try {
      const message = await work();
      if (message) setDone(message);
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  const dbFile = folder
    ? `${folder}${folder.includes("\\") ? "\\" : "/"}okrotdee.db`
    : "";

  return (
    <Modal onClose={onClose} className="settings-modal">
      <div className="pagehead settings-head">
        <div className="settings-title">
          <span className="settings-head-ico" aria-hidden="true">
            <Icon name="settings" size={17} />
          </span>
          <h1>{t("settings")}</h1>
        </div>
      </div>

      {/* Upkeep in three kinds: how the app reads, how it looks, and where
          the shop's records live. One at a time, so none is a long scroll. */}
      <div
        className="seg-group settings-tabs"
        ref={tabsRef}
        role="tablist"
        aria-label={t("settings")}
      >
        <SlidingPill containerRef={tabsRef} activeKey={`${shown}:${lang}`} />
        {TABS.map(({ id, icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === shown}
            className={`seg-btn${id === shown ? " on" : ""}`}
            onClick={() => {
              // How tall the window is now, to grow or shrink from it.
              const dialog = tabsRef.current?.closest("dialog");
              if (dialog && id !== shown) fromHeight.current = dialog.offsetHeight;
              setShown(id);
            }}
          >
            <Icon name={icon} size={14} />
            <span>{t(`settings_${id}`)}</span>
          </button>
        ))}
      </div>

      {done && (
        <p className="flash settings-flash" role="status">
          <Icon name="check" size={15} />
          <span>{done}</span>
        </p>
      )}
      {error && (
        <p className="flash alarm settings-flash" role="alert">
          <Icon name="alert" size={15} />
          <span>{error}</span>
        </p>
      )}

      <div className="settings-panel" key={shown} role="tabpanel">
        {shown === "general" && (
          <div className="settings-stack">
            <section className="settings-group">
              <div className="settings-row">
                <div className="settings-row-main">
                  <span className="settings-ico" aria-hidden="true">
                    <Icon name="globe" size={15} />
                  </span>
                  <span className="settings-row-label">{t("language")}</span>
                </div>
                <div
                  className="seg-group settings-seg"
                  ref={langSegRef}
                  role="radiogroup"
                  aria-label={t("language")}
                >
                  <SlidingPill containerRef={langSegRef} activeKey={lang} />
                  <button
                    type="button"
                    role="radio"
                    aria-checked={lang === "th"}
                    className={`seg-btn${lang === "th" ? " on" : ""}`}
                    onClick={() => setLang("th")}
                  >
                    ไทย
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={lang === "en"}
                    className={`seg-btn${lang === "en" ? " on" : ""}`}
                    onClick={() => setLang("en")}
                  >
                    English
                  </button>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-main">
                  <span className="settings-ico" aria-hidden="true">
                    <Icon name="sort" size={15} />
                  </span>
                  <span className="settings-row-label">{t("log_order")}</span>
                </div>
                <div
                  className="seg-group settings-seg"
                  ref={orderSegRef}
                  role="radiogroup"
                  aria-label={t("log_order")}
                >
                  <SlidingPill
                    containerRef={orderSegRef}
                    activeKey={`${newestFirst}:${lang}`}
                  />
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!newestFirst}
                    className={`seg-btn${newestFirst ? "" : " on"}`}
                    onClick={() => setNewestFirst(false)}
                  >
                    {t("log_oldest_first")}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={newestFirst}
                    className={`seg-btn${newestFirst ? " on" : ""}`}
                    onClick={() => setNewestFirst(true)}
                  >
                    {t("log_newest_first")}
                  </button>
                </div>
              </div>
            </section>

            <div className="settings-section">
              <span className="settings-section-label">{t("about")}</span>
              <section className="settings-group">
                <div className="settings-row">
                  <div className="settings-row-main">
                    <span className="settings-ico" aria-hidden="true">
                      <Icon name="info" size={15} />
                    </span>
                    <span className="settings-row-label">{t("app_name")}</span>
                  </div>
                  <span className="settings-version">
                    {version ? `${t("version")} ${version}` : "…"}
                  </span>
                </div>

                <Link
                  to="/updates"
                  // Already there, it is not a page to come back to.
                  replace={pathname.startsWith("/updates")}
                  onClick={onClose}
                  className="settings-row settings-row-link"
                >
                  <div className="settings-row-main">
                    <span className="settings-ico" aria-hidden="true">
                      <Icon name="history" size={15} />
                    </span>
                    <span className="settings-row-stack">
                      <span className="settings-row-label">{t("updates")}</span>
                      <span className="settings-row-sub">
                        {t("view_updates")}
                      </span>
                    </span>
                  </div>
                  <Icon name="right" size={15} className="settings-chevron" />
                </Link>
              </section>
            </div>
          </div>
        )}

        {shown === "visual" && (
          <div className="settings-stack">
            <div className="settings-section">
              <span className="settings-section-label">{t("style")}</span>
              <div
                className="theme-grid theme-grid-three"
                role="radiogroup"
                aria-label={t("style")}
              >
                {STYLES.map(({ id, icon }) => (
                  <LookCard
                    key={id}
                    swatch={id}
                    icon={icon}
                    label={t(`style_${id}`)}
                    active={designStyle === id}
                    onPick={() => setDesignStyle(id)}
                  />
                ))}
              </div>
            </div>
            <div className="settings-section">
              <span className="settings-section-label">{t("theme")}</span>
              <div
                className="theme-grid theme-grid-four"
                role="radiogroup"
                aria-label={t("theme")}
              >
                {THEMES.map(({ id, icon }) => (
                  <LookCard
                    key={id}
                    swatch={id}
                    icon={icon}
                    label={t(`theme_${id}`)}
                    active={theme === id}
                    onPick={() => setTheme(id)}
                  />
                ))}
              </div>
            </div>
            <div className="settings-section">
              <span className="settings-section-label">{t("thai_font")}</span>
              <div className="theme-grid" role="radiogroup" aria-label={t("thai_font")}>
                {THAI_FONTS.map(({ id, face }) => {
                  const active = thaiFont === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`theme-card${active ? " on" : ""}`}
                      onClick={() => setThaiFont(id)}
                    >
                      <span className="font-sample" style={{ fontFamily: face }} aria-hidden="true">
                        สมชาย ใจดี ค่างวด
                      </span>
                      <span className="theme-card-foot">
                        <span className="theme-card-name">
                          <span>{t(`thai_font_${id}`)}</span>
                        </span>
                        <span className="theme-check" aria-hidden="true">
                          {active && <Icon name="check" size={13} />}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {shown === "data" && (
          <div className="settings-stack settings-data">
            <section className="settings-card">
              <div className="settings-card-head">
                <div className="settings-row-main">
                  <span className="settings-ico" aria-hidden="true">
                    <Icon name="database" size={15} />
                  </span>
                  <h2>{t("data")}</h2>
                </div>
                <div className="settings-card-actions">
                  <button
                    type="button"
                    className="ghost settings-btn"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const target = await open({
                          directory: true,
                          defaultPath: folder,
                        });
                        if (typeof target !== "string") return null;
                        // A database already there is used as it is, which is
                        // right for a drive from another machine and wrong for
                        // an old copy: only the staff know which.
                        if (
                          (await holdsOtherDatabase(target)) &&
                          !(await ask(t("adopt_data_question"), {
                            kind: "warning",
                            okLabel: t("adopt_data_ok"),
                            cancelLabel: t("cancel"),
                          }))
                        ) {
                          return null;
                        }
                        await moveDataTo(db, target);
                        // The database was opened when the program started, so the only
                        // honest way to use the new one is to start over.
                        window.location.reload();
                        return null;
                      })
                    }
                  >
                    <Icon name="folder" size={14} />
                    <span>{t("change_data_folder")}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-action settings-icon-btn"
                    disabled={busy}
                    title={t("open_data_folder")}
                    aria-label={t("open_data_folder")}
                    onClick={() =>
                      run(async () => {
                        // Opened from Rust: the folder can be on any drive, and the
                        // command scope is fixed when the program is built.
                        await invoke("open_data_dir");
                        return null;
                      })
                    }
                  >
                    <Icon name="folderOpen" size={15} />
                  </button>
                </div>
              </div>
              <div className="settings-paths">
                <PathRow label={t("data_folder")} value={folder} />
                {/* The one file every screen reads and writes, named in full. */}
                <PathRow label={t("data_file")} value={dbFile} />
              </div>
            </section>

            <section className="settings-card">
              <div className="settings-card-head">
                <div className="settings-row-main">
                  <span className="settings-ico" aria-hidden="true">
                    <Icon name="archive" size={15} />
                  </span>
                  <h2>{t("backups")}</h2>
                </div>
                <div className="settings-card-actions">
                  <button
                    type="button"
                    className="settings-btn"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const target = await backupTo(db);
                        return target && `${t("backup_done")}: ${target}`;
                      })
                    }
                  >
                    <Icon name="download" size={14} />
                    <span>{t("backup_now")}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-action settings-icon-btn"
                    disabled={busy}
                    title={t("show_backups")}
                    aria-label={t("show_backups")}
                    onClick={() =>
                      run(async () => {
                        await showBackups();
                        return null;
                      })
                    }
                  >
                    <Icon name="folderOpen" size={15} />
                  </button>
                </div>
              </div>
              <div className="settings-paths">
                <PathRow label={t("backup_folder")} value={backups} />
              </div>
            </section>

            {/* The program's log, for sending along when reporting a problem. */}
            <section className="settings-card">
              <div className="settings-card-head">
                <div className="settings-row-main">
                  <span className="settings-ico" aria-hidden="true">
                    <Icon name="note" size={15} />
                  </span>
                  <h2>{t("log")}</h2>
                </div>
                <div className="settings-card-actions">
                  <button
                    type="button"
                    className="icon-action settings-icon-btn"
                    disabled={busy}
                    title={t("open_log_folder")}
                    aria-label={t("open_log_folder")}
                    onClick={() =>
                      run(async () => {
                        await invoke("open_log_dir");
                        return null;
                      })
                    }
                  >
                    <Icon name="folderOpen" size={15} />
                  </button>
                </div>
              </div>
              <div className="settings-paths">
                <PathRow label={t("log_folder")} value={logs} />
              </div>
            </section>
          </div>
        )}
      </div>
    </Modal>
  );
}
