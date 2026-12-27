import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../errors";
import { Link, useNavigate, useParams } from "react-router-dom";

import BackButton from "../BackButton";
import RowLink from "../RowLink";
import SaleTable from "../SaleTable";
import { useChains } from "../chains";
import Timeline from "../Timeline";
import Modal from "../Modal";
import NotesDrawer from "../NotesDrawer";
import ConfirmButton from "../ConfirmButton";
import CopyPill from "../CopyPill";
import Icon from "../Icon";
import ClientForm from "./ClientForm";
import { useApp } from "../context";
import { phoneList } from "../phone";
import {
  clientNotes,
  coSignedEvents,
  saveClientNote,
  clientContracts,
  clientEvents,
  deleteClient,
  deleteClientEvent,
  getClient,
  listSales,
  saleEvents,
  setClientEvent,
  type Client,
  type ClientEvent,
  type ContractRow,
  type Sale,
} from "../db";
import { formatBaht } from "../money";

// The kinds of history entry staff can write by hand, from the notes drawer,
// or change an entry to in the history.
const CLIENT_KINDS = ["note", "contract_started", "contract_completed", "repossessed", "refinanced"];

export default function ClientDetail() {
  const { db, t } = useApp();
  const navigate = useNavigate();
  const clientId = Number(useParams().id);
  // undefined while loading, null when there is no such client.
  const [client, setClient] = useState<Client | null | undefined>();
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const { rows, toggle } = useChains(contracts);
  const [sales, setSales] = useState<Sale[]>([]);
  const [events, setEvents] = useState<ClientEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  // The same count the drawer lists, general notes included.
  const [noteCount, setNoteCount] = useState(0);
  // Bumped when the history beside the notes drawer changes, so it reads again.
  const [notesStamp, setNotesStamp] = useState(0);

  const load = useCallback(async () => {
    setClient((await getClient(db, clientId)) ?? null);
    setContracts(await clientContracts(db, clientId));
    setSales(await listSales(db, { client_id: clientId }));
    // Co-signing is kept on the contract, not in the history; it is read in
    // beside it, in date order. History entries carry no time of day, so on
    // the same day the signing goes first: it comes before what is noted
    // about it (a stable sort keeps the history's own order).
    const all = [
      ...(await coSignedEvents(db, clientId)),
      ...(await saleEvents(db, clientId)),
      ...(await clientEvents(db, clientId)),
    ];
    setEvents(all.sort((a, b) => a.event_date.localeCompare(b.event_date)));
    setNoteCount((await clientNotes(db, clientId)).length);
  }, [db, clientId]);

  useEffect(() => {
    load();
  }, [load]);

  /** Which car a contract is for, so the log names it rather than an id. */
  const subject = (contractId: number) => {
    const row = contracts.find((c) => c.id === contractId);
    return row?.brand ? `${row.brand} ${row.plate_number ?? ""}`.trim() : null;
  };

  /** The car behind a cash sale's line in the history. */
  const bought = (id: number) => {
    const sale = events.find((e) => e.id === id)?.sale;
    return (
      sale && (
        <Link to={`/sales/${sale.id}`}>{`${sale.brand} ${sale.plate_number ?? ""}`.trim()}</Link>
      )
    );
  };

  if (client === undefined) return <p>{t("loading")}</p>;
  if (client === null) return <p>{t("not_found")}</p>;

  return (
    <>
      <div className="pagehead record">
        <BackButton />
        <h1>
          {client.first_name} {client.last_name}
          {client.nickname ? ` (${client.nickname})` : ""}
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
            question={t("confirm_delete_client")}
            className="icon-action danger"
            ariaLabel={t("delete")}
            confirmLabel={t("delete")}
            onConfirm={async () => {
              try {
                await deleteClient(db, client.id);
                navigate("/clients");
              } catch (e) {
                setError(errorMessage(e, t));
              }
            }}
          >
            <Icon name="trash" size={16} />
          </ConfirmButton>
        </span>
      </div>
      {editing && <ClientForm onClose={() => setEditing(false)} onSaved={load} />}
      {error && <p className="flash">{error}</p>}
      <dl className="facts">
        {/* Either is enough. Both share a card, so the row stays at four. */}
        <div>
          <dt>{t(!client.passport_no ? "thai_id" : client.thai_id ? "thai_id_or_passport" : "passport_no")}</dt>
          {client.thai_id && <dd>{client.thai_id}</dd>}
          {client.passport_no && <dd className="passport">{client.passport_no}</dd>}
          {!client.thai_id && !client.passport_no && <dd>-</dd>}
        </div>
        <div>
          <dt>{t("phone")}</dt>
          <dd>
            <span className="copy-list">
              {/* By place: the same number can be saved twice. */}
              {phoneList(client.phone).map((phone, i) => (
                <CopyPill key={i} value={phone} />
              ))}
            </span>
            {!client.phone && "-"}
          </dd>
        </div>
        <div>
          <dt>{t("address")}</dt>
          <dd className="text">{client.address ?? "-"}</dd>
        </div>
        <div>
          <dt>{t("lo_work")}</dt>
          <dd className="text">{client.lo_work ?? "-"}</dd>
        </div>
      </dl>

      <h2>{t("contracts")}</h2>
      <table>
        <thead>
          <tr>
            <th>{t("car")}</th>
            <th>{t("plate_number")}</th>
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
                  {c.brand} {c.series ?? ""}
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
              <td>
                {c.plate_number ? <span className="plate-badge">{c.plate_number}</span> : ""}
              </td>
              <td className="num">{formatBaht(c.installment_amount)}</td>
              <td>
                <span className={`tag ${c.status}`}>{t(c.status)}</span>
              </td>
            </RowLink>
          ))}
          {contracts.length === 0 && (
            <tr>
              <td colSpan={4}>{t("none_yet")}</td>
            </tr>
          )}
        </tbody>
      </table>

      {sales.length > 0 && (
        <>
          <h2>{t("cash_sales")}</h2>
          <SaleTable sales={sales} of="client" />
        </>
      )}

      <Timeline
        title={t("history")}
        entries={events}
        contractLabel={subject}
        detail={bought}
        // The same kinds of entry a contract writes, for what happened
        // outside the app or before it was used.
        addTypes={CLIENT_KINDS}
        onSave={async (id, date, note, type, label) => {
          await setClientEvent(db, id, date, note, type, label);
          await load();
          setNotesStamp((n) => n + 1);
        }}
        onDelete={async (id) => {
          await deleteClientEvent(db, id);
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
            load={() => clientNotes(db, clientId)}
            save={(f, id) => saveClientNote(db, clientId, f, id)}
            kinds={CLIENT_KINDS}
            onChange={load}
            stamp={notesStamp}
            remove={(id) => deleteClientEvent(db, id)}
          />
        </Modal>
      )}
    </>
  );
}
