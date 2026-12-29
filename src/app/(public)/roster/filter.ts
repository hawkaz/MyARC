import type { RosterFilter } from "@/lib/membership";

// The roster's filter in the address (docs/specs/roster-export.md), shared by the page and the CSV
// download so both list the same people. rosterFor checks what the viewer may use.
export type RosterSearch = { type?: string | string[]; status?: string | string[]; household?: string | string[] };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;

export function rosterFilter(search: RosterSearch): RosterFilter {
  const membershipTypeId = one(search.type);
  const status = one(search.status) as RosterFilter["status"];
  const householdId = one(search.household);
  return { ...(membershipTypeId && { membershipTypeId }), ...(status && { status }), ...(householdId && { householdId }) };
}

/** The filter as an address query, for the download links. */
export function rosterQuery(filter: RosterFilter): string {
  const query = new URLSearchParams();
  if (filter.membershipTypeId) query.set("type", filter.membershipTypeId);
  if (filter.status) query.set("status", filter.status);
  if (filter.householdId) query.set("household", filter.householdId);
  const text = query.toString();
  return text ? `?${text}` : "";
}
