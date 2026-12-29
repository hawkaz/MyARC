"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { application, withClub } from "@/db";
import { addApplicationMessage, ApplicationError, approveApplication, changeApplicationStatus } from "@/lib/membership";
import { notifyApplicant, type ApplicantNotice } from "@/lib/membership/notify";
import { can } from "@/lib/permissions";
import { viewer } from "../../viewer";
import { emailOutcome } from "./email-outcome";

const PATH = "/membership/approvals";
/** What an approver can do to an application, and the email the applicant then gets. */
const INTENTS = { approve: "approved", reject: "rejected", ask: "needsInformation", message: "message" } as const satisfies Record<string, ApplicantNotice>;
type Intent = keyof typeof INTENTS;
/** Refusals the page explains; anything else says nothing was changed. */
const EXPLAINED = ["message.required", "message.tooLong", "callSign.taken", "householdMembers.callSign.taken", "householdMembers.notAllowed", "membershipTypeId.retired", "status.notAllowed"];

class Forbidden extends Error {}

/** Approves, rejects, asks for more information or sends a message, as the signed-in approver; then emails the applicant. */
export async function decideApplication(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const id = String(form.get("applicationId") ?? "");
  const intent = String(form.get("intent") ?? "") as Intent;
  const message = String(form.get("message") ?? "");
  const page = `${PATH}/${encodeURIComponent(id)}`;
  let error = "";
  try {
    if (!Object.hasOwn(INTENTS, intent)) throw new Error("Unknown intent");
    await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.approve"))) throw new Forbidden();
      if (intent === "approve") await approveApplication(tx, person.id, id, { message });
      else if (intent === "reject") await changeApplicationStatus(tx, person.id, id, "rejected", { message });
      else if (intent === "ask") await changeApplicationStatus(tx, person.id, id, "needs_information", { message });
      else {
        // Messages go only to applications the queue shows: not drafts nor decided ones. The row is
        // locked, so a decision committing at the same moment can't slip in between.
        const [found] = /^[0-9a-f-]{36}$/i.test(id)
          ? await tx.select({ status: application.status }).from(application).where(and(eq(application.clubId, clubId), eq(application.id, id))).for("update")
          : [];
        if (found && ["draft", "approved", "rejected"].includes(found.status)) throw new ApplicationError("status", "notAllowed", "Not open for messages");
        await addApplicationMessage(tx, person.id, id, { message, fromApplicant: false });
      }
    });
  } catch (caught) {
    if (caught instanceof Forbidden) error = "forbidden";
    // A household member's refusal names the member by index; the page explains it for any of them.
    else if (caught instanceof ApplicationError && EXPLAINED.includes(`${caught.field.replace(/\.\d+\./, ".")}.${caught.code}`)) {
      // The index stays in the address, so the page can name the member and link to them.
      error = `${caught.field}.${caught.code}`;
    }
    else error = "failed";
  }
  revalidatePath(page);
  // The page answers not found without the permission, so a lost permission goes back to the queue.
  if (error === "forbidden") redirect(`${PATH}?error=forbidden`);
  // at makes each try's address new, so the form is drawn afresh and its buttons come back.
  const at = String(Date.now());
  if (error) redirect(`${page}?${new URLSearchParams({ error, intent, at })}`);
  // After the commit, so the applicant never hears about a change that rolled back.
  const emailed = await emailOutcome(() => notifyApplicant(clubId, id, INTENTS[intent]));
  redirect(`${page}?${new URLSearchParams({ saved: intent, emailed, at })}`);
}
