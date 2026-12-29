// Reading and checking a payment history file (P1-21, docs/specs/payment-import.md, part 1). Pure
// functions: no database. Planning (part 2) matches each payer to a person in the club.
import { CALL_SIGN, EMAIL, importDate, ImportFileError, normal } from "./import-file.ts";

/** What a column of a payment file can be matched to, in the order the wizard and the problems list show them. */
export const PAYMENT_IMPORT_FIELDS = ["name", "firstName", "lastName", "email", "callSign", "paidOn", "amount", "fee", "purpose", "reference"] as const;

export type PaymentImportField = (typeof PAYMENT_IMPORT_FIELDS)[number];
export type PaymentImportMapping = Partial<Record<PaymentImportField, string>>;
/** "payer" is the row's name, email and call sign together. */
export type PaymentImportProblem = { row: number; field: PaymentImportField | "payer"; code: string };
/** Membership dues are `renewal`, as online renewals are, so reports count them together. */
export type PaymentPurpose = "renewal" | "donation" | "other";
export type PaymentImportRow = {
  line: number;
  name: string;
  email: string | null;
  callSign: string | null;
  paidOn: string | null;
  amountCents: number | null;
  feeCents: number | null;
  purpose: PaymentPurpose | null;
  reference: string | null;
};
/** The file's sums in cents, over every amount and fee that can be read. */
export type PaymentTotals = { rows: number; amountCents: number; feeCents: number; netCents: number };

const USUAL_NAMES: Record<PaymentImportField, string[]> = {
  name: ["name", "fullname", "membername", "payer", "payername"],
  firstName: ["firstname", "first", "givenname"],
  lastName: ["lastname", "last", "surname", "familyname"],
  email: ["email", "emailaddress", "payeremail"],
  callSign: ["callsign", "call"],
  paidOn: ["paidon", "date", "paymentdate", "datepaid", "paid date", "transactiondate"].map(normal),
  amount: ["amount", "paid", "gross", "amountpaid", "total", "paymentamount"],
  fee: ["fee", "fees", "processingfee", "processorfee", "transactionfee"],
  purpose: ["for", "paidfor", "purpose", "category", "paymenttype"],
  reference: ["reference", "ref", "transactionid", "paymentid", "receipt", "receiptnumber"],
};

/** A first guess at the matching from the file's column names. */
export function suggestPaymentMapping(header: string[]): PaymentImportMapping {
  const mapping: PaymentImportMapping = {};
  const used = new Set<string>();
  for (const field of PAYMENT_IMPORT_FIELDS) {
    if ((field === "firstName" || field === "lastName") && mapping.name) continue;
    const column = header.find((h) => !used.has(h) && USUAL_NAMES[field].includes(normal(h)));
    if (column) {
      mapping[field] = column;
      used.add(column);
    }
  }
  return mapping;
}

// Dollars with an optional $ and thousands commas, then at most two decimals.
const AMOUNT = /^\$?(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{1,2}))?$/;

/** An amount as integer cents, read from its digits (never through a floating-point number); null when it can't be read. */
export function importCents(text: string): number | null {
  const match = AMOUNT.exec(text.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const dollars = match[1]!.replaceAll(",", "");
  const cents = (match[2] ?? "").padEnd(2, "0");
  const value = Number(dollars || "0") * 100 + Number(cents);
  return Number.isSafeInteger(value) ? value : null;
}

const PURPOSES = new Map<string, PaymentPurpose>(
  Object.entries({ renewal: "membership dues renewal", donation: "donation gift", other: "other" }).flatMap(([purpose, names]) =>
    names.split(" ").map((name) => [name, purpose as PaymentPurpose] as const),
  ),
);
// A minus sign or accounting parentheses around an amount: a refund, which this import doesn't take.
const isRefund = (text: string) => {
  const inner = /^\$?-(.+)$/.exec(text)?.[1] ?? /^\$?\((.+)\)$/.exec(text)?.[1];
  return inner !== undefined && importCents(inner) !== null;
};
/** The longest reference kept; the stored payment ID adds a short prefix and must fit 255 characters. */
export const MAX_REFERENCE_LENGTH = 200;

/**
 * Each row as payment values, the file's totals and every problem the file alone shows, by
 * line. `today` is the club's date (YYYY-MM-DD); a payment can't be dated after it.
 */
export function checkPaymentRows(
  header: string[],
  rows: { line: number; cells: string[] }[],
  mapping: PaymentImportMapping,
  today: string,
): { rows: PaymentImportRow[]; problems: PaymentImportProblem[]; totals: PaymentTotals } {
  const index: Partial<Record<PaymentImportField, number>> = {};
  for (const [field, column] of Object.entries(mapping) as [PaymentImportField, string | undefined][]) {
    if (column === undefined) continue;
    const at = column ? header.indexOf(column) : -1;
    if (at < 0) throw new ImportFileError("mapping", `The file has no column "${column}"`);
    index[field] = at;
  }
  if (["name", "firstName", "lastName", "email", "callSign"].every((field) => index[field as PaymentImportField] === undefined)) {
    throw new ImportFileError("mapping", "Match a column to Name, Email or Call sign");
  }
  if (index.paidOn === undefined) throw new ImportFileError("mapping", "Match a column to Paid on");
  if (index.amount === undefined) throw new ImportFileError("mapping", "Match a column to Amount");

  const problems: PaymentImportProblem[] = [];
  const totals: PaymentTotals = { rows: rows.length, amountCents: 0, feeCents: 0, netCents: 0 };
  const seenReference = new Set<string>();
  const out = rows.map(({ line, cells }): PaymentImportRow => {
    const get = (field: PaymentImportField) => (index[field] === undefined ? "" : (cells[index[field]] ?? "").trim());
    const problem = (field: PaymentImportProblem["field"], code: string) => problems.push({ row: line, field, code });

    const name = get("name") || [get("firstName"), get("lastName")].filter(Boolean).join(" ");
    let email: string | null = get("email") || null;
    if (email && !EMAIL.test(email)) {
      problem("email", "invalid");
      email = null;
    }
    let callSign: string | null = get("callSign").toUpperCase() || null;
    if (callSign && !CALL_SIGN.test(callSign)) {
      problem("callSign", "invalid");
      callSign = null;
    }
    if (!name && !email && !callSign) problem("payer", "required");

    const dateText = get("paidOn");
    let paidOn = dateText ? importDate(dateText) : null;
    if (!dateText) problem("paidOn", "required");
    else if (!paidOn) problem("paidOn", "invalid");
    else if (paidOn > today) {
      problem("paidOn", "future");
      paidOn = null;
    }

    const amountText = get("amount");
    let amountCents = importCents(amountText);
    // Read before a zero amount is refused, so a row of 0 still counts its fee.
    const readAmount = amountCents;
    if (!amountText) problem("amount", "required");
    else if (isRefund(amountText)) problem("amount", "refund");
    else if (amountCents === null) problem("amount", "invalid");
    else if (amountCents === 0) {
      problem("amount", "zero");
      amountCents = null;
    }
    const feeText = get("fee");
    let feeCents = feeText ? importCents(feeText) : 0;
    // Totals count each row whose amount and fee can both be read, so they come from the same rows.
    if (readAmount !== null && feeCents !== null) {
      totals.amountCents += readAmount;
      totals.feeCents += feeCents;
    }
    if (feeCents === null) problem("fee", "invalid");
    else if (amountCents !== null && feeCents > amountCents) {
      problem("fee", "tooLarge");
      feeCents = null;
    }

    const purposeText = get("purpose").toLowerCase();
    const purpose = purposeText ? (PURPOSES.get(purposeText) ?? null) : "other";
    if (!purpose) problem("purpose", "unknown");

    const reference = get("reference") || null;
    if (reference && reference.length > MAX_REFERENCE_LENGTH) problem("reference", "tooLong");
    else if (reference && seenReference.has(reference)) problem("reference", "repeated");
    if (reference) seenReference.add(reference);

    return { line, name, email, callSign, paidOn, amountCents, feeCents, purpose, reference };
  });
  totals.netCents = totals.amountCents - totals.feeCents;
  const order = (field: PaymentImportProblem["field"]) => (field === "payer" ? -1 : PAYMENT_IMPORT_FIELDS.indexOf(field));
  problems.sort((a, b) => a.row - b.row || order(a.field) - order(b.field));
  return { rows: out, problems, totals };
}
