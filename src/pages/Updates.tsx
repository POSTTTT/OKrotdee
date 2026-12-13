import { useEffect, useMemo, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Link, useParams } from "react-router-dom";

import BackButton from "../BackButton";
import { SlidingPill } from "../SlidingIndicator";
import { useApp } from "../context";
import type { LangCode } from "../lang";

// One HTML file per version and language in src/updates, named
// <version>.<th|en>.html. They are written by us and bundled with the app, so
// they are shown as they are.
const FILES = import.meta.glob<string>("../updates/*.html", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** "0.10.0" after "0.9.0": compared part by part as numbers, not as text. */
function newestFirst(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

const NOTES = new Map<string, Partial<Record<LangCode, string>>>();
for (const [path, html] of Object.entries(FILES)) {
  const [, version, code] = path.match(/([^/]+)\.(th|en)\.html$/) ?? [];
  if (version) NOTES.set(version, { ...NOTES.get(version), [code]: html });
}

/** Versions with notes, newest first. */
export const VERSIONS = [...NOTES.keys()].sort(newestFirst);

/** A version's notes in the reader's language, else whichever was written. */
function notesFor(version: string, lang: LangCode): string | undefined {
  const notes = NOTES.get(version);
  return notes?.[lang] ?? notes?.th ?? notes?.en;
}

interface Section {
  id: string;
  text: string;
  caution: boolean;
  items: { id: string; text: string }[];
}

interface VersionSummary {
  version: string;
  highlights: string[];
  count: number;
  hasCaution: boolean;
}

/**
 * The notes' own headings as an outline: each section (h2) with the changes
 * under it (h3). Read from the HTML, so a new note needs nothing extra, and
 * each heading is given an id to jump to.
 */
function outlined(html: string): { html: string; outline: Section[] } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const outline: Section[] = [];
  doc.body.querySelectorAll("h2, h3").forEach((heading, index) => {
    // A change's screenshot sits above its heading: jump to the picture, so
    // it is not scrolled away.
    const before = heading.previousElementSibling;
    const target = heading.tagName === "H3" && before?.tagName === "IMG" ? before : heading;
    target.id = `note-${index}`;
    const text = heading.textContent?.trim() ?? "";
    const caution = heading.closest("section.caution") !== null;
    const entry = { id: target.id, text };
    if (heading.tagName === "H2") outline.push({ ...entry, caution, items: [] });
    else outline[outline.length - 1]?.items.push(entry);
  });
  return { html: doc.body.innerHTML, outline };
}

/** Extract real highlights, change count, and caution presence from a note's HTML. */
function summarizeVersion(version: string, lang: LangCode): VersionSummary {
  const raw = notesFor(version, lang);
  if (!raw) return { version, highlights: [], count: 0, hasCaution: false };
  const doc = new DOMParser().parseFromString(raw, "text/html");
  const hasCaution = doc.body.querySelector("section.caution") !== null;

  const highlights: string[] = [];
  doc.body.querySelectorAll("h3").forEach((el) => {
    if (el.closest("section.caution")) return;
    const text = el.textContent?.trim();
    if (text && highlights.length < 3) highlights.push(text);
  });

  // Top-level change entries outside the caution section.
  let count = 0;
  Array.from(doc.body.children).forEach((child) => {
    if (child.tagName === "OL" || child.tagName === "UL") {
      count += child.querySelectorAll(":scope > li").length;
    }
  });

  return { version, highlights, count, hasCaution };
}

/** One version's log, as a sheet: on its own page, or in a dialog. */
export function UpdateNotes({
  version,
  sidebar = false,
  isLatest = false,
  isInstalled = false,
  inlineJumps = false,
}: {
  version: string;
  sidebar?: boolean;
  isLatest?: boolean;
  isInstalled?: boolean;
  inlineJumps?: boolean;
}) {
  const { lang, t } = useApp();
  const raw = notesFor(version, lang);
  const notes = useMemo(() => (raw ? outlined(raw) : null), [raw]);
  const sheet = useRef<HTMLDivElement>(null);
  if (!notes) return null;

  // Scrolled to in place: an anchor link would change the app's own route.
  const jump = (id: string) =>
    sheet.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  const outline = notes.outline.length > 0 && (
    <nav className={sidebar ? "outline side" : "outline"} aria-label={t("outline")}>
      <p>{t("outline")}</p>
      <ol>
        {notes.outline.map((section) => (
          <li key={section.id}>
            <button type="button" className="ghost" onClick={() => jump(section.id)}>
              {section.text}
            </button>
            {section.items.length > 0 && (
              <ol>
                {section.items.map((item) => (
                  <li key={item.id}>
                    <button type="button" className="ghost" onClick={() => jump(item.id)}>
                      {item.text}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );

  const jumps = inlineJumps && notes.outline.length > 0 && (
    <nav className="update-jumps" aria-label={t("outline")}>
      {notes.outline.map((section) => (
        <button
          key={section.id}
          type="button"
          className={section.caution ? "update-jump caution" : "update-jump"}
          onClick={() => jump(section.id)}
        >
          {section.text}
        </button>
      ))}
    </nav>
  );

  const article = (
    <article className="update">
      {/* Not a <header>: that is styled as the app's own bar. */}
      <div className="title">
        <div className="title-row">
          <div>
            <p className="title-eyebrow">{t("app_name")}</p>
            <h1>
              {t("version")} {version}
            </h1>
          </div>
          {(isLatest || isInstalled) && (
            <div className="title-tags">
              {isLatest && <span className="tag active">{t("latest")}</span>}
              {isInstalled && <span className="tag OK">{t("installed")}</span>}
            </div>
          )}
        </div>
        {jumps}
      </div>
      {!sidebar && !inlineJumps && outline}
      <div className="update-body" ref={sheet} dangerouslySetInnerHTML={{ __html: notes.html }} />
    </article>
  );

  // With the sidebar the outline stays in view beside the notes, on the page
  // and in the first-open dialog; without it, it leads instead.
  return sidebar ? (
    <div className="update-layout">
      {outline}
      {article}
    </div>
  ) : (
    article
  );
}

/** Master-detail release notes: version rail on the left, selected log on the right. */
export default function Updates() {
  const { lang, t } = useApp();
  const { version } = useParams();
  const [installed, setInstalled] = useState<string | null>(null);
  const readerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let alive = true;
    getVersion()
      .then((v) => {
        if (alive) setInstalled(v);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const summaries = useMemo(
    () => VERSIONS.map((v) => summarizeVersion(v, lang)),
    [lang],
  );

  const activeVersion = version ?? VERSIONS[0];

  useEffect(() => {
    window.scrollTo({ top: 0 });
    readerRef.current?.closest(".app-content")?.scrollTo({ top: 0 });
  }, [activeVersion]);

  if (version && !VERSIONS.includes(version)) {
    return (
      <>
        <div className="pagehead">
          <BackButton />
          <h1>{t("updates")}</h1>
        </div>
        <p className="empty">{t("not_found")}</p>
      </>
    );
  }

  return (
    <>
      <div className="pagehead updates-head">
        <div className="updates-head-left">
          <BackButton />
          <h1>{t("updates")}</h1>
        </div>
        {installed && (
          <span className="updates-installed-meta">
            {t("installed")} · {installed}
          </span>
        )}
      </div>

      {VERSIONS.length === 0 ? (
        <p className="empty">{t("not_found")}</p>
      ) : (
        <div className="updates-shell">
          <aside className="updates-rail" aria-label={t("version")}>
            <span className="updates-rail-label">{t("version")}</span>
            <nav className="updates-list" ref={listRef}>
              <SlidingPill
                containerRef={listRef}
                activeKey={`${activeVersion}:${lang}`}
                selector=".update-ver-card.on"
                className="updates-rail-indicator"
              />
              {summaries.map((item, index) => {
                const isActive = item.version === activeVersion;
                const isLatest = index === 0;
                const isCurrent = installed === item.version;
                return (
                  <Link
                    key={item.version}
                    to={`/updates/${item.version}`}
                    // Versions are one page: back leaves it, rather than
                    // stepping through each one read.
                    replace
                    className={`update-ver-card${isActive ? " on" : ""}`}
                    aria-current={isActive ? "page" : undefined}
                  >
                    <div className="update-ver-top">
                      <span className="update-ver-num">{item.version}</span>
                      <div className="update-ver-tags">
                        {isLatest && <span className="tag active">{t("latest")}</span>}
                        {isCurrent && <span className="tag OK">{t("installed")}</span>}
                      </div>
                    </div>
                    {item.highlights.length > 0 && (
                      <p className="update-ver-preview">{item.highlights.join(" · ")}</p>
                    )}
                    <div className="update-ver-meta">
                      <span>
                        {item.count} {t("update_items")}
                      </span>
                      {item.hasCaution && (
                        <span className="update-ver-caution">{t("update_caution")}</span>
                      )}
                    </div>
                  </Link>
                );
              })}
            </nav>
          </aside>

          <div className="updates-reader" ref={readerRef} key={activeVersion}>
            {activeVersion && (
              <UpdateNotes
                version={activeVersion}
                isLatest={activeVersion === VERSIONS[0]}
                isInstalled={installed === activeVersion}
                inlineJumps
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
