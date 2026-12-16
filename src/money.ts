/**
 * Money, schedules, and derived contract status.
 *
 * Every amount here is an integer number of satang (1 THB = 100 satang);
 * floating-point money is never used. Every date is an ISO-8601 string,
 * which compares correctly with < and >.
 */

export type InstallmentState = "PAID" | "PARTIAL" | "OVERDUE" | "UPCOMING";
type ContractFlag = "OK" | "OVERDUE" | "REPOSSESS_ELIGIBLE";

export interface OverdueRow {
  dueDate: string;
  amountDue: number;
  lateFee: number;
  paidTotal: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Parse a user-entered baht amount into integer satang, rounding half up. */
export function toSatang(value: string | number): number {
  const text = String(value).replace(/,/g, "").trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error("err_invalid_amount");
  const [, sign, whole, fraction = ""] = match;
  const digits = (fraction + "000").slice(0, 3);
  const satang = Number(whole) * 100 + Number(digits.slice(0, 2));
  const rounded = Number(digits[2]) >= 5 ? satang + 1 : satang;
  // Beyond this a sum can't be counted to the satang, and would show as "∞".
  if (!Number.isSafeInteger(rounded)) throw new Error("err_invalid_amount");
  return sign ? -rounded : rounded;
}

/** Render integer satang as baht, e.g. 1540000 -> "15,400.00". */
export function formatBaht(satang: number): string {
  const sign = satang < 0 ? "-" : "";
  const absolute = Math.abs(satang);
  const whole = Math.floor(absolute / 100).toLocaleString("en-US");
  return `${sign}${whole}.${pad(absolute % 100)}`;
}

/**
 * Return `count` due dates: the first exactly on `firstDue`, then `dueDay`
 * of each following month, clamped to each month's last day.
 */
export function generateSchedule(
  firstDue: string,
  count: number,
  dueDay: number,
): string[] {
  if (count < 1) throw new Error("err_installment_min_one");
  if (dueDay < 1 || dueDay > 31) throw new Error("err_due_day_range");

  const [year, month] = firstDue.split("-").map(Number);
  const dates = [firstDue];
  for (let offset = 1; offset < count; offset++) {
    const months = month - 1 + offset;
    const y = year + Math.floor(months / 12);
    const m = (months % 12) + 1;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    dates.push(`${y}-${pad(m)}-${pad(Math.min(dueDay, lastDay))}`);
  }
  return dates;
}

/** What is still owed on one installment, in satang. May be negative. */
export function outstanding(amountDue: number, lateFee: number, paidTotal: number): number {
  return amountDue + lateFee - paidTotal;
}

/**
 * One display label for an installment. PARTIAL wins over OVERDUE: an
 * installment that is past due and partly paid reads as PARTIAL, but still
 * counts toward overdueCount.
 */
export function installmentState(
  amountDue: number,
  lateFee: number,
  paidTotal: number,
  dueDate: string,
  today: string,
): InstallmentState {
  if (outstanding(amountDue, lateFee, paidTotal) <= 0) return "PAID";
  if (paidTotal > 0) return "PARTIAL";
  if (dueDate < today) return "OVERDUE";
  return "UPCOMING";
}

/** How many installments are past due with money still owed. */
export function overdueCount(rows: OverdueRow[], today: string): number {
  return rows.filter(
    (r) => r.dueDate < today && outstanding(r.amountDue, r.lateFee, r.paidTotal) > 0,
  ).length;
}

/**
 * The shop's late-fee rules. Each contract keeps its own copy, taken from the
 * shop defaults when it is written, so changing the defaults never reprices a
 * contract already signed.
 */
export interface Rules {
  /** Days a client may pay past the due date without it counting against them. */
  graceDays: number;
  /** Percent of an installment added for each time it is late. */
  feePercent: number;
  /** Percent of the down payment added for each time it is late. */
  downFeePercent: number;
  /** Overdue installments before the contract is flagged for repossession. */
  repossessAfter: number;
}

/** The rules the shop ran on before they could be changed. */
export const DEFAULT_RULES: Rules = {
  graceDays: 3,
  feePercent: 15,
  downFeePercent: 15,
  repossessAfter: 2,
};

/** The same rules, priced at the down payment's own percent. */
export function downRules(rules: Rules): Rules {
  return { ...rules, feePercent: rules.downFeePercent };
}

/** A change to one contract's rules, for charges due on or after startsOn. */
export interface RuleChange {
  startsOn: string;
  rules: Rules;
}

/**
 * The rules for a charge due on `date`: the latest change starting on or
 * before it, else the rules the contract was written with. A change never
 * reaches back to a charge due before it, so fines already run up stay put.
 */
export function rulesOn(base: Rules, changes: RuleChange[], date: string): Rules {
  let found = base;
  let since = "";
  for (const change of changes) {
    if (change.startsOn <= date && change.startsOn >= since) {
      found = change.rules;
      since = change.startsOn;
    }
  }
  return found;
}

/** Translate an overdue count into the dashboard warning level. */
export function contractFlag(overdue: number, rules: Rules = DEFAULT_RULES): ContractFlag {
  if (overdue >= rules.repossessAfter) return "REPOSSESS_ELIGIBLE";
  if (overdue >= 1) return "OVERDUE";
  return "OK";
}

/** Shift an ISO date by whole days. */
function addDays(iso: string, days: number): string {
  const moved = new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000);
  return moved.toISOString().slice(0, 10);
}

/**
 * Shift an ISO date by whole months, clamped to the end of a short month, so
 * 31 January plus one month is 28 February.
 */
function addMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const total = month - 1 + months;
  const y = year + Math.floor(total / 12);
  const m = (total % 12 + 12) % 12 + 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${pad(m)}-${pad(Math.min(day, lastDay))}`;
}

/**
 * How many times one installment counts as late.
 *
 * Nothing is counted inside the grace period, so an installment due on
 * 15/2 and paid by 18/2 is not late. Paying on 19/2 is one strike, and every
 * further month that passes adds another: still unpaid on 19/3 is two.
 *
 * Pass the payment date for a settled installment, or today's date for one
 * still owing, in which case the count keeps climbing.
 */
export function lateCount(dueDate: string, asOf: string, rules: Rules = DEFAULT_RULES): number {
  // A date that is not a date (typed into the database by hand) is never
  // late, rather than taking the whole page down with it.
  const isDate = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso));
  if (!isDate(dueDate) || !isDate(asOf)) return 0;
  let count = 0;
  // The date each successive strike lands on: due + grace + 1 day, then the
  // same day of each following month. Counting stops at the end of year 9999,
  // past which no date has four digits.
  for (;;) {
    const month = addMonths(dueDate, count);
    if (!isDate(month)) break;
    const strike = addDays(month, rules.graceDays + 1);
    if (!isDate(strike) || asOf < strike) break;
    count++;
  }
  return count;
}

/**
 * The day a charge was finally covered, or null while any of it is still
 * owed. A charge paid in parts is late until the last part is in.
 */
export function settledOn(
  amount: number,
  payments: { paid_on: string; amount: number }[],
): string | null {
  let running = 0;
  for (const p of [...payments].sort((a, b) => a.paid_on.localeCompare(b.paid_on))) {
    running += p.amount;
    if (running >= amount) return p.paid_on;
  }
  return null;
}

/**
 * The late fee on a charge promised in parts: a percent of each part for every
 * time that part is late.
 *
 * Payments cover the promised parts in date order, so a part counts as met on
 * the day the money reaching it arrives. Keeping to the arrangement — 10,000
 * on the 15th and 10,000 on the 19th, both promised — costs nothing.
 * Each part is fined under the rules of the day it fell due.
 */
export function scheduleFee(
  promised: { due_on: string; amount: number }[],
  payments: { paid_on: string; amount: number }[],
  today: string,
  rulesFor: (dueOn: string) => Rules = () => DEFAULT_RULES,
): number {
  return totalFee(scheduleFeeLines(promised, payments, today, rulesFor));
}

/** How one charge's late fee was reached: amount x percent x times late. */
export interface LateFeeLine {
  /** The installment's number, or the promised part's place in date order. */
  seq: number;
  due_on: string;
  amount: number;
  /** The day it was covered, or null while any of it is still owed. */
  settled: string | null;
  percent: number;
  times: number;
  /** The first day it counted as late, or null when it never has. */
  lateFrom: string | null;
  fee: number;
}

/** Work out one charge's late fee, keeping the steps that led to it. */
export function lateFeeLine(
  charge: { seq: number; due_on: string; amount: number; settled: string | null },
  today: string,
  rules: Rules,
): LateFeeLine {
  const times = lateCount(charge.due_on, charge.settled ?? today, rules);
  return {
    ...charge,
    percent: rules.feePercent,
    times,
    lateFrom: times > 0 ? addDays(charge.due_on, rules.graceDays + 1) : null,
    fee: lateFee(charge.amount, times, rules),
  };
}

export function totalFee(lines: LateFeeLine[]): number {
  return lines.reduce((sum, line) => sum + line.fee, 0);
}

/** The lines `scheduleFee` adds up, one for each promised part. */
export function scheduleFeeLines(
  promised: { due_on: string; amount: number }[],
  payments: { paid_on: string; amount: number }[],
  today: string,
  rulesFor: (dueOn: string) => Rules = () => DEFAULT_RULES,
): LateFeeLine[] {
  let target = 0;
  return [...promised]
    .sort((a, b) => a.due_on.localeCompare(b.due_on))
    .map(({ due_on, amount }, index) => {
      target += amount;
      const settled = settledOn(target, payments);
      return lateFeeLine({ seq: index + 1, due_on, amount, settled }, today, rulesFor(due_on));
    });
}

/**
 * The late fee owed on one installment, in satang: a percent of the
 * installment for each time it is late. Computed, never stored, so
 * correcting a payment corrects the fee with it. Rounded once per strike,
 * so 15% of 15,400.00 is 2,310.00 and twenty-four strikes come to 55,440.00.
 */
export function lateFee(
  installmentAmount: number,
  timesLate: number,
  rules: Rules = DEFAULT_RULES,
): number {
  // To twelve figures first: 10,000 × 1.005 comes out a hair under 10,050,
  // and half a satang would round down.
  const fee = Number(((installmentAmount * rules.feePercent) / 100).toPrecision(12));
  return Math.round(fee) * timesLate;
}

/** Today in the machine's own timezone, as an ISO date string. */
export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * One payment spread over several installments, oldest first: each is filled
 * to its balance before the next gets any, and whatever is left over goes on
 * the last, where the schedule already carries an overpayment forward.
 */
export function splitPayment(amount: number, balances: number[]): number[] {
  let left = amount;
  const parts = balances.map((balance) => {
    const part = Math.min(left, Math.max(balance, 0));
    left -= part;
    return part;
  });
  if (parts.length > 0) parts[parts.length - 1] += left;
  return parts;
}

/**
 * How far the money paid reaches down a list of promised parts: it fills
 * them in date order, so each part has what it is owed and what covers it.
 */
export function coverParts<T extends { amount: number }>(
  parts: T[],
  paid: number,
): (T & { covered: number })[] {
  let left = paid;
  return parts.map((part) => {
    const covered = Math.max(0, Math.min(left, part.amount));
    left -= covered;
    return { ...part, covered };
  });
}

/**
 * Every part of the down payment, in the order payments fill them: the
 * promised parts, then whatever no part promises, due on the fee's own date.
 * With no arrangement that is the whole sum on the fee's date.
 */
export function downParts(
  schedule: { due_on: string; amount: number }[],
  fee: { due_on: string; amount: number } | undefined,
): { due_on: string; amount: number }[] {
  const promised = schedule.reduce((sum, p) => sum + p.amount, 0);
  return [
    ...schedule.map((p) => ({ due_on: p.due_on, amount: p.amount })),
    ...(fee && fee.amount > promised ? [{ due_on: fee.due_on, amount: fee.amount - promised }] : []),
  ];
}

/**
 * The down payment's parts still short, oldest first, each with its own due
 * date. With no arrangement the whole sum is one part on the fee's date; an
 * arrangement that promises less than the whole leaves the rest due on the
 * fee's date too, after the promised parts, which payments fill first.
 */
export function downPartsOwing(
  schedule: { due_on: string; amount: number }[],
  fee: { due_on: string; amount: number } | undefined,
  paid: number,
): { due_on: string; balance: number }[] {
  return coverParts(downParts(schedule, fee), paid).flatMap((p) =>
    p.covered < p.amount ? [{ due_on: p.due_on, balance: p.amount - p.covered }] : [],
  );
}

/**
 * The month's collection card: everything taken this month, set against that
 * plus what is still owed by the month's end (earlier arrears included, since
 * they can still be taken this month). The figure, the total under it and the
 * bar all come from these two numbers, so they cannot disagree.
 */
export function monthCollection(
  collected: number,
  rows: { due_date: string; amount_due: number; late_fee: number; paid_total: number }[],
  monthEnd: string,
): { collected: number; target: number; share: number } {
  const owing = rows
    .filter((r) => r.due_date <= monthEnd)
    // An overpaid row is not money owed back to the month: it adds nothing.
    .reduce((sum, r) => sum + Math.max(0, outstanding(r.amount_due, r.late_fee, r.paid_total)), 0);
  const target = collected + owing;
  return { collected, target, share: target > 0 ? collected / target : 0 };
}

/**
 * One month of the calendar's year view: what is still owed (an overpaid row
 * counts as nothing owed, so it cannot hide another contract's debt), and how
 * many installments and fees fall in it. Insurance expiries are neither.
 */
export function monthTally(
  rows: { kind?: string; amount_due: number; late_fee: number; paid_total: number }[],
): { owed: number; installments: number; fees: number } {
  let owed = 0;
  let installments = 0;
  let fees = 0;
  for (const r of rows) {
    if (r.kind === "expiry") continue;
    owed += Math.max(0, outstanding(r.amount_due, r.late_fee, r.paid_total));
    if (r.kind) fees += 1;
    else installments += 1;
  }
  return { owed, installments, fees };
}
