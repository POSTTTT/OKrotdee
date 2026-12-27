import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import BackButton from "../BackButton";
import ConfirmButton from "../ConfirmButton";
import CopyPill from "../CopyPill";
import Icon from "../Icon";
import { useApp } from "../context";
import { formatDate } from "../dates";
import { deleteSale, listSales, type Sale } from "../db";
import { errorMessage } from "../errors";
import { formatBaht } from "../money";

export default function SaleDetail() {
  const { db, t } = useApp();
  const navigate = useNavigate();
  const saleId = Number(useParams().id);
  // undefined while loading, null when there is no such sale.
  const [sale, setSale] = useState<Sale | null | undefined>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listSales(db, { id: saleId }).then(([row]) => setSale(row ?? null));
  }, [db, saleId]);

  if (sale === undefined) return <p>{t("loading")}</p>;
  if (sale === null) return <p>{t("not_found")}</p>;

  return (
    <>
      <div className="pagehead record">
        <BackButton />
        <h1>
          {sale.brand} {sale.series ?? ""}
        </h1>
        <span className="actions">
          <button
            type="button"
            className="ghost icon-action"
            onClick={() => navigate(`/sales/${sale.id}/edit`)}
            aria-label={t("edit")}
            title={t("edit")}
          >
            <Icon name="edit" size={16} />
          </button>
          <ConfirmButton
            question={t("confirm_delete_sale")}
            className="icon-action danger"
            ariaLabel={t("delete")}
            confirmLabel={t("delete")}
            onConfirm={async () => {
              try {
                await deleteSale(db, sale.id);
                navigate("/sales");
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
        <span className="tag cash_sale">{t("cash_sale")}</span>
      </div>
      {error && <p className="flash">{error}</p>}
      <dl className="facts">
        <div>
          <dt>{t("sale_price")}</dt>
          <dd>{formatBaht(sale.price)}</dd>
        </div>
        <div>
          <dt>{t("sale_date")}</dt>
          <dd>{formatDate(sale.sold_on)}</dd>
        </div>
        <div>
          <dt>{t("buyer")}</dt>
          <dd className="text">
            <Link to={`/clients/${sale.client_id}`}>
              {sale.first_name} {sale.last_name}
            </Link>
          </dd>
        </div>
        <div>
          <dt>{t("car")}</dt>
          <dd className="text">
            <Link to={`/cars/${sale.car_id}`}>
              {sale.brand} {sale.series ?? ""}
            </Link>
          </dd>
        </div>
        <div>
          <dt>{t("plate_number")}</dt>
          <dd className="text">
            {sale.plate_number ? <CopyPill value={sale.plate_number} className="plate-badge" /> : "-"}
          </dd>
        </div>
        {sale.note && (
          <div>
            <dt>{t("note")}</dt>
            <dd className="text">{sale.note}</dd>
          </div>
        )}
      </dl>
    </>
  );
}
