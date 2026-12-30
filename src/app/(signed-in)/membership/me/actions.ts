"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { changeOwnDetails, MembershipError } from "@/lib/membership";
import { isModuleOn } from "@/lib/modules";
import { viewer } from "../../viewer";

/**
 * Saves the signed-in person's own details, or a household member's when they are its primary member: changeOwnDetails refuses
 * anyone else, so a forged person ID changes nothing. Reviewed details go to the membership manager's queue.
 */
export async function saveOwnDetails(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const personId = String(form.get("personId") ?? "");
  const changes = {
    name: String(form.get("name") ?? ""),
    phone: String(form.get("phone") ?? ""),
    address: String(form.get("address") ?? ""),
    callSign: String(form.get("callSign") ?? ""),
  };
  let result: { changed: string[]; queued: string[] } | "failed" | MembershipError;
  try {
    result = await withClub(clubId, async (tx) => ((await isModuleOn(tx, "membership")) ? changeOwnDetails(tx, person.id, personId, changes) : "failed"));
  } catch (error) {
    // A refused value and any other failure both change nothing.
    result = error instanceof MembershipError ? error : "failed";
  }
  revalidatePath("/membership/me");
  if (typeof result === "object" && !(result instanceof MembershipError)) {
    redirect(`/membership/me?${new URLSearchParams({ saved: personId, changed: result.changed.join(","), queued: result.queued.join(",") })}`);
  }
  // Someone the member may not change goes back to their own form, which says nothing was saved.
  const refused = result === "failed" || result.field === "personId";
  const error = result === "failed" || refused ? "failed" : `${result.field}.${result.code}`;
  // Details are personal, so a refused save keeps them out of the address: the form starts again from what is stored.
  redirect(`/membership/me/edit?${new URLSearchParams({ ...(!refused && { person: personId }), error })}`);
}
