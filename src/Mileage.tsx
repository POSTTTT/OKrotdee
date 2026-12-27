import { useState, type FormEvent } from "react";

import Modal from "./Modal";
import { useApp } from "./context";
import { addMileage, fillReturnMileage, type Car, type ContractRow, type MileageUnit } from "./db";
import { errorMessage } from "./errors";
import { mileage } from "./validate";

const REASONS = ["mileage_service", "mileage_inspection", "mileage_test_drive", "mileage_correction"];

const figure = (n: number) => n.toLocaleString("en-US");
export const readingText = (n: number, unit: string) => `${figure(n)} ${unit}`;

/** Whether what is typed can be saved; nothing typed can. */
export function validMileage(text: string): boolean {
  try {
    mileage(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The odometer from one reading to the next, with the distance between:
 * "42,100 → 48,200 km  +6,100 km".
 */
export function MileageRun({
  out,
  back,
  unit,
  skipped = false,
  plain = false,
  stacked = false,
}: {
  out: number | null | undefined;
  back?: number | null;
  unit: MileageUnit;
  skipped?: boolean;
  /** Readings that are not a car going out and coming back: no "Out" or "Back". */
  plain?: boolean;
  /** In a figure card: the distance under the readings, in words. */
  stacked?: boolean;
}) {
  const { t } = useApp();
  const u = t(unit);
  if (out == null && back == null) return <>{skipped ? t("mileage_skipped") : "-"}</>;
  if (out == null || back == null) {
    const only = readingText((out ?? back)!, u);
    return (
      <span className="mileage-run">
        {plain ? only : `${t(back == null ? "mileage_out_short" : "mileage_in_short")} ${only}`}
        {skipped && ` · ${t("mileage_skipped")}`}
      </span>
    );
  }
  const driven = back - out;
  const distance = `${driven < 0 ? "-" : "+"}${figure(Math.abs(driven))} ${u}`;
  return (
    <span className={`mileage-run${stacked ? " stacked" : ""}`}>
      <span>
        {figure(out)} → {readingText(back, u)}
      </span>
      <span className={`mileage-delta${driven < 0 ? " lower" : ""}`}>
        {stacked && driven >= 0 ? t("mileage_driven").replace("{distance}", distance) : distance}
      </span>
    </span>
  );
}

/** A box for an odometer reading that says, as it is typed, how far past the last one it is. */
export function MileageField({
  label,
  value,
  onChange,
  unit,
  last,
  sinceOut = false,
  optional = false,
  hint,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
  unit: MileageUnit;
  /** The reading to compare with. */
  last: number | null | undefined;
  /** `last` was read as the car went out with a client. */
  sinceOut?: boolean;
  optional?: boolean;
  hint?: string;
}) {
  const { t } = useApp();
  const u = t(unit);
  const valid = validMileage(value);
  const reading = valid ? mileage(value) : null;
  const delta = reading !== null && last != null ? reading - last : null;
  const say = (key: string) =>
    t(key)
      .replace("{delta}", figure(delta ?? 0))
      .replace("{last}", readingText(last ?? 0, u))
      .replace("{unit}", u);

  return (
    <div className="mileage-field">
      <label>
        <span>
          {label}
          {optional && <small className="muted">{t("optional")}</small>}
        </span>
        <span className="input-affix">
          <input
            inputMode="numeric"
            autoComplete="off"
            aria-invalid={!valid}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
          <span className="affix-trail" aria-hidden="true">
            {u}
          </span>
        </span>
      </label>
      {sinceOut && last != null && (
        <p>
          {t("mileage_out")}: {readingText(last, u)}
        </p>
      )}
      <div aria-live="polite">
        {!valid && <p className="lower">{t("err_mileage")}</p>}
        {delta !== null && delta > 0 && (
          <p className="further">{say(sinceOut ? "mileage_plus_client" : "mileage_plus")}</p>
        )}
        {delta === 0 && sinceOut && <p>{t("mileage_same")}</p>}
        {delta !== null && delta < 0 && (
          <p className="lower">{say(sinceOut ? "mileage_lower_out" : "mileage_lower")}</p>
        )}
      </div>
      {hint && <p>{hint}</p>}
    </div>
  );
}

/**
 * Record the odometer now, with a reason; or, given a contract, the reading
 * left out when its car came back.
 */
export function MileageDialog({
  car,
  contract,
  onClose,
  onSaved,
}: {
  car: Car;
  contract?: ContractRow;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { db, t } = useApp();
  const [text, setText] = useState(
    !contract && car.mileage != null ? figure(car.mileage) : "",
  );
  const [reason, setReason] = useState(REASONS[0]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const reading = mileage(text);
      if (reading === null) return;
      if (contract) await fillReturnMileage(db, contract.id, reading);
      // Written in the language in use, like a note typed by hand.
      else await addMileage(db, car.id, reading, [t(reason), note.trim()].filter(Boolean).join(": "));
      await onSaved();
      onClose();
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} className="mileage-dialog">
      <h2>{t("update_mileage")}</h2>
      {error && <p className="flash">{error}</p>}
      <form className="form-shell" onSubmit={save}>
        <MileageField
          label={t(contract ? "mileage_return" : "mileage_new")}
          value={text}
          onChange={setText}
          unit={car.mileage_unit}
          last={contract ? (contract.mileage_out ?? car.mileage) : car.mileage}
          sinceOut={contract?.mileage_out != null}
        />
        {!contract && (
          <>
            <div className="field">
              <span>{t("mileage_reason")}</span>
              <div className="quick-chips" role="group" aria-label={t("mileage_reason")}>
                {REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`quick-chip${r === reason ? " on" : ""}`}
                    aria-pressed={r === reason}
                    onClick={() => setReason(r)}
                  >
                    {t(r)}
                  </button>
                ))}
              </div>
            </div>
            <label>
              <span>
                {t("mileage_note")}
                <small className="muted">{t("optional")}</small>
              </span>
              <input
                value={note}
                placeholder={t("mileage_note_example")}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          </>
        )}
        <div className="form-end">
          <button type="button" className="ghost" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" disabled={busy || !text.trim() || !validMileage(text)}>
            {t("save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
