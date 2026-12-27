import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams } from "react-router-dom";

import BackButton from "../BackButton";
import ConfirmForm from "../ConfirmForm";
import DateInput from "../DateInput";
import Icon from "../Icon";
import Picker from "../Picker";
import { useApp } from "../context";
import {
  availableCars,
  createSale,
  getCar,
  listClients,
  listSales,
  updateSale,
  type Car,
  type Client,
  type Sale,
  type SaleFields,
} from "../db";
import { errorMessage } from "../errors";
import { formatBaht, todayIso, toSatang } from "../money";
import { clientItem } from "./ContractForm";
import { payment } from "../validate";

/** Record a car sold for cash, or correct one: the car itself cannot be swapped. */
export default function SaleForm() {
  const { db, t } = useApp();
  const navigate = useNavigate();
  const saleId = Number(useParams().id) || null;
  // The sale being corrected: undefined while loading, null when there is none.
  const [sale, setSale] = useState<Sale | null | undefined>();
  const [clients, setClients] = useState<Client[]>([]);
  const [cars, setCars] = useState<Car[]>([]);
  const [clientId, setClientId] = useState<number | null>(null);
  const [carId, setCarId] = useState<number | null>(null);
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listClients(db).then(setClients);
    if (!saleId) {
      availableCars(db).then(setCars);
      return;
    }
    listSales(db, { id: saleId }).then(async ([row]) => {
      const sold = row && (await getCar(db, row.car_id));
      if (sold) {
        setCars([sold]);
        setCarId(sold.id);
        setClientId(row.client_id);
        setPrice(formatBaht(row.price));
      }
      setSale(row ?? null);
    });
  }, [db, saleId]);

  const readFields = (form: HTMLFormElement): SaleFields => {
    const text = (key: string) => ((new FormData(form).get(key) as string) ?? "").trim();
    if (!clientId || !carId) throw new Error("err_choose_client_car");
    const fields = {
      client_id: clientId,
      car_id: carId,
      price: toSatang(price),
      sold_on: text("sold_on"),
      note: text("note") || null,
    };
    payment(fields.price, fields.sold_on, todayIso());
    return fields;
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setError(null);
    setBusy(true);
    try {
      const fields = readFields(form);
      if (saleId) {
        await updateSale(db, saleId, fields);
        // Back to the sale it was opened from, rather than a second copy of it.
        navigate(-1);
      } else {
        navigate(`/sales/${await createSale(db, fields)}`, { replace: true });
      }
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  if (saleId && sale === undefined) return <p>{t("loading")}</p>;
  if (saleId && sale === null) return <p>{t("not_found")}</p>;

  return (
    <>
      <div className="pagehead">
        <BackButton />
        <h1>{t(saleId ? "edit_cash_sale" : "new_cash_sale")}</h1>
      </div>
      {error && <p className="flash">{error}</p>}
      <ConfirmForm
        className="form-shell contract-shell"
        id="sale-form"
        onSubmit={onSubmit}
        check={async (form) => {
          try {
            readFields(form);
            setError(null);
            return true;
          } catch (e) {
            setError(errorMessage(e, t));
            return false;
          }
        }}
      >
        <section className="form-card parties-card">
          <div className="form-section-title">{t("section_buyer_car")}</div>
          <div className="pair picker parties">
            <Picker
              label={t("buyer")}
              icon="users"
              required
              value={clientId}
              onPick={setClientId}
              items={clients.map(clientItem)}
            />
            <span className="arrow" aria-hidden="true">
              <Icon name="arrow" size={18} />
            </span>
            <Picker
              label={t("car")}
              icon="car"
              required
              value={carId}
              onPick={setCarId}
              locked={!!saleId}
              items={cars.map((c) => ({
                id: c.id,
                text: `${c.brand} ${c.series ?? ""}`.trim(),
                sub: [c.plate_number, c.color, c.model_year].filter(Boolean).join(" · ") || null,
              }))}
            />
          </div>
        </section>

        <section className="form-card terms-card">
          <div className="form-section-title">{t("section_payment")}</div>
          <div className="form-grid">
            <label className="span-4">
              <span>
                {t("sale_price")}
                <span className="req" aria-hidden="true">*</span>
              </span>
              <span className="input-affix">
                <span className="affix-lead" aria-hidden="true">฿</span>
                <input
                  name="price"
                  inputMode="decimal"
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </span>
            </label>
            <label className="span-8">
              <span>
                {t("sale_date")}
                <span className="req" aria-hidden="true">*</span>
              </span>
              <DateInput name="sold_on" required defaultValue={sale?.sold_on ?? todayIso()} />
            </label>
            <label className="span-12">
              <span>
                {t("note")} <small className="muted">{t("optional")}</small>
              </span>
              <textarea name="note" rows={2} defaultValue={sale?.note ?? ""} />
            </label>
          </div>
        </section>
      </ConfirmForm>
      {/* On the page itself, as the contract form's: see there. */}
      {createPortal(
        <div className="toolbar action-bar">
          <button type="submit" form="sale-form" disabled={busy}>
            {t(saleId ? "save" : "new_cash_sale")}
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}
