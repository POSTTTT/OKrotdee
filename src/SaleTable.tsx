import { Link } from "react-router-dom";
import type { ReactNode } from "react";

import CopyPill from "./CopyPill";
import RowLink from "./RowLink";
import { useApp } from "./context";
import type { Sale } from "./db";
import { formatDate } from "./dates";
import { formatBaht } from "./money";

/** Cash sales as a table. On a client's or a car's own page, the column naming it is left out. */
export default function SaleTable({
  sales,
  of,
  empty,
  actions,
}: {
  sales: Sale[];
  of?: "client" | "car";
  /** What to say with nothing to list. */
  empty?: string;
  actions?: (sale: Sale) => ReactNode;
}) {
  const { t } = useApp();
  return (
    <table>
      <thead>
        <tr>
          <th>{t("sale_date")}</th>
          {of !== "client" && <th>{t("buyer")}</th>}
          {of !== "car" && (
            <>
              <th>{t("car")}</th>
              <th>{t("plate_number")}</th>
            </>
          )}
          <th className="num">{t("sale_price")}</th>
          {actions && <th />}
        </tr>
      </thead>
      <tbody>
        {sales.map((s) => (
          <RowLink key={s.id} to={`/sales/${s.id}`}>
            <td>
              <Link to={`/sales/${s.id}`}>{formatDate(s.sold_on)}</Link>
            </td>
            {of !== "client" && (
              <td>
                {s.first_name} {s.last_name}
              </td>
            )}
            {of !== "car" && (
              <>
                <td>
                  {s.brand} {s.series ?? ""}
                </td>
                <td>
                  {s.plate_number ? <CopyPill value={s.plate_number} className="plate-badge" /> : ""}
                </td>
              </>
            )}
            <td className="num">{formatBaht(s.price)}</td>
            {actions && <td className="row-actions">{actions(s)}</td>}
          </RowLink>
        ))}
        {sales.length === 0 && (
          <tr>
            <td colSpan={6}>{empty}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}
