import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import ConfirmButton from "./ConfirmButton";
import ConfirmForm from "./ConfirmForm";
import { useApp } from "./context";
import DateInput from "./DateInput";
import { errorMessage } from "./errors";
import Modal from "./Modal";
import { formatDate } from "./dates";
import type { ContractNoteFields, NoteAction } from "./db";
import { todayIso } from "./money";
import Select from "./Select";
import Icon from "./Icon";

const ACTIONS: Record<NoteAction, string> = { add: "note_add", edit: "edit", delete: "delete" };

// What a fixed note can be about, each read under its own label.
const SUBJECTS: Record<string, string> = {
  down: "down_payment",
  installment: "installment_amount",
  payment: "note_payment",
  insurance: "insurance_fee",
  officer: "officer_fee",
  late_installment: "late_fee_installments",
  late_down: "late_fee_down",
  other: "note_other",
};

// What each add-a-field button reads; the date one names the installment
// number instead when the item is an installment.
const TOGGLE_LABEL = {
  action: "note_action",
  subject: "note_subject",
  date: "note_of_date",
  seq: "seq",
};

/** A note as the drawer reads and writes it, wherever it is kept. */
// Where a note also goes in a history: kept out of it (general), and the
// kind it reads under there, or a name staff gave it.
type LogParts = { general?: boolean; type?: string; label?: string | null };
type NoteEntry = ContractNoteFields & LogParts & { id: number };
type NoteFields = ContractNoteFields & LogParts;

// A kind staff name themselves, as in the history's own add form.
const CUSTOM = "custom";

/**
 * Notes in one place: a form to write one, and the ones kept. A contract's
 * notes can also name what was done to what, from dropdowns, so the same
 * kind of change always reads the same way; elsewhere a note is a title and
 * words.
 */
export default function NotesDrawer({
  load: read,
  save,
  remove,
  pins,
  kinds,
  onChange,
  stamp,
}: {
  load: () => Promise<NoteEntry[]>;
  /** Writes a new note (id null) or corrects one. */
  save: (fields: NoteFields, id: number | null) => Promise<void>;
  remove: (id: number) => Promise<void>;
  /** A contract's installments by number and down payment due dates: given,
   *  the form also offers action, item and date. */
  pins?: { seqs: number[]; downDates: string[] };
  /** Where a note also has a history to go in, the kinds it can take there:
   *  staff choose history or general, and the kind for the history. */
  kinds?: string[];
  /** After a note is written, changed or deleted: the page behind refreshes. */
  onChange?: () => void;
  /** Changed by the page when its history was edited beside the drawer:
   *  the list is read again. */
  stamp?: number;
}) {
  const { t } = useApp();
  const seqs = pins?.seqs ?? [];
  const downDates = pins?.downDates ?? [];
  const [notes, setNotes] = useState<NoteEntry[] | undefined>();
  // Bumped after a save, to give the next note an empty form.
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  // Why the last save failed, shown in the form; the words typed are kept.
  const [error, setError] = useState<string | null>(null);
  // What the note is about decides how it is pinned down: an installment by
  // its number, the down payment by the day that part falls due.
  const [action, setAction] = useState("");
  const [subject, setSubject] = useState("");
  const [place, setPlace] = useState("history");
  const [kind, setKind] = useState("note");
  // The action, item and date fields, shown on request.
  // Each of these fields is added on request, most notes being words only.
  const [shown, setShown] = useState({ action: false, subject: false, date: false });
  const bySeq = subject === "installment" || subject === "late_installment";
  const byDownDate = subject === "down" || subject === "late_down";
  // Writing a note and reading the ones kept are two views of the drawer.
  const [view, setView] = useState<"write" | "history">("write");
  // Delete stays out of reach until staff choose to change the list.
  const [editing, setEditing] = useState(false);
  // The note opened from the list, read in full in a pop-up.
  const [openId, setOpenId] = useState<number | null>(null);
  // The note being corrected in the write form, or null for a new one.
  const [edit, setEdit] = useState<NoteEntry | null>(null);

  // Held, not depended on: the caller hands a new function every render,
  // and reading on each would never stop.
  const reader = useRef(read);
  reader.current = read;
  const load = useCallback(async () => setNotes(await reader.current()), []);

  useEffect(() => {
    load();
  }, [load, stamp]);

  // Back to an empty form for a new note.
  const clearForm = () => {
    setError(null);
    setEdit(null);
    setAction("");
    setSubject("");
    setShown({ action: false, subject: false, date: false });
    setPlace("history");
    setKind("note");
    setFormKey((k) => k + 1);
  };

  // The history beside the drawer can delete or change the note being corrected:
  // saving the old form would write to no row, or put the old words back.
  useEffect(() => {
    if (!edit || !notes) return;
    const now = notes.find((n) => n.id === edit.id);
    if (!now) clearForm();
    else if (JSON.stringify(now) !== JSON.stringify(edit)) startEdit(now);
  }, [notes, edit]);

  if (!notes) return <p>{t("loading")}</p>;

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => ((form.get(key) as string | null) ?? "").trim() || null;
    setError(null);
    setBusy(true);
    try {
      const fields = {
        noted_on: text("noted_on") ?? todayIso(),
        title: text("title"),
        action: text("action") as NoteAction | null,
        subject: text("subject"),
        seq: bySeq && text("seq") ? Number(text("seq")) : null,
        on_date: text("on_date"),
        // No longer asked for; older notes keep theirs and still show it.
        for_what: edit?.for_what ?? null,
        note: text("note"),
        ...(kinds && {
          general: place === "general",
          // A general note keeps its kind, for when it goes back to the history.
          type: kind !== CUSTOM ? kind : "note",
          label: kind === CUSTOM ? (text("label") ?? edit?.label ?? null) : null,
        }),
      };
      await save(fields, edit?.id ?? null);
      clearForm();
      await load();
      onChange?.();
      setView("history");
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  // e.g. "เพิ่ม - การชำระ - 4/10/2026 - สำหรับ - ค่าธรรมเนียม"
  const line = (n: NoteEntry) =>
    n.action || n.subject || n.seq || n.on_date
      ? [
          n.action && t(ACTIONS[n.action]),
          n.subject && t(SUBJECTS[n.subject] ?? n.subject),
          n.seq && `${t("seq")} ${n.seq}`,
          n.on_date && formatDate(n.on_date),
          ...(n.for_what ? [t("note_for"), n.for_what] : []),
        ]
          .filter(Boolean)
          .join(" - ")
      : null;
  const opened = notes.find((n) => n.id === openId);
  // A note picked while editing the list opens in the write form, filled in.
  const startEdit = (n: NoteEntry) => {
    setEdit(n);
    setAction(n.action ?? "");
    setSubject(n.subject ?? "");
    setShown({ action: !!n.action, subject: !!n.subject, date: !!(n.seq || n.on_date) });
    setPlace(n.general ? "general" : "history");
    setKind(n.label ? CUSTOM : (n.type ?? "note"));
    setFormKey((k) => k + 1);
    setEditing(false);
    setView("write");
  };
  // A note needs something to say: what was done to what, words, or both.
  const fixedPart = !!(action || subject);

  return (
    <div className="pay-history">
      <div className="note-head">
        <h1>{t("notes")}</h1>
        {(["write", "history"] as const).map((v) => (
          <button
            key={v}
            type="button"
            className={view === v ? "" : "ghost"}
            aria-pressed={view === v}
            onClick={() => {
              setView(v);
              setEditing(false);
              if (edit) clearForm();
            }}
          >
            {t(v === "write" ? "note_write" : "note_history")}
          </button>
        ))}
        {view === "history" && notes.length > 0 && (
          <button
            type="button"
            className="ghost note-edit icon-action"
            aria-pressed={editing}
            aria-label={t(editing ? "done" : "edit")}
            title={t(editing ? "done" : "edit")}
            onClick={() => setEditing(!editing)}
          >
            <Icon name={editing ? "check" : "edit"} size={15} />
          </button>
        )}
      </div>
      {view === "write" && (
        <ConfirmForm className="stack view-in" key={formKey} onSubmit={onSubmit}>
          {error && <p className="flash">{error}</p>}
          <label>
            {t("note_written_on")}
            <DateInput name="noted_on" defaultValue={edit?.noted_on ?? todayIso()} required />
          </label>
          {kinds && (
            <div className="button-field" role="group" aria-label={t("note_place")}>
              {t("note_place")}
              <div className="note-toggles">
                {(["history", "general"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={place === v ? "" : "ghost"}
                    aria-pressed={place === v}
                    onClick={() => setPlace(v)}
                  >
                    {t(v === "history" ? "note_place_history" : "note_place_general")}
                  </button>
                ))}
              </div>
            </div>
          )}
          {/* Into the history, a note takes a kind there, as one added from it does. */}
          {kinds && place === "history" && (
            <label>
              {t("note_kind")}
              <Select
                value={kind}
                onChange={setKind}
                options={[...kinds, CUSTOM].map((v) => ({
                  value: v,
                  label: t(v === CUSTOM ? "type_custom" : v),
                }))}
              />
            </label>
          )}
          {kinds && place === "history" && kind === CUSTOM && (
            <label>
              {t("type_custom_name")}
              {/* Spaces alone pass required, then trim to nothing and save as a plain note. */}
              <input name="label" defaultValue={edit?.label ?? ""} required pattern=".*\S.*" />
            </label>
          )}
          <label>
            {t("note_title")}
            <input name="title" defaultValue={edit?.title ?? ""} />
          </label>
          {/* What was done, to what, and which one: each added on its own. */}
          {pins && (
            <div className="note-toggles">
              {(["action", "subject", "date"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className="ghost"
                  aria-expanded={shown[f]}
                  onClick={() => {
                    setShown({ ...shown, [f]: !shown[f] });
                    if (f === "action") setAction("");
                    if (f === "subject") setSubject("");
                  }}
                >
                  <Icon name={shown[f] ? "minus" : "plus"} size={14} />
                  {t(TOGGLE_LABEL[f === "date" && bySeq ? "seq" : f])}
                </button>
              ))}
            </div>
          )}
          {shown.action && (
            <label>
              {t("note_action")}
              <Select
                name="action"
                value={action}
                onChange={setAction}
                // A blank first, so a note can go back to words only.
                options={[
                  { value: "", label: "—" },
                  ...(Object.keys(ACTIONS) as NoteAction[]).map((a) => ({
                    value: a,
                    label: t(ACTIONS[a]),
                  })),
                ]}
              />
            </label>
          )}
          {shown.subject && (
            <label>
              {t("note_subject")}
              <Select
                name="subject"
                value={subject}
                onChange={setSubject}
                options={[
                  { value: "", label: "—" },
                  ...Object.keys(SUBJECTS).map((s) => ({ value: s, label: t(SUBJECTS[s]) })),
                ]}
              />
            </label>
          )}
          {/* The field below belongs to the item above it. */}
          {shown.subject && shown.date && (
            <span className="note-link" aria-hidden="true">
              <Icon name="arrowDown" size={14} />
            </span>
          )}
          {shown.date && (
            <>
              {bySeq ? (
                <label>
                  {t("seq")}
                  <Select
                    name="seq"
                    defaultValue={edit?.seq ? String(edit.seq) : undefined}
                    options={seqs.map((n) => ({ value: String(n), label: String(n) }))}
                  />
                </label>
              ) : byDownDate && downDates.length > 0 ? (
                <label>
                  {t("note_of_date")}
                  <Select
                    name="on_date"
                    defaultValue={edit?.on_date ?? undefined}
                    options={downDates.map((d) => ({ value: d, label: formatDate(d) }))}
                  />
                </label>
              ) : (
                <label>
                  {t("note_of_date")}
                  <DateInput name="on_date" defaultValue={edit?.on_date ?? ""} />
                </label>
              )}
            </>
          )}
          <label>
            {t("note")}
            <textarea
              name="note"
              rows={3}
              required={!fixedPart}
              defaultValue={edit?.note ?? ""}
              // Spaces alone would pass required, then save as a note with no words.
              onChange={(event) => {
                if (!event.target.value.trim()) event.target.value = "";
              }}
            />
          </label>
          <div className="toolbar">
            <button type="submit" disabled={busy}>
              {t("save")}
            </button>
            {edit && (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  clearForm();
                  setView("history");
                }}
              >
                {t("cancel")}
              </button>
            )}
          </div>
        </ConfirmForm>
      )}

      {view === "history" && notes.length === 0 && <p className="view-in">{t("no_notes")}</p>}
      {view === "history" && (
        <ul className="note-list view-in">
          {notes.map((n) => (
            <li key={n.id}>
              <span className="note-date">{formatDate(n.noted_on)}</span>
              {/* The list shows titles only; the rest opens on a click. A note
                  without a title goes by its first line instead. */}
              <button type="button" className="note-open" onClick={() => (editing ? startEdit(n) : setOpenId(n.id))}>
                {n.title ?? line(n) ?? n.note}
              </button>
              {/* Where it is kept: in the page's history, or only here. */}
              {kinds && (
                <span className={`tag note-place${n.general ? "" : " in-history"}`}>
                  {t(n.general ? "note_place_general" : "note_place_history")}
                </span>
              )}
              {editing && (
                <ConfirmButton
                  question={t("confirm_delete_note")}
                  className="icon-action danger"
                  ariaLabel={t("delete")}
                  confirmLabel={t("delete")}
                  disabled={busy}
                  onConfirm={async () => {
                    await remove(n.id);
                    await load();
                    onChange?.();
                  }}
                >
                  <Icon name="trash" size={14} />
                </ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {opened && (
        <Modal onClose={() => setOpenId(null)}>
          <h2>{opened.title ?? t("notes")}</h2>
          <p className="note-date">{formatDate(opened.noted_on)}</p>
          {line(opened) && <p className="note-fixed">{line(opened)}</p>}
          {opened.note && <p className="note-body">{opened.note}</p>}
        </Modal>
      )}
    </div>
  );
}
