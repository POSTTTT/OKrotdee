import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import ImportDialog from "../ImportDialog";
import ClientForm from "./ClientForm";
import RowLink from "../RowLink";
import { useApp } from "../context";
import { phoneList } from "../phone";
import { listClients, type Client } from "../db";
import Icon from "../Icon";
import CopyPill from "../CopyPill";

export default function Clients() {
  const { db, t } = useApp();
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);
  const [clients, setClients] = useState<Client[]>([]);

  useEffect(() => {
    listClients(db, query).then(setClients);
  }, [db, query, reload]);

  return (
    <>
      <div className="pagehead">
        <h1>{t("clients")}</h1>
        <span className="actions">
          <button className="ghost" onClick={() => setImporting(true)}>
            <Icon name="upload" size={15} />
            {t("import")}
          </button>
          <button onClick={() => setAdding(true)}>
            <Icon name="plus" />
            {t("new")}
          </button>
        </span>
      </div>
      <div className="toolbar">
        <span className="search-wrap">
          <input
            name="q"
            value={query}
            placeholder={t("search")}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              aria-label={t("clear")}
              onClick={() => setQuery("")}
            >
              <Icon name="x" size={14} />
            </button>
          )}
        </span>
        <span className="toolbar-count">
          {clients.length} {t("clients")}
        </span>
      </div>
      <div className="scroll page">
        <table>
          <thead>
            <tr>
              <th>{t("first_name")}</th>
              <th>{t("last_name")}</th>
              <th>{t("phone")}</th>
              <th>{t("nickname")}</th>
              <th>{t("thai_id_or_passport")}</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => (
              <RowLink key={c.id} to={`/clients/${c.id}`}>
                <td>
                  <Link to={`/clients/${c.id}`}>{c.first_name}</Link>
                </td>
                <td>{c.last_name}</td>
                <td>
                  <span className="copy-list">
                    {/* By place: the same number can be saved twice. */}
                    {phoneList(c.phone).map((num, i) => (
                      <CopyPill key={i} value={num} />
                    ))}
                  </span>
                </td>
                <td>{c.nickname ?? ""}</td>
                <td>{[c.thai_id, c.passport_no].filter(Boolean).join(" / ")}</td>
              </RowLink>
            ))}
            {clients.length === 0 && (
              <tr>
                <td colSpan={5}>{query ? t("no_results") : t("none_yet")}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {adding && <ClientForm onClose={() => setAdding(false)} />}
      {importing && (
        <ImportDialog
          kind="clients"
          onClose={() => setImporting(false)}
          onImported={() => setReload(reload + 1)}
        />
      )}
    </>
  );
}
