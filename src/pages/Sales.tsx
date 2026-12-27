import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import ConfirmButton from "../ConfirmButton";
import Icon from "../Icon";
import SaleTable from "../SaleTable";
import { useApp } from "../context";
import { deleteSale, listSales, matchesSearch, type Sale } from "../db";
import { errorMessage } from "../errors";

/** Cars sold outright, beside the contracts for the ones sold on instalments. */
export default function Sales() {
  const { db, t } = useApp();
  const [query, setQuery] = useState("");
  // Null while loading, so an empty shop is not announced before it is known.
  const [sales, setSales] = useState<Sale[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => setSales(await listSales(db)), [db]);
  useEffect(() => {
    load();
  }, [load]);

  const all = sales ?? [];
  const shown = all.filter((s) =>
    matchesSearch(
      `${s.first_name} ${s.last_name} ${s.brand} ${s.series ?? ""} ${s.plate_number ?? ""}`,
      query,
    ),
  );
  const count = (n: number) => t(n === 1 ? "sales_car" : "sales_cars").replace("{n}", String(n));

  return (
    <>
      <div className="pagehead">
        <h1>{t("cash_sales")}</h1>
        <span className="actions">
          <Link className="button" to="/sales/new">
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
        <span className="toolbar-count">{count(shown.length)}</span>
      </div>
      <div className="scroll page">
        <SaleTable
          sales={shown}
          empty={sales === null ? t("loading") : t(query ? "no_results" : "none_yet")}
          actions={(s) => (
            <ConfirmButton
              question={t("confirm_delete_sale")}
              className="icon-action danger"
              ariaLabel={t("delete")}
              confirmLabel={t("delete")}
              onConfirm={async () => {
                setError(null);
                try {
                  await deleteSale(db, s.id);
                } catch (e) {
                  setError(errorMessage(e, t));
                }
                await load();
              }}
            >
              <Icon name="trash" size={15} />
            </ConfirmButton>
          )}
        />
      </div>
    </>
  );
}
