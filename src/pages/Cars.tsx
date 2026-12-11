import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import ImportDialog from "../ImportDialog";
import CarForm from "./CarForm";
import RowLink from "../RowLink";
import { useApp } from "../context";
import { listCars, type Car } from "../db";
import Icon from "../Icon";
import CopyPill from "../CopyPill";
import { SlidingPill } from "../SlidingIndicator";

const STATUSES = ["available", "on_contract", "sold", "repossessed"] as const;

export default function Cars() {
  const { db, t, lang } = useApp();
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);
  const [status, setStatus] = useState("");
  const [cars, setCars] = useState<Car[]>([]);
  const filterSegRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listCars(db, status || undefined, query || undefined).then(setCars);
  }, [db, status, query, reload]);

  return (
    <>
      <div className="pagehead">
        <h1>{t("cars")}</h1>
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
        <div className="seg-group" ref={filterSegRef} role="tablist" aria-label={t("status")}>
          <SlidingPill containerRef={filterSegRef} activeKey={`${status}:${lang}`} />
          <button
            type="button"
            role="tab"
            aria-selected={status === ""}
            className={`seg-btn${status === "" ? " on" : ""}`}
            onClick={() => setStatus("")}
          >
            {t("all")}
          </button>
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={status === s}
              className={`seg-btn${status === s ? " on" : ""}`}
              onClick={() => setStatus(s)}
            >
              {t(s)}
            </button>
          ))}
        </div>
        <span className="toolbar-count">
          {cars.length} {t("cars")}
        </span>
      </div>
      <div className="scroll page">
        <table>
          <thead>
            <tr>
              <th>{t("brand")}</th>
              <th>{t("series")}</th>
              <th>{t("color")}</th>
              <th>{t("model_year")}</th>
              <th>{t("plate_number")}</th>
              <th>{t("status")}</th>
            </tr>
          </thead>
          <tbody>
            {cars.map((c) => (
              <RowLink key={c.id} to={`/cars/${c.id}`}>
                <td>
                  <Link to={`/cars/${c.id}`}>{c.brand}</Link>
                </td>
                <td>{c.series ?? ""}</td>
                <td>{c.color ?? ""}</td>
                <td>{c.model_year ?? ""}</td>
                <td>
                  {c.plate_number ? <CopyPill value={c.plate_number} className="plate-badge" /> : ""}
                </td>
                <td>
                  <span className={`tag ${c.status}`}>{t(c.status)}</span>
                </td>
              </RowLink>
            ))}
            {cars.length === 0 && (
              <tr>
                <td colSpan={6}>{query || status ? t("no_results") : t("none_yet")}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {adding && <CarForm onClose={() => setAdding(false)} />}
      {importing && (
        <ImportDialog
          kind="cars"
          onClose={() => setImporting(false)}
          onImported={() => setReload(reload + 1)}
        />
      )}
    </>
  );
}
