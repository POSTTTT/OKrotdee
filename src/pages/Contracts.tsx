import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../errors";
import { Link } from "react-router-dom";

import RowLink from "../RowLink";
import { MiniTicks } from "../TickBar";
import { useChains } from "../chains";
import ConfirmButton from "../ConfirmButton";
import CopyPill from "../CopyPill";
import { SlidingPill } from "../SlidingIndicator";
import { useApp } from "../context";
import {
  contractProgress,
  deleteContract,
  listContracts,
  type ContractProgress,
  type ContractRow,
} from "../db";
import { formatBaht, todayIso } from "../money";
import Icon from "../Icon";

const STATUSES = ["active", "completed", "repossessed", "cancelled", "refinanced"] as const;

export default function Contracts() {
  const { db, t, lang } = useApp();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [progress, setProgress] = useState<Map<number, ContractProgress>>(new Map());
  // A delete that quietly does nothing is worse than one that says why.
  const [error, setError] = useState<string | null>(null);
  const filterSegRef = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contracts;
    return contracts.filter((c) =>
      `${c.first_name} ${c.last_name} ${c.brand} ${c.series ?? ""} ${c.plate_number ?? ""}`
        .toLowerCase()
        .includes(q),
    );
  }, [contracts, query]);
  const { rows, toggle } = useChains(filtered);

  useEffect(() => {
    Promise.all([listContracts(db, status || undefined), contractProgress(db, todayIso())]).then(
      ([list, map]) => {
        setContracts(list);
        setProgress(map);
      },
    );
  }, [db, status]);

  return (
    <>
      <div className="pagehead">
        <h1>{t("contracts")}</h1>
        <span className="actions">
          <Link className="button" to="/contracts/new">
            <Icon name="plus" />
            {t("new")}
          </Link>
        </span>
      </div>
      {error && <p className="flash alarm">{error}</p>}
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
          {rows.length} {t("contracts")}
        </span>
      </div>
      <div className="scroll page">
        <table>
          <thead>
            <tr>
              <th>{t("client")}</th>
              <th>{t("car")}</th>
              <th>{t("plate_number")}</th>
              <th>{t("progress")}</th>
              <th className="num">{t("installment_amount")}</th>
              <th>{t("status")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ contract: c, times, index, ordinal, open, className }) => {
              const prog = progress.get(c.id);
              return (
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
                  <td>
                    {c.brand} {c.series ?? ""}
                  </td>
                  <td>
                    {c.plate_number ? <CopyPill value={c.plate_number} className="plate-badge" /> : ""}
                  </td>
                  <td>
                    <MiniTicks
                      paid={prog?.paid ?? 0}
                      overdue={prog?.overdue ?? 0}
                      total={prog?.total || c.installment_count}
                    />
                  </td>
                  <td className="num">{formatBaht(c.installment_amount)}</td>
                  <td>
                    <span className={`tag ${c.status}`}>{t(c.status)}</span>
                  </td>
                  <td className="row-actions">
                    <ConfirmButton
                      question={t("confirm_delete_contract")}
                      className="icon-action danger"
                      ariaLabel={t("delete")}
                      confirmLabel={t("delete")}
                      onConfirm={async () => {
                        setError(null);
                        try {
                          await deleteContract(db, c.id);
                        } catch (e) {
                          setError(errorMessage(e, t));
                        }
                        const [list, map] = await Promise.all([
                          listContracts(db, status || undefined),
                          contractProgress(db, todayIso()),
                        ]);
                        setContracts(list);
                        setProgress(map);
                      }}
                    >
                      <Icon name="trash" size={15} />
                    </ConfirmButton>
                  </td>
                </RowLink>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7}>{query ? t("no_results") : t("none_yet")}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
