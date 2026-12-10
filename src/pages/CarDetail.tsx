import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../errors";
import { Link, useNavigate, useParams } from "react-router-dom";

import BackButton from "../BackButton";
import RowLink from "../RowLink";
import { useChains } from "../chains";
import Timeline from "../Timeline";
import Modal from "../Modal";
import NotesDrawer from "../NotesDrawer";
import ConfirmButton from "../ConfirmButton";
import CopyPill from "../CopyPill";
import Icon from "../Icon";
import CarForm from "./CarForm";
import { useApp } from "../context";
import { formatDate } from "../dates";
import {
  carNotes,
  saveCarNote,
  carContracts,
  carEvents,
  deleteCar,
  deleteCarEvent,
  getCar,
  setCarEvent,
  type Car,
  type CarEvent,
  type ContractRow,
} from "../db";
import { formatBaht, todayIso } from "../money";

// The kinds of history entry staff can write by hand, from the notes drawer,
// or change an entry to in the history.
const CAR_KINDS = ["note", "acquired", "sold", "repossessed"];

export default function CarDetail() {
  const { db, t } = useApp();
  const navigate = useNavigate();
  const carId = Number(useParams().id);
  // undefined while loading, null when there is no such car.
  const [car, setCar] = useState<Car | null | undefined>();
  const [events, setEvents] = useState<CarEvent[]>([]);
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const { rows, toggle } = useChains(contracts);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  // The same count the drawer lists, general notes included.
  const [noteCount, setNoteCount] = useState(0);
  // Bumped when the history beside the notes drawer changes, so it reads again.
  const [notesStamp, setNotesStamp] = useState(0);

  const load = useCallback(async () => {
    setCar((await getCar(db, carId)) ?? null);
    setEvents(await carEvents(db, carId));
    setContracts(await carContracts(db, carId));
    setNoteCount((await carNotes(db, carId)).length);
  }, [db, carId]);

  useEffect(() => {
    load();
  }, [load]);

  /** Who signed a contract, for a timeline that names people rather than ids. */
  const signer = (contractId: number) => {
    const row = contracts.find((c) => c.id === contractId);
    return row?.first_name ? `${row.first_name} ${row.last_name ?? ""}`.trim() : null;
  };

  if (car === undefined) return <p>{t("loading")}</p>;
  if (car === null) return <p>{t("not_found")}</p>;

  return (
    <>
      <div className="pagehead record">
        <BackButton />
        <h1>
          {car.brand} {car.series ?? ""} {car.model_year ?? ""}
        </h1>
        <span className="actions">
          <button type="button" className="ghost" onClick={() => setNotesOpen(true)}>
            <Icon name="note" size={15} />
            {t("notes")}
            {noteCount > 0 && <span className="note-count">{noteCount}</span>}
          </button>
          <button
            type="button"
            className="ghost icon-action"
            onClick={() => setEditing(true)}
            aria-label={t("edit")}
            title={t("edit")}
          >
            <Icon name="edit" size={16} />
          </button>
          <ConfirmButton
            question={t("confirm_delete_car")}
            className="icon-action danger"
            ariaLabel={t("delete")}
            confirmLabel={t("delete")}
            onConfirm={async () => {
              try {
                await deleteCar(db, car.id);
                navigate("/cars");
              } catch (e) {
                setError(errorMessage(e, t));
              }
            }}
          >
            <Icon name="trash" size={16} />
          </ConfirmButton>
        </span>
      </div>
      <div className="subhead">
        <span className={`tag ${car.status}`}>{t(car.status)}</span>
      </div>
      {editing && <CarForm onClose={() => setEditing(false)} onSaved={load} />}
      {error && <p className="flash">{error}</p>}
      <dl className="facts">
        <div>
          <dt>{t("plate_number")}</dt>
          <dd>
            {car.plate_number ? <CopyPill value={car.plate_number} className="plate-badge" /> : "-"}
          </dd>
        </div>
        <div>
          <dt>{t("color")}</dt>
          <dd className="text">{car.color ?? "-"}</dd>
        </div>
        <div>
          <dt>{t("mileage")}</dt>
          <dd>
            {car.mileage != null
              ? `${car.mileage.toLocaleString("en-US")} ${t(car.mileage_unit)}`
              : "-"}
          </dd>
        </div>
        {/* An insurance that has run out is worth seeing at a glance. */}
        <div className={car.insurance_expires_on && car.insurance_expires_on < todayIso() ? "owing" : ""}>
          <dt>{t("insurance_expires_on")}</dt>
          <dd>{car.insurance_expires_on ? formatDate(car.insurance_expires_on) : "-"}</dd>
        </div>
      </dl>

      <h2>{t("contracts")}</h2>
      <table>
        <thead>
          <tr>
            <th>{t("client")}</th>
            <th className="num">{t("installment_amount")}</th>
            <th>{t("status")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ contract: c, times, index, ordinal, open, className }) => (
            <RowLink key={c.id} to={`/contracts/${c.id}`} className={className}>
              <td>
                {/* The rows under the newest one are what it replaced. */}
                {index > 0 && (
                  <span className="chained" aria-hidden="true">
                    <Icon name="branch" size={14} />{" "}
                  </span>
                )}
                <Link to={`/contracts/${c.id}`}>
                  {c.first_name} {c.last_name}
                </Link>
                {/* Which of the deal's contracts this row is, counting from the
                    first one signed. */}
                {index > 0 && (
                  <small className="ordinal">
                    {t("contract_no")} {ordinal}
                  </small>
                )}
                {/* Refinanced deals read as one contract until asked to open. */}
                {times > 1 && index === 0 && (
                  <button type="button" className="chain-toggle" onClick={() => toggle(c.id)}>
                    {t("refinance")} ×{times - 1}{" "}
                    <span className={`caret${open ? " on" : ""}`} aria-hidden="true">
                      <Icon name="right" size={13} />
                    </span>
                  </button>
                )}
              </td>
              <td className="num">{formatBaht(c.installment_amount)}</td>
              <td>
                <span className={`tag ${c.status}`}>{t(c.status)}</span>
              </td>
            </RowLink>
          ))}
          {contracts.length === 0 && (
            <tr>
              <td colSpan={3}>{t("none_yet")}</td>
            </tr>
          )}
        </tbody>
      </table>

      <Timeline
        title={t("timeline")}
        entries={events}
        contractLabel={signer}
        // What happens to a car outside a contract can be logged by hand;
        // contract events are written by the contract itself.
        addTypes={CAR_KINDS}
        onSave={async (id, date, note, type, label) => {
          await setCarEvent(db, id, date, note, type, label);
          await load();
          setNotesStamp((n) => n + 1);
        }}
        onDelete={async (id) => {
          await deleteCarEvent(db, id);
          await load();
          setNotesStamp((n) => n + 1);
        }}
      />

      {notesOpen && (
        <Modal
          className="drawer"
          onClose={() => {
            setNotesOpen(false);
            load();
          }}
        >
          <NotesDrawer
            load={() => carNotes(db, carId)}
            save={(f, id) => saveCarNote(db, carId, f, id)}
            kinds={CAR_KINDS}
            onChange={load}
            stamp={notesStamp}
            remove={(id) => deleteCarEvent(db, id)}
          />
        </Modal>
      )}
    </>
  );
}
