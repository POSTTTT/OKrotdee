import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import ConfirmForm from "./ConfirmForm";
import ConfirmButton from "./ConfirmButton";
import DateInput from "./DateInput";
import Modal from "./Modal";
import Select from "./Select";
import { useApp } from "./context";
import { monthYear, parts } from "./dates";
import { todayIso } from "./money";

/** What a history log needs of an entry, whether a car's or a client's. */
export interface LogEntry {
  id: number;
  event_date: string;
  type: string;
  contract_id: number | null;
  note: string | null;
  title?: string | null;
  label?: string | null;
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
  onAdd,
  onSave,
  onDelete,
  addTypes = ["note"],
}: {
  /** The heading over the log, repeated on the larger view of it. */
  title: string;
  entries: LogEntry[];
  /** What to call the contract an entry belongs to — the client, or the car. */
  contractLabel: (contractId: number) => string | null;
  /** Left out where notes are written elsewhere, such as a notes drawer. */
  onAdd?: (
    eventDate: string,
    note: string | null,
    type: string,
    label: string | null,
  ) => Promise<void>;
  /** The kinds of entry staff may add by hand; a plain note when left out. */
  addTypes?: string[];
  onSave: (
    id: number,
    eventDate: string,
    note: string | null,
    type: string,
    label: string | null,
  ) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}) {
  const { lang, t, newestFirst } = useApp();
  const [busy, setBusy] = useState(false);
  // The entry open for correction, and what it is being changed to.
  const [editing, setEditing] = useState<number | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editType, setEditType] = useState("");
  const [editLabel, setEditLabel] = useState("");
  const [editNote, setEditNote] = useState("");
  // The same log in a dialog nearly the size of the window, for a long history.
  const [expanded, setExpanded] = useState(false);
  // Adding an entry by hand, in a pop-up opened from the heading.
  const [adding, setAdding] = useState(false);
  const [addType, setAddType] = useState(addTypes[0]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    try {
      await job();
    } finally {
      setBusy(false);
    }
  };

  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // React clears currentTarget once the handler returns, so hold on to the
    // form itself; reading it after the await would throw.
    const element = event.currentTarget;
    const form = new FormData(element);
    const note = ((form.get("note") as string) ?? "").trim() || null;
    const picked = (form.get("type") as string) || addType;
    const label = picked === CUSTOM ? ((form.get("label") as string) ?? "").trim() || null : null;
    const type = picked === CUSTOM ? "note" : picked;
    // A note is its words; any other entry may go without.
    if (!onAdd || (picked === "note" && !note) || (picked === CUSTOM && !label)) return;
    await run(async () => {
      await onAdd((form.get("event_date") as string) || todayIso(), note, type, label);
      element.reset();
      setAdding(false);
    });
  };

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
            <li key={e.id}>
              <span className="when">
                <strong>{parts(e.event_date)?.day ?? ""}</strong>
                <small>{monthYear(e.event_date, lang)}</small>
              </span>
              <span className="rail">
                <span className={`dot ${e.type}`} />
              </span>
              <div className="card">
                {editing === e.id ? (
                  <>
                    <div className="meta">
                      {/* The kind of entry can be put right too; one not
                          offered for adding still keeps its own place. */}
                      <Select
                        aria-label={t("note_kind")}
                        value={editType}
                        onChange={setEditType}
                        options={[...new Set([e.type, ...addTypes, CUSTOM])].map((v) => ({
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
                        defaultValue={e.event_date}
                        required
                        onChange={setEditDate}
                      />
                      <span className="row-end">
                        <ConfirmButton
                          question={t("confirm_save")}
                          className=""
                          disabled={busy || !editDate || (editType === CUSTOM && !editLabel.trim())}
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
                    <input
                      value={editNote}
                      placeholder={t("note")}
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
                      <span className="row-end">
                        <button
                          type="button"
                          className="ghost"
                          onClick={() => {
                            setEditing(e.id);
                            setEditDate(e.event_date);
                            setEditType(e.label ? CUSTOM : e.type);
                            setEditLabel(e.label ?? "");
                            setEditNote(e.note ?? "");
                          }}
                        >
                          {t("edit")}
                        </button>
                        <ConfirmButton
                          question={t("confirm_delete_event")}
                          disabled={busy}
                          onConfirm={() => run(() => onDelete(e.id))}
                        >
                          {t("delete")}
                        </ConfirmButton>
                      </span>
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
        {onAdd && (
          <button type="button" className="add" onClick={() => setAdding(true)}>
            + {t("new")}
          </button>
        )}
      </h2>
      {adding && (
        <Modal onClose={() => setAdding(false)}>
          <h2>{title}</h2>
          <ConfirmForm className="stack" onSubmit={add}>
            <label>
              {t("note_kind")}
              <Select
                name="type"
                value={addType}
                onChange={setAddType}
                options={[...addTypes, CUSTOM].map((v) => ({
                  value: v,
                  label: t(v === CUSTOM ? "type_custom" : v),
                }))}
              />
            </label>
            {addType === CUSTOM && (
              <label>
                {t("type_custom_name")}
                <input name="label" required />
              </label>
            )}
            <label>
              {t("day")}
              <DateInput name="event_date" defaultValue={todayIso()} required />
            </label>
            <label>
              {t("note")}
              <textarea name="note" rows={3} required={addType === "note"} />
            </label>
            <div className="form-end">
              <button type="submit" disabled={busy}>
                {t("save")}
              </button>
            </div>
          </ConfirmForm>
        </Modal>
      )}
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
