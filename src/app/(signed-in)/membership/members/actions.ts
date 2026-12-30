"use server";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { clearLicenseFlag } from "@/lib/fcc/flags";
import { MembershipError, updateMemberContact, updateMemberRecord, type LicenseClass } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { viewer } from "../../viewer";

/** Saves the license and ARRL details, and phone and address for someone who sees every roster field; refused, and nothing changed, without membership.manage. */
export async function saveMemberRecord(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const personId = String(form.get("personId") ?? "");
  const answers = {
    callSign: String(form.get("callSign") ?? ""),
    licenseClass: String(form.get("licenseClass") ?? ""),
    licenseExpiresOn: String(form.get("licenseExpiresOn") ?? ""),
    arrlMember: form.get("arrlMember") === "yes",
    arrlExpiresOn: String(form.get("arrlExpiresOn") ?? ""),
  };
  const contact = { phone: String(form.get("phone") ?? ""), address: String(form.get("address") ?? "") };
  const sentContact = form.has("phone") || form.has("address");
  // Unticking ARRL membership clears its expiry, whatever the date field still holds.
  if (!answers.arrlMember) answers.arrlExpiresOn = "";
  let result: "saved" | "forbidden" | "failed" | MembershipError;
  try {
    result = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return "forbidden";
      await updateMemberRecord(tx, person.id, personId, { ...answers, licenseClass: (answers.licenseClass === "none" ? null : answers.licenseClass || null) as LicenseClass | null });
      // Phone and address change only for someone who sees every roster field, as the edit page shows them.
      if (sentContact && (await can(tx, person.id, "directory.viewAll"))) await updateMemberContact(tx, person.id, personId, contact);
      return "saved";
    });
  } catch (error) {
    // A refused value and any other failure both change nothing.
    result = error instanceof MembershipError ? error : "failed";
  }
  const page = `/membership/members/${encodeURIComponent(personId)}`;
  if (result === "saved") redirect(`${page}?saved`);
  // The edit page answers not found without membership.manage, so a lost permission goes back to the member page.
  if (result === "forbidden") redirect(page);
  const error = result === "failed" || result.field === "personId" ? "failed" : `${result.field}.${result.code}`;
  // Phone and address are personal, so a refused save doesn't put them in the address: the fields start again from what is stored.
  redirect(`${page}/edit?${new URLSearchParams({ ...answers, arrlMember: answers.arrlMember ? "yes" : "", error })}`);
}

/** Clears one license flag on the member page; refused, and nothing changed, without membership.manage. */
export async function clearFlag(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const personId = String(form.get("personId") ?? "");
  const flagId = String(form.get("flagId") ?? "");
  let result = "notCleared=gone";
  try {
    const kind = await withClub(clubId, async (tx) => ((await can(tx, person.id, "membership.manage")) ? clearLicenseFlag(tx, person.id, personId, flagId) : null));
    if (kind) result = `cleared=${kind}`;
  } catch (error) {
    console.error("Clearing a license flag failed:", error);
    result = "notCleared=failed";
  }
  redirect(`/membership/members/${encodeURIComponent(personId)}?${result}`);
}
