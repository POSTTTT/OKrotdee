import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import ConfirmButton from "./ConfirmButton";
import Icon from "./Icon";
import DateInput from "./DateInput";
import Modal from "./Modal";
import Select from "./Select";
import { useApp } from "./context";
import { monthYear, parts } from "./dates";

/** What a history log needs of an entry, whether a car's or a client's. */
interface LogEntry {
  id: number;
  event_date: string;
  type: string;
  contract_id: number | null;
  note: string | null;
  title?: string | null;
  label?: string | null;
  /** Shown from elsewhere: no edit or delete here. */
  fixed?: boolean;
}

// A kind staff name themselves: kept as a note under their own word.
const CUSTOM = "custom";

/**
 * A history log: the day down the left, a rail of dots, and a card for what
 * happened. Cars and clients keep the same kind of history, so they read it
 * through the same component.
 */
export default function Timeline({
  title,
  entries,
  contractLabel,
  onSave,
  onDelete,
  addTypes = ["note"],
  detail,
}: {
  /** The heading over the log, repeated on the larger view of it. */
  title: string;
  entries: LogEntry[];
  /** What to call the contract an entry belongs to — the client, or the car. */
  contractLabel: (contractId: number) => string | null;
  /** The kinds an entry can be changed to when edited; a plain note when left out. */
  addTypes?: string[];
  onSave: (
    id: number,
    eventDate: string,
    note: string | null,
    type: string,
    label: string | null,
  ) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  /** What else to show of an entry, beside its kind. */
  detail?: (id: number) => ReactNode;
}) {
  const { lang, t, newestFirst } = useApp();
  const [busy, setBusy] = useState(false);
  // The entry open for correction, and what it is being changed to.
  const [editing, setEditing] = useState<LogEntry | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editType, setEditType] = useState("");
  const [editLabel, setEditLabel] = useState("");
  const [editNote, setEditNote] = useState("");
  // The same log in a dialog nearly the size of the window, for a long history.
  const [expanded, setExpanded] = useState(false);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    try {
      await job();
    } finally {
      setBusy(false);
    }
  };

  // Entries that arrived since the log was first drawn, to bring them in.
  const known = useRef<Set<number> | null>(null);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  useEffect(() => {
    if (known.current) setFresh(new Set(entries.filter((e) => !known.current!.has(e.id)).map((e) => e.id)));
    known.current = new Set(entries.map((e) => e.id));
  }, [entries]);

  // The notes drawer beside the log can change the entry open here: saving the
  // old words would undo that, so the correction closes and shows the new ones.
  useEffect(() => {
    const now = entries.find((e) => e.id === editing?.id);
    if (editing && JSON.stringify(now) !== JSON.stringify(editing)) setEditing(null);
  }, [entries]);

  // Stored oldest first; turned round when the staff chose newest on top.
  const shown = newestFirst ? [...entries].reverse() : entries;
  const top = t(newestFirst ? "log_newer" : "log_older");
  const bottom = t(newestFirst ? "log_older" : "log_newer");

  const log = (
    <>
      <div className="scroll log">
        {/* Which end is which, said at each end, or the order is a guess. */}
        {entries.length > 0 && <p className="log-end">{top}</p>}
        <ul className="timeline">
          {shown.map((e) => (
            <li key={e.id} className={fresh.has(e.id) ? "fresh" : undefined}>
              <span className="when">
                <strong>{parts(e.event_date)?.day ?? ""}</strong>
                {/* A mileage from before readings were dated has no day. */}
                <small>{e.event_date ? monthYear(e.event_date, lang) : t("mileage_no_date")}</small>
              </span>
              <span className="rail">
                <span className={`dot ${e.type}`} />
              </span>
              <div className="card">
                {editing?.id === e.id ? (
                  <>
                    <div className="meta">
                      {/* The kind of entry can be put right too; one not
                          offered for adding still keeps its own place. A
                          contract's own entries keep theirs: the contract and
                          the other log read them by kind. */}
                      <Select
                        aria-label={t("note_kind")}
                        value={editType}
                        onChange={setEditType}
                        options={(e.contract_id || e.type === "mileage_update" ? [e.type] : [...new Set([e.type, ...addTypes, CUSTOM])]).map((v) => ({
                          value: v,
                          label: t(v === CUSTOM ? "type_custom" : v),
                        }))}
                      />
                      {editType === CUSTOM && (
                        <input
                          className="log-label"
                          aria-label={t("type_custom")}
                          value={editLabel}
                          onChange={(event) => setEditLabel(event.target.value)}
                        />
                      )}
                      <DateInput
                        name="event_date_edit"
                        // The edit outlives the log moving into or out of the
                        // larger view, which mounts this afresh.
                        defaultValue={editDate}
                        required
                        onChange={setEditDate}
                      />
                      <span className="row-end">
                        <ConfirmButton
                          question={t("confirm_save")}
                          className=""
                          disabled={
                            busy ||
                            !editDate ||
                            (editType === CUSTOM && !editLabel.trim()) ||
                            // A note with no words left is no note: delete it instead.
                            ((editType === "note" || editType === CUSTOM) && !e.title && !editNote.trim())
                          }
                          onConfirm={() =>
                            run(async () => {
                              await onSave(
                                e.id,
                                editDate,
                                editNote.trim() || null,
                                editType === CUSTOM ? "note" : editType,
                                editType === CUSTOM ? editLabel.trim() : null,
                              );
                              setEditing(null);
                            })
                          }
                        >
                          {t("save")}
                        </ConfirmButton>
                        <button type="button" className="ghost" onClick={() => setEditing(null)}>
                          {t("cancel")}
                        </button>
                      </span>
                    </div>
                    <textarea
                      value={editNote}
                      placeholder={t("note")}
                      rows={2}
                      onChange={(event) => setEditNote(event.target.value)}
                    />
                  </>
                ) : (
                  <>
                    <div className="meta">
                      <span className={`tag ${e.type}`}>{e.label ?? t(e.type)}</span>
                      {e.contract_id && (
                        <Link to={`/contracts/${e.contract_id}`}>
                          {contractLabel(e.contract_id) ?? `#${e.contract_id}`}
                        </Link>
                      )}
                      {detail?.(e.id)}
                      {!e.fixed && (
                        <span className="row-end">
                          <button
                            type="button"
                            className="ghost icon-action"
                            aria-label={t("edit")}
                            title={t("edit")}
                            onClick={() => {
                              setEditing(e);
                              setEditDate(e.event_date);
                              setEditType(e.label ? CUSTOM : e.type);
                              setEditLabel(e.label ?? "");
                              setEditNote(e.note ?? "");
                            }}
                          >
                            <Icon name="edit" size={14} />
                          </button>
                          {/* A contract's own entries go with the contract. */}
                          {!e.contract_id && (
                            <ConfirmButton
                              question={t("confirm_delete_event")}
                              className="icon-action danger"
                              ariaLabel={t("delete")}
                              confirmLabel={t("delete")}
                              disabled={busy}
                              onConfirm={() => run(() => onDelete(e.id))}
                            >
                              <Icon name="trash" size={14} />
                            </ConfirmButton>
                          )}
                        </span>
                      )}
                    </div>
                    {e.title && <p className="what"><strong>{e.title}</strong></p>}
                    {e.note && <p className="what">{e.note}</p>}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
        {entries.length > 0 && <p className="log-end">{bottom}</p>}
        {entries.length === 0 && <p className="empty">{t("none_yet")}</p>}
      </div>
    </>
  );

  return (
    <>
      <h2 className="with-action">
        {title}
        <button
          type="button"
          className="ghost add"
          onClick={() => setExpanded(true)}
          aria-label={t("expand")}
          title={t("expand")}
        >
          {/* Two corners pulled outward: "make this bigger". */}
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d="M10 2h4v4M6 14H2v-4M14 2l-5 5M2 14l5-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </h2>
      {expanded ? (
        <Modal onClose={() => setExpanded(false)}>
          <div className="pagehead">
            <h1>{title}</h1>
          </div>
          <div className="expanded-log">{log}</div>
        </Modal>
      ) : (
        log
      )}
    </>
  );
}
