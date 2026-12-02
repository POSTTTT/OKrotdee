import { useCallback, useEffect, useState, type FormEvent } from "react";

import ConfirmButton from "../ConfirmButton";
import ConfirmForm from "../ConfirmForm";
import { useApp } from "../context";
import DateInput from "../DateInput";
import { formatDate } from "../dates";
import {
  addContractNote,
  contractNotes,
  deleteContractNote,
  type ContractNote,
  type NoteAction,
} from "../db";
import { todayIso } from "../money";
import Select from "../Select";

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
};

/**
 * A contract's notes in one place. A fixed note is put together from
 * dropdowns, so the same kind of change always reads the same way; a free
 * note is plain text.
 */
export default function ContractNotes({ contractId }: { contractId: number }) {
  const { db, t } = useApp();
  const [notes, setNotes] = useState<ContractNote[] | undefined>();
  const [kind, setKind] = useState<"fixed" | "free">("fixed");
  // Bumped after a save, to give the next note an empty form.
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  // Writing a note and reading the ones kept are two views of the drawer.
  const [view, setView] = useState<"write" | "history">("write");

  const load = useCallback(async () => setNotes(await contractNotes(db, contractId)), [db, contractId]);

  useEffect(() => {
    load();
  }, [load]);

  if (!notes) return <p>{t("loading")}</p>;

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => ((form.get(key) as string | null) ?? "").trim() || null;
    const fixed = kind === "fixed";
    setBusy(true);
    try {
      await addContractNote(db, contractId, {
        noted_on: text("noted_on") ?? todayIso(),
        action: fixed ? (text("action") as NoteAction) : null,
        subject: fixed ? text("subject") : null,
        times: fixed && text("times") ? Number(text("times")) : null,
        on_date: fixed ? text("on_date") : null,
        for_what: fixed ? text("for_what") : null,
        note: fixed ? null : text("note"),
      });
      setFormKey((k) => k + 1);
      await load();
      setView("history");
    } finally {
      setBusy(false);
    }
  };

  // e.g. "เพิ่ม - การชำระ - 4/10/2026 - สำหรับ - ค่าธรรมเนียม"
  const line = (n: ContractNote) =>
    n.action
      ? [
          t(ACTIONS[n.action]),
          n.subject && t(SUBJECTS[n.subject] ?? n.subject),
          n.times && `${n.times} ${t("times_unit")}`,
          n.on_date && formatDate(n.on_date),
          ...(n.for_what ? [t("note_for"), n.for_what] : []),
        ]
          .filter(Boolean)
          .join(" - ")
      : n.note;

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
            onClick={() => setView(v)}
          >
            {t(v === "write" ? "note_write" : "note_history")}
          </button>
        ))}
      </div>
      {view === "write" && (
        <ConfirmForm className="stack" key={formKey} onSubmit={onSubmit}>
          <label>
            {t("note_kind")}
            <Select
              value={kind}
              onChange={(v) => setKind(v as "fixed" | "free")}
              options={[
                { value: "fixed", label: t("note_fixed") },
                { value: "free", label: t("note_free") },
              ]}
            />
          </label>
          <label>
            {t("note_on_date")}
            <DateInput name="noted_on" defaultValue={todayIso()} required />
          </label>
          {kind === "fixed" ? (
            <>
              <label>
                {t("note_action")}
                <Select
                  name="action"
                  required
                  options={(Object.keys(ACTIONS) as NoteAction[]).map((a) => ({
                    value: a,
                    label: t(ACTIONS[a]),
                  }))}
                />
              </label>
              <label>
                {t("note_subject")}
                <Select
                  name="subject"
                  required
                  options={Object.keys(SUBJECTS).map((s) => ({ value: s, label: t(SUBJECTS[s]) }))}
                />
              </label>
              <label>
                {t("note_times")}
                <input name="times" type="number" min={1} step={1} />
              </label>
              <label>
                {t("note_on_date")}
                <DateInput name="on_date" />
              </label>
              <label>
                {t("note_for")}
                <input name="for_what" />
              </label>
            </>
          ) : (
            <label>
              {t("note")}
              <textarea name="note" rows={3} required />
            </label>
          )}
          <div className="toolbar">
            <button type="submit" disabled={busy}>
              {t("save")}
            </button>
          </div>
        </ConfirmForm>
      )}

      {view === "history" && notes.length === 0 && <p>{t("no_notes")}</p>}
      {view === "history" && (
        <ul className="note-list">
          {notes.map((n) => (
            <li key={n.id}>
              <span className="note-date">{formatDate(n.noted_on)}</span>
              <span className={n.action ? "note-fixed" : undefined}>{line(n)}</span>
              <ConfirmButton
                question={t("confirm_delete_note")}
                disabled={busy}
                onConfirm={async () => {
                  await deleteContractNote(db, n.id);
                  await load();
                }}
              >
                {t("delete")}
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
