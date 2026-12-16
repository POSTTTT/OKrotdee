import { useEffect, useState, type FormEvent } from "react";
import ConfirmForm from "../ConfirmForm";
import { errorMessage } from "../errors";
import { useNavigate, useParams } from "react-router-dom";

import BackButton from "../BackButton";
import ComboBox from "../ComboBox";
import DateInput from "../DateInput";
import Modal from "../Modal";
import Select from "../Select";
import { useApp } from "../context";
import {
  activeContractForCar,
  addCarEvent,
  createCar,
  getCar,
  setCarStatus,
  updateCar,
  type Car,
  type CarStatus,
} from "../db";
import { todayIso } from "../money";
import { PROVINCES, findProvinces, joinPlate, splitPlate } from "../provinces";
import { modelYear, ValidationError } from "../validate";

const STATUSES: CarStatus[] = ["available", "on_contract", "sold", "repossessed"];

/**
 * Given onClose, renders as a dialog: adding over the list, or editing over
 * the car's page (onSaved then reloads it). Without, edits on its own page.
 */
export default function CarForm({
  onClose,
  onSaved,
}: {
  onClose?: () => void;
  onSaved?: () => void;
}) {
  const { db, t } = useApp();
  const navigate = useNavigate();
  const { id } = useParams();
  const carId = id ? Number(id) : null;

  // undefined while it is read; null when there is no such car.
  const [car, setCar] = useState<Car | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // A running contract owns the car's status: shown, but not changed here.
  const [onContract, setOnContract] = useState(false);

  useEffect(() => {
    if (carId) {
      getCar(db, carId).then((c) => setCar(c ?? null));
      activeContractForCar(db, carId).then((c) => setOnContract(!!c));
    }
  }, [db, carId]);

  // The fields that are checked by hand, read before the save is asked
  // about as well as on the save itself.
  const readChecked = (text: (key: string) => string | null) => {
    const brand = text("brand");
    if (!brand) throw new Error("err_brand_required");
    const year = modelYear(text("model_year"), new Date().getFullYear());
    const mileage = text("mileage")?.replace(/,/g, "") ?? null;
    if (mileage !== null && !/^\d+$/.test(mileage)) throw new Error("err_mileage");
    return { brand, year, mileage };
  };
  const reader = (form: FormData) => (key: string) =>
    ((form.get(key) as string) ?? "").trim() || null;

  // So a bad year or mileage is shown before the "save?" question, not after.
  const check = async (element: HTMLFormElement) => {
    setError(null);
    try {
      readChecked(reader(new FormData(element)));
      return true;
    } catch (e) {
      setError(errorMessage(e, t));
      return false;
    }
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = reader(new FormData(event.currentTarget));

    setError(null);
    setBusy(true);
    try {
      const { brand, year, mileage } = readChecked(text);
      const fields = {
        brand,
        series: text("series"),
        plate_number: joinPlate(text("plate_number"), text("plate_province")),
        model_year: year,
        color: text("color"),
        mileage: mileage === null ? null : Number(mileage),
        mileage_unit: text("mileage_unit") === "mi" ? ("mi" as const) : ("km" as const),
        insurance_expires_on: text("insurance_expires_on"),
        // Not on the form; carried through so an edit does not erase what an
        // older version of the form recorded.
        registration_no: car?.registration_no ?? null,
        chassis_no: car?.chassis_no ?? null,
        cost_price: car?.cost_price ?? null,
        asking_price: car?.asking_price ?? null,
        note: car?.note ?? null,
      };
      if (carId) {
        // While a contract is running, the contract page owns the car's
        // status. Letting staff set it back to available here would let a
        // second contract be written against the same car.
        const status = text("status") as CarStatus | null;
        const changingStatus = !!status && status !== car?.status;
        if (changingStatus && (await activeContractForCar(db, carId))) {
          throw new Error("err_car_has_active_contract");
        }
        // Only writing a contract puts a car on one: set by hand, the car
        // would read as taken with no contract to show for it.
        if (changingStatus && status === "on_contract") {
          throw new ValidationError("err_car_no_active_contract");
        }
        await updateCar(db, carId, fields);
        if (changingStatus) {
          await setCarStatus(db, carId, status!);
          // Written in the language in use, like a note typed by hand.
          await addCarEvent(
            db,
            carId,
            todayIso(),
            "status_changed",
            null,
            `${t(car!.status)} → ${t(status!)}`,
          );
        }
        if (onClose) {
          onSaved?.();
          onClose();
        } else navigate(`/cars/${carId}`);
      } else {
        navigate(`/cars/${await createCar(db, fields)}`);
      }
    } catch (e) {
      setError(errorMessage(String(e).includes("UNIQUE") ? "err_plate_taken" : e, t));
    } finally {
      setBusy(false);
    }
  };

  const plate = splitPlate(car?.plate_number ?? null);
  // A link to a car that isn't there must not open an empty form to save.
  if (carId && car === undefined) return <p>{t("loading")}</p>;
  if (carId && car === null) return <p>{t("not_found")}</p>;

  const body = (
    <>
      <div className="pagehead">
        {!onClose && <BackButton />}
        <h1>{onClose && !carId ? t("add_car") : onClose ? t("edit") : t("cars")}</h1>
      </div>
      {error && <p className="flash">{error}</p>}
      <ConfirmForm
        className="form-shell"
        key={car?.id ?? "new"}
        onSubmit={onSubmit}
        check={check}
      >
        <div className="form-card">
          <section className="form-section">
            <div className="form-section-title">{t("section_vehicle")}</div>
            <div className="form-grid">
              <label className="span-6">
                <span>
                  {t("brand")}
                  <span className="req" aria-hidden="true">*</span>
                </span>
                <input name="brand" defaultValue={car?.brand ?? ""} required />
              </label>
              <label className="span-6">
                <span>{t("series")}</span>
                <input name="series" defaultValue={car?.series ?? ""} />
              </label>
              <label className="span-6">
                <span>{t("plate_number")}</span>
                {/* The letters and number, then the province: typing narrows the
                    list, but only a name from it is kept, one spelling for each
                    province, so plates compare and search alike. */}
                <span className="with-unit plate">
                  <input name="plate_number" defaultValue={plate.number} placeholder="กข1234" />
                  <ComboBox
                    name="plate_province"
                    aria-label={t("province")}
                    placeholder={t("province")}
                    defaultValue={plate.province}
                    options={PROVINCES}
                    filter={findProvinces}
                    empty={t("no_results")}
                  />
                </span>
              </label>
              <label className="span-3">
                <span>{t("color")}</span>
                <input name="color" defaultValue={car?.color ?? ""} />
              </label>
              <label className="span-3">
                <span>{t("model_year")}</span>
                <input
                  name="model_year"
                  type="number"
                  inputMode="numeric"
                  defaultValue={car?.model_year ?? ""}
                />
              </label>
            </div>
          </section>

          <section className="form-section">
            <div className="form-section-title">{t("section_specs")}</div>
            <div className="form-grid">
              <label className="span-5">
                <span>{t("mileage")}</span>
                {/* The number and what it counts in, read together as one field. */}
                <span className="with-unit">
                  <input
                    name="mileage"
                    inputMode="numeric"
                    defaultValue={car?.mileage != null ? car.mileage.toLocaleString("en-US") : ""}
                  />
                  <Select
                    name="mileage_unit"
                    aria-label={t("mileage")}
                    defaultValue={car?.mileage_unit ?? "km"}
                    options={[
                      { value: "km", label: t("km") },
                      { value: "mi", label: t("mi") },
                    ]}
                  />
                </span>
              </label>
              <label className="span-7">
                <span>{t("insurance_expires_on")}</span>
                <DateInput name="insurance_expires_on" defaultValue={car?.insurance_expires_on ?? ""} />
              </label>
              {car && (
                <label className="span-6">
                  <span>{t("status")}</span>
                  <Select
                    name="status"
                    aria-label={t("status")}
                    defaultValue={car.status}
                    options={STATUSES.map((s) => ({ value: s, label: t(s) }))}
                    disabled={onContract}
                  />
                  {onContract && <small className="muted">{t("err_car_has_active_contract")}</small>}
                </label>
              )}
            </div>
          </section>

          <div className="form-end">
            {onClose && (
              <button type="button" className="ghost" onClick={onClose}>
                {t("cancel")}
              </button>
            )}
            <button type="submit" disabled={busy}>
              {t("save")}
            </button>
          </div>
        </div>
      </ConfirmForm>
    </>
  );
  return onClose ? <Modal onClose={onClose}>{body}</Modal> : body;
}
