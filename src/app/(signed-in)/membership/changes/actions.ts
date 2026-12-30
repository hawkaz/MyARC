"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { decideMemberChange, MembershipError, setReviewedFields } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { SELF_SERVICE_FIELDS } from "@/lib/settings/club-values";
import { viewer } from "../../viewer";

const path = "/membership/changes";

/** Approves or rejects one queued change; refused, and nothing changed, without membership.manage. */
export async function decideChange(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const changeId = String(form.get("changeId") ?? "");
  const decision = form.get("decision") === "approve" ? "approve" : form.get("decision") === "reject" ? "reject" : null;
  let result: string;
  try {
    result = await withClub(clubId, async (tx) => {
      if (!decision || !(await can(tx, person.id, "membership.manage"))) return "error=failed";
      await decideMemberChange(tx, person.id, changeId, decision);
      return `decided=${decision === "approve" ? "approved" : "rejected"}`;
    });
  } catch (error) {
    // A value that no longer passes leaves the change waiting, with the field's reason.
    result = error instanceof MembershipError && error.field !== "changeId" ? `error=${error.field}.${error.code}` : "error=failed";
  }
  revalidatePath(path);
  // The change's ID comes back so the result can name the person and the detail.
  redirect(`${path}?${result}&${new URLSearchParams({ change: changeId })}&at=${Date.now()}`);
}

/** Saves which details wait for the membership manager; audited as setting.update. */
export async function saveReviewedFields(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const fields = SELF_SERVICE_FIELDS.filter((field) => form.getAll("reviewed").includes(field));
  let result: string;
  try {
    result = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return "settings=failed";
      await setReviewedFields(tx, person.id, fields);
      return "settings=saved";
    });
  } catch {
    result = "settings=failed";
  }
  revalidatePath(path);
  redirect(`${path}?${result}&at=${Date.now()}#reviewed`);
}
