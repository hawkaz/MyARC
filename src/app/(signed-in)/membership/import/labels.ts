import { getTranslations } from "next-intl/server";
import { formatCalendarDate } from "@/lib/format";
import type { MemberImport } from "@/lib/membership";
import type { ProblemRow } from "./ProblemsTable";

/** Problems as table rows: the line, the field's name and the value it holds in the file, and a plain message for its code. */
export async function problemRows(problems: { row: number; field: string; code: string }[], found: Pick<MemberImport, "header" | "rows" | "mapping">): Promise<ProblemRow[]> {
  const t = await getTranslations("memberImport");
  const fields: Record<string, string> = {
    name: t("fields.name"),
    firstName: t("fields.firstName"),
    lastName: t("fields.lastName"),
    email: t("fields.email"),
    callSign: t("fields.callSign"),
    licenseClass: t("fields.licenseClass"),
    licenseExpiresOn: t("fields.licenseExpiresOn"),
    arrlMember: t("fields.arrlMember"),
    arrlExpiresOn: t("fields.arrlExpiresOn"),
    membershipType: t("fields.membershipType"),
    startDate: t("fields.startDate"),
    endDate: t("fields.endDate"),
    status: t("fields.status"),
    household: t("fields.household"),
    householdRule: t("fields.householdRule"),
    paidOn: t("fields.paidOn"),
    amount: t("fields.amount"),
    fee: t("fields.fee"),
    purpose: t("fields.purpose"),
    reference: t("fields.reference"),
    payer: t("groups.payer"),
  };
  const messages: Record<string, string> = {
    name_required: t("problems.name_required"),
    name_repeated: t("problems.name_repeated"),
    name_samePerson: t("problems.name_samePerson"),
    email_invalid: t("problems.email_invalid"),
    email_repeated: t("problems.email_repeated"),
    email_ambiguous: t("problems.email_ambiguous"),
    callSign_invalid: t("problems.callSign_invalid"),
    callSign_repeated: t("problems.callSign_repeated"),
    callSign_differs: t("problems.callSign_differs"),
    licenseClass_unknown: t("problems.licenseClass_unknown"),
    licenseExpiresOn_invalid: t("problems.licenseExpiresOn_invalid"),
    arrlMember_invalid: t("problems.arrlMember_invalid"),
    arrlExpiresOn_invalid: t("problems.arrlExpiresOn_invalid"),
    arrlExpiresOn_notMember: t("problems.arrlExpiresOn_notMember"),
    membershipType_required: t("problems.membershipType_required"),
    membershipType_unknown: t("problems.membershipType_unknown"),
    membershipType_retired: t("problems.membershipType_retired"),
    membershipType_household: t("problems.membershipType_household"),
    membershipType_noHouseholds: t("problems.membershipType_noHouseholds"),
    startDate_required: t("problems.startDate_required"),
    startDate_invalid: t("problems.startDate_invalid"),
    endDate_invalid: t("problems.endDate_invalid"),
    endDate_beforeStart: t("problems.endDate_beforeStart"),
    status_unknown: t("problems.status_unknown"),
    household_required: t("problems.household_required"),
    household_primary: t("problems.household_primary"),
    household_differs: t("problems.household_differs"),
    householdRule_unknown: t("problems.householdRule_unknown"),
    householdRule_full: t("problems.householdRule_full"),
    payer_required: t("problems.payer_required"),
    payer_notFound: t("problems.payer_notFound"),
    name_ambiguous: t("problems.name_ambiguous"),
    paidOn_required: t("problems.paidOn_required"),
    paidOn_invalid: t("problems.paidOn_invalid"),
    paidOn_future: t("problems.paidOn_future"),
    amount_required: t("problems.amount_required"),
    amount_invalid: t("problems.amount_invalid"),
    amount_zero: t("problems.amount_zero"),
    amount_refund: t("problems.amount_refund"),
    fee_invalid: t("problems.fee_invalid"),
    fee_tooLarge: t("problems.fee_tooLarge"),
    purpose_unknown: t("problems.purpose_unknown"),
    reference_tooLong: t("problems.reference_tooLong"),
    reference_repeated: t("problems.reference_repeated"),
  };
  const byLine = new Map(found.rows.map((row) => [row.line, row.cells]));
  // A payer problem shows the first of the row's call sign, email and name the file has.
  const columnsOf = (field: string) =>
    field === "payer" ? ["callSign", "email", "name", "lastName"] : field === "name" ? ["name", "lastName"] : [field];
  const valueOf = (problem: { row: number; field: string }) => {
    for (const field of columnsOf(problem.field)) {
      const column = found.mapping[field];
      const index = column ? found.header.indexOf(column) : -1;
      const value = index < 0 ? "" : (byLine.get(problem.row)?.[index] ?? "");
      if (value) return value;
    }
    return "";
  };
  return problems.map((problem, index) => ({
    id: String(index),
    line: problem.row,
    column: fields[problem.field] ?? problem.field,
    value: valueOf(problem),
    problem: messages[`${problem.field}_${problem.code}`] ?? `${problem.field}: ${problem.code}`,
  }));
}

/** "Family, Jan 1, 2027 to Dec 31, 2027, Active". */
export async function termText(term: { type: string; startDate: string; endDate: string | null; status: string }): Promise<string> {
  const t = await getTranslations("memberImport");
  const tMembers = await getTranslations("members");
  const statuses: Record<string, string> = {
    pending: tMembers("statuses.pending"),
    active: tMembers("statuses.active"),
    grace: tMembers("statuses.grace"),
    lapsed: tMembers("statuses.lapsed"),
    cancelled: tMembers("statuses.cancelled"),
  };
  return t("termText", {
    type: term.type,
    start: formatCalendarDate(term.startDate),
    end: term.endDate ? formatCalendarDate(term.endDate) : t("neverExpires"),
    status: statuses[term.status] ?? term.status,
  });
}
