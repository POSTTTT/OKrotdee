import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";

import { useApp } from "./context";
import Icon from "./Icon";
import { shortcut } from "./keys";
import { SlidingPill } from "./SlidingIndicator";
import { resolvedMode, type ThemeChoice } from "./theme";
import {
  activeFeeDues,
  activeInstallments,
  contractRules,
  onDbWrite,
  overdueRow,
  type DashboardRow,
} from "./db";
import { contractFlag, outstanding, overdueCount, todayIso } from "./money";

const THEMES: [Exclude<ThemeChoice, "system">, "sun" | "moon" | "sunset"][] = [
  ["light", "sun"],
  ["dark", "moon"],
  ["warm", "sunset"],
];

const DEFAULT_WIDTH = 220;
const MIN_WIDTH = 168;
const MAX_WIDTH = 280;
const COLLAPSE_THRESHOLD = 108;

function monthBounds(today: string): [string, string] {
  const [year, month] = today.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return [`${year}-${pad(month)}-01`, `${year}-${pad(month)}-${pad(lastDay)}`];
}

function savedWidth(): number {
  const raw = Number(localStorage.getItem("sidebarWidth"));
  return Number.isFinite(raw) && raw >= MIN_WIDTH && raw <= MAX_WIDTH ? raw : DEFAULT_WIDTH;
}

export default function Sidebar({
  rulesOpen,
  onOpenRules,
  onOpenSettings,
  updateVersion,
  onOpenUpdate,
}: {
  rulesOpen: boolean;
  onOpenRules: () => void;
  onOpenSettings: () => void;
  /** A newer release ready to install, or null while there is none. */
  updateVersion: string | null;
  onOpenUpdate: () => void;
}) {
  const { db, t, lang, theme, setTheme } = useApp();
  // "Follow the Mac" has no button here; the look it gives now is marked.
  const themeShown = resolvedMode(theme);
  const { pathname, search } = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("sidebarCollapsed") === "1",
  );
  const [width, setWidth] = useState(savedWidth);
  const [dragging, setDragging] = useState(false);
  // A drag that opens the closed pane starts it at nothing, not at the width
  // it last had: that width would snap in on the press, before any move.
  const [fromCollapsed, setFromCollapsed] = useState(false);
  const shut = collapsed || fromCollapsed;
  const paneRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const themeSegRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);

  // Keep fixed bottom action bars centered over the page content rather than
  // spanning underneath the sidebar.
  useEffect(() => {
    const navPx = shut ? 48 : 48 + width;
    document.documentElement.style.setProperty("--nav-width", `${navPx}px`);
  }, [shut, width]);

  useEffect(() => {
    document.documentElement.classList.toggle("sidebar-dragging", dragging);
    return () => document.documentElement.classList.remove("sidebar-dragging");
  }, [dragging]);

  useEffect(() => {
    return () => {
      document.documentElement.style.removeProperty("--nav-width");
    };
  }, []);

  const [counts, setCounts] = useState({
    flagged: 0,
    overdue: 0,
    due: 0,
    clients: 0,
    cars: 0,
    contracts: 0,
    sales: 0,
  });

  // A payment recorded in a drawer changes the counts without changing the
  // route, so read them again after writes too. One save is several writes;
  // they settle into one read.
  const [writes, setWrites] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = onDbWrite(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setWrites((n) => n + 1), 150);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const today = todayIso();
    const [start, end] = monthBounds(today);
    const one = async (sql: string) => (await db.select<{ c: number }>(sql))[0]?.c ?? 0;

    Promise.all([
      activeInstallments(db),
      one("SELECT COUNT(*) AS c FROM clients"),
      one("SELECT COUNT(*) AS c FROM cars WHERE status = 'available'"),
      one("SELECT COUNT(*) AS c FROM contracts WHERE status = 'active'"),
      one("SELECT COUNT(*) AS c FROM sales"),
      activeFeeDues(db),
    ])
      .then(([rows, clients, cars, contracts, sales, feeRows]) => {
        if (!alive) return;
        const owing = (r: DashboardRow) => outstanding(r.amount_due, r.late_fee, r.paid_total) > 0;
        const byContract = new Map<number, DashboardRow[]>();
        for (const row of rows) {
          const list = byContract.get(row.contract_id) ?? [];
          list.push(row);
          byContract.set(row.contract_id, list);
        }
        const flagged = [...byContract.values()].filter(
          (list) =>
            contractFlag(overdueCount(list.map(overdueRow), today), contractRules(list[0])) ===
            "REPOSSESS_ELIGIBLE",
        ).length;
        // Counted as the dashboard counts them: late fees are calls to make too.
        const overdue = [...rows, ...feeRows].filter((r) => r.due_date < today && owing(r)).length;
        const due = rows.filter((r) => r.due_date >= start && r.due_date <= end && owing(r)).length;
        setCounts({ flagged, overdue, due, clients, cars, contracts, sales });
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, [db, pathname, search, writes]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("sidebarCollapsed", next ? "1" : "0");
      return next;
    });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        event.preventDefault();
        toggleCollapsed();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onDragStart = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const curW = collapsed ? 0 : (paneRef.current?.getBoundingClientRect().width ?? width);
    dragRef.current = { startX: event.clientX, startW: curW };
    setDragging(true);
    if (collapsed) {
      setFromCollapsed(true);
      setCollapsed(false);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const nextW = Math.max(0, Math.min(MAX_WIDTH, dragRef.current.startW + (event.clientX - dragRef.current.startX)));
    if (paneRef.current) paneRef.current.style.width = `${nextW}px`;
    document.documentElement.style.setProperty("--nav-width", `${48 + Math.round(nextW)}px`);
  };

  const onDragEnd = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    setFromCollapsed(false);
    const curW = paneRef.current?.getBoundingClientRect().width ?? width;
    // The drag wrote the pane's width by hand. Hand it back to React's value,
    // which may not change (dropped below the minimum and clamped back to
    // it), and then React would leave the dragged width standing.
    const settle = (w: number) => {
      if (paneRef.current) paneRef.current.style.width = `${w}px`;
    };
    if (curW < COLLAPSE_THRESHOLD) {
      settle(0);
      setCollapsed(true);
      localStorage.setItem("sidebarCollapsed", "1");
      document.documentElement.style.setProperty("--nav-width", "48px");
    } else {
      const clamped = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(curW)));
      settle(clamped);
      setWidth(clamped);
      setCollapsed(false);
      localStorage.setItem("sidebarWidth", String(clamped));
      localStorage.setItem("sidebarCollapsed", "0");
      document.documentElement.style.setProperty("--nav-width", `${48 + clamped}px`);
    }
  };

  const params = new URLSearchParams(search);
  const activeQueue = pathname === "/" ? params.get("section") : null;
  const openQueue = (section: "flagged" | "overdue" | "due") => {
    navigate(`/?section=${section}`);
  };

  // While the rules are open they are the one lit button: the pill marks only
  // the first lit one, and two would leave the rules icon unreadable.
  const railClass = ({ isActive }: { isActive: boolean }) =>
    `rail-btn${isActive && !rulesOpen ? " on" : ""}`;
  const sideClass = ({ isActive }: { isActive: boolean }) => `side-item${isActive ? " on" : ""}`;

  return (
    <div className="workspace-nav" aria-label={t("app_name")}>
      <aside className="icon-rail">
        <Link className="rail-brand" to="/" title={t("app_name")} aria-label={t("app_name")}>
          <Icon name="home" />
        </Link>
        <div className="rail-track" ref={railRef}>
          <SlidingPill
            containerRef={railRef}
            activeKey={`${pathname}:${rulesOpen}:${lang}`}
            selector=".rail-btn.on"
            className="rail-indicator"
          />
        <NavLink to="/calendar" className={railClass} title={t("calendar")} aria-label={t("calendar")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M16 3v4M8 3v4M3 10h18" />
          </svg>
        </NavLink>
        <NavLink to="/clients" className={railClass} title={t("clients")} aria-label={t("clients")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="8" r="3.5" />
            <path d="M5 20a7 7 0 0 1 14 0" />
          </svg>
        </NavLink>
        <NavLink to="/cars" className={railClass} title={t("cars")} aria-label={t("cars")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4.5 16.5h15M6.5 11l1.4-3.5h8.2l1.4 3.5" />
            <path d="M4.5 16.5v-4a1.5 1.5 0 0 1 1.5-1.5h12a1.5 1.5 0 0 1 1.5 1.5v4" />
            <path d="M7 16.5v1.5M17 16.5v1.5" />
          </svg>
        </NavLink>
        <NavLink to="/contracts" className={railClass} title={t("contracts")} aria-label={t("contracts")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M7 3.5h6.5L18 8v12.5H7z" />
            <path d="M9.5 12.5h6M9.5 16h4" />
          </svg>
          {counts.flagged > 0 && <span className="rail-dot" aria-hidden="true" />}
        </NavLink>
        <NavLink to="/sales" className={railClass} title={t("cash_sales")} aria-label={t("cash_sales")}>
          <Icon name="cash" />
        </NavLink>
        <button
          type="button"
          className={`rail-btn${rulesOpen ? " on" : ""}`}
          onClick={onOpenRules}
          title={t("rules")}
          aria-label={t("rules")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3v18M4 8l8-4 8 4M6 8v6a6 6 0 0 0 12 0V8" />
          </svg>
        </button>
        </div>

        <span className="rail-spacer" />

        {updateVersion && (
          <button
            type="button"
            className="rail-btn rail-update"
            onClick={onOpenUpdate}
            title={`${t("update_available")} ${updateVersion}`}
            aria-label={`${t("update_available")} ${updateVersion}`}
          >
            <Icon name="download" />
          </button>
        )}
        <button
          type="button"
          className="rail-btn"
          onClick={onOpenSettings}
          title={t("settings")}
          aria-label={t("settings")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
        <button
          type="button"
          className="rail-btn"
          onClick={toggleCollapsed}
          title={`${t("sidebar_toggle")} (${shortcut("B")})`}
          aria-label={t("sidebar_toggle")}
          aria-expanded={!collapsed}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
          </svg>
        </button>
      </aside>

      <aside
        ref={paneRef}
        className={`side-pane${collapsed ? " collapsed" : ""}${dragging ? " dragging" : ""}`}
        style={{ width: shut ? 0 : `${width}px` }}
        aria-hidden={collapsed}
        inert={collapsed}
      >
        <div className="side-inner" style={{ width: `${width}px` }}>
          <div className="side-head">
            <Link className="side-brand" to="/">
              {t("app_name")}
            </Link>
            <button
              type="button"
              className="ghost side-collapse-btn"
              onClick={toggleCollapsed}
              title={t("sidebar_toggle")}
              aria-label={t("sidebar_toggle")}
            >
              <Icon name="panel" />
            </button>
          </div>

          <div className="side-group">
            <span className="side-group-label">{t("queues")}</span>
            <button
              type="button"
              className={`side-item${activeQueue === "flagged" ? " on" : ""}`}
              onClick={() => openQueue("flagged")}
            >
              <span className="side-item-label">
                <span className="side-icon alarm">
                  <Icon name="truck" size={14} />
                </span>
                {t("repossess_eligible")}
              </span>
              <span className={`side-count${counts.flagged > 0 ? " alarm" : ""}`}>{counts.flagged}</span>
            </button>
            <button
              type="button"
              className={`side-item${activeQueue === "overdue" ? " on" : ""}`}
              onClick={() => openQueue("overdue")}
            >
              <span className="side-item-label">
                <span className="side-icon warn">
                  <Icon name="alert" size={14} />
                </span>
                {t("overdue")}
              </span>
              <span className={`side-count${counts.overdue > 0 ? " warn" : ""}`}>{counts.overdue}</span>
            </button>
            <button
              type="button"
              className={`side-item${activeQueue === "due" ? " on" : ""}`}
              onClick={() => openQueue("due")}
            >
              <span className="side-item-label">
                <span className="side-icon info">
                  <Icon name="clock" size={14} />
                </span>
                {t("due_this_month")}
              </span>
              <span className="side-count">{counts.due}</span>
            </button>
          </div>

          <nav className="side-group" aria-label={t("records")}>
            <span className="side-group-label">{t("records")}</span>
            <NavLink to="/" end className={({ isActive }) => `side-item${isActive && !activeQueue ? " on" : ""}`}>
              <span className="side-item-label">
                <span className="side-icon">
                  <Icon name="dashboard" size={14} />
                </span>
                {t("dashboard")}
              </span>
            </NavLink>
            <NavLink to="/calendar" className={sideClass}>
              <span className="side-item-label">
                <span className="side-icon">
                  <Icon name="calendar" size={14} />
                </span>
                {t("calendar")}
              </span>
            </NavLink>
            <NavLink to="/clients" className={sideClass}>
              <span className="side-item-label">
                <span className="side-icon">
                  <Icon name="users" size={14} />
                </span>
                {t("clients")}
              </span>
              <span className="side-count">{counts.clients}</span>
            </NavLink>
            <NavLink to="/cars" className={sideClass}>
              <span className="side-item-label">
                <span className="side-icon">
                  <Icon name="car" size={14} />
                </span>
                {t("cars")}
              </span>
              <span className="side-count">{counts.cars}</span>
            </NavLink>
            <NavLink to="/contracts" className={sideClass}>
              <span className="side-item-label">
                <span className="side-icon">
                  <Icon name="file" size={14} />
                </span>
                {t("contracts")}
              </span>
              <span className="side-count">{counts.contracts}</span>
            </NavLink>
            <NavLink to="/sales" className={sideClass}>
              <span className="side-item-label">
                <span className="side-icon">
                  <Icon name="cash" size={14} />
                </span>
                {t("cash_sales")}
              </span>
              <span className="side-count">{counts.sales}</span>
            </NavLink>
            <button
              type="button"
              className={`side-item${rulesOpen ? " on" : ""}`}
              onClick={onOpenRules}
            >
              <span className="side-item-label">
                <span className="side-icon">
                  <Icon name="scale" size={14} />
                </span>
                {t("rules")}
              </span>
            </button>
          </nav>

          <div className="side-foot">
            <div className="seg-group theme-switch" ref={themeSegRef} role="radiogroup" aria-label={t("theme")}>
              <SlidingPill containerRef={themeSegRef} activeKey={`${themeShown}:${lang}`} />
              {THEMES.map(([choice, icon]) => (
                <button
                  key={choice}
                  type="button"
                  role="radio"
                  aria-checked={themeShown === choice}
                  className={`seg-btn${themeShown === choice ? " on" : ""}`}
                  title={t(`theme_${choice}`)}
                  onClick={() => setTheme(choice)}
                >
                  <Icon name={icon} size={14} />
                  <span className="theme-label">{t(`theme_${choice}`)}</span>
                </button>
              ))}
            </div>
            {updateVersion && (
              <button type="button" className="ghost side-settings-btn side-update" onClick={onOpenUpdate}>
                <Icon name="download" size={14} />
                {t("update_now")}
                <span className="side-count">{updateVersion}</span>
              </button>
            )}
            <button type="button" className="ghost side-settings-btn" onClick={onOpenSettings}>
              <Icon name="settings" size={14} />
              {t("settings")}
            </button>
          </div>
        </div>
      </aside>

      <div
        className={`drag-edge${dragging ? " active" : ""}`}
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        onDoubleClick={toggleCollapsed}
        title={t("sidebar_drag_hint")}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("sidebar_drag_hint")}
      >
        <span className="drag-pill" aria-hidden="true" />
      </div>
    </div>
  );
}
