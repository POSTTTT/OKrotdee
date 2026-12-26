import { useEffect, useRef, useState, type FormEvent } from "react";
import ConfirmForm from "../ConfirmForm";
import { errorMessage } from "../errors";
import { Link, useNavigate, useParams } from "react-router-dom";

import BackButton from "../BackButton";
import Modal from "../Modal";
import { useApp } from "../context";
import {
  createClient,
  getClient,
  listClients,
  similarClients,
  updateClient,
  type Client,
} from "../db";
import { passportNo, thaiId, ValidationError } from "../validate";
import Icon from "../Icon";

/**
 * Given onClose, renders as a dialog: adding over the list, or editing over
 * the client's page (onSaved then reloads it). Without, edits on its own page.
 */
export default function ClientForm({
  onClose,
  onSaved,
}: {
  onClose?: () => void;
  onSaved?: () => void;
}) {
  const { db, t } = useApp();
  const navigate = useNavigate();
  const { id } = useParams();
  const clientId = id ? Number(id) : null;

  // undefined while it is read; null when there is no such client.
  const [client, setClient] = useState<Client | null | undefined>(undefined);
  // A client often answers on two or three numbers. They are kept one per
  // line in the same column, so search still matches any of them.
  const [phones, setPhones] = useState<string[]>([""]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Clients this one may duplicate, shown until staff save anyway.
  const [similar, setSimilar] = useState<Client[]>([]);
  const saveAnyway = useRef(false);

  useEffect(() => {
    if (clientId)
      getClient(db, clientId).then((c) => {
        setClient(c ?? null);
        setPhones(c?.phone ? c.phone.split("\n") : [""]);
      });
  }, [db, clientId]);

  // Read and checked before the save is confirmed, and again when it is made.
  const readFields = (element: HTMLFormElement) => {
    const form = new FormData(element);
    const value = (key: string) => ((form.get(key) as string) ?? "").trim() || null;
    const first_name = value("first_name");
    const last_name = value("last_name");
    if (!first_name || !last_name) {
      throw new ValidationError("err_name_required");
    }
    const idText = value("thai_id");
    const passportText = value("passport_no");
    return {
      first_name,
      last_name,
      nickname: value("nickname"),
      // An ID already on file is kept as it is: one saved by an older
      // version must not stop the staff correcting a phone number.
      thai_id: !idText ? null : idText === client?.thai_id ? idText : thaiId(idText),
      passport_no: passportText && passportNo(passportText),
      phone:
        form
          .getAll("phone")
          .map((p) => String(p).trim())
          .filter(Boolean)
          .join("\n") || null,
      address: value("address"),
      lo_work: value("lo_work"),
      // Not on the form; carried through so an edit does not erase what an
      // older version of the form recorded.
      note: client?.note ?? null,
    };
  };

  // A wrong Thai ID or a likely duplicate is shown before the question is put.
  const check = async (element: HTMLFormElement) => {
    setError(null);
    try {
      const found = similarClients(await listClients(db), readFields(element), clientId);
      setSimilar(found);
      return found.length === 0;
    } catch (e) {
      setError(errorMessage(e, t));
      return false;
    }
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Cleared at once: kept after a failed save, it would skip both the
    // duplicate check and the question on the next try.
    saveAnyway.current = false;
    setError(null);
    setBusy(true);
    try {
      const fields = readFields(event.currentTarget);
      if (clientId) {
        await updateClient(db, clientId, fields);
        if (onClose) {
          onSaved?.();
          onClose();
        } else navigate(`/clients/${clientId}`);
      } else {
        const newId = await createClient(db, fields);
        navigate(`/clients/${newId}`);
      }
    } catch (e) {
      setError(errorMessage(String(e).includes("UNIQUE") ? "err_thai_id_taken" : e, t));
    } finally {
      setBusy(false);
    }
  };

  // A link to a client that isn't there must not open an empty form to save.
  if (clientId && client === undefined) return <p>{t("loading")}</p>;
  if (clientId && client === null) return <p>{t("not_found")}</p>;

  const body = (
    <>
      <div className="pagehead">
        {!onClose && <BackButton />}
        <h1>{onClose && !clientId ? t("add_client") : onClose ? t("edit") : t("clients")}</h1>
      </div>
      {error && <p className="flash">{error}</p>}
      <ConfirmForm
        // "Save anyway" already answers the question.
        skip={() => saveAnyway.current}
        check={check}
        className="form-shell"
        key={client?.id ?? "new"}
        onSubmit={onSubmit}
        // The list was found for what was typed before; after an edit the
        // next save checks again and asks again, Enter included.
        onInput={() => {
          saveAnyway.current = false;
          if (similar.length > 0) setSimilar([]);
        }}
      >
        <div className="form-card">
          <section className="form-section">
            <div className="form-section-title">{t("section_client")}</div>
            <div className="form-grid">
              <label className="span-6">
                <span>
                  {t("first_name")}
                  <span className="req" aria-hidden="true">*</span>
                </span>
                <input name="first_name" defaultValue={client?.first_name ?? ""} required />
              </label>
              <label className="span-6">
                <span>
                  {t("last_name")}
                  <span className="req" aria-hidden="true">*</span>
                </span>
                <input name="last_name" defaultValue={client?.last_name ?? ""} required />
              </label>
              <label className="span-4">
                <span>{t("nickname")}</span>
                <input name="nickname" defaultValue={client?.nickname ?? ""} />
              </label>
              <label className="span-4">
                <span>{t("thai_id")}</span>
                <input
                  name="thai_id"
                  className="mono-input"
                  inputMode="numeric"
                  defaultValue={client?.thai_id ?? ""}
                />
              </label>
              <label className="span-4">
                <span>{t("passport_no")}</span>
                <input
                  name="passport_no"
                  className="mono-input"
                  autoComplete="off"
                  spellCheck={false}
                  defaultValue={client?.passport_no ?? ""}
                />
              </label>
              <div className="field span-12 phone-field">
                <span className="field-head">
                  <span>{t("phone")}</span>
                  <button
                    type="button"
                    className="ghost add-more"
                    onClick={() => setPhones([...phones, ""])}
                  >
                    <Icon name="plus" size={13} />
                    {t("phone")}
                  </button>
                </span>
                <div className={phones.length > 1 ? "phone-grid multi" : "phone-grid"}>
                  {phones.map((phone, index) => (
                    <span className="repeat" key={index}>
                      <input
                        name="phone"
                        type="tel"
                        inputMode="tel"
                        aria-label={t("phone")}
                        value={phone}
                        onChange={(e) =>
                          setPhones(phones.map((p, i) => (i === index ? e.target.value : p)))
                        }
                      />
                      {phones.length > 1 && (
                        <button
                          type="button"
                          className="ghost remove-row"
                          onClick={() => setPhones(phones.filter((_, i) => i !== index))}
                          aria-label={t("delete")}
                        >
                          <Icon name="x" size={14} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="form-section">
            <div className="form-section-title">{t("section_locations")}</div>
            <div className="form-grid">
              <label className="span-6">
                <span>{t("address")}</span>
                <textarea name="address" rows={3} defaultValue={client?.address ?? ""} />
              </label>
              <label className="span-6">
                <span>{t("lo_work")}</span>
                <textarea name="lo_work" rows={3} defaultValue={client?.lo_work ?? ""} />
              </label>
            </div>
          </section>

          {similar.length > 0 && (
            <div className="flash duplicate">
              <p>{t("dup_client")}</p>
              <ul>
                {similar.map((c) => (
                  <li key={c.id}>
                    <Link to={`/clients/${c.id}`}>
                      {c.first_name} {c.last_name}
                      {c.nickname && ` (${c.nickname})`}
                    </Link>
                    {c.phone && <small>{c.phone.split("\n").join(", ")}</small>}
                    {c.passport_no && (
                      <small>
                        {t("passport_no")} {c.passport_no}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="form-end">
            {onClose && (
              <button type="button" className="ghost" onClick={onClose}>
                {t("cancel")}
              </button>
            )}
            {similar.length > 0 ? (
              <button type="submit" disabled={busy} onClick={() => (saveAnyway.current = true)}>
                {t("save_anyway")}
              </button>
            ) : (
              <button type="submit" disabled={busy}>
                {t("save")}
              </button>
            )}
          </div>
        </div>
      </ConfirmForm>
    </>
  );
  return onClose ? <Modal onClose={onClose}>{body}</Modal> : body;
}
