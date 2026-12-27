/** Checks applied where data enters the system. */

export class ValidationError extends Error {}

/** An odometer reading as typed, commas and all; null when left empty. Throws on anything else. */
export function mileage(text: string): number | null {
  const digits = text.replace(/[,\s]/g, "");
  if (!digits) return null;
  if (!/^\d{1,9}$/.test(digits)) throw new ValidationError("err_mileage");
  return Number(digits);
}

/** Return the cleaned 13-digit Thai national ID, or throw. */
export function thaiId(value: string): string {
  const text = String(value).replace(/[-\s]/g, "");
  if (!/^\d{13}$/.test(text)) throw new ValidationError("err_thai_id_digits");

  let total = 0;
  for (let i = 0; i < 12; i++) total += Number(text[i]) * (13 - i);
  if (((11 - (total % 11)) % 10) !== Number(text[12])) {
    throw new ValidationError("err_thai_id_checksum");
  }
  return text;
}

/**
 * Return the passport number in capitals without spaces or dashes, or throw.
 * Every country has its own format, so only the characters and a sane length
 * are checked.
 */
export function passportNo(value: string): string {
  const text = value.replace(/[-\s]/g, "").toUpperCase();
  if (!/^[A-Z0-9]{5,15}$/.test(text)) throw new ValidationError("err_passport_no");
  return text;
}

/** Throw if a payment amount or date is not acceptable. */
export function payment(amountSatang: number, paidOn: string, today: string): void {
  if (amountSatang <= 0) {
    throw new ValidationError("err_payment_amount_positive");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
    throw new ValidationError("err_payment_date_missing");
  }
  if (paidOn > today) {
    throw new ValidationError("err_payment_date_future");
  }
}

/** Throw if the price or day of a cash sale is not acceptable. */
export function sale(priceSatang: number, soldOn: string, today: string): void {
  if (priceSatang <= 0) throw new ValidationError("err_sale_price_positive");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(soldOn)) throw new ValidationError("err_sale_date_missing");
  if (soldOn > today) throw new ValidationError("err_sale_date_future");
}

/** Throw unless a new contract's money terms can be written. */
export function contractTerms(fields: {
  car_price: number;
  down_payment: number;
  installment_amount: number;
  installment_count: number;
}): void {
  if (fields.car_price < 0 || fields.down_payment < 0) {
    throw new ValidationError("err_invalid_amount");
  }
  if (!Number.isInteger(fields.installment_count)) {
    throw new ValidationError("err_installment_whole");
  }
  if (fields.installment_count < 1) throw new ValidationError("err_installment_min_one");
  if (fields.installment_amount <= 0) {
    throw new ValidationError("err_installment_amount_positive");
  }
}

/** Throw if anyone signs a contract twice: as the client and a co-signer, or as two co-signers. */
export function signers(clientId: number, coIds: (number | null)[]): void {
  const picked = coIds.filter((id): id is number => id !== null);
  if (picked.includes(clientId) || new Set(picked).size !== picked.length) {
    throw new ValidationError("err_client_already_on_contract");
  }
}

/**
 * A car's model year as typed, or null for none: a whole year of the
 * Christian Era, no later than next year. A Buddhist Era year (2567) is
 * refused rather than guessed at.
 */
export function modelYear(text: string | null, thisYear: number): number | null {
  if (text === null || text.trim() === "") return null;
  const year = Number(text.trim());
  if (!/^\d{4}$/.test(text.trim()) || year < 1900 || year > thisYear + 1) {
    throw new ValidationError("err_model_year");
  }
  return year;
}
